/**
 * The geometry engine: turns the feature list into solid parts using
 * OpenCascade (through replicad). Runs inside the Web Worker, and directly in
 * Node for the automated tests.
 */
import { assembleWire, basicFaceExtrusion, type Wire, cast, makePolygon, Vector, getOC, makeCompound, ProjectionCamera, makeBox, measureArea, measureDistanceBetween, measureLength, makeCylinder, makeVertex, makeSphere, measureVolume, type Vertex, type Edge, type Face, type Shape3D } from "replicad";

import { analyzeMesh, estimateThickness, keptTriangles, withoutDegenerateTriangles } from "../geometry/meshCheck";
import { writeBinaryStl } from "../geometry/stl";
import { matchRefs, refDistance, relativeTo, roundVec, sameRef, strictMatch, type EdgeRef, type FaceRef, type TopoPick, type TopoRef, type Vec3 } from "../geometry/topoRef";
import { applyPoint, applyVec, isClassicTransform, isStill, scaleOf, toAxisAngle, transformMode, transformMotion, type Rigid } from "../model/transformMath";
import { FEATURE_DEFS, isPatternFeature, isPickFeature, isSolidFeature, resolveParams, visibleParamKeys } from "../model/features";
import { planeFrame, toSketch, toWorld, type PlaneFrame, type SketchPlane } from "../sketch/planes";
import { planeAsSketchPlane, planeFeatureFrame, repointFeature } from "../sketch/planeFeature";
import { isPlaneLink, seePlaneLink, type PlaneSource } from "../sketch/planeRefs";
import { asTransformFrame, connectorFrame, connectorPlane, isMorePlaneMode, type FullFrame } from "../sketch/planeTypes";
import { planeThroughLine, sketchLine3D, type SketchLineRef } from "../model/patternRefs";
import { ANGLE_KEY, evaluate, getCurrentScope, namesIn, setCurrentScope } from "../model/expr";
import { isPlaneTarget, measuredAngle, measuredFeatures, type MeasuredDirection, measuredProblem, namesUsedBy, notMeasuredMessage, otherStudioMessage, switchedOffMessage, targetLabel, tooEarlyMessage, type MeasuredValue } from "../model/measuredVariable";
import { checkName } from "../model/variables";
import { levelSketch, solveSketch } from "../sketch/solver";
import { geometrySound } from "../model/checkReport";
import { MESH_TOLERANCES, type Axis, type Feature, type GeomPick, type ImportedFile, type MateConnectorDef, type MeshQuality, type Operation, type PlaneMoreMode, type PlaneOptions, type TransformFrame } from "../model/types";
import { deleteFaces, draftFaces, extrudeSketch, segmentsWire } from "./extrude";
import { moveFacesBy, MoveFaceError, movePieceOfFaces, rotateFaces } from "./moveFace";
import { axisInPlane, centreRevolve, revolveAxis, revolveSketch, twoWayAngle, twoWayRevolve } from "./revolve";
import { thinSketches } from "../sketch/thin";
import { axisInSketch } from "../sketch/axis";
import { holeTool, type ThreadedHoleCache } from "./hole";
import { HOLE_LEAD_IN, SCREW_SIZES, straightStart, type HoleSize } from "../model/holes";
import { copyNumber, isSkipped } from "../model/patterns";
import { materialRuns, shapeDistance, upToFaceSolid, upToPartsSolid } from "./upTo";
import { faceExtrudeDir } from "../model/faceExtrude";
import { plainEngineMessage } from "./errorWords";
import { faceProfile, loftSketches, pathWire, sketchProfile, sweepAlongSketch, sweepProfileAlongSpine, type SweepProfile } from "./sweep";
import { sweepSettings } from "../model/sweepOptions";
import { LOCK_FACES_PATH, sweepLockedToFaces } from "./sweepFaces";
import { bezierEdge, chainEdges, compoundOf, endFrame, helixWire, interpolatedEdge, planeSheet, reversedWire, sectionEdges, sheetAlong, squareTo, takeVec, wirePolyline } from "./curves";
import { isoclineWires, offsetOnFace, trimWire } from "./curvesMore";
import { assignCheapest } from "../geometry/assign";
import { bridgePoints, curveKindInfo, fitSplineProblem, helixSizes, type BridgeEnd } from "../model/curves";
import { walkPoints } from "../sketch/pathSample";
import { buildLoft, samePlaneProblem } from "./loft";
import { textSolid, wrappedTextSolid, wrapShapes, wrapStart, type Cylinder } from "./textSolid";
import { offsetSolid, shellByCutting } from "./surface";
import { boundarySurface, type BoundaryInput } from "./boundary";
import { faceBlend, nearestOnFace, sewnLoosely, trimUnder, type BlendPiece } from "./faceBlend";
import { encloseSurfaces, extendSurface, extrudeSurface, fillEdges, gapReport, gathered, joinSurfaces, loftSurface, offsetSurface, removeFaces, revolveSurface, ruledSurface, splitBySurface, sweepSurface, sweepSurfaceAlongSpine, thickenSurface } from "./surface";
import { grooveVolume, maxGrooveDepth, threadPieces } from "./thread";
import { fastenerSolid } from "./fastener";
import { coilSolid } from "./thread";
import { pathStations, walkPath } from "../sketch/pathSample";
import { findChains, findRegions, type Segment } from "../sketch/regions";
import type { SketchData } from "../sketch/types";
import { crossingOutlineNote } from "../sketch/offsetCheck";
import { followLinks, linkProblem, shapeIsClosed, projectEdge, type RefEdge, type SketchLinkInfo } from "../sketch/links";
import { edgePierceRefs, pierceSamples, remembered, edgePierces, edgePoint3, nearestPlace, seeEdge, seeShape, seeShapeAll, seeSketchCurve, type Conic3, sketchCurvePierces, sketchPierceRefs, sketchPointAt, sketchRefs, type CurveShape3, type SourceSketch } from "../sketch/projected";
import { isPartLink, type CurveLink, type PartLink, type SketchCurve, type SketchPoint } from "../sketch/types";
import { openChain, profileSheet } from "../sheetmetal/profile";
import { convertToSheet, type SolidEdge, type SolidFace } from "../sheetmetal/convert";
import { chainLoops, cornerBreakCut, findSheetCorner, findSheetEdge, flatPattern, flatPoint, foldSheet, jogSpacing, mapSegments, outlinePoints, sideAreas, turnBetween, wallOnPlane, type CornerBreak, type FlangeSpec, type FoldedSheet, type P2, type SheetSpec } from "../sheetmetal/sheet";
import { hemShape } from "../sheetmetal/hem";
import { bendCutLines, bendCutToFlat, bendSolid, cornerReliefSolid, cutFlatCornerReliefs, cutFlatLoops, flatBoundary, fusePieces, unfoldedSolid, wallCutLines, wallSolid } from "./sheetMetal";
import { flatProjection, outsideOnly } from "../sheetmetal/flatExport";
import { fastenerName, fastenerSize, hasLength, shankOf } from "../model/fasteners";
import { measureContacts } from "./clash";
import { keyOf, ResultCache, sameKey, sharedMeshes } from "./meshCache";
import { featureTexts, keptPlaces, lens, prefixKeys, samePrefix, withRecent, wordsIn } from "./rebuildCache";
import { FaceMakers, type FaceMakersState } from "./faceMakers";
import { closestPoints, massPropsOf } from "./massProps";
import type { PartMassProps } from "../model/massProps";
import { biggestFlatFace, faceFrame, faceWires, flatFaceNormal, planeOutline, type FlatFrame } from "./laserFaces";
import type { LaserOutline, LaserSource } from "../laser/sources";
import type { FollowedFrame, PartConnector } from "./protocol";
import type { AssemblyCutsResult, CutStage, CheckResult, ContactMeasure, ExportResult, FilamentColours, FlatPatternData, InstanceInput, PartMesh, PrintCheckPart, PrintCheckSettings, PrintExportResult, RebuildResult, StepResult, StepTree, StudioInput, ThreeMfResult, ViewProjection } from "./protocol";
import { VIEW_CAMERAS } from "../drawing/cameras";
import { fromRel, sectionGeometry, type BreakOutRequest, type SectionRequest } from "../drawing/sections";
import { dropCoveredHidden } from "../drawing/hidden";
import type { ViewKind } from "../model/types";
import { write3mf } from "../geometry/threeMf";
import { writeGlb, writeObj, type ExportMesh, type ExportLook } from "../geometry/meshExport";
import { finishOf } from "../model/finishes";
import { writeFilament3mf, type PaintedPart } from "../geometry/filament3mf";
import { resolveFaceColours, type FaceColour } from "../model/faceColours";
import { analysePrint, type PrintMesh } from "./printAnalysis";
import { arrangeOnBed, bedExtents, bedRotation, rotate, type PrintPartResult } from "../model/printCheck";
import { DEFAULT_PART_COLOUR } from "../model/colours";
import { writeStep, writeStepAssembly } from "./stepExport";
import { stepPartCount } from "./stepCount";
import { importCacheKey, importKey, importReport, importSolids, isImportedSurface, scaleKey } from "./importer";
import { featureImportFactor } from "../model/importScale";
import { scaledShape } from "./scaleShape";
import { simplifyShape } from "./simplify";
import { regionOfFaces } from "./facePattern";
import { modifyFillets, NotAFillet } from "./modifyFillet";
import { memberSolid, keepSide, type FrameSpines } from "./frame";
import { angleFromSquare, centreLine, clipPolyline, curveSegId, cutLength, edgeSegId, edgeSegment, envelopeOf, gussetOutline, memberInfo, memberRange, planFrame, polylineLength, sketchPathSegments, straightMember, trimmedInfo, usualMaterial, withPathNormal, type MemberPlan, type PathSeg, type StraightMember } from "../model/frame";
import { builtInProfile, placedProfile, type ProfileShape } from "../model/frameProfiles";
import type { FrameMemberInfo } from "../model/frameTypes";
import { splitFaces } from "./splitFace";
import { draftProblem, neutralDraft, partingDraft, sideFaces, tangentChain } from "./draftMore";
import { draftNote } from "../model/draftDef";
import { simplifyReport, type SimplifyLevel, type SimplifySummary } from "../model/simplify";
import { edgesOf, facesOf, seamEdgeIds, shellsOf, solidsOf } from "./topology";
export { seamEdgeIds };
import { findCorner, shapeCorners } from "./corners";
import { placedPoint, placedRef } from "../assembly/asmMeasure";
import { matchVertex, type VertexPick } from "../geometry/vertexRef";
import { radiusPointPick, VariableFilletError } from "../model/variableFillet";
import { variableFillet, type EdgeRadiusPoint } from "./variableFillet";
import { resolveScope, scopeMessage } from "../model/mergeScope";
import { signedArea, loopPoints, segmentPieces, wrapConePlacement, wrapConeProblem, wrapMakes, wrapPlacement, wrapProblem, wrapRegions, type WrapCone, type WrapPlacement, type WrapRegion } from "../model/wrap";
import { exactCone, exactCylinder, wrappedSkin, wrappedSolid } from "./wrap";
import { chosenRegions } from "../sketch/areas";
import { angleBetween, centreGap, circleThrough3D, describePick, type MeasuredItem, type Measurement } from "../geometry/measureMath";

/** Id of the first Part Studio (matches MAIN_STUDIO in model/studios.ts). */
const MAIN_STUDIO_ID = "main";

interface BuiltPart {
  /** Which feature made each of its faces (by face hash; see faceMakers.ts). */
  faceMakers?: FaceMakers;
  /** A frame member: what the cut list says about it. */
  frame?: FrameMemberInfo;
  /** A composite part: the parts grouped in it (they stay separate solids in its shape). */
  members?: { id: string; name: string }[];
  /** Parts a feature merged into this one, by the feature's id: their names (for the dialog's "joining Part 2 into it"). */
  joined?: { feature: string; names: string[] }[];
  /** Built in another configuration, only for assemblies (left out when "all parts" are meant). */
  configured?: boolean;
  id: string;
  name: string;
  featureIds: string[];
  shape: Shape3D;
  /** For a part straight from an imported file: identifies its display mesh, which is kept between rebuilds while the part is unchanged. */
  meshKey?: string;
  /** A surface: a thin skin with no inside. */
  surface?: boolean;
  /**
   * Threads on it (modelled or not), for drawing them the standard way: the
   * axis, how far along it they run, the outside and root diameters, and
   * whether it's a rod's (external) or a hole's (internal).
   */
  threads?: ThreadMark[];
  /** Sheet metal parts: the sheet they're folded from (for flanges and the flat pattern), and the features that made it. */
  sheet?: SheetSpec;
  sheetFeatures?: string[];
  /**
   * Cuts made in the sheet afterwards, traced on its walls (in each wall's own coordinates) and its bends (`bend`:
   * the flange whose bend it is, in the bend's unrolled coordinates), for the flat pattern.
   */
  sheetCuts?: { wall: string; bend?: string; lines: [[number, number], [number, number]][] }[];
}

interface ThreadMark {
  origin: Vec3;
  axis: Vec3;
  from: number;
  to: number;
  major: number;
  minor: number;
  external: boolean;
}

/**
 * Threads drawn the standard way (ISO 6410) on a view looking along `toward`.
 * Seen from the side: thin lines along the thread at its root diameter for a
 * rod (the outline already shows its outside), or dashed at its outside
 * diameter for a hole. Seen end-on: a thin three-quarter circle at the root
 * diameter of a rod or the outside diameter of a hole.
 */
export function threadMarkLines(marks: ThreadMark[], toward: Vec3, right: Vec3, up: Vec3): { line: number[]; hidden: boolean }[] {
  const flat = (p: Vec3): [number, number] => [dot3(p, right), dot3(p, up)];
  const out: { line: number[]; hidden: boolean }[] = [];
  for (const m of marks) {
    const along = dot3(m.axis, toward);
    const r = (m.external ? m.minor : m.major) / 2;
    if (Math.abs(along) > 0.999) {
      // End-on: three quarters round, the top-right quarter left open.
      const [cx, cy] = flat(m.origin);
      const arc: number[] = [];
      for (let i = 0; i <= 36; i++) {
        const a = Math.PI / 2 + (i / 36) * 1.5 * Math.PI;
        arc.push(cx + r * Math.cos(a), cy + r * Math.sin(a));
      }
      out.push({ line: arc, hidden: false });
    } else if (Math.abs(along) < 1e-3) {
      const at = (t: number): Vec3 => [m.origin[0] + m.axis[0] * t, m.origin[1] + m.axis[1] * t, m.origin[2] + m.axis[2] * t];
      const [ax, ay] = flat(at(m.from));
      const [bx, by] = flat(at(m.to));
      const L = Math.hypot(bx - ax, by - ay);
      if (L < 1e-9) continue;
      const nx = (-(by - ay) / L) * r;
      const ny = ((bx - ax) / L) * r;
      for (const sgn of [1, -1]) out.push({ line: [ax + sgn * nx, ay + sgn * ny, bx + sgn * nx, by + sgn * ny], hidden: !m.external });
    }
  }
  return out;
}

/** `v` turned `angle` radians about the unit direction `k` (Rodrigues). */
function rotateAbout(v: Vec3, k: Vec3, angle: number): Vec3 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const d = dot3(k, v);
  const x = cross3(k, v);
  return [v[0] * c + x[0] * s + k[0] * d * (1 - c), v[1] * c + x[1] * s + k[1] * d * (1 - c), v[2] * c + x[2] * s + k[2] * d * (1 - c)];
}

/** A fastener's thread, for drawings (whether it's modelled or not): along a screw's shank, or through a nut. */
function fastenerThreads(feature: Feature, v: Record<string, number>): ThreadMark[] {
  const f = feature.fastener;
  const s = f ? fastenerSize(f.size) : undefined;
  if (!f || !s || f.kind === "washer") return [];
  const minor = s.d - 1.0825 * s.pitch;
  const axis: Vec3 = [0, 0, 1];
  const origin: Vec3 = [v.x, v.y, v.z];
  if (f.kind === "nut") return [{ origin, axis, from: 0, to: s.nut, major: s.d, minor, external: false }];
  const shank = shankOf(f.kind, s, v.length);
  return [{ origin, axis, from: shank.top - shank.length, to: shank.top, major: s.d, minor, external: true }];
}

/** Display meshes of unchanged imported parts (they can take seconds to make). */
/** Each part shape's display mesh, as made for the view (the print check reuses it). */
const displayMeshes = new WeakMap<object, PrintMesh>();
const importedMeshes = new Map<string, PartMesh>();
/** Parts' check findings and pairs' overlaps, by the exact shapes (see check). */
const partChecks = new ResultCache<{ geometryValid: boolean | null; exactVolume: number | null; mesh: ReturnType<typeof analyzeMesh>; thinnest: ReturnType<typeof estimateThickness> | null }>();
const pairOverlaps = new ResultCache<number>(5000);
const IMPORTED_MESH_CACHE = 8;

/** Turn whatever OpenCascade threw into a readable sentence. */
/** A sketch line as an axis or direction: through its first end, pointing to its second. Throws a plain-English problem. */
function lineAxis(features: Feature[], ref: SketchLineRef): { dir: Vec3; through: Vec3 } {
  const line = sketchLine3D(features, ref);
  if (typeof line === "string") throw new Error(line);
  const d: Vec3 = [line.b[0] - line.a[0], line.b[1] - line.a[1], line.b[2] - line.a[2]];
  const l = Math.hypot(...d);
  return { dir: [d[0] / l, d[1] / l, d[2] / l], through: line.a };
}

export function describeError(e: unknown, fallback: string): string {
  // (OpenCascade's own names — "Standard_ConstructionError"… — are never shown: plain words instead, errorWords.ts.)
  if (e instanceof Error && e.message) return plainEngineMessage(e.message, fallback);
  if (typeof e === "string" && e) return plainEngineMessage(e, fallback);
  // OpenCascade C++ exceptions arrive as WebAssembly exceptions; ask the
  // engine for the original message where it can give one.
  try {
    const WasmException = (globalThis as { WebAssembly?: { Exception?: new (...a: never[]) => unknown } })
      .WebAssembly?.Exception;
    if (WasmException && e instanceof WasmException) {
      type WasmEx = Parameters<ReturnType<typeof getOC>["getExceptionMessage"]>[0];
      const [type, message] = getOC().getExceptionMessage(e as WasmEx);
      if (message || type) {
        // Kept for whoever is looking into it (the browser's console), never shown.
        console.warn(`Geometry engine: ${[type, message].filter(Boolean).join(": ")}`);
        return plainEngineMessage(null, fallback, `${type ?? ""} ${message ?? ""}`);
      }
    }
  } catch {
    // fall through to the generic message
  }
  return fallback;
}

/** Read a replicad vector into a plain array, freeing the OpenCascade object. */
function take(v: Vector): Vec3 {
  const r: Vec3 = [v.x, v.y, v.z];
  v.delete();
  return r;
}

type Bounds = [Vec3, Vec3];

/** Points along an edge (none for straight ones): to see curves in a sketch, and tell whether a circle lies flat to it. */
function edgeSamples(e: Edge, ref: EdgeRef): Vec3[] | undefined {
  if (ref.curve === "LINE") return undefined;
  const n = ref.curve === "CIRCLE" ? 8 : 16;
  try {
    return Array.from({ length: n + 1 }, (_, i) => take(e.pointAt(i / n)));
  } catch {
    return undefined;
  }
}

/** How closely a spline copied from a curved edge ("Use") follows it (mm). */
const USE_TOLERANCE = 5e-4;

/** Does a box reach both sides of a sketch's plane (or touch it)? Its corners' heights above the plane say. */
function straddles(frame: PlaneFrame, [lo, hi]: Bounds): boolean {
  let below = Infinity, above = -Infinity;
  for (const x of [lo[0], hi[0]])
    for (const y of [lo[1], hi[1]])
      for (const z of [lo[2], hi[2]]) {
        const hgt = (x - frame.origin[0]) * frame.n[0] + (y - frame.origin[1]) * frame.n[1] + (z - frame.origin[2]) * frame.n[2];
        below = Math.min(below, hgt);
        above = Math.max(above, hgt);
      }
  // A little leeway: OpenCascade's boxes are a hair loose, never tight. A box flat to the plane (an edge lying in it, or
  // parallel to it) has no single place where it passes through.
  return below <= 1e-6 && above >= -1e-6 && above - below > 1e-6;
}

/** How many spans a spline edge is made of (its knots less one); 1 for any other kind (for Pierce's sampling). */
function edgeSpans(e: Edge): number {
  const oc = getOC() as any;
  let adaptor: any = null;
  try {
    adaptor = new oc.BRepAdaptor_Curve(e.wrapped);
    if (adaptor.GetType() === oc.GeomAbs_CurveType.GeomAbs_BSplineCurve) return Math.max(1, adaptor.NbKnots() - 1);
    return 1;
  } catch {
    return 1;
  } finally {
    adaptor?.delete();
  }
}

/** Along an edge (0 at its start, 1 at its end, by its own parameter), as a point. */
function edgeAt(e: Edge): (f: number) => Vec3 {
  return (f) => take(e.pointAt(Math.max(0, Math.min(1, f))));
}

/**
 * A curved edge's exact shape for "Use" (see CurveShape3): `pieces` cubic
 * pieces matching its position and direction at each end, or, without
 * `pieces`, as few as keep within 0.5 µm of it (halving until they do, at most
 * 128). An ellipse also gets its centre, axes and span.
 */
export function edgeShape(e: Edge, pieces?: number, circles = false): (CurveShape3 & { miss: number; circle?: Conic3 }) | null {
  const oc = getOC() as any;
  const adaptor = new oc.BRepAdaptor_Curve(e.wrapped);
  // Freed however this ends (an OpenCascade error part way through too).
  let pnt: any = null;
  let vec: any = null;
  const made: any[] = [];
  try {
    const first = adaptor.FirstParameter();
    const last = adaptor.LastParameter();
    if (!Number.isFinite(first) || !Number.isFinite(last) || last - first < 1e-12) return null;
    pnt = new oc.gp_Pnt();
    vec = new oc.gp_Vec();
    const sample = (n: number) => {
      const points: Vec3[] = [];
      const tangents: Vec3[] = [];
      for (let i = 0; i <= n; i++) {
        adaptor.D1(first + ((last - first) * i) / n, pnt, vec);
        points.push([pnt.X(), pnt.Y(), pnt.Z()]);
        // Per piece: d(point)/d(piece parameter) = D1 × the parameter span of one piece.
        const k = (last - first) / n;
        tangents.push([vec.X() * k, vec.Y() * k, vec.Z() * k]);
      }
      return { points, tangents };
    };
    const missBy = (sh: { points: Vec3[]; tangents: Vec3[] }, n: number) => {
      let worst = 0;
      for (let i = 0; i < n; i++) {
        const [p0, p1, t0, t1] = [sh.points[i], sh.points[i + 1], sh.tangents[i], sh.tangents[i + 1]];
        adaptor.D0(first + ((last - first) * (i + 0.5)) / n, pnt);
        const want: Vec3 = [pnt.X(), pnt.Y(), pnt.Z()];
        // A cubic matching both ends, at its middle: the average of the ends plus an eighth of the difference of their directions.
        const mid = [0, 1, 2].map((j) => (p0[j] + p1[j]) / 2 + (t0[j] - t1[j]) / 8);
        worst = Math.max(worst, Math.hypot(mid[0] - want[0], mid[1] - want[1], mid[2] - want[2]));
      }
      return worst;
    };
    let shape: { points: Vec3[]; tangents: Vec3[] };
    let miss: number;
    if (pieces) {
      shape = sample(pieces);
      miss = missBy(shape, pieces);
    } else {
      let n = 4;
      shape = sample(n);
      miss = missBy(shape, n);
      while (n < 128 && miss > USE_TOLERANCE) {
        n *= 2;
        shape = sample(n);
        miss = missBy(shape, n);
      }
    }
    let ellipse: CurveShape3["ellipse"];
    if (e.geomType === "ELLIPSE") {
      const keep = <T,>(o: T): T => (made.push(o), o);
      const el = keep(adaptor.Ellipse());
      const c = keep(el.Location());
      const xa = keep(el.XAxis());
      const ya = keep(el.YAxis());
      const xd = keep(xa.Direction());
      const yd = keep(ya.Direction());
      const R = el.MajorRadius();
      const r = el.MinorRadius();
      ellipse = {
        centre: [c.X(), c.Y(), c.Z()],
        major: [xd.X() * R, xd.Y() * R, xd.Z() * R],
        minor: [yd.X() * r, yd.Y() * r, yd.Z() * r],
        t0: first,
        t1: last,
        whole: Math.abs(last - first - 2 * Math.PI) < 1e-9,
      };
    }
    // With `circles`, a circle also gets its centre and two square radii (seen at a slant, it's an ellipse).
    let circle: Conic3 | undefined;
    if (circles && e.geomType === "CIRCLE") {
      const keep = <T,>(o: T): T => (made.push(o), o);
      const ci = keep(adaptor.Circle());
      const c = keep(ci.Location());
      const xd = keep(keep(ci.XAxis()).Direction());
      const yd = keep(keep(ci.YAxis()).Direction());
      const R = ci.Radius();
      circle = {
        centre: [c.X(), c.Y(), c.Z()],
        major: [xd.X() * R, xd.Y() * R, xd.Z() * R],
        minor: [yd.X() * R, yd.Y() * R, yd.Z() * R],
        t0: first,
        t1: last,
        whole: Math.abs(last - first - 2 * Math.PI) < 1e-9,
      };
    }
    return { ...shape, miss, ...(ellipse ? { ellipse } : {}), ...(circle ? { circle } : {}) };
  } catch {
    return null;
  } finally {
    pnt?.delete();
    vec?.delete();
    made.forEach((o) => o.delete());
    adaptor.delete();
  }
}

export function edgeRefOf(e: Edge, bounds: Bounds): EdgeRef {
  const mid = take(e.pointAt(0.5));
  return {
    kind: "edge",
    curve: e.geomType,
    a: roundVec(take(e.startPoint)),
    b: roundVec(take(e.endPoint)),
    mid: roundVec(mid),
    rel: relativeTo(mid, bounds[0], bounds[1]),
  };
}

export function faceRefOf(f: Face, bounds: Bounds): FaceRef {
  const center = take(f.center);
  let normal: Vec3 = [0, 0, 0];
  try {
    normal = take(f.normalAt(center));
  } catch {
    // some surfaces have no normal at their centre of mass; direction is then ignored
  }
  return { kind: "face", surface: f.geomType, center: roundVec(center), normal: roundVec(normal), rel: relativeTo(center, bounds[0], bounds[1]) };
}

/**
 * Intersect: the edges where a sketch's plane cuts through a shape (a whole
 * part, or one face of it). The caller deletes them. None when the plane misses it.
 */
function planeCutEdges(shape: Shape3D | Face, frame: PlaneFrame, bounds: Bounds): Edge[] {
  const [lo, hi] = bounds;
  const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const n = frame.n;
  const h = (mid[0] - frame.origin[0]) * n[0] + (mid[1] - frame.origin[1]) * n[1] + (mid[2] - frame.origin[2]) * n[2];
  // A square on the plane, centred under the part's middle and well bigger than it.
  const c: Vec3 = [mid[0] - h * n[0], mid[1] - h * n[1], mid[2] - h * n[2]];
  const r = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10;
  const at = (a: number, b: number): Vec3 => [c[0] + a * frame.u[0] + b * frame.v[0], c[1] + a * frame.u[1] + b * frame.v[1], c[2] + a * frame.u[2] + b * frame.v[2]];
  const sheet = makePolygon([at(-r, -r), at(r, -r), at(r, r), at(-r, r)]);
  const oc = getOC();
  const op = new oc.BRepAlgoAPI_Section(shape.wrapped, sheet.wrapped, true);
  let cutShape: Shape3D | null = null;
  try {
    cutShape = cast(op.Shape()) as unknown as Shape3D;
    return edgesOf(cutShape);
  } catch {
    return [];
  } finally {
    cutShape?.delete();
    op.delete();
    sheet.delete();
  }
}

/**
 * Which way a face or edge found in a build points, exactly: a flat face's normal, a round face's axis, a straight
 * edge's direction (from `ends`); null for anything else.
 */
function foundDirection(shape: Edge | Face | Vertex, ends: Vec3[] | null): MeasuredDirection | null {
  if (ends) {
    if ((shape as Edge).geomType !== "LINE") return null;
    return { dir: [ends[1][0] - ends[0][0], ends[1][1] - ends[0][1], ends[1][2] - ends[0][2]], kind: "line" };
  }
  const face = shape as Face;
  const type = face.geomType;
  if (type !== "PLANE" && type !== "CYLINDRE") return null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const oc = getOC() as any;
  const surf = new oc.BRepAdaptor_Surface(face.wrapped, true);
  try {
    const geom = type === "PLANE" ? surf.Plane() : surf.Cylinder();
    const axis = geom.Axis();
    const d = axis.Direction();
    const dir: [number, number, number] = [d.X(), d.Y(), d.Z()];
    d.delete();
    axis.delete();
    geom.delete();
    return { dir, kind: type === "PLANE" ? "plane" : "line" };
  } finally {
    surf.delete();
  }
}

/** A square on a plane, centred under the middle of `bounds` and well bigger than it (for measuring to the plane). */
function measureSheet(frame: PlaneFrame, bounds: Bounds): Face {
  const [lo, hi] = bounds;
  const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const n = frame.n;
  const h = (mid[0] - frame.origin[0]) * n[0] + (mid[1] - frame.origin[1]) * n[1] + (mid[2] - frame.origin[2]) * n[2];
  const c: Vec3 = [mid[0] - h * n[0], mid[1] - h * n[1], mid[2] - h * n[2]];
  const r = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10;
  const at = (x: number, y: number): Vec3 => [c[0] + x * frame.u[0] + y * frame.v[0], c[1] + x * frame.u[1] + y * frame.v[1], c[2] + x * frame.u[2] + y * frame.v[2]];
  return makePolygon([at(-r, -r), at(r, -r), at(r, r), at(-r, r)]);
}

/**
 * A composite part's parts as it is now: as they were grouped while it still has
 * one solid piece per part (in the same order); once later features have joined
 * or split them, one entry per solid piece instead (ids "<composite>#piece<k>").
 */
function membersNow(p: BuiltPart): { id: string; name: string }[] {
  const members = p.members ?? [];
  const pieces = solidsOf(p.shape);
  const n = pieces.length;
  pieces.forEach((x) => x.delete());
  if (n === members.length) return members.map((m) => ({ ...m }));
  return Array.from({ length: n }, (_, i) => ({ id: `${p.id}#piece${i + 1}`, name: `${p.name} piece ${i + 1}` }));
}

/** The biggest solid of a shape (frees the rest and the shape). */
function biggestSolid(shape: Shape3D): Shape3D {
  const solids = solidsOf(shape);
  if (solids.length <= 1) {
    solids.forEach((x) => x.delete());
    return shape;
  }
  let best = 0;
  const vols = solids.map((x) => measureVolume(x));
  vols.forEach((v, i) => {
    if (v > vols[best]) best = i;
  });
  solids.forEach((x, i) => i !== best && x.delete());
  shape.delete();
  return solids[best];
}

/** Where a solid reaches along a straight frame member's axis, measured from the member's start: [from, to]. */
function alongRange(shape: Shape3D, member: StraightMember): [number, number] | null {
  const d = member.dir;
  const axis = cross3(d, [0, 0, 1]);
  const s = Math.hypot(axis[0], axis[1], axis[2]);
  const angle = (Math.atan2(s, d[2]) * 180) / Math.PI;
  const turned = s > 1e-9 ? shape.clone().rotate(angle, [0, 0, 0], [axis[0] / s, axis[1] / s, axis[2] / s]) : d[2] < 0 ? shape.clone().rotate(180, [0, 0, 0], [1, 0, 0]) : shape.clone();
  try {
    const [lo, hi] = boundsOf(turned);
    const s0 = dot3(member.start, d);
    return [lo[2] - s0, hi[2] - s0];
  } finally {
    turned.delete();
  }
}

function boundsOf(shape: Shape3D): Bounds {
  const box = shape.boundingBox;
  const b = box.bounds as Bounds;
  box.delete();
  return b;
}

/**
 * The middle lines of round faces (holes, pins, bosses): for each cylinder
 * face with round edges at two different places along it, the line between
 * their centres. Rounded edges (fillets) are skipped: their edges are only
 * part-circles less than half way round.
 */
function cylinderAxes(shape: Shape3D): [Vec3, Vec3][] {
  const out: [Vec3, Vec3][] = [];
  for (const face of facesOf(shape)) {
    try {
      if (face.geomType !== "CYLINDRE") continue;
      const centres: Vec3[] = [];
      for (const e of edgesOf(face)) {
        try {
          if (e.geomType !== "CIRCLE") continue;
          const c = circleThrough3D(take(e.pointAt(0)), take(e.pointAt(1 / 3)), take(e.pointAt(2 / 3)));
          if (c && measureLength(e) >= 0.99 * Math.PI * c.radius) centres.push(c.centre);
        } finally {
          e.delete();
        }
      }
      let best: [Vec3, Vec3] | null = null;
      let bestD = 1e-6;
      for (let i = 0; i < centres.length; i++) {
        for (let j = i + 1; j < centres.length; j++) {
          const d = Math.hypot(centres[i][0] - centres[j][0], centres[i][1] - centres[j][1], centres[i][2] - centres[j][2]);
          if (d > bestD) {
            bestD = d;
            best = [centres[i], centres[j]];
          }
        }
      }
      if (best) out.push(best);
    } finally {
      face.delete();
    }
  }
  return out;
}

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
/** True when two boxes (min and max corners) overlap or touch. */
const boxesOverlap = (a: [Vec3, Vec3], b: [Vec3, Vec3]) => [0, 1, 2].every((k) => a[0][k] <= b[1][k] + 1e-6 && b[0][k] <= a[1][k] + 1e-6);
/** A length for a message: at most two decimals ("2.5", not "2.500000001"). */
const fmt = (x: number) => String(Math.round(x * 100) / 100);

/**
 * Cut a thread groove into `start` from `from` to `to` along the cylinder's
 * axis (the face itself runs from `lo` to `hi`). Two turns at a time; a piece
 * that cuts the wrong amount (or leaves the part broken) is tried again a
 * turn at a time. Returns the new shape (`start` is left as it is).
 */
function cutThread(start: Shape3D, cyl: Cylinder, from: number, to: number, lo: number, hi: number, pitch: number, external: boolean, depth?: number): Shape3D {
  let shape = start;
  const turn = grooveVolume(cyl, pitch, external, 0, pitch, 0, pitch, depth);
  const cutPiece = (pieces: { shape: Shape3D; from: number; to: number }[], retry: boolean) => {
    for (const piece of pieces) {
      try {
        let next: Shape3D | null = null;
        let ok = false;
        try {
          const before = measureVolume(shape);
          next = shape.cut(piece.shape);
          const removed = before - measureVolume(next);
          const expected = grooveVolume(cyl, pitch, external, piece.from, piece.to, lo, hi, depth);
          // Near an end the groove's sloping sides spill a little past it, beyond the estimate: up to half a turn's worth more is fine.
          ok = isValidSolid(next) && (expected < 1e-6 || (removed > 0.5 * expected && removed < 1.6 * expected + 0.5 * turn));
        } catch {
          // OpenCascade sometimes gives back no shape at all for a piece: cut it again in smaller pieces, as for a poor cut.
          ok = false;
        }
        if (!ok || !next) {
          try {
            next?.delete();
          } catch {
            // nothing to free
          }
          if (retry) cutPiece(threadPieces(cyl, piece.from, piece.to, pitch, external, 1, depth), false);
          else throw new Error("The thread couldn't be cut cleanly here — try a slightly different pitch or length.");
          continue;
        }
        if (shape !== start) shape.delete();
        shape = next;
      } finally {
        piece.shape.delete();
      }
    }
  };
  try {
    cutPiece(threadPieces(cyl, from, to, pitch, external, 2, depth), true);
  } catch (e) {
    if (shape !== start) shape.delete();
    throw e;
  }
  return shape;
}

/** A part's edge lines without its seams (see seamEdgeIds). */
function withoutSeams(shape: Shape3D, edges: { lines: number[]; edgeGroups: { start: number; count: number; edgeId: number }[] }) {
  const seams = seamEdgeIds(shape);
  if (!seams.size) return edges;
  const lines: number[] = [];
  const edgeGroups: { start: number; count: number; edgeId: number }[] = [];
  for (const g of edges.edgeGroups) {
    if (seams.has(g.edgeId)) continue;
    const start = lines.length / 3;
    for (let i = g.start * 3; i < (g.start + g.count) * 3; i++) lines.push(edges.lines[i]);
    edgeGroups.push({ start, count: g.count, edgeId: g.edgeId });
  }
  return { ...edges, lines, edgeGroups };
}

/**
 * The parameter (0…1, as replicad's `pointAt` takes it) a share `fraction` of the way along an edge by length — the
 * same as a click measured along the drawn edge, so a spline or ellipse's plane stays where it was clicked.
 */
function paramAtLength(edge: Edge | Wire, fraction: number): number {
  const N = 256;
  const pts: Vec3[] = [];
  for (let i = 0; i <= N; i++) pts.push(take(edge.pointAt(i / N)));
  const lens = [0];
  for (let i = 1; i <= N; i++) lens.push(lens[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1], pts[i][2] - pts[i - 1][2]));
  const want = Math.min(1, Math.max(0, fraction)) * lens[N];
  let k = 1;
  while (k < N && lens[k] < want) k++;
  const span = lens[k] - lens[k - 1];
  return (k - 1 + (span > 0 ? (want - lens[k - 1]) / span : 0)) / N;
}

/** A clicked point / line with its numbers tidied for saving (0.1 µm). */
function tidyPick<T extends GeomPick>(g: T): T {
  return { ...g, p: roundVec(g.p), ...(g.dir ? { dir: roundVec(g.dir) } : {}) };
}

/** A round face's cylinder, worked out from one of its round edges (null if it has none). */
function cylinderOfFace(face: Face): Cylinder | null {
  if (face.geomType !== "CYLINDRE") return null;
  const edges = edgesOf(face);
  try {
    for (const e of edges) {
      if (e.geomType !== "CIRCLE") continue;
      const p0 = take(e.pointAt(0));
      const p1 = take(e.pointAt(1 / 3));
      const p2 = take(e.pointAt(2 / 3));
      const c = circleThrough3D(p0, p1, p2);
      const n = cross3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]);
      const l = Math.hypot(...n);
      if (c && l > 1e-12) return { origin: c.centre, axis: [n[0] / l, n[1] / l, n[2] / l], radius: c.radius };
    }
  } finally {
    edges.forEach((e) => e.delete());
  }
  return null;
}
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];


const add3 = (a: Vec3, b: Vec3): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const dist3 = (a: Vec3, b: Vec3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const unitVec = (a: Vec3): Vec3 => scale3(a, 1 / (Math.hypot(...a) || 1));

/** A wire's edges' polylines as one run of points (they come in order along the wire). */
function joinPolylines(lines: number[][]): Vec3[] {
  const out: Vec3[] = [];
  for (const line of lines) {
    let pts: Vec3[] = [];
    for (let i = 0; i + 2 < line.length; i += 3) pts.push([line[i], line[i + 1], line[i + 2]]);
    // Each piece may run either way: start it at the end touching the last point so far.
    // (The first piece may itself have run the wrong way.)
    if (out.length && pts.length > 1 && Math.min(dist3(out[0], pts[0]), dist3(out[0], pts[pts.length - 1])) < Math.min(dist3(out[out.length - 1], pts[0]), dist3(out[out.length - 1], pts[pts.length - 1])) - 1e-9) out.reverse();
    const last = out[out.length - 1];
    if (last && pts.length > 1 && dist3(pts[pts.length - 1], last) < dist3(pts[0], last)) pts = pts.reverse();
    for (const p of pts) if (!out.length || dist3(out[out.length - 1], p) > 1e-9) out.push(p);
  }
  return out;
}

/**
 * The end of a curve feature nearest a point (the end that was clicked, as last found), across all its pieces: its
 * wire, place, and the curve's direction there (as the wire runs).
 */
function curveEndNear(wires: Wire[], q: Vec3): { wire: Wire; p: Vec3; dir: Vec3; atStart: boolean } {
  let best: { wire: Wire; p: Vec3; dir: Vec3; atStart: boolean; d: number } | null = null;
  for (const w of wires) {
    for (const atStart of [true, false]) {
      const p = takeVec(atStart ? w.startPoint : w.endPoint);
      const d = dist3(p, q);
      if (!best || d < best.d - 1e-9) best = { wire: w, p, dir: [0, 0, 0], atStart, d };
    }
  }
  const b = best!;
  b.dir = unitVec(takeVec(b.wire.tangentAt(b.atStart ? 0 : 1)));
  return b;
}

/** Where a sweep's profile sketch is (a point on its first shape), to start a path from its nearer end. */
function profileNear(plane: SketchPlane, data: SketchData): Vec3 | undefined {
  const { chains } = findChains(data);
  const first = chains[0]?.segments[0];
  if (!first) return undefined;
  const p = "from" in first ? first.from : first.center;
  return toWorld(planeFrame(plane), p[0], p[1]);
}

/**
 * A round face (cylinder or cone) as a helix needs it: its axis, the bottom point on it, the radius there, how high
 * it goes along the axis and the radius at the top. Null when it isn't round. Frees the face.
 */
function roundOfFace(face: Face): { origin: Vec3; axis: Vec3; r0: number; r1: number; height: number } | null {
  try {
    if (face.geomType !== "CYLINDRE" && face.geomType !== "CONE") return null;
    const circles: { centre: Vec3; radius: number; normal: Vec3 }[] = [];
    const ends: Vec3[] = [];
    for (const e of edgesOf(face)) {
      try {
        const p0 = take(e.pointAt(0));
        const p1 = take(e.pointAt(1 / 3));
        const p2 = take(e.pointAt(2 / 3));
        ends.push(p0, take(e.pointAt(1)), p1, p2);
        if (e.geomType !== "CIRCLE") continue;
        const c = circleThrough3D(p0, p1, p2);
        const n = cross3(sub3(p1, p0), sub3(p2, p0));
        const l = Math.hypot(...n);
        if (c && l > 1e-12) circles.push({ ...c, normal: scale3(n, 1 / l) });
      } finally {
        e.delete();
      }
    }
    if (!circles.length) return null;
    const axis = canonicalAxis(circles[0].normal);
    const base = circles[0].centre;
    const h = (p: Vec3) => dot3(sub3(p, base), axis);
    const hs = ends.map(h);
    const lo = Math.min(...hs);
    const hi = Math.max(...hs);
    const radiusAt = (t: number): number => {
      if (face.geomType === "CYLINDRE") return circles[0].radius;
      const placed = circles.map((c) => ({ t: h(c.centre), r: c.radius }));
      const a = placed[0];
      const b = placed.length > 1 ? placed.reduce((m, c) => (Math.abs(c.t - a.t) > Math.abs(m.t - a.t) ? c : m), a) : { t: Math.abs(lo - a.t) > Math.abs(hi - a.t) ? lo : hi, r: 0 };
      if (Math.abs(b.t - a.t) < 1e-9) return a.r;
      return a.r + ((b.r - a.r) * (t - a.t)) / (b.t - a.t);
    };
    return { origin: add3(base, scale3(axis, lo)), axis, r0: radiusAt(lo), r1: radiusAt(hi), height: hi - lo };
  } finally {
    face.delete();
  }
}

/** An axis pointed one fixed way for its line (up when it has any upward part, else +Y, else +X), so a helix on it rises the same way every rebuild. */
function canonicalAxis(a: Vec3): Vec3 {
  const k = Math.abs(a[2]) > 1e-6 ? 2 : Math.abs(a[1]) > 1e-6 ? 1 : 0;
  return a[k] < 0 ? scale3(a, -1) : a;
}

/** A round edge's centre, axis and radius (null when it isn't a circle). Frees the edge. */
function roundOfEdge(edge: Edge | undefined): { origin: Vec3; axis: Vec3; r0: number; r1?: number; height?: number } | null {
  if (!edge) return null;
  try {
    if (edge.geomType !== "CIRCLE") return null;
    const p0 = take(edge.pointAt(0));
    const p1 = take(edge.pointAt(1 / 3));
    const p2 = take(edge.pointAt(2 / 3));
    const c = circleThrough3D(p0, p1, p2);
    const n = cross3(sub3(p1, p0), sub3(p2, p0));
    const l = Math.hypot(...n);
    if (!c || l < 1e-12) return null;
    return { origin: c.centre, axis: canonicalAxis(scale3(n, 1 / l)), r0: c.radius };
  } finally {
    edge.delete();
  }
}

/** A drilled hole found in a part: where it starts, which way it goes in, and its sizes (for hole callouts). */
export interface FoundHole {
  /** Centre of the opening, and the direction into the part (unit). */
  entry: Vec3;
  into: Vec3;
  diameter: number;
  through: boolean;
  /** Blind holes: from the opening to the bottom. */
  depth: number;
  cbore?: { diameter: number; depth: number };
  csk?: { diameter: number; angle: number };
}

/** One round face along an axis: from height lo to hi, its radius at each end (equal for a cylinder). */
interface RoundBit {
  kind: "cyl" | "cone";
  origin: Vec3;
  axis: Vec3;
  lo: number;
  hi: number;
  rLo: number;
  rHi: number;
  inside: boolean;
}

/** The round (cylinder and cone) faces of a shape, each as heights and radii along its axis. */
function roundBits(shape: Shape3D): RoundBit[] {
  const out: RoundBit[] = [];
  for (const face of facesOf(shape)) {
    try {
      const type = face.geomType;
      if (type !== "CYLINDRE" && type !== "CONE") continue;
      // Its round edges: centres and radii (only those going at least half way round count).
      const circles: { centre: Vec3; radius: number; normal: Vec3 }[] = [];
      const ends: Vec3[] = [];
      for (const e of edgesOf(face)) {
        try {
          const p0 = take(e.pointAt(0));
          const p1 = take(e.pointAt(1 / 3));
          const p2 = take(e.pointAt(2 / 3));
          ends.push(p0, take(e.pointAt(1)));
          if (e.geomType !== "CIRCLE") continue;
          const c = circleThrough3D(p0, p1, p2);
          const n = cross3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]);
          const l = Math.hypot(...n);
          if (c && l > 1e-12 && measureLength(e) >= 0.99 * Math.PI * c.radius) circles.push({ ...c, normal: [n[0] / l, n[1] / l, n[2] / l] });
        } finally {
          e.delete();
        }
      }
      if (!circles.length) continue;
      let axis = circles[0].normal;
      // One way round for every axis, so matching ones compare equal.
      const big = [0, 1, 2].reduce((a, b) => (Math.abs(axis[b]) > Math.abs(axis[a]) ? b : a), 0);
      if (axis[big] < 0) axis = [-axis[0], -axis[1], -axis[2]];
      const origin = circles[0].centre;
      const h = (p: Vec3) => dot3([p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]], axis);
      let lo: number;
      let hi: number;
      let rLo: number;
      let rHi: number;
      if (type === "CYLINDRE") {
        const hs = ends.map(h);
        lo = Math.min(...hs);
        hi = Math.max(...hs);
        rLo = rHi = circles[0].radius;
      } else {
        // A cone: between two circles, or a circle and a point.
        const placed = circles.map((c) => ({ t: h(c.centre), r: c.radius }));
        const tips = ends.map(h);
        const a = placed[0];
        const b = placed.length > 1 ? placed.reduce((m, c) => (Math.abs(c.t - a.t) > Math.abs(m.t - a.t) ? c : m), placed[0]) : { t: tips.reduce((m, t) => (Math.abs(t - a.t) > Math.abs(m - a.t) ? t : m), a.t), r: 0 };
        if (Math.abs(b.t - a.t) < 1e-6) continue;
        [lo, rLo, hi, rHi] = a.t < b.t ? [a.t, a.r, b.t, b.r] : [b.t, b.r, a.t, a.r];
      }
      // Inside a hole the face points towards the axis.
      let inside = false;
      try {
        const mid = (lo + hi) / 2;
        const r = (rLo + rHi) / 2;
        const side: Vec3 = Math.abs(axis[2]) < 0.9 ? cross3(axis, [0, 0, 1]) : cross3(axis, [1, 0, 0]);
        const sl = Math.hypot(...side);
        const radial: Vec3 = [side[0] / sl, side[1] / sl, side[2] / sl];
        // A point on the face itself (it may not go all the way round): the middle of one of its circles, pushed out.
        const c0 = circles[0];
        const toEdge = take(face.center);
        const off: Vec3 = [toEdge[0] - origin[0] - axis[0] * h(toEdge), toEdge[1] - origin[1] - axis[1] * h(toEdge), toEdge[2] - origin[2] - axis[2] * h(toEdge)];
        const ol = Math.hypot(...off);
        const dir: Vec3 = ol > 1e-6 * c0.radius ? [off[0] / ol, off[1] / ol, off[2] / ol] : radial;
        const on: Vec3 = [origin[0] + axis[0] * mid + dir[0] * r, origin[1] + axis[1] * mid + dir[1] * r, origin[2] + axis[2] * mid + dir[2] * r];
        inside = dot3(take(face.normalAt(on)), dir) < 0;
      } catch {
        inside = false;
      }
      out.push({ kind: type === "CYLINDRE" ? "cyl" : "cone", origin, axis, lo, hi, rLo, rHi, inside });
    } finally {
      face.delete();
    }
  }
  return out;
}

/**
 * Drilled holes in a shape: each run of round faces inside the part along one
 * axis — the narrowest cylinder is the hole, a wider cylinder at one end a
 * counterbore and a cone a countersink. A hole is through when there's no
 * material just past either end.
 */
export function findHoles(shape: Shape3D): FoundHole[] {
  const bits = roundBits(shape).filter((b) => b.inside);
  // Group the bits that share an axis line.
  const groups: { bits: RoundBit[] }[] = [];
  const foot = (b: RoundBit): Vec3 => {
    const t = dot3(b.origin, b.axis);
    return [b.origin[0] - b.axis[0] * t, b.origin[1] - b.axis[1] * t, b.origin[2] - b.axis[2] * t];
  };
  for (const b of bits) {
    const f = foot(b);
    const g = groups.find((x) => {
      const o = x.bits[0];
      if (dot3(o.axis, b.axis) < 1 - 1e-7) return false;
      const fo = foot(o);
      return Math.hypot(f[0] - fo[0], f[1] - fo[1], f[2] - fo[2]) < 1e-4;
    });
    // Heights measured from the group's own origin.
    if (g) {
      const base = g.bits[0];
      const shift = dot3([b.origin[0] - base.origin[0], b.origin[1] - base.origin[1], b.origin[2] - base.origin[2]], base.axis);
      g.bits.push({ ...b, origin: base.origin, lo: b.lo + shift, hi: b.hi + shift });
    } else groups.push({ bits: [b] });
  }
  const out: FoundHole[] = [];
  const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
  for (const g of groups) {
    const cyls = g.bits.filter((b) => b.kind === "cyl");
    if (!cyls.length) continue;
    const r = Math.min(...cyls.map((c) => c.rLo));
    // The hole: the narrowest cylinder (its pieces joined up).
    const pieces = cyls.filter((c) => near(c.rLo, r));
    let lo = Math.min(...pieces.map((c) => c.lo));
    let hi = Math.max(...pieces.map((c) => c.hi));
    const holeLo = lo;
    const holeHi = hi;
    // Wider bits joined on to its ends: counterbore and countersink.
    const extras: RoundBit[] = [];
    let grew = true;
    while (grew) {
      grew = false;
      for (const b of g.bits) {
        if (pieces.includes(b) || extras.includes(b) || Math.max(b.rLo, b.rHi) <= r + 1e-6) continue;
        if (near(b.hi, lo) || near(b.lo, hi) || (b.lo > lo - 1e-4 && b.hi < hi + 1e-4)) {
          extras.push(b);
          lo = Math.min(lo, b.lo);
          hi = Math.max(hi, b.hi);
          grew = true;
        }
      }
    }
    const { origin, axis } = g.bits[0];
    const at = (t: number): Vec3 => [origin[0] + axis[0] * t, origin[1] + axis[1] * t, origin[2] + axis[2] * t];
    // The tip a drill leaves at the bottom of a blind hole (a narrower cone on the end) counts as part of it here.
    let tipLo = lo;
    let tipHi = hi;
    for (const b of g.bits) {
      if (b.kind !== "cone" || extras.includes(b)) continue;
      if (near(b.hi, tipLo)) tipLo = b.lo;
      else if (near(b.lo, tipHi)) tipHi = b.hi;
    }
    // Is there material just past this end? Past a blind hole's bottom the part is within `step`
    // (or all round); past an open end the nearest material is the rim, further away than that.
    const step = Math.min(0.5, r * 0.5);
    const open = (t: number, out: number) => {
      const v = makeVertex(at(t + out * step));
      try {
        return measureDistanceBetween(shape, v) > (step + Math.hypot(step, r)) / 2;
      } catch {
        return false;
      } finally {
        v.delete();
      }
    };
    const openHi = open(tipHi, 1);
    const openLo = open(tipLo, -1);
    if (!openHi && !openLo) continue; // a closed-off space, not a hole
    const mid = (holeLo + holeHi) / 2;
    const wideAtHi = extras.some((b) => (b.lo + b.hi) / 2 > mid);
    const wideAtLo = extras.some((b) => (b.lo + b.hi) / 2 < mid);
    const fromHi = wideAtHi || (!wideAtLo && openHi);
    const into: Vec3 = fromHi ? [-axis[0], -axis[1], -axis[2]] : axis;
    const cbores = extras.filter((b) => b.kind === "cyl").sort((a, b) => b.rLo - a.rLo);
    const cone = extras.find((b) => b.kind === "cone");
    const hole: FoundHole = {
      entry: at(fromHi ? hi : lo),
      into,
      diameter: 2 * r,
      through: openHi && openLo,
      depth: hi - lo,
    };
    if (cbores.length) hole.cbore = { diameter: 2 * cbores[0].rLo, depth: cbores[0].hi - cbores[0].lo };
    if (cone) {
      const rMax = Math.max(cone.rLo, cone.rHi);
      const rMin = Math.min(cone.rLo, cone.rHi);
      hole.csk = { diameter: 2 * rMax, angle: (2 * Math.atan2(rMax - rMin, cone.hi - cone.lo) * 180) / Math.PI };
    }
    out.push(hole);
  }
  return out;
}

/**
 * Like replicad's makeProjectedEdges: sharp edges and outlines, and — with
 * `keepSmooth` — the tangent edges (where faces meet smoothly, e.g. along the
 * sides of a fillet) apart in `smooth` (hidden ones with the hidden lines).
 */
function projectedEdgesWithoutTangents(shape: Shape3D, camera: ProjectionCamera, withHidden: boolean, keepSmooth = false): { visible: Edge[]; hidden: Edge[]; smooth: Edge[] } {
  const oc = getOC();
  const algo = new oc.HLRBRep_Algo();
  const projector = new oc.HLRAlgo_Projector(camera.wrapped);
  // Mark which edges are smooth (faces meeting at under ~0.1°), so the hidden-line pass can tell them apart.
  oc.BRepLib.EncodeRegularity(shape.wrapped, 2e-3);
  const toShape = (() => {
    algo.Add(shape.wrapped, 0);
    algo.Projector(projector);
    algo.Update();
    algo.Hide();
    return new oc.HLRBRep_HLRToShape(algo);
  })();
  const edges = (c: { IsNull(): boolean }) => (c.IsNull() ? [] : (cast(c as never) as unknown as { edges: Edge[] }).edges);
  try {
    const visible = [...edges(toShape.VCompound()), ...edges(toShape.OutLineVCompound())];
    const hidden = withHidden ? [...edges(toShape.HCompound()), ...edges(toShape.OutLineHCompound())] : [];
    // Tangent edges shown: the smooth ones kept apart, so dimensions can tell they aren't corners.
    const smooth = keepSmooth ? edges(toShape.Rg1LineVCompound()) : [];
    if (keepSmooth && withHidden) hidden.push(...edges(toShape.Rg1LineHCompound()));
    for (const e of [...visible, ...hidden, ...smooth]) oc.BRepLib.BuildCurves3d(e.wrapped as never);
    return { visible, hidden, smooth };
  } finally {
    toShape.delete();
    projector.delete();
    algo.delete();
  }
}

/**
 * One drawing view: the shape seen along `toward`, with the lines hidden
 * behind it (when asked), its circles for dimensions, and the centre lines of
 * round faces seen from the side (`axes`, in 3D).
 */
function projectView(shape: Shape3D, kind: string, toward: Vec3, right: Vec3, withHidden: boolean, axes: [Vec3, Vec3][], tangent = true): ViewProjection {
  const up = cross3(toward, right);
  const flat = (p: Vec3): [number, number] => [dot3(p, right), dot3(p, up)];
  const camera = new ProjectionCamera([0, 0, 0], toward, right);
  try {
    const { visible, hidden, smooth } = projectedEdgesWithoutTangents(shape, camera, withHidden, tangent);
    const out: ViewProjection = { kind, visible: [], hidden: [], circles: [], points: [], bounds: null };
    let lo = [Infinity, Infinity];
    let hi = [-Infinity, -Infinity];
    const addEdge = (e: Edge, isHidden: boolean) => {
      const type = e.geomType;
      let length = 0;
      try {
        length = measureLength(e);
      } catch {
        length = 0;
      }
      const steps = type === "LINE" ? 1 : Math.max(12, Math.min(240, Math.ceil(length / 0.4)));
      const line: number[] = [];
      for (let i = 0; i <= steps; i++) {
        const [x, y] = take(e.pointAt(i / steps));
        line.push(x, y);
        if (!isHidden) {
          lo = [Math.min(lo[0], x), Math.min(lo[1], y)];
          hi = [Math.max(hi[0], x), Math.max(hi[1], y)];
        }
      }
      (isHidden ? out.hidden : out.visible).push(line);
      const n = line.length;
      out.points.push(line[0], line[1], line[n - 2], line[n - 1]);
      if (type === "CIRCLE" && steps >= 3) {
        const a: Vec3 = [line[0], line[1], 0];
        const b: Vec3 = [line[2 * Math.floor(steps / 3)], line[2 * Math.floor(steps / 3) + 1], 0];
        const c: Vec3 = [line[2 * Math.floor((2 * steps) / 3)], line[2 * Math.floor((2 * steps) / 3) + 1], 0];
        const circle = circleThrough3D(a, b, c);
        if (circle) {
          const full = Math.hypot(line[0] - line[n - 2], line[1] - line[n - 1]) < 1e-6;
          out.circles.push({ cx: circle.centre[0], cy: circle.centre[1], r: circle.radius, hidden: isHidden, full });
        }
      }
    };
    visible.forEach((e) => {
      addEdge(e, false);
      e.delete();
    });
    smooth.forEach((e) => {
      addEdge(e, false);
      // Drawn like any other line; listed again so dimensions don't take its ends for corners.
      (out.tangent ??= []).push(out.visible[out.visible.length - 1].slice());
      e.delete();
    });
    hidden.forEach((e) => {
      addEdge(e, true);
      e.delete();
    });
    if (lo[0] <= hi[0]) out.bounds = [lo[0], lo[1], hi[0], hi[1]];
    // Hidden lines straight behind visible ones only clutter the drawing.
    out.hidden = dropCoveredHidden(out.visible, out.hidden);
    const sideOn = axes.filter(([a, b]) => {
      const d: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const l = Math.hypot(d[0], d[1], d[2]);
      return l > 1e-9 && Math.abs(dot3(d, toward) / l) < 1e-3;
    });
    if (sideOn.length) out.axes = sideOn.map(([a, b]) => [...flat(a), ...flat(b)]);
    return out;
  } finally {
    camera.delete();
  }
}

/**
 * A huge box filling everything on the `normal` side of the plane through
 * `origin` (around the shape) — cut with it to keep the other side.
 */
function halfSpace(shape: Shape3D, origin: Vec3, normal: Vec3): Shape3D {
  const [lo, hi] = boundsOf(shape);
  const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  const nl = Math.hypot(...normal) || 1;
  const n: Vec3 = [normal[0] / nl, normal[1] / nl, normal[2] / nl];
  const off = dot3([mid[0] - origin[0], mid[1] - origin[1], mid[2] - origin[2]], n);
  const o: Vec3 = [mid[0] - n[0] * off, mid[1] - n[1] * off, mid[2] - n[2] * off];
  const L = 2 * diag + 10;
  let box: Shape3D = makeBox([-L, -L, 0], [L, L, 2 * L]);
  const axis = cross3([0, 0, 1], n);
  const s = Math.hypot(axis[0], axis[1], axis[2]);
  const angle = (Math.atan2(s, n[2]) * 180) / Math.PI;
  if (s > 1e-9) box = box.rotate(angle, [0, 0, 0], [axis[0] / s, axis[1] / s, axis[2] / s]);
  else if (n[2] < 0) box = box.rotate(180, [0, 0, 0], [1, 0, 0]);
  return box.translate(o);
}

/**
 * Cut a shape for a section view: everything on the `normal` side of the cut
 * (towards the viewer) is taken away. Returns the rest, and the faces made by
 * the cut as flat triangles in the view.
 */
function sectionCut(shape: Shape3D, origin: Vec3, normal: Vec3, flat: (p: Vec3) => [number, number]): { shape: Shape3D; faces: number[] } | null {
  const [lo, hi] = boundsOf(shape);
  const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
  const diag = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  // The cut's point nearest the middle of the shape, so the cutting box is centred on it.
  const off = dot3([mid[0] - origin[0], mid[1] - origin[1], mid[2] - origin[2]], normal);
  const o: Vec3 = [mid[0] - normal[0] * off, mid[1] - normal[1] * off, mid[2] - normal[2] * off];
  const L = 2 * diag + 10;
  // A big box above z = 0, turned so its bottom lies on the cut, facing along `normal`.
  let box: Shape3D = makeBox([-L, -L, 0], [L, L, 2 * L]);
  const axis = cross3([0, 0, 1], normal);
  const s = Math.hypot(axis[0], axis[1], axis[2]);
  const angle = (Math.atan2(s, normal[2]) * 180) / Math.PI;
  if (s > 1e-9) box = box.rotate(angle, [0, 0, 0], [axis[0] / s, axis[1] / s, axis[2] / s]);
  else if (normal[2] < 0) box = box.rotate(180, [0, 0, 0], [1, 0, 0]);
  box = box.translate(o);
  let cut: Shape3D;
  try {
    cut = shape.cut(box) as Shape3D;
  } finally {
    box.delete();
  }
  // What's left: solids, or (for a surface, which has no inside) faces.
  const solids = solidsOf(cut);
  const pieces = solids.length ? solids : facesOf(cut);
  pieces.forEach((x) => x.delete());
  if (pieces.length === 0) {
    cut.delete();
    return null;
  }
  // The cut faces: flat on the cut.
  const faces: number[] = [];
  const m = cut.mesh(MESH_TOLERANCES.display);
  const tol = 1e-4 * Math.max(1, diag);
  const v = m.vertices;
  for (let i = 0; i + 2 < m.triangles.length; i += 3) {
    const ids = [m.triangles[i], m.triangles[i + 1], m.triangles[i + 2]];
    if (!ids.every((k) => Math.abs(dot3([v[3 * k] - o[0], v[3 * k + 1] - o[1], v[3 * k + 2] - o[2]], normal)) < tol)) continue;
    for (const k of ids) faces.push(...flat([v[3 * k], v[3 * k + 1], v[3 * k + 2]]));
  }
  return { shape: cut, faces };
}

/**
 * Face blend's trim: each surface cut back where the blend touches it, then everything sewn into one surface. Returns
 * it, or why not (in a few words) when the result isn't sound, isn't one piece, or a surface kept almost none of itself.
 */
function trimAndJoin(pieces: BlendPiece[], surfaces: BuiltPart[], partOfA: string[], partOfB: string[], radius: number): Shape3D | string {
  const sheets = new Map<string, Shape3D>(surfaces.map((p) => [p.id, p.shape.clone() as Shape3D]));
  const before = new Map(surfaces.map((p) => [p.id, measureArea(p.shape)]));
  const freeAll = () => sheets.forEach((x) => x.delete());
  for (const piece of pieces) {
    for (const [partId, touch] of [
      [partOfA[piece.a], piece.touchA],
      [partOfB[piece.b], piece.touchB],
    ] as const) {
      const sheet = sheets.get(partId);
      if (!sheet) continue;
      // The face as it is now in the (perhaps already cut) surface: the one where the blend touches, at its middle.
      const mid = touch[Math.floor(touch.length / 2)].p;
      const now = facesOf(sheet);
      let best: Face | null = null;
      let bestD = Infinity;
      for (const f of now) {
        const q = nearestOnFace(f, mid);
        const d = q ? Math.hypot(q[0] - mid[0], q[1] - mid[1], q[2] - mid[2]) : Infinity;
        if (d < bestD) {
          bestD = d;
          best = f;
        }
      }
      now.forEach((f) => f !== best && f.delete());
      const left = best ? trimUnder(sheet, best, touch, radius, piece.closed) : null;
      best?.delete();
      if (!left) {
        freeAll();
        return "the blend doesn't run from edge to edge across a face it touches";
      }
      sheet.delete();
      sheets.set(partId, sewnLoosely(left as unknown as Shape3D[]));
      left.forEach((f) => f.delete());
    }
  }
  for (const [id, sheet] of sheets) {
    const was = before.get(id) ?? 0;
    const now = measureArea(sheet);
    if (!(now > 0.05 * was) || now > was * (1 + 1e-6)) {
      freeAll();
      return "a surface would have been left with almost nothing";
    }
  }
  const joined = sewnLoosely([...sheets.values(), ...pieces.map((p) => p.shape)]);
  freeAll();
  const shells = shellsOf(joined);
  const one = shells.length === 1;
  shells.forEach((x) => x.delete());
  if (!one || !isValidSolid(joined, true)) {
    joined.delete();
    return one ? "the result wasn't sound" : "the pieces didn't join into one surface";
  }
  return joined;
}

/** Which way a face faces, in plain words ("facing up", "facing +X", "curved"). */
function facingWords(n: Vec3, kind: string): string {
  if (kind !== "PLANE") return "that's curved";
  const words: [Vec3, string][] = [
    [[0, 0, 1], "facing up"],
    [[0, 0, -1], "facing down"],
    [[1, 0, 0], "facing +X"],
    [[-1, 0, 0], "facing −X"],
    [[0, 1, 0], "facing +Y"],
    [[0, -1, 0], "facing −Y"],
  ];
  const best = words.map(([d, w]) => ({ w, dot: d[0] * n[0] + d[1] * n[1] + d[2] * n[2] })).sort((a, b) => b.dot - a.dot)[0];
  return best.dot > 0.9 ? best.w : "that's slanted";
}

/**
 * Find the picked edges (and the edges of picked faces) on a part as it is
 * now. Throws a friendly error if some can't be found.
 */
/**
 * A variable fillet's points with their radii worked out, each with its pick (null when it's an ordinary fillet or
 * has no points on picked edges); a plain message when a radius can't be used.
 */
function radiusPointsOf(feature: Feature): { pick: TopoPick; at: number; radius: number }[] | string | null {
  const vf = feature.variableFillet;
  if (!vf?.points.length) return null;
  const out: { pick: TopoPick; at: number; radius: number }[] = [];
  for (const [i, p] of vf.points.entries()) {
    const pick = radiusPointPick(feature.picks, p);
    if (!pick) continue;
    const r = evaluate(p.radius);
    if (!r.ok) return `Radius point ${i + 1}: ${r.error}`;
    if (!(r.value > 0)) return `Radius point ${i + 1}: the radius must be more than 0.`;
    out.push({ pick, at: p.at, radius: r.value });
  }
  return out.length ? out : null;
}

/** The found edges of one part with their radius points (edge picks are first in `chosen`, in pick order). */
function variableEdges(points: { pick: TopoPick; at: number; radius: number }[], partPicks: TopoPick[], chosen: Edge[]): { edge: Edge; points: EdgeRadiusPoint[] }[] | null {
  const edgePicks = partPicks.filter((p) => p.ref.kind === "edge");
  const mine = points.filter((p) => edgePicks.includes(p.pick));
  if (!mine.length) return null;
  return chosen.map((edge, k) => {
    const pick = k < edgePicks.length ? edgePicks[k] : null;
    const ref = pick?.ref.kind === "edge" ? pick.ref : null;
    return { edge, points: ref ? mine.filter((p) => p.pick === pick).map((p) => ({ at: p.at, radius: p.radius, a: ref.a, b: ref.b })) : [] };
  });
}

function findPickedEdges(shape: Shape3D, picks: TopoPick[]): Edge[] {
  const edges = edgesOf(shape);
  const faces = facesOf(shape);
  const bounds = boundsOf(shape);
  const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
  const edgePicks = picks.filter((p) => p.ref.kind === "edge").map((p) => p.ref);
  const facePicks = picks.filter((p) => p.ref.kind === "face").map((p) => p.ref);
  const edgeMatch = matchRefs(edgePicks, edges.map((e) => edgeRefOf(e, bounds)), size);
  const faceMatch = matchRefs(facePicks, faces.map((f) => faceRefOf(f, bounds)), size);
  const missing = [...edgeMatch, ...faceMatch].filter((m) => m === null).length;
  if (missing > 0) {
    edges.forEach((e) => e.delete());
    faces.forEach((f) => f.delete());
    throw new Error(
      `${missing} of the picked edges or faces can't be found any more (the part has changed too much). Edit this feature and pick them again.`,
    );
  }
  const chosen: Edge[] = edgeMatch.map((i) => edges[i!]);
  for (const i of faceMatch) {
    for (const e of edgesOf(faces[i!])) {
      if (chosen.some((c) => c.isSame(e))) e.delete();
      else chosen.push(e);
    }
  }
  edges.forEach((e) => !chosen.includes(e) && e.delete());
  faces.forEach((f) => f.delete());
  return chosen;
}

/** Find the picked faces on a part as it is now. Throws a friendly error if some can't be found. */
function findPickedFaces(shape: Shape3D, picks: TopoPick[]): Face[] {
  const faces = facesOf(shape);
  const bounds = boundsOf(shape);
  const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
  const match = matchRefs(
    picks.map((p) => p.ref),
    faces.map((f) => faceRefOf(f, bounds)),
    size,
  );
  const missing = match.filter((m) => m === null).length;
  const chosen = match.filter((m): m is number => m !== null).map((i) => faces[i]);
  faces.forEach((f) => !chosen.includes(f) && f.delete());
  if (missing > 0) {
    chosen.forEach((f) => f.delete());
    throw new Error(`${missing} of the picked faces can't be found any more (the part has changed too much). Edit this feature and pick them again.`);
  }
  return chosen;
}

/**
 * One picked face, found on the part as it is now. When several faces look
 * just the same (the inside and outside of a pipe share an axis and centre),
 * the one nearest where it was clicked is taken.
 */
function findPickedFace(shape: Shape3D, pick: TopoPick): Face {
  if (!pick.at) return findPickedFaces(shape, [pick])[0];
  const faces = facesOf(shape);
  const bounds = boundsOf(shape);
  const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
  const gaps = faces.map((f) => refDistance(pick.ref, faceRefOf(f, bounds), size));
  const best = Math.min(...gaps);
  const near = faces.filter((_, i) => gaps[i] <= best + 1e-6 && Number.isFinite(best) && best <= Math.max(1, 0.3 * size));
  if (near.length <= 1) {
    faces.forEach((f) => f.delete());
    return findPickedFaces(shape, [pick])[0];
  }
  const point = makeVertex(pick.at);
  const chosen = near.map((f) => ({ f, d: shapeDistance(point, f) })).sort((a, b) => a.d - b.d)[0].f;
  point.delete();
  faces.forEach((f) => f !== chosen && f.delete());
  return chosen;
}

/**
 * The round face clicked as an axis, found on the part as it is now. Round
 * faces sharing a centre (a bore in the middle of a disc) look the same to the
 * usual matching, so where it was clicked (`at`) tells them apart by size: the
 * face whose radius fits the click (measured from where the picked face's
 * centre was) is taken, then the nearest. So a bore keeps being the axis after
 * it's moved off the middle. Null when there's no round face to go on.
 */
function pickedCylinder(shape: Shape3D, pick: TopoPick): Cylinder | null {
  const at = pick.at;
  if (!at || pick.ref.kind !== "face") return null;
  const want = pick.ref;
  const faces = facesOf(shape);
  const bounds = boundsOf(shape);
  const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
  let best: { c: Cylinder; score: number } | null = null;
  try {
    for (const f of faces) {
      if (f.geomType !== "CYLINDRE") continue;
      const d = refDistance(want, faceRefOf(f, bounds), size);
      if (!Number.isFinite(d) || d > Math.max(1, 0.3 * size)) continue;
      const c = cylinderOfFace(f);
      if (!c) continue;
      // How far the click is from this cylinder's axis, had the axis gone through where the picked face's centre was.
      const off: Vec3 = [at[0] - want.center[0], at[1] - want.center[1], at[2] - want.center[2]];
      const along = off[0] * c.axis[0] + off[1] * c.axis[1] + off[2] * c.axis[2];
      const r = Math.hypot(off[0] - along * c.axis[0], off[1] - along * c.axis[1], off[2] - along * c.axis[2]);
      const score = Math.abs(r - c.radius) + 0.25 * d;
      if (!best || score < best.score) best = { c, score };
    }
  } finally {
    faces.forEach((f) => f.delete());
  }
  return best?.c ?? null;
}

/**
 * A chamfer that isn't the same both ways: `first` mm along one face and
 * `second` mm along the other ("twoDistances"), or `first` mm along one face at
 * `second` degrees ("distanceAngle"). The first distance runs along the face
 * that was picked, or — for a picked edge — the face beside it that faces most
 * upwards (then most towards +Y, then +X); `flip` swaps to the other face.
 */
function lopsidedChamfer(shape: Shape3D, picks: TopoPick[], kind: "twoDistances" | "distanceAngle", first: number, second: number, flip: boolean): Shape3D {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const oc = getOC() as any;
  const faces = facesOf(shape);
  const pickedFaces = picks.some((p) => p.ref.kind === "face") ? findPickedFaces(shape, picks.filter((p) => p.ref.kind === "face")) : [];
  const pickedEdges = picks.some((p) => p.ref.kind === "edge") ? findPickedEdges(shape, picks.filter((p) => p.ref.kind === "edge")) : [];
  const items: { edge: Edge; face: Face }[] = [];
  const extra: Edge[] = [];
  const beside = (e: Edge) =>
    faces.filter((f) => {
      const es = edgesOf(f);
      const hit = es.some((x) => x.isSame(e));
      es.forEach((x) => x.delete());
      return hit;
    });
  const upness = (f: Face): Vec3 => {
    try {
      const n = take(f.normalAt(take(f.center)));
      return [n[2], n[1], n[0]];
    } catch {
      return [0, 0, 0];
    }
  };
  const add = (edge: Edge, preferred: Face | null) => {
    if (items.some((i) => i.edge.isSame(edge))) return;
    const two = beside(edge);
    // A seam, or a free edge: nothing to bevel between.
    if (two.length !== 2) return;
    let face: Face;
    if (preferred) face = two.find((f) => (flip ? !f.isSame(preferred) : f.isSame(preferred))) ?? two[0];
    else {
      const [a, b] = two.map(upness);
      const aFirst = a[0] - b[0] > 1e-6 || (Math.abs(a[0] - b[0]) <= 1e-6 && (a[1] - b[1] > 1e-6 || (Math.abs(a[1] - b[1]) <= 1e-6 && a[2] >= b[2])));
      face = aFirst !== flip ? two[0] : two[1];
    }
    items.push({ edge, face });
  };
  const builder = new oc.BRepFilletAPI_MakeChamfer(shape.wrapped);
  try {
    for (const f of pickedFaces) {
      for (const e of edgesOf(f)) {
        extra.push(e);
        add(e, f);
      }
    }
    for (const e of pickedEdges) add(e, null);
    if (!items.length) throw new Error("There are no edges here to bevel (a ball's face has none). Click edges, or faces with edges round them.");
    for (const { edge, face } of items) {
      if (kind === "twoDistances") builder.Add(first, second, edge.wrapped, face.wrapped);
      else builder.AddDA(first, (second * Math.PI) / 180, edge.wrapped, face.wrapped);
    }
    return cast(builder.Shape()) as Shape3D;
  } finally {
    builder.delete();
    [...faces, ...pickedFaces, ...pickedEdges, ...extra].forEach((x) => {
      try {
        x.delete();
      } catch {
        // already freed
      }
    });
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

/** True when `after` has less volume than `before` and fits inside its bounding box. */
function shrankWithin(before: Shape3D, after: Shape3D): boolean {
  try {
    const v0 = measureVolume(before);
    const v1 = measureVolume(after);
    if (!(v1 > 1e-6 && v1 < v0 - 1e-6)) return false;
    const [a0, a1] = boundsOf(before);
    const [b0, b1] = boundsOf(after);
    const tol = 1e-3 + 1e-6 * Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]);
    return [0, 1, 2].every((i) => b0[i] >= a0[i] - tol && b1[i] <= a1[i] + tol);
  } catch {
    return false;
  }
}

/**
 * Shell with the walls outside: the faces are pushed out by `thickness`, with
 * sharp outside corners (like the part grown all round), the picked faces left
 * open, and the part itself becoming the space inside.
 */
function outwardShell(shape: Shape3D, open: Face[], thickness: number): Shape3D {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  const oc = getOC() as any;
  const list = new oc.NCollection_List_TopoDS_Shape();
  const builder = new oc.BRepOffsetAPI_MakeThickSolid();
  try {
    for (const f of open) list.Append(f.wrapped);
    builder.MakeThickSolidByJoin(shape.wrapped, list, thickness, 1e-3, oc.BRepOffset_Mode.BRepOffset_Skin, false, false, oc.GeomAbs_JoinType.GeomAbs_Intersection, false);
    return cast(builder.Shape()) as Shape3D;
  } finally {
    builder.delete();
    list.delete();
  }
  /* eslint-enable @typescript-eslint/no-explicit-any */
}

const OUTWARD_FAILED = "Couldn't build walls round the outside of this part. Try putting the walls inside instead (untick Walls outside).";
const OUTWARD_APART =
  "With those faces left open, the walls outside would come apart into separate pieces (where the open face meets the part's other faces). Leave a different face open, or put the walls inside instead (untick Walls outside). Where a gap or slot is narrower than twice the wall thickness, thinner walls may help.";
const OUTWARD_OPEN_FAILED = "Couldn't build walls round the outside with those faces left open. Try leaving different faces open, or put the walls inside instead (untick Walls outside). Where a gap or slot is narrower than twice the wall thickness, thinner walls may help.";
const OUTWARD_CURVED_OPEN = "Walls outside can only leave flat faces open, not curved ones. Leave a flat face open, or put the walls inside instead (untick Walls outside).";

/**
 * Walls outside, the slow sure way: sealed walls all round (the part grown by
 * `thickness`, minus the part); then, for each flat face left open, the walls
 * over that face (its rims, a wall's thickness to the side, and any wall past
 * the plane joined on to those) are cut off at its plane — but not the cover (and rims) over other faces in the same plane
 * that aren't open, nor the walls round any of the part that stands out past the plane (a
 * boss on an open top keeps its whole sleeve, down to the face). Curved open
 * faces aren't handled.
 */
function outwardByCutting(shape: Shape3D, open: Face[], thickness: number): Shape3D {
  const grown = offsetSolid(shape, thickness);
  let walls: Shape3D;
  try {
    walls = grown.cut(shape);
  } finally {
    grown.delete();
  }
  const reach = thickness * 1.01 + 0.01;
  const scrap: Shape3D[] = [];
  const keepAway = (cutter: Shape3D, what: Shape3D): Shape3D => {
    const next: Shape3D = cutter.cut(what);
    cutter.delete();
    return next;
  };
  const allFaces = facesOf(shape);
  try {
    for (const face of open) {
      if (face.geomType !== "PLANE") throw new Error("curved opening");
      const centre = take(face.center);
      const normal = take(face.normalAt(centre));
      const along = (f: Face, d: number) => {
        const v = new Vector([normal[0] * d, normal[1] * d, normal[2] * d]);
        try {
          return basicFaceExtrusion(f, v) as Shape3D;
        } finally {
          v.delete();
        }
      };
      // Over the face, widened by a wall's thickness all round (its rims), past its plane only.
      const over = along(face, reach);
      scrap.push(over);
      const widened = offsetSolid(over, reach);
      const beyond = halfSpace(walls, centre, normal);
      scrap.push(widened, beyond);
      let cutter = widened.intersect(beyond) as Shape3D;
      // And all of any piece of wall past the plane that runs on from there (the wrap round rounded edges).
      const wallsPast = walls.intersect(beyond) as Shape3D;
      scrap.push(wallsPast);
      for (const piece of solidsOf(wallsPast)) {
        try {
          const shared = piece.intersect(widened) as Shape3D;
          let touches = false;
          try {
            touches = measureVolume(shared) > 1e-9;
          } catch {
            touches = false;
          } finally {
            shared.delete();
          }
          if (touches) {
            const next: Shape3D = cutter.fuse(piece);
            cutter.delete();
            cutter = next;
          }
        } finally {
          piece.delete();
        }
      }
      // Other faces in the same plane, facing the same way, that aren't open keep their cover.
      for (const other of allFaces) {
        if (other.geomType !== "PLANE" || open.some((o) => o.isSame(other))) continue;
        const c = take(other.center);
        const n = take(other.normalAt(c));
        if (dot3(n, normal) < 1 - 1e-9 || Math.abs(dot3([c[0] - centre[0], c[1] - centre[1], c[2] - centre[2]], normal)) > 1e-6) continue;
        // Its cover and rims: swept and widened just as the open face's are.
        const swept = along(other, reach);
        let cover: Shape3D;
        try {
          cover = offsetSolid(swept, reach);
        } finally {
          swept.delete();
        }
        try {
          cutter = keepAway(cutter, cover);
        } finally {
          cover.delete();
        }
      }
      // The part past the plane (each separate piece of it), with its own walls round it: those stay.
      const past = shape.intersect(beyond) as Shape3D;
      scrap.push(past);
      for (const piece of solidsOf(past)) {
        try {
          if (measureVolume(piece) <= 1e-6) continue;
          const keep = offsetSolid(piece, thickness);
          try {
            cutter = keepAway(cutter, keep);
          } finally {
            keep.delete();
          }
        } finally {
          piece.delete();
        }
      }
      try {
        const next: Shape3D = walls.cut(cutter);
        walls.delete();
        walls = next;
      } finally {
        cutter.delete();
      }
    }
    return walls;
  } catch (e) {
    walls.delete();
    throw e;
  } finally {
    [...scrap, ...allFaces].forEach((x) => {
      try {
        x.delete();
      } catch {
        // already freed
      }
    });
  }
}

/**
 * True when `after` (walls built round `before`) has some volume, and sticks out
 * past `before` by no more than `by` (plus a little) on any side.
 */
function grewWithin(before: Shape3D, after: Shape3D, by: number): boolean {
  try {
    if (!(measureVolume(after) > 1e-6)) return false;
    const [a0, a1] = boundsOf(before);
    const [b0, b1] = boundsOf(after);
    const tol = 1e-3 + 1e-6 * Math.hypot(a1[0] - a0[0], a1[1] - a0[1], a1[2] - a0[2]) + by * 1e-3;
    return [0, 1, 2].every((i) => b0[i] >= a0[i] - by - tol && b1[i] <= a1[i] + by + tol);
  } catch {
    return false;
  }
}

/** True when the shape is at least one solid and passes OpenCascade's own check. */
/** The surfaces (skins) in an imported file, as one shape, or null when it has none. */
function importedSurface(file: ImportedFile, simplify?: SimplifyLevel, scale = 1): Shape3D | null {
  const shapes = importSolids(file, simplify, scale);
  let skin: Shape3D | null = null;
  for (const s of shapes) {
    if (isImportedSurface(s) && !skin) skin = s;
    else s.delete();
  }
  return skin;
}

function isValidSolid(shape: Shape3D, surface = false): boolean {
  try {
    const pieces = surface ? facesOf(shape) : solidsOf(shape);
    const count = pieces.length;
    pieces.forEach((x) => x.delete());
    if (count === 0) return false;
    const analyzer = new (getOC().BRepCheck_Analyzer)(shape.wrapped, true, false, false);
    const ok = analyzer.IsValid();
    analyzer.delete();
    return ok;
  } catch {
    return false;
  }
}

/** Sketches seen so far in the rebuild, by feature id. */
type SketchMap = Map<string, Feature>;

/**
 * Wrap (Onshape's, a wrap with `wrap` set): the round face it goes onto and the shapes laid out round it — the
 * sketch's areas (all its closed shapes when none are picked) or the picked flat faces. Throws plain errors.
 */
function wrapSetUp(feature: Feature, v: Record<string, number>, sketches: SketchMap, parts: BuiltPart[]): { placement: WrapPlacement; regions: WrapRegion[]; partId: string } {
  const pick = feature.picks?.find((p) => p.ref.kind === "face");
  if (!pick) throw new Error("Click the round face to wrap the shapes onto.");
  const part = parts.find((p) => p.id === pick.partId);
  if (!part) throw new Error("The part it was wrapped round no longer exists. Click a round face.");
  const face = findPickedFace(part.shape, pick);
  let round: ReturnType<typeof exactCylinder>;
  let conical: { cone: WrapCone; convex: boolean } | null = null;
  let middle: Vec3;
  try {
    round = exactCylinder(face);
    if (!round) conical = exactCone(face);
    middle = take(face.center);
  } finally {
    face.delete();
  }
  if (!round && !conical) throw new Error("Wrap goes onto a round face: a cylinder or a cone. Click the side of a rod, boss, cone or hole — other curved faces can't be wrapped onto.");
  const cyl = round ? round.cyl : { origin: conical!.cone.apex, axis: conical!.cone.axis, radius: 0 };
  const convex = round ? round.convex : conical!.convex;
  // Where to start when the shapes' origin lies on the axis: the face's middle, or (a whole cylinder) the front.
  const rel = sub3(middle, cyl.origin);
  const off = sub3(rel, scale3(cyl.axis, rel[0] * cyl.axis[0] + rel[1] * cyl.axis[1] + rel[2] * cyl.axis[2]));
  const fallback: Vec3 = round ? (Math.hypot(...off) > 0.05 * cyl.radius ? off : [0, -1, 0]) : Math.hypot(...off) > 0.05 * Math.hypot(...rel) * Math.sin(conical!.cone.angle) ? off : [0, -1, 0];
  const offsets = { x: v.x ?? 0, y: v.y ?? 0, angle: v.angle ?? 0, flip: !!feature.wrap?.flip };
  let frame: { origin: Vec3; u: Vec3; v: Vec3; n: Vec3 };
  let flat: { outer: Segment[]; holes: Segment[][] }[];
  if (feature.wrap?.faces?.length) {
    // Flat faces: each laid out in its own frame; the first face's frame places them all.
    flat = [];
    let first: FlatFrame | null = null;
    for (const fp of feature.wrap.faces) {
      const src = parts.find((p) => p.id === fp.partId);
      if (!src) throw new Error("A face it wraps was on a part that no longer exists. Edit the wrap and click the faces again.");
      const f = findPickedFace(src.shape, fp);
      try {
        const n = flatFaceNormal(f);
        if (!n) throw new Error("Only flat faces can be wrapped. Click flat faces (or use a sketch).");
        if (first && n[0] * first.n[0] + n[1] * first.n[1] + n[2] * first.n[2] < 1 - 1e-6)
          throw new Error("The flat faces to wrap must all face the same way (lie flat side by side, like the faces of one plate). Wrap faces that face other ways in a wrap of their own.");
        first ??= faceFrame(n, take(f.center));
        const loops = faceWires(f, first).filter((l) => l.length);
        if (!loops.length) continue;
        const areas = loops.map((l) => Math.abs(signedArea(l.flatMap(segmentPieces).flatMap((p) => loopPoints([p])))));
        const k = areas.indexOf(Math.max(...areas));
        flat.push({ outer: loops[k], holes: loops.filter((_, i) => i !== k) });
      } finally {
        f.delete();
      }
    }
    if (!first) throw new Error("Click the flat faces to wrap.");
    frame = first;
  } else {
    if (!feature.sketchRef) throw new Error("Choose a sketch (or flat faces) with the shapes to wrap.");
    const sketch = sketches.get(feature.sketchRef);
    if (!sketch?.sketch?.plane) throw new Error("Its sketch has been deleted, or comes after this in the list. Pick another sketch.");
    const { regions } = chosenRegions(sketch.sketch.data, feature.areas, "wrap");
    flat = regions.map((r) => ({ outer: r.outer.segments, holes: r.holes.map((h) => h.segments) }));
    frame = planeFrame(sketch.sketch.plane);
  }
  const placement = conical ? wrapConePlacement(frame, conical.cone, convex, middle, fallback, offsets) : wrapPlacement(frame, cyl, convex, fallback, offsets);
  const regions = wrapRegions(flat, placement.affine);
  const problem = placement.cone
    ? wrapConeProblem(regions, placement.cone, { depth: v.depth, makes: wrapMakes(feature), convex })
    : wrapProblem(regions, cyl.radius, { depth: v.depth, makes: wrapMakes(feature), convex });
  if (problem) throw new Error(problem);
  return { placement, regions, partId: part.id };
}

/** The furthest any part reaches from a sketch plane's origin. */
function reach(plane: Parameters<typeof planeFrame>[0], parts: BuiltPart[]): number {
  const o = planeFrame(plane).origin;
  let far = 1;
  for (const p of parts) {
    const [lo, hi] = boundsOf(p.shape);
    for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) far = Math.max(far, Math.hypot(x - o[0], y - o[1], z - o[2]));
  }
  return far;
}

/**
 * A revolve's areas from one of its other sketches, spun round the axis chosen
 * in its first sketch (that line must lie in this sketch's plane, as the
 * first sketch's own shapes do, or the shape would pass through itself).
 */
function revolveMore(feature: Feature, v: Record<string, number>, sketches: SketchMap, more: NonNullable<Feature["moreAreas"]>[number]): Shape3D {
  const opts = feature.revolve ?? { axis: "vertical", flip: false };
  const first = feature.sketchRef ? sketches.get(feature.sketchRef)?.sketch : undefined;
  const own = sketches.get(more.sketch);
  if (!first?.plane) throw new Error("the revolve's first sketch can't be used, so there's no axis to spin round.");
  if (!own?.sketch?.plane) throw new Error("it comes after this revolve in the list. Move it above, or click its areas to leave them out.");
  const world = revolveAxis(first.plane, first.data, opts.axis);
  if (!world) throw new Error("the line to spin around isn't in the first sketch any more. Pick another axis.");
  const local = axisInPlane(own.sketch.plane, world);
  if (!local) {
    throw new Error("the axis doesn't lie in its plane, so its shapes can't be spun round it. Use sketches drawn on a plane through the axis, or click its areas to leave them out.");
  }
  const twoWay = !!opts.second && !opts.symmetric;
  const ropts = { axis: opts.axis, angle: twoWay ? twoWayAngle(v.angle, v.angle2) : v.angle, flip: opts.flip, areas: more.areas };
  const { plane, data } = own.sketch;
  const shape = revolveSketch(plane, data, ropts, local);
  if (twoWay) return twoWayRevolve(shape, plane, data, ropts, v.angle2, world);
  return opts.symmetric ? centreRevolve(shape, plane, data, ropts, world) : shape;
}

/**
 * Thin: the wall's outlines (src/sketch/thin.ts) — round the picked areas, or along every curve of the sketch —
 * each built as the feature would build a sketch of them (same ends, depths, axis or path), joined. Other
 * sketches' areas don't apply; a draft is left out (a thin wall doesn't taper), with a note for each.
 */
function buildThin(feature: Feature, v: Record<string, number>, sketches: SketchMap, all: Feature[], parts: BuiltPart[], notes?: string[], paths?: PathLookup): Shape3D {
  const plain: Feature = { ...feature, thin: undefined, areas: undefined, moreAreas: undefined };
  const source = feature.sketchRef ? sketches.get(feature.sketchRef) : undefined;
  // No usable sketch: the usual message.
  if (!source?.sketch?.plane) return buildSolid(plain, v, sketches, all, parts, undefined, notes, paths);
  const say = (note: string) => {
    if (notes && !notes.includes(note)) notes.push(note);
  };
  if (feature.moreAreas?.length) say("A thin wall follows the curves of its own sketch only, so the areas of other sketches are left out.");
  let values = v;
  if (feature.type === "extrude" && Math.abs(v.draft ?? 0) > 1e-9) {
    say("A thin wall can't taper, so the draft is left out.");
    values = { ...v, draft: 0 };
  }
  const rev = feature.type === "revolve" ? feature.revolve?.axis ?? "vertical" : undefined;
  const axis = rev !== undefined ? axisInSketch(source.sketch.data, rev) ?? undefined : undefined;
  const pieces = thinSketches(
    source.sketch.data,
    { thickness: v.thickness, thickness2: v.thickness2 ?? 0, midPlane: feature.thin?.midPlane, flip: feature.thin?.flip },
    { keep: rev, axis, areas: feature.areas, verb: feature.type },
  );
  const inner: string[] = [];
  let shape: Shape3D | null = null;
  try {
    for (const data of pieces) {
      const map: SketchMap = new Map(sketches);
      map.set(source.id, { ...source, sketch: { plane: source.sketch.plane, data } });
      const piece = buildSolid(plain, values, map, all, parts, undefined, inner, paths);
      if (!shape) shape = piece;
      else {
        const next: Shape3D = shape.fuse(piece);
        shape.delete();
        piece.delete();
        shape = next;
      }
    }
  } catch (e) {
    shape?.delete();
    throw e;
  }
  inner.forEach(say);
  return shape!;
}

/**
 * An Extrude of parts' flat faces (Onshape's: a boss or pocket with no sketch): each face's outline and holes made into a
 * prism along the first face's outward normal — into the part for Remove/Intersect (`faceExtrudeDir`), `flip` the other way.
 * The faces are found again on the parts as they are now, as other face picks are. Ends as a sketch's extrude has them.
 */
function faceExtrudeSolid(feature: Feature, v: Record<string, number>, parts: BuiltPart[], picks: TopoPick[]): Shape3D {
  const opts = feature.extrude ?? { end: "blind" as const, flip: false };
  if (feature.surface) throw new Error("A surface extrude needs a sketch's lines. Untick Surface, or draw the outline in a sketch.");
  if (Math.abs(v.draft ?? 0) > 1e-9) throw new Error("A draft needs a sketch to extrude for now. Set the draft to 0, or draw the shape in a sketch on the face.");
  const faces: Face[] = [];
  const pieces: Shape3D[] = [];
  try {
    for (const pick of picks) {
      const part = parts.find((p) => p.id === pick.partId);
      if (!part) throw new Error("The part with a face to extrude no longer exists (or comes later in the list). Edit this extrude and click the face again.");
      faces.push(findPickedFace(part.shape, pick));
    }
    for (const f of faces) if (f.geomType !== "PLANE") throw new Error("Only flat faces can be extruded, and one picked is curved. Pick flat faces, or draw the shape in a sketch.");
    const origin = take(faces[0].center);
    const n0 = take(faces[0].normalAt(origin));
    const len0 = Math.hypot(...n0) || 1;
    const n: Vec3 = [n0[0] / len0, n0[1] / len0, n0[2] / len0];
    for (const f of faces.slice(1)) {
      const fn = take(f.normalAt());
      if (Math.abs(dot3(fn, n)) < 0.01) throw new Error("A face picked runs alongside the extrude's direction (square to the first face), so it would make nothing. Pick faces that face the same way.");
    }
    const dir = faceExtrudeDir(n, feature.operation, false);
    const flipDir = (flip: boolean): Vec3 => (flip ? [-dir[0], -dir[1], -dir[2]] : dir);
    /** Every face swept `d` along `along`, starting `start` along it (fused together). */
    const prism = (along: Vec3, d: number, start = 0): Shape3D => {
      let out: Shape3D | null = null;
      for (const f of faces) {
        const base = Math.abs(start) > 1e-12 ? (f.clone().translate([along[0] * start, along[1] * start, along[2] * start]) as Face) : f;
        const piece = basicFaceExtrusion(base, new Vector([along[0] * d, along[1] * d, along[2] * d])) as Shape3D;
        if (base !== f) base.delete();
        if (!out) out = piece;
        else {
          const next: Shape3D = out.fuse(piece);
          out.delete();
          piece.delete();
          out = next;
        }
      }
      return out!;
    };
    let far = 1;
    for (const p of parts) {
      const [lo, hi] = boundsOf(p.shape);
      for (const x of [lo[0], hi[0]]) for (const y of [lo[1], hi[1]]) for (const z of [lo[2], hi[2]]) far = Math.max(far, Math.hypot(x - origin[0], y - origin[1], z - origin[2]));
    }
    const offset = v.offset ?? 0;
    const toDistance = (d: number, what: string) => {
      const total = d + Math.sign(d) * offset;
      if (Math.abs(d) < 1e-6) throw new Error(`That ${what} is level with the face, so there's nothing to extrude. Pick another.`);
      if (Math.sign(total) !== Math.sign(d) || Math.abs(total) < 1e-6) throw new Error(`The offset takes the end back past the face. Make the offset smaller than ${fmt(Math.abs(d))} mm.`);
      return total > 0 ? prism(dir, total) : prism(flipDir(true), -total);
    };
    if (opts.end === "symmetric") {
      if (!(v.depth > 0)) throw new Error("Enter a depth to extrude by.");
      return prism(dir, v.depth, -v.depth / 2);
    }
    if (opts.end === "throughAll") {
      if (feature.operation !== "remove") throw new Error("Through all only works with Remove — it cuts right through the part.");
      return prism(dir, 4 * far + 4, -(2 * far + 2));
    }
    if (opts.end === "upToFace") {
      if (!opts.upTo || opts.upTo.ref.kind !== "face") throw new Error("Click the face to extrude up to.");
      const part = parts.find((p) => p.id === opts.upTo!.partId);
      if (!part) throw new Error("The part with the face to extrude up to has gone. Edit this extrude and pick another face.");
      const face = findPickedFace(part.shape, opts.upTo);
      try {
        const centre = take(face.center);
        if (face.geomType === "PLANE") {
          const fn = take(face.normalAt(centre));
          if (Math.abs(dot3(fn, n)) >= 0.999) return toDistance(dot3([centre[0] - origin[0], centre[1] - origin[1], centre[2] - origin[2]], dir), "face");
          if (Math.abs(dot3(fn, n)) < 1e-3) throw new Error("That face runs alongside the extrude (parallel to its direction), so the extrude would never reach it. Pick a face across its path.");
        }
        const ahead = dot3([centre[0] - origin[0], centre[1] - origin[1], centre[2] - origin[2]], dir);
        const way = flipDir(ahead < 0);
        const length = 2 * far + 2;
        const long = prism(way, length);
        try {
          return upToFaceSolid(long, origin, way, length, face, offset);
        } finally {
          long.delete();
        }
      } finally {
        face.delete();
      }
    }
    if (opts.end === "upToVertex") {
      let corner: Vec3 | string | null = null;
      if (opts.upToCorner) corner = findCorner(parts, opts.upToCorner);
      else if (opts.upTo?.ref.kind === "edge") {
        const part = parts.find((p) => p.id === opts.upTo!.partId);
        if (part) {
          const want = opts.upToEnd === "b" ? opts.upTo.ref.b : opts.upTo.ref.a;
          const [edge] = findPickedEdges(part.shape, [opts.upTo]);
          try {
            corner = [take(edge.startPoint), take(edge.endPoint)].sort((p, q) => Math.hypot(...p.map((x, k) => x - want[k])) - Math.hypot(...q.map((x, k) => x - want[k])))[0];
          } finally {
            edge.delete();
          }
        }
      }
      if (typeof corner === "string") throw new Error(corner);
      if (!corner) throw new Error("Click a corner: that is where the extrude stops.");
      return toDistance(dot3([corner[0] - origin[0], corner[1] - origin[1], corner[2] - origin[2]], dir), "corner");
    }
    if (opts.end === "upToNext" || opts.end === "upToPart") {
      let stops: BuiltPart[];
      let what: string;
      if (opts.end === "upToPart") {
        const part = opts.upTo ? parts.find((p) => p.id === opts.upTo!.partId) : undefined;
        if (!opts.upTo) throw new Error("Click the part to extrude up to.");
        if (!part) throw new Error("The part to extrude up to has gone. Edit this extrude and click another part.");
        stops = [part];
        what = part.name;
      } else {
        // Not the part the faces are on: the extrude starts on it.
        const own = new Set(picks.map((p) => p.partId));
        stops = parts.filter((p) => !p.surface && !own.has(p.id));
        what = "a part";
      }
      const keep = opts.end === "upToNext" && (feature.operation === "remove" || feature.operation === "intersect") ? "material" : "air";
      const way = flipDir(opts.flip);
      const length = 2 * far + 2;
      const long = prism(way, length);
      try {
        return upToPartsSolid(long, origin, way, length, stops.map((p) => p.shape), keep, what);
      } finally {
        long.delete();
      }
    }
    // Blind (one way, maybe the other way too).
    if (!(v.depth > 0)) throw new Error("Enter a depth to extrude by.");
    const main = prism(flipDir(opts.flip), v.depth);
    pieces.push(main);
    if (opts.second && v.depth2 > 0) {
      const back = prism(flipDir(!opts.flip), v.depth2);
      const both: Shape3D = main.fuse(back);
      back.delete();
      return both;
    }
    pieces.length = 0;
    return main;
  } finally {
    pieces.forEach((p) => p.delete());
    faces.forEach((f) => f.delete());
  }
}

/** `notes`: problems that don't stop it being built (shown on the feature). */
function buildSolid(feature: Feature, v: Record<string, number>, sketches: SketchMap, all: Feature[], parts: BuiltPart[], threaded?: ThreadedHoleCache, notes?: string[], paths?: PathLookup): Shape3D {
  // Thin (Onshape's): a wall along the sketch's curves — each run's outlines made into a sketch of their own and built as usual.
  if (feature.type === "sweep" && feature.thin && !feature.surface && feature.sweepControl?.face) throw new Error("A thin sweep needs a sketch as its profile (the wall follows the sketch's lines). Untick Thin, or choose a sketch.");
  if (feature.type === "extrude" && feature.thin && !feature.surface && feature.extrude?.faces?.length) throw new Error("A thin extrude needs a sketch (the wall follows its lines). Untick Thin, or draw the shape in a sketch on the face.");
  if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep") && feature.thin && !feature.surface) return buildThin(feature, v, sketches, all, parts, notes, paths);
  // An extrude, revolve or sweep using areas of other sketches too: each made from its own sketch with the same settings
  // (a revolve round the first sketch's axis, a sweep along the same path), then put together.
  if ((feature.type === "extrude" || feature.type === "revolve" || feature.type === "sweep") && feature.moreAreas?.length && !feature.surface && !feature.sweepControl?.face && !feature.extrude?.faces?.length) {
    const verb = feature.type;
    let shape = buildSolid({ ...feature, moreAreas: undefined }, v, sketches, all, parts, threaded, undefined, paths);
    const main = all.find((f) => f.id === feature.sketchRef)?.name ?? "its sketch";
    for (const more of feature.moreAreas) {
      const source = all.find((f) => f.id === more.sketch);
      const name = source?.name ?? "One of its other sketches";
      // A sketch deleted or suppressed since: build from the others, and say so (the rest of the model carries on).
      if (!source || source.suppressed) {
        notes?.push(
          `${name} ${source ? "is suppressed" : "has been deleted"}, so its areas are left out of this ${verb}. Edit it and click "use only ${main}" (or un-suppress ${source ? name : "the sketch"}).`,
        );
        continue;
      }
      let extra: Shape3D;
      try {
        if (more.sketch === feature.pathRef && feature.type === "sweep") throw new Error("it's the path, so it can't be swept along itself. Click its areas to leave them out.");
        extra =
          feature.type === "revolve"
            ? revolveMore(feature, v, sketches, more)
            : buildSolid({ ...feature, sketchRef: more.sketch, areas: more.areas, moreAreas: undefined }, v, sketches, all, parts, threaded, undefined, paths);
      } catch (e) {
        shape.delete();
        throw new Error(`${name}: ${describeError(e, `its areas couldn't be ${verb === "sweep" ? "swept" : `${verb}d`}.`)}`);
      }
      const next = shape.fuse(extra);
      shape.delete();
      extra.delete();
      shape = next;
    }
    return shape;
  }
  switch (feature.type) {
    case "extrude":
    case "revolve": {
      const verb = feature.type === "extrude" ? "extrude" : "revolve";
      // A part's flat faces instead of a sketch (Onshape's).
      if (feature.type === "extrude" && feature.extrude?.faces?.length) return faceExtrudeSolid(feature, v, parts, feature.extrude.faces);
      if (!feature.sketchRef) throw new Error(`Choose a sketch to ${verb}.`);
      const sketch = sketches.get(feature.sketchRef);
      if (!sketch?.sketch?.plane) {
        const exists = all.find((f) => f.id === feature.sketchRef);
        if (!exists) throw new Error("Its sketch has been deleted. Pick another sketch.");
        if (exists.suppressed) throw new Error(`${exists.name} is suppressed, so there's nothing to ${verb}.`);
        if (all.indexOf(exists) > all.indexOf(feature)) throw new Error(`${exists.name} comes after this ${verb} in the list.`);
        throw new Error(`${exists.name} couldn't be used.`);
      }
      if (feature.type === "revolve") {
        const opts = feature.revolve ?? { axis: "vertical", flip: false };
        // Two directions: both angles in one go, then turned back by the second.
        const twoWay = !!opts.second && !opts.symmetric;
        const ropts = { axis: opts.axis, angle: twoWay ? twoWayAngle(v.angle, v.angle2) : v.angle, flip: opts.flip, areas: feature.areas };
        const { plane, data } = sketch.sketch;
        const shape = feature.surface ? revolveSurface(plane, data, ropts) : revolveSketch(plane, data, ropts);
        if (twoWay) return twoWayRevolve(shape, plane, data, ropts, v.angle2);
        // Symmetric: half the angle each way from the sketch.
        return opts.symmetric ? centreRevolve(shape, plane, data, ropts) : shape;
      }
      const opts = feature.extrude ?? { end: "blind", flip: false };
      if (feature.surface) {
        if (opts.end !== "blind" && opts.end !== "symmetric") throw new Error("A surface can be extruded a set depth (or symmetric), not through all or up to a face.");
        return extrudeSurface(sketch.sketch.plane, sketch.sketch.data, { depth: v.depth, end: opts.end, flip: opts.flip });
      }
      if (opts.end === "throughAll") {
        if (feature.operation !== "remove") throw new Error("Through all only works with Remove — it cuts right through the part.");
        // Long enough to pass through every part, both ways from the sketch.
        const depth = 2 * reach(sketch.sketch.plane, parts) + 2;
        return extrudeSketch(sketch.sketch.plane, sketch.sketch.data, { depth, end: "symmetric", flip: false, areas: feature.areas });
      }
      const frame = planeFrame(sketch.sketch.plane);
      const n = frame.n;
      const offset = v.offset ?? 0;
      /** A one-way extrude ending `d` mm along the sketch's normal (minus: the other way), moved on by the offset. */
      const toDistance = (d: number, what: string) => {
        const total = d + Math.sign(d) * offset;
        if (Math.abs(d) < 1e-6) throw new Error(`That ${what} is level with the sketch, so there's nothing to extrude. Pick another.`);
        if (Math.sign(total) !== Math.sign(d) || Math.abs(total) < 1e-6) {
          throw new Error(`The offset takes the end back past the sketch. Make the offset smaller than ${fmt(Math.abs(d))} mm.`);
        }
        return extrudeSketch(sketch.sketch!.plane!, sketch.sketch!.data, { depth: Math.abs(total), end: "blind", flip: total < 0, draft: v.draft, areas: feature.areas });
      };
      /** A long one-way extrude, to be cut back to where it should stop. */
      const long = (flip: boolean) => {
        const length = 2 * reach(sketch.sketch!.plane!, parts) + 2;
        return { length, shape: extrudeSketch(sketch.sketch!.plane!, sketch.sketch!.data, { depth: length, end: "blind", flip, areas: feature.areas }) };
      };
      if (opts.end === "upToFace") {
        if (!opts.upTo || opts.upTo.ref.kind !== "face") throw new Error("Click the face to extrude up to.");
        const part = parts.find((p) => p.id === opts.upTo!.partId);
        if (!part) throw new Error("The part with the face to extrude up to has gone. Edit this extrude and pick another face.");
        const face = findPickedFace(part.shape, opts.upTo);
        try {
          const centre = take(face.center);
          if (face.geomType === "PLANE") {
            const normal = take(face.normalAt(centre));
            const d = (centre[0] - frame.origin[0]) * n[0] + (centre[1] - frame.origin[1]) * n[1] + (centre[2] - frame.origin[2]) * n[2];
            // Parallel to the sketch: a plain extrude of the right depth (draft allowed).
            if (Math.abs(dot3(normal, n)) >= 0.999) return toDistance(d, "face");
            if (Math.abs(dot3(normal, n)) < 1e-3) throw new Error("That face runs alongside the extrude (parallel to its direction), so the extrude would never reach it. Pick a face across its path.");
          }
          // Slanted or curved: extrude well past it, then cut back to the face.
          if (Math.abs(v.draft) > 1e-9) throw new Error("A draft only works up to a flat face parallel to the sketch. Set the draft to 0 for this face.");
          const ahead = dot3([centre[0] - frame.origin[0], centre[1] - frame.origin[1], centre[2] - frame.origin[2]], n);
          const flip = Math.abs(ahead) > 1e-6 ? ahead < 0 : opts.flip;
          const { length, shape } = long(flip);
          try {
            const dir: Vec3 = flip ? [-n[0], -n[1], -n[2]] : n;
            return upToFaceSolid(shape, frame.origin, dir, length, face, offset);
          } finally {
            shape.delete();
          }
        } finally {
          face.delete();
        }
      }
      if (opts.end === "upToVertex" && opts.upToCorner) {
        // A corner clicked as itself.
        const corner = findCorner(parts, opts.upToCorner);
        if (typeof corner === "string") throw new Error(corner);
        return toDistance(dot3([corner[0] - frame.origin[0], corner[1] - frame.origin[1], corner[2] - frame.origin[2]], n), "corner");
      }
      if (opts.end === "upToVertex") {
        if (!opts.upTo || opts.upTo.ref.kind !== "edge") throw new Error("Click near the end of an edge: that corner is where the extrude stops.");
        const part = parts.find((p) => p.id === opts.upTo!.partId);
        if (!part) throw new Error("The part with the corner to extrude up to has gone. Edit this extrude and pick another.");
        const ref = opts.upTo.ref;
        const want = opts.upToEnd === "b" ? ref.b : ref.a;
        const [edge] = findPickedEdges(part.shape, [opts.upTo]);
        let corner: Vec3;
        try {
          const ends = [take(edge.startPoint), take(edge.endPoint)];
          corner = ends.sort((p, q) => Math.hypot(...p.map((x, k) => x - want[k])) - Math.hypot(...q.map((x, k) => x - want[k])))[0];
        } finally {
          edge.delete();
        }
        return toDistance(dot3([corner[0] - frame.origin[0], corner[1] - frame.origin[1], corner[2] - frame.origin[2]], n), "corner");
      }
      if (opts.end === "upToNext" || opts.end === "upToPart") {
        let stops: BuiltPart[];
        let what: string;
        if (opts.end === "upToPart") {
          const part = opts.upTo ? parts.find((p) => p.id === opts.upTo!.partId) : undefined;
          if (!opts.upTo) throw new Error("Click the part to extrude up to.");
          if (!part) throw new Error("The part to extrude up to has gone. Edit this extrude and click another part.");
          stops = [part];
          what = part.name;
        } else {
          stops = parts.filter((p) => !p.surface);
          what = "a part";
        }
        // Up to next cuts through the wall it starts in; otherwise it fills the gap up to the part.
        const keep = opts.end === "upToNext" && (feature.operation === "remove" || feature.operation === "intersect") ? "material" : "air";
        const { length, shape } = long(opts.flip);
        try {
          const dir: Vec3 = opts.flip ? [-n[0], -n[1], -n[2]] : n;
          return upToPartsSolid(shape, frame.origin, dir, length, stops.map((p) => p.shape), keep, what);
        } finally {
          shape.delete();
        }
      }
      const second = opts.end === "blind" && opts.second ? v.depth2 : 0;
      return extrudeSketch(sketch.sketch.plane, sketch.sketch.data, { depth: v.depth, end: opts.end, flip: opts.flip, draft: v.draft, depth2: second, areas: feature.areas });
    }
    case "sweep": {
      const need = (id: string | undefined, what: string) => {
        if (!id) throw new Error(`Choose the ${what} sketch.`);
        const sk = sketches.get(id);
        if (!sk?.sketch?.plane) {
          const exists = all.find((f) => f.id === id);
          if (!exists) throw new Error(`Its ${what} sketch has been deleted. Pick another.`);
          // By id: buildThin and the extra sketches' areas pass copies of the feature.
          if (all.indexOf(exists) > all.findIndex((f) => f.id === feature.id)) throw new Error(`${exists.name} comes after this sweep in the list.`);
          throw new Error(`${exists.name} couldn't be used.`);
        }
        return sk.sketch;
      };
      // A part's face as the profile (a surface sweep always takes a sketch's outlines).
      const face = feature.surface ? undefined : feature.sweepControl?.face;
      if (!face && feature.sketchRef && feature.sketchRef === feature.pathRef) throw new Error("The profile and the path must be different sketches.");
      // Lock profile direction: the direction clicked, found as the model is now.
      const dirPick = feature.sweepControl?.lockOrientation ? undefined : feature.sweepControl?.lockDirection;
      let direction: Vec3 | undefined;
      if (dirPick) {
        direction = dirPick.axis ? (dirPick.axis === "x" ? [1, 0, 0] : dirPick.axis === "y" ? [0, 1, 0] : [0, 0, 1]) : paths?.direction?.(dirPick) ?? dirPick.dir;
        if (!direction) throw new Error("Click the direction to lock the profile to: a line, a straight edge, a flat face or a mate connector.");
      }
      const control = sweepSettings(feature, v, direction);
      // The profile: a sketch's closed shapes, or a flat face of a part.
      const profileOf = (): SweepProfile => {
        if (!face) {
          const prof = need(feature.sketchRef, "profile");
          return sketchProfile(prof.plane!, prof.data, feature.areas);
        }
        const part = parts.find((p) => p.id === face.partId);
        if (!part) throw new Error("The part with the profile face no longer exists (or comes later in the list). Edit the sweep and click the face again.");
        const found = findPickedFace(part.shape, face);
        try {
          return faceProfile(found);
        } finally {
          found.delete();
        }
      };
      // Lock profile faces: along the part's own edges, keeping the same angle to the faces clicked.
      const lockFaces = feature.surface ? undefined : feature.sweepControl?.lockFaces;
      if (lockFaces?.length) {
        if (!feature.pathEdges?.length) throw new Error(LOCK_FACES_PATH);
        if (control.scale !== undefined && Math.abs(control.scale - 1) > 1e-9) throw new Error("A scale can't be used with Lock profile faces yet. Set the scale to 1, or choose another Profile control.");
        const faces: Face[] = [];
        let spine: { wire: Wire } | null = null;
        let profile: SweepProfile | null = null;
        try {
          for (const pick of lockFaces) {
            const part = parts.find((p) => p.id === pick.partId);
            if (!part) throw new Error("The part with the faces the profile is locked to no longer exists (or comes later in the list). Edit the sweep and click the faces again.");
            faces.push(findPickedFace(part.shape, pick));
          }
          spine = paths?.(feature) ?? null;
          if (!spine) throw new Error(LOCK_FACES_PATH);
          profile = profileOf();
          return sweepLockedToFaces(profile, spine.wire, faces);
        } finally {
          faces.forEach((f) => f.delete());
          spine?.wire.delete();
          profile?.dispose?.();
        }
      }
      // Along a curve feature or picked part edges.
      const spine = paths?.(feature) ?? null;
      if (spine) {
        try {
          if (feature.surface) {
            const prof = need(feature.sketchRef, "profile");
            return sweepSurfaceAlongSpine(prof.plane!, prof.data, spine.wire, control, spine.frenet);
          }
          const profile = profileOf();
          try {
            return sweepProfileAlongSpine(profile, spine.wire, control, spine.frenet);
          } finally {
            profile.dispose?.();
          }
        } finally {
          spine.wire.delete();
        }
      }
      if (feature.surface) {
        const profile = need(feature.sketchRef, "profile");
        const path = need(feature.pathRef, "path");
        return sweepSurface(profile.plane!, profile.data, path.plane!, path.data, control);
      }
      const profile = profileOf();
      try {
        const path = need(feature.pathRef, "path");
        return sweepAlongSketch(profile, path.plane!, path.data, control);
      } finally {
        profile.dispose?.();
      }
    }
    case "wrap": {
      // Onshape's Wrap: the shapes rolled exactly onto the face (a skin for Surface; raised or engraved solids).
      if (feature.wrap) {
        const { placement, regions } = wrapSetUp(feature, v, sketches, parts);
        if (wrapMakes(feature) === "surface" || wrapMakes(feature) === "imprint") return wrappedSkin(placement, regions);
        return wrappedSolid(placement, regions, v.depth, feature.operation !== "remove");
      }
      // A sketch's closed shapes wrapped round a round face, raised (Add) or engraved (Remove).
      if (!feature.sketchRef) throw new Error("Choose a sketch with the shapes to wrap.");
      const sketch = sketches.get(feature.sketchRef);
      if (!sketch?.sketch) throw new Error("Its sketch has been deleted, or comes after this in the list. Pick another sketch.");
      const pick = feature.picks?.find((p) => p.ref.kind === "face");
      if (!pick) throw new Error("Click the round face to wrap the shapes round.");
      const part = parts.find((p) => p.id === pick.partId);
      if (!part) throw new Error("The part it was wrapped round no longer exists. Click a round face.");
      const { regions } = findRegions(sketch.sketch.data);
      if (!regions.length) throw new Error("The sketch has no closed shapes to wrap.");
      const shapes = regions.map((r) => ({ outer: r.outer.polygon, holes: r.holes.map((h) => h.polygon) }));
      const xs = shapes.flatMap((sh) => sh.outer.map((p) => p[0]));
      const ys = shapes.flatMap((sh) => sh.outer.map((p) => p[1]));
      const centre: [number, number] = [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
      const [face] = findPickedFaces(part.shape, [pick]);
      if (!face) throw new Error("The round face it was wrapped round can't be found any more. Click it again.");
      try {
        const cyl = cylinderOfFace(face);
        if (!cyl) throw new Error("Wrap goes round a round (cylinder) face. Click the side of a rod, boss or hole.");
        const start = wrapStart(cyl, take(face.center));
        const onSurface: Vec3 = [0, 1, 2].map((i) => cyl.origin[i] + cyl.axis[i] * start.height + start.radial[i] * cyl.radius) as Vec3;
        let convex = true;
        try {
          convex = dot3(take(face.normalAt(onSurface)), start.radial) > 0;
        } catch {
          // no normal there: assume the outside of a rod
        }
        return wrapShapes(cyl, start, convex, shapes, centre, { depth: v.depth, x: v.x, y: v.y, angle: v.angle, flip: feature.operation === "remove" }, "A shape is too wide to wrap — it would go more than once round the face. Make it smaller.");
      } finally {
        face.delete();
      }
    }
    case "text": {
      const t = feature.text;
      if (t?.face) {
        const part = parts.find((p) => p.id === t.face!.partId);
        if (!part) throw new Error("The part the text was on no longer exists. Click a face to put it on.");
        const [face] = findPickedFaces(part.shape, [t.face]);
        try {
          const cyl = cylinderOfFace(face);
          if (!cyl) throw new Error("Text can only wrap round a round (cylinder) face. Click a flat face, a round face or a plane.");
          const start = wrapStart(cyl, take(face.center));
          const onSurface: Vec3 = [0, 1, 2].map((i) => cyl.origin[i] + cyl.axis[i] * start.height + start.radial[i] * cyl.radius) as Vec3;
          let convex = true;
          try {
            convex = dot3(take(face.normalAt(onSurface)), start.radial) > 0;
          } catch {
            // no normal there: assume the outside of a rod
          }
          return wrappedTextSolid(cyl, start, convex, { value: t.value, bold: t.bold, flip: t.flip, size: v.size, depth: v.depth, x: v.x, y: v.y, angle: v.angle });
        } finally {
          face.delete();
        }
      }
      if (!t?.plane) throw new Error("Click a plane or a face to put the text on.");
      return textSolid(t.plane, { value: t.value, bold: t.bold, flip: t.flip, size: v.size, depth: v.depth, x: v.x, y: v.y, angle: v.angle });
    }
    case "loft": {
      if (feature.loft || (feature.thin && !feature.surface)) {
        // Onshape's further loft choices (faces, points, end conditions, a guide or path, thin…): src/kernel/loft.ts.
        const thin = feature.thin && !feature.surface ? { thickness: v.thickness ?? 2, thickness2: v.thickness2 ?? 0, midPlane: feature.thin.midPlane, flip: feature.thin.flip } : undefined;
        return buildLoft(feature, {
          sketch: (id) => {
            const sk = sketches.get(id);
            return sk?.sketch?.plane ? { plane: sk.sketch.plane, data: sk.sketch.data, name: sk.name } : null;
          },
          part: (id) => parts.find((p) => p.id === id)?.shape ?? null,
          allParts: () => parts.filter((p) => !p.surface).map((p) => p.shape),
          face: (shape, pick) => findPickedFace(shape, pick),
          edges: (shape, picks) => findPickedEdges(shape, picks),
          name: (id) => all.find((f) => f.id === id)?.name,
          // A curve feature (Helix, Fit spline…) as the guide or path, found as a Curve pattern's path is.
          curve: (id, what) => {
            const target = all.find((f) => f.id === id);
            if (target?.type !== "curve") throw new Error(`The loft's ${what} has been deleted. Edit the loft and choose another.`);
            if (all.indexOf(target) > all.indexOf(feature)) throw new Error(`${target.name} comes after this in the list. Move it above, or choose another ${what}.`);
            const c = loftCurves.get(all)?.(id);
            if (!c?.wires.length) throw new Error(target.suppressed ? `${target.name} is suppressed, so it can't be the ${what}.` : `${target.name} couldn't be made, so it can't be the ${what}.`);
            if (c.wires.length > 1) throw new Error(`${target.name} is in ${c.wires.length} separate pieces. The ${what} must be one run: join them with a Composite curve or a Bridging curve.`);
            return c.wires[0].clone() as Wire;
          },
        }, notes, thin);
      }
      const sections = (feature.sections ?? []).map((id) => {
        const sk = sketches.get(id);
        const f = all.find((x) => x.id === id);
        if (!sk?.sketch?.plane) throw new Error(f ? `${f.name} can't be used (it's suppressed, comes later in the list, or has no plane).` : "One of its sketches has been deleted. Edit the loft.");
        return { plane: sk.sketch.plane, data: sk.sketch.data, name: sk.name };
      });
      const flat = samePlaneProblem(sections.map((x) => ({ name: x.name, ...planeFrame(x.plane) })), false);
      if (flat) throw new Error(flat);
      if (feature.surface) return loftSurface(sections);
      return loftSketches(sections, { ruled: !!feature.loftRuled });
    }
    case "fill": {
      const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
      if (!picks.length) throw new Error("Click the edges round the opening to fill (on any parts).");
      const edges: Edge[] = [];
      try {
        const supports: (Face | null)[] = [];
        const allFaces: Face[] = [];
        for (const partId of new Set(picks.map((p) => p.partId))) {
          const part = parts.find((p) => p.id === partId);
          if (!part) throw new Error("A part the edges were on no longer exists. Edit this and pick the edges again.");
          const found = findPickedEdges(part.shape, picks.filter((p) => p.partId === partId));
          edges.push(...found);
          if (feature.continuity) {
            // The face beside each edge, to meet smoothly.
            const faces = facesOf(part.shape);
            allFaces.push(...faces);
            for (const edge of found) {
              supports.push(
                faces.find((f) => {
                  const mine = edgesOf(f);
                  const has = mine.some((e) => e.isSame(edge));
                  mine.forEach((e) => e.delete());
                  return has;
                }) ?? null,
              );
            }
          }
        }
        try {
          return fillEdges(edges, feature.continuity ? { supports } : undefined);
        } finally {
          allFaces.forEach((f) => f.delete());
        }
      } finally {
        edges.forEach((e) => e.delete());
      }
    }
    case "ruled": {
      const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
      if (!picks.length) throw new Error("Click the edges to sweep the strips from (on any parts).");
      const frame = planeFrame(feature.neutral ?? { kind: "default", name: "Top" });
      const sign = feature.flipSide ? -1 : 1;
      const edges: Edge[] = [];
      try {
        for (const partId of new Set(picks.map((p) => p.partId))) {
          const part = parts.find((p) => p.id === partId);
          if (!part) throw new Error("A part the edges were on no longer exists. Edit this and pick the edges again.");
          edges.push(...findPickedEdges(part.shape, picks.filter((p) => p.partId === partId)));
        }
        return ruledSurface(edges, [frame.n[0] * sign, frame.n[1] * sign, frame.n[2] * sign], v.distance, v.angle);
      } finally {
        edges.forEach((e) => e.delete());
      }
    }
    case "offsetSurface": {
      const pick = feature.picks?.find((p) => p.ref.kind === "face");
      if (!pick) throw new Error("Click a face of the surface to offset.");
      const part = parts.find((p) => p.id === pick.partId);
      if (!part) throw new Error("The surface no longer exists. Click a face of another.");
      if (!part.surface) throw new Error("Offset surface works on surfaces (skins). For a solid, use Move face or Shell.");
      if (Math.abs(v.distance) < 1e-9) throw new Error("Distance: enter how far to move the surface (minus for the other side).");
      return offsetSurface(part.shape, v.distance);
    }
    case "hole": {
      const h = feature.hole;
      if (!h?.sketchRef) throw new Error("Choose the sketch whose points mark where the holes go.");
      const sketch = sketches.get(h.sketchRef);
      if (!sketch?.sketch?.plane) {
        const exists = all.find((f) => f.id === h.sketchRef);
        if (!exists) throw new Error("Its sketch has been deleted. Pick another sketch.");
        if (exists.suppressed) throw new Error(`${exists.name} is suppressed, so there's nowhere to drill.`);
        if (all.indexOf(exists) > all.indexOf(feature)) throw new Error(`${exists.name} comes after this hole in the list.`);
        throw new Error(`${exists.name} couldn't be used.`);
      }
      const through = h.end === "throughAll";
      const span = 2 * reach(sketch.sketch.plane, parts) + 2;
      const back = through && h.bothWays ? span : 0;
      const size: HoleSize = {
        kind: h.kind,
        diameter: v.diameter,
        depth: v.depth,
        throughAll: through,
        throughLength: through ? span : 0,
        // Through all, both ways (if asked): also back the other way, so a sketch inside the part drills right through.
        ...(back ? { backLength: back } : {}),
        cboreDiameter: v.cboreDiameter,
        cboreDepth: v.cboreDepth,
        cskDiameter: v.cskDiameter,
        cskAngle: v.cskAngle,
      };
      const screw = h.fit === "tapped" ? SCREW_SIZES.find((x) => x.name === h.standard) : undefined;
      if (screw && h.end === "blind" && v.threadDepth > v.depth + 1e-9) {
        throw new Error(`The thread (${fmt(v.threadDepth)} mm) is deeper than the hole (${fmt(v.depth)} mm). Make the thread depth smaller, or the hole deeper.`);
      }
      const target = [...parts].reverse().find((p) => !p.surface);
      if (h.end === "upToNext" && !target) throw new Error("There's no part to drill into yet. Make a part first.");
      /**
       * The material along the drill: in the latest part — or, for a hole that drills every part it reaches
       * (`apart`), in the first part the drill meets at this point.
       */
      const solids = feature.apart ? parts.filter((p) => !p.surface) : target ? [target] : [];
      const materialAlong = (at: Vec3, dir: Vec3, radius: number, length: number): [number, number][] => {
        let best: [number, number][] = [];
        for (const p of solids) {
          const runs = materialRuns(p.shape, at, dir, radius, length);
          if (runs.length && (!best.length || runs[0][0] < best[0][0])) best = runs;
        }
        return best;
      };
      /** This hole's depth (up to next: through the first wall the drill meets, passing over any gap before it). */
      const drilled = (at: Vec3, dir: Vec3): HoleSize => {
        if (h.end !== "upToNext") return size;
        const runs = materialAlong(at, dir, v.diameter / 2, span);
        if (runs.length === 0) {
          throw new Error(`The hole at (${at.map(fmt).join(", ")}) doesn't meet the part going that way. Tick Flip direction, or move the point onto the part.`);
        }
        const [, exit] = runs[0];
        // Just past the far side so the drill breaks through cleanly, but not into anything beyond.
        const gap = runs[1] ? runs[1][0] - exit : Infinity;
        // (A modelled thread runs out past the far side: the drill goes a little further too, so they end cleanly together.)
        const past = h.modelThread && screw ? 2 * screw.pitch : HOLE_LEAD_IN;
        return { ...size, depth: exit + Math.min(past, gap / 2), flatBottom: true };
      };
      /**
       * Modelled thread (for 3D printing): from where the drill enters the part (below any counterbore), down the
       * thread depth (0: as far as the hole goes in the part), out past the far side where it comes out.
       */
      const withThread = (at: Vec3, dir: Vec3, hole: HoleSize): HoleSize => {
        if (!h.modelThread || !screw || !target) return hole;
        const pitch = screw.pitch;
        const end = h.end === "blind" ? v.depth : h.end === "upToNext" ? hole.depth : span;
        const start: Vec3 = [at[0] - dir[0] * back, at[1] - dir[1] * back, at[2] - dir[2] * back];
        // All the material along the drill (beyond the hole too, to see how much room there is past its far end).
        const all = materialAlong(start, dir, v.diameter / 2, span + back).map(([a, b]): [number, number] => [a - back, b - back]);
        const runs = all.filter(([a]) => a < end - 1e-6).map(([a, b]): [number, number] => [a, Math.min(b, end)]);
        if (runs.length === 0) return hole;
        // Below a counterbore or countersink (a plain hole can start anywhere, even behind the sketch when both ways).
        const first = hole.kind === "simple" ? runs[0][0] : Math.max(runs[0][0], straightStart(hole));
        let stop = v.threadDepth > 0 ? runs[0][0] + v.threadDepth : Infinity;
        if (h.end === "blind") stop = Math.min(stop, v.depth - pitch / 2);
        const reached = runs.filter(([a]) => a < stop);
        const last = Math.max(...reached.map(([, b]) => b));
        const comesOut = last < stop && last < end - 1e-6;
        let to = Math.min(stop, last);
        if (comesOut) {
          // Run out a pitch past the far side — but the groove (about 0.4 of a pitch either side of its line) mustn't
          // reach the next material. It stops after a whole number of turns from its start: ending part way round a
          // turn out in the open leaves a ragged end that cuts badly. With too little room it ends a pitch inside the wall.
          const next = all.find(([a]) => a > last + 1e-6)?.[0] ?? Infinity;
          const rawOut = Math.min(last + pitch, next - 0.5 * pitch);
          const runOut = first - pitch + Math.floor((rawOut - (first - pitch)) / pitch + 1e-9) * pitch;
          to = runOut >= last + 0.1 * pitch ? runOut : last - pitch;
        }
        if (to - first < pitch) throw new Error("The thread would be less than one turn long. Make the thread depth (or the hole) deeper, or untick Model the thread.");
        return { ...hole, thread: { from: first - pitch, to, pitch } };
      };
      return holeTool(sketch.sketch.plane, sketch.sketch.data, (at, dir) => withThread(at, dir, drilled(at, dir)), h.flip, threaded);
    }
    case "transform":
    case "sketch":
    case "fillet":
    case "chamfer":
    case "shell":
    case "mirror":
    case "linearPattern":
    case "circularPattern":
    case "curvePattern":
      throw new Error("This feature doesn't make a solid of its own.");
    case "import": {
      if (!feature.import) throw new Error("This import has lost its file. Delete it and import the file again.");
      const shapes = importSolids(feature.import, feature.simplify, featureImportFactor(feature, v.scale));
      const solids = shapes.filter((s) => !isImportedSurface(s));
      shapes.filter((s) => isImportedSurface(s)).forEach((s) => s.delete());
      if (solids.length === 0 && feature.operation !== "new") throw new Error("The file holds only surfaces, which can't be added to or cut from a part. Import it as New.");
      if (solids.length === 0) return makeCompound([]) as Shape3D;
      return solids.length === 1 ? solids[0] : (makeCompound(solids) as Shape3D);
    }
    case "box":
      return makeBox([v.x, v.y, v.z], [v.x + v.width, v.y + v.depth, v.z + v.height]);
    case "cylinder":
      return makeCylinder(v.diameter / 2, v.height, [v.x, v.y, v.z], [0, 0, 1]);
    case "coil":
      return coilSolid(v.diameter / 2, v.wire / 2, v.pitch, v.turns, [v.x, v.y, v.z], !!feature.flipSide);
    case "fastener": {
      const f = feature.fastener ?? { kind: "bolt" as const, size: "M6", threaded: false };
      const solid = fastenerSolid(f.kind, f.size, v.length, v.x, v.y, v.z, f.threaded);
      const s = fastenerSize(f.size);
      if (!f.threaded || f.kind === "washer" || !s) return solid;
      try {
        if (hasLength(f.kind)) {
          // Along the shank, leaving a pitch plain under the head (a grub screw is threaded all the way);
          // the groove runs out past the tip.
          const shank = shankOf(f.kind, s, v.length);
          const len = shank.length;
          const cyl: Cylinder = { origin: [v.x, v.y, v.z + shank.top - len], axis: [0, 0, 1], radius: s.d / 2 };
          const end = f.kind === "grub" ? len + s.pitch : Math.max(len - s.pitch, s.pitch);
          const out = cutThread(solid, cyl, -s.pitch, end, 0, len, s.pitch, true);
          if (out !== solid) solid.delete();
          return out;
        }
        const cyl: Cylinder = { origin: [v.x, v.y, v.z], axis: [0, 0, 1], radius: s.d / 2 - 0.5413 * s.pitch };
        const out = cutThread(solid, cyl, -s.pitch, s.nut + s.pitch, 0, s.nut, s.pitch, false);
        if (out !== solid) solid.delete();
        return out;
      } catch (e) {
        solid.delete();
        throw e;
      }
    }
    case "sphere":
      return makeSphere(v.diameter / 2).translate([v.x, v.y, v.z]);
    default:
      throw new Error(`A ${feature.type} doesn't make a solid.`);
  }
}

/** The solid a feature added or cut, kept so patterns and mirrors can repeat it. */
interface FeatureTool {
  shape: Shape3D;
  operation: Operation;
  /** The part it changed (or made). */
  partId: string;
}

const AXES: Record<Axis, [number, number, number]> = { x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] };

/** What a Part Studio built, kept until its features (or the variables or part names) change. */
interface StudioBuild {
  key: string;
  parts: BuiltPart[];
  tools: Map<string, FeatureTool>;
  errors: Record<string, string>;
  /** Features built, but with something to tell (see RebuildResult.featureWarnings). */
  warnings?: Record<string, string>;
  /** Plain information about features built (see RebuildResult.featureNotes). */
  notes?: Record<string, string>;
  /** Move / copy features: the point they turn about (see RebuildResult.transformCentres). */
  centres?: Record<string, Vec3>;
  /** Frames' path pieces from part edges and curves (see RebuildResult.framePaths). */
  framePaths?: Record<string, PathSeg[]>;
  /** Sketches on part faces, or using part edges: what was found for them. */
  links: Record<string, SketchLinkInfo>;
  /** Each sketch: what it could snap to, as things were where it sits (see sketchCandidates). */
  snaps: Map<string, SketchSnap>;
  /** Newer planes and mate connectors found again (see RebuildResult.followed). */
  followed?: Record<string, FollowedFrame>;
  /** Mate connectors by the part that owns them (see PartMesh.connectors). */
  owned?: Record<string, PartConnector[]>;
  /** Curve features (Helix, Fit spline…) built: their wires, and lines to draw (see RebuildResult.curves). */
  curves?: Map<string, BuiltCurve>;
  curveLines?: Record<string, number[][]>;
  /** Measured variables: the value each came to (see RebuildResult.measuredValues). */
  measured?: Record<string, MeasuredValue>;
  /** Built from a StudioInput with `preview` (rolled back while a feature is edited). */
  preview?: boolean;
}

/**
 * Incremental rebuilds (see rebuildCache.ts): everything a Part Studio's build had made just before feature `index`,
 * with its own handles on the shapes (shared with the build: OpenCascade shapes are never changed once made), so a
 * later build whose features before `index` are the same can carry on from here instead of starting from scratch.
 */
interface BuildState {
  index: number;
  parts: BuiltPart[];
  tools: [string, FeatureTool][];
  curves: [string, BuiltCurve][];
  links: Record<string, SketchLinkInfo>;
  errors: Record<string, string>;
  warnings: Record<string, string>;
  notes: Record<string, string>;
  centres: Record<string, Vec3>;
  framePaths: Record<string, PathSeg[]>;
  followed: Record<string, FollowedFrame>;
  curveLines: Record<string, number[][]>;
  owned: Record<string, PartConnector[]>;
  measured: Record<string, MeasuredValue>;
  planeFrames: [string, PlaneSource][];
  connectorFrames: [string, FullFrame][];
  mergedInto: [string, string][];
  frameMembers: [string, unknown][];
  lastBuiltName: string;
  faceMakers: FaceMakersState;
  scope: Record<string, number>;
  partCounter: number;
  surfaceCounter: number;
  sketches: [string, Feature][];
  moved: [string, SketchPlane][];
  measuredNames: string[];
  unmeasured: [string, string][];
  lastBuilt: string | null;
  lastMoved: boolean;
  /** The features before `index` as the build had them (some followed planes put in), when it had any put in. */
  prefix: Feature[] | null;
}

/** featureSteps' own values saved in a BuildState. */
interface StateLocals {
  featureErrors: Record<string, string>;
  warnings: Record<string, string>;
  infoNotes: Record<string, string>;
  partCounter: number;
  surfaceCounter: number;
  sketches: SketchMap;
  moved: Map<string, SketchPlane>;
  measuredNames: Set<string>;
  unmeasured: Map<string, string>;
  lastBuilt: string | null;
  lastMoved: boolean;
  prefix: Feature[] | null;
  /** The scope the build started with. */
  startScope: Record<string, number>;
}

/** How featureSteps is to build: from a kept state, keeping states at some places (`kept`, filled in as it goes). */
interface StepPlan {
  from?: BuildState;
  keep: Set<number>;
  kept: Map<number, BuildState>;
  /** The sketches' snapping lists kept with the states (each with whether its list of features was the one given). */
  snaps?: Map<string, { snap: SketchSnap; copied: boolean }>;
  failed?: boolean;
  /** The places edited lately, and each feature's JSON (for the chain kept afterwards). */
  recent?: number[];
  texts?: string[];
  scope?: Record<string, number>;
  /** Each feature's words, and globalKey of the first k features (see rebuildCache.ts prefixKeys). */
  words?: Set<string>[];
  keys?: (k: number) => string;
}

/** A Part Studio's last build, as far as building on from it goes (see GeometryEngine.chains). */
interface BuildChain {
  texts: string[];
  features: Feature[];
  base: string;
  scope: Record<string, number>;
  states: Map<number, BuildState>;
  recent: number[];
  snaps: Map<string, { snap: SketchSnap; copied: boolean }>;
  words: Set<string>[];
  keys: (k: number) => string;
}

/** A curve feature as built: its runs (usually one wire), and whether a sweep along it should follow its own bending (a helix). */
interface BuiltCurve {
  wires: Wire[];
  frenet?: boolean;
}

/** A build's curve features by id, for a Loft's guide or path (keyed by the features list buildSolid is given). */
const loftCurves = new WeakMap<Feature[], (id: string) => BuiltCurve | undefined>();

/**
 * The path a sweep follows when it's a curve feature or picked part edges (null for a sketch path): a fresh wire the
 * caller frees. Given to buildSolid by the engine.
 */
type PathLookup = ((feature: Feature) => { wire: Wire; frenet: boolean } | null) & {
  /** A sweep's locked direction, found as the model is now (a line's or edge's direction, a flat face's normal, a connector's Z). */
  direction?: (g: GeomPick) => Vec3 | undefined;
};

/** What a sketch could snap to, kept from a build: the parts (shared copies) and sketches before it, and the list it's in. */
interface SketchSnap {
  /** The sketch as built (moved with its face). */
  sketch: Feature;
  index: number;
  features: Feature[];
  earlier: [string, Feature][];
  parts: { id: string; shape: Shape3D }[];
  faceEdges: RefEdge[];
  shared: string;
}

/** What rebuildStudios hands back: the parts of the Part Studios it rebuilt, and which those were. */
export type StudiosResult = RebuildResult & { rebuilt: string[]; studioOrder: string[] };

/** Whether a Part Studio's features use parts shown in its contexts (a sketch on one's face, an edge brought in). */
function usesContext(s: StudioInput): boolean {
  return !!s.contexts?.length && JSON.stringify(s.features).includes('"partId":"ctx:');
}

export class GeometryEngine {
  /**
   * Keep each part's display mesh for the 3D-print check (only the app's own engine does — see kernel.worker.ts;
   * other engines, such as the Claude extension's, mesh again when they check).
   */
  keepDisplayMeshes = false;
  /** Threaded holes already made (see hole.ts), kept between rebuilds. */
  private threadedHoles: ThreadedHoleCache = new Map();
  /** The part just after a hole with modelled threads, by everything that went into it (see the rebuild loop). */
  /** Threaded holes already cut: each part's result (by id), the cutting shape, the part it's recorded on, and any problem. */
  /** How many times a threaded hole was taken from `threadedResults` instead of being cut again (for tests). */
  threadedReused = 0;
  private threadedResults = new Map<string, { shapes: [string, Shape3D][]; tool: Shape3D; partId: string; error?: string }>();
  /** Every part of every Part Studio (for exports, checks and measuring). */
  private parts: BuiltPart[] = [];
  /** While a Part Studio is being built: the solids its features added or cut. */
  private tools = new Map<string, FeatureTool>();
  /** While a Part Studio is being built: what its sketches' part faces and edges are now (see followSketch). */
  private links: Record<string, SketchLinkInfo> = {};
  private builds = new Map<string, StudioBuild>();
  /**
   * While a Part Studio is shown rolled back for an edit (StudioInput.preview, Onshape's "Final" off): its
   * whole build, kept aside — other studios still use it, its later features' problems are still shown,
   * and it's taken back at once when the dialog closes unchanged or Final is ticked.
   */
  private parked = new Map<string, StudioBuild>();
  /** A Part Studio's build as other studios see it (its whole one while it's shown rolled back for an edit). */
  private sourceBuild(id: string): StudioBuild | undefined {
    return this.parked.get(id) ?? this.builds.get(id);
  }
  /** While a Part Studio whose features use its context parts is being built: those parts (Edit in context). */
  private contextParts: BuiltPart[] = [];
  /**
   * Edit in context: each Part Studio's context parts as last placed (for showing, snapping to and Use), by studio,
   * with what they were placed from. Kept apart from the studio's own build: a studio whose features don't use them
   * isn't built again when they change, and two studios can each show the other's parts.
   */
  private contextBuilds = new Map<string, { key: string; parts: BuiltPart[] }>();

  /** A part by id while a Part Studio is being built: its own, or one shown there in context. */
  private partOrContext(id: string): BuiltPart | undefined {
    return this.parts.find((p) => p.id === id) ?? this.contextParts.find((p) => p.id === id);
  }

  /** Copies of other Part Studios' parts (already built), placed as each context says. `missing`: studios not built yet. */
  private placeContextParts(contexts: NonNullable<StudioInput["contexts"]>, missing?: Set<string>): BuiltPart[] {
    const out: BuiltPart[] = [];
    for (const c of contexts) {
      for (const cp of c.parts) {
        if (!this.studiosBuilt.has(cp.studioId)) {
          missing?.add(cp.studioId);
          continue;
        }
        const source = this.sourceBuild(cp.studioId)?.parts.find((p) => p.id === cp.partId);
        if (!source) continue;
        let shape = source.shape.clone();
        if (cp.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
        const [x, y, z, w] = cp.placement.rotation;
        const s = Math.sqrt(Math.max(0, 1 - w * w));
        const angle = (2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI;
        if (s > 1e-9 && Math.abs(angle) > 1e-9) shape = shape.rotate(angle, [0, 0, 0], [x / s, y / s, z / s]);
        const at = cp.placement.position;
        if (Math.abs(at[0]) + Math.abs(at[1]) + Math.abs(at[2]) > 0) shape = shape.translate(at);
        out.push({ id: cp.id, name: source.name, featureIds: [], shape, ...(source.surface ? { surface: true } : {}) });
      }
    }
    return out;
  }

  /**
   * Every Part Studio's context parts (Edit in context), placed again where
   * their contexts or the Part Studios they show changed (`meshes` gets those);
   * returns the studios whose context parts are in `meshes` (also those that
   * have none any more).
   */
  private placeAllContexts(studios: StudioInput[], meshes: PartMesh[]): string[] {
    const changed: string[] = [];
    const wanted = new Set(studios.filter((s) => !s.partSuffix && s.contexts?.length).map((s) => s.id));
    for (const [id, c] of this.contextBuilds) {
      if (wanted.has(id)) continue;
      c.parts.forEach((p) => p.shape.delete());
      this.contextBuilds.delete(id);
      changed.push(id);
    }
    for (const s of studios) {
      if (!wanted.has(s.id)) continue;
      const sources = [...new Set(s.contexts!.flatMap((c) => c.parts.map((p) => p.studioId)))];
      const key = JSON.stringify([s.contexts, sources.map((id) => (this.studiosBuilt.has(id) ? this.sourceBuild(id)?.key ?? "" : "?"))]);
      const old = this.contextBuilds.get(s.id);
      if (old?.key === key) continue;
      old?.parts.forEach((p) => p.shape.delete());
      const parts = this.placeContextParts(s.contexts!);
      this.contextBuilds.set(s.id, { key, parts });
      for (const p of parts) meshes.push({ ...this.meshPart(p), studioId: s.id });
      changed.push(s.id);
    }
    return changed;
  }

  /**
   * Rebuild the Part Studios whose features (or the variables or part names)
   * changed since last time; the others keep what they built. Returns the
   * meshes of the rebuilt studios only, and errors for all of them.
   */
  rebuildStudios(studios: StudioInput[], variables: Record<string, number> = {}, partNames: Record<string, string> = {}): StudiosResult {
    const steps = this.rebuildSteps(studios, variables, partNames);
    try {
      let r = steps.next();
      while (!r.done) r = steps.next();
      return r.value;
    } catch (e) {
      this.rebuildFailed();
      throw e;
    }
  }

  /** A rebuild threw (not a stop): build from scratch from now on, keeping nothing that might be at fault. */
  private rebuildFailed(): void {
    if (!this.incrementalOn) return;
    this.incrementalOn = false;
    try {
      this.dropChains();
    } catch {
      // nothing more to do
    }
  }

  /**
   * rebuildStudios with a pause before each feature (`pause` is awaited
   * there): a slow build can be stopped in between — `pause` throws, and the
   * engine forgets everything this build made (the Part Studios it rebuilt are
   * built again next time), so the next build is exactly as if this one had
   * never started.
   */
  async rebuildStudiosAsync(studios: StudioInput[], variables: Record<string, number>, partNames: Record<string, string>, pause: () => Promise<void>): Promise<StudiosResult> {
    const steps = this.rebuildSteps(studios, variables, partNames);
    let r = steps.next();
    while (!r.done) {
      try {
        await pause();
      } catch (e) {
        // (Runs the build's clean-up: see the finally in rebuildSteps.)
        steps.return(undefined as never);
        throw e;
      }
      try {
        r = steps.next();
      } catch (e) {
        this.rebuildFailed();
        throw e;
      }
    }
    return r.value;
  }

  /** As rebuild, with a pause before each feature (see rebuildStudiosAsync). */
  rebuildAsync(features: Feature[], variables: Record<string, number>, partNames: Record<string, string>, pause: () => Promise<void>): Promise<StudiosResult> {
    const old = this.builds.get(MAIN_STUDIO_ID);
    if (old) old.key = "";
    return this.rebuildStudiosAsync([{ id: MAIN_STUDIO_ID, features }], variables, partNames, pause);
  }

  /** The rebuild, one feature at a time: it yields before each feature. */
  private *rebuildSteps(studios: StudioInput[], variables: Record<string, number>, partNames: Record<string, string>): Generator<void, StudiosResult, void> {
    const started = performance.now();
    // Every size below is worked out with the document's variables.
    setCurrentScope(variables);
    this.measuredInStudios = new Set(studios.flatMap((st) => [...measuredFeatures(st.features).keys()]));
    const wanted = new Set(studios.map((s) => s.id));
    this.studiosWanted = wanted;
    for (const [id, b] of this.builds) {
      if (!wanted.has(id)) {
        this.disposeBuild(b);
        this.builds.delete(id);
      }
    }
    for (const [id, b] of this.parked) {
      if (wanted.has(id)) continue;
      this.disposeBuild(b);
      this.parked.delete(id);
    }
    const rebuilt: string[] = [];
    const meshes: PartMesh[] = [];
    const contextMeshes: PartMesh[] = [];
    const featureErrors: Record<string, string> = {};
    const featureWarnings: Record<string, string> = {};
    const featureNotes: Record<string, string> = {};
    const transformCentres: Record<string, Vec3> = {};
    const framePaths: Record<string, PathSeg[]> = {};
    const followed: Record<string, FollowedFrame> = {};
    const curves: Record<string, number[][]> = {};
    const measuredValues: Record<string, MeasuredValue> = {};
    const shared = JSON.stringify([variables, partNames]);
    // Part Studios using parts from others (Derived) are built after them, and again whenever they change.
    // (So are Part Studios whose sketches use other studios' parts shown in context — only those: just showing them
    // doesn't need them first, so two studios can each be edited in the context of the other.)
    const sourcesOf = (s: StudioInput) =>
      [...new Set([...s.features.filter((f) => f.type === "derived" && !f.suppressed && f.derived).map((f) => f.derived!.studioId), ...(usesContext(s) ? (s.contexts ?? []).flatMap((c) => c.parts.map((p) => p.studioId)) : [])])].filter((id) => id !== s.id);
    const ordered: StudioInput[] = [];
    const pending = [...studios];
    while (pending.length) {
      const i = pending.findIndex((s) => sourcesOf(s).every((id) => !pending.some((p) => p.id === id && p !== s) || ordered.some((o) => o.id === id)));
      // A loop (two studios using each other's parts): build the rest as they are; Derived says what's wrong.
      ordered.push(...pending.splice(i >= 0 ? i : 0, 1));
    }
    this.studiosBuilt = new Set();
    // The Part Studio being built now, and whether the whole rebuild got to the end (see the finally below).
    let building: string | null = null;
    let finished = false;
    try {
      for (const studio of ordered) {
        const deps = sourcesOf(studio).map((id) => (this.studiosBuilt.has(id) ? this.sourceBuild(id)?.key ?? "" : "?"));
        const key =
          JSON.stringify(studio.features) +
          shared +
          (studio.partSuffix ? JSON.stringify([studio.variables, studio.partSuffix]) : "") +
          (studio.partNames ? JSON.stringify(studio.partNames) : "") +
          (studio.contexts?.length && usesContext(studio) ? JSON.stringify(studio.contexts) : "") +
          (deps.length ? JSON.stringify(deps) : "");
        let b = this.builds.get(studio.id);
        // Rolled back for an edit (see `parked`): the whole build is kept aside, and taken back when it's wanted again.
        const kept = this.parked.get(studio.id);
        let restored = false;
        if (kept) {
          if (b?.key !== key && kept.key === key) {
            if (b) this.disposeBuild(b);
            this.parked.delete(studio.id);
            this.builds.set(studio.id, kept);
            b = kept;
            restored = true;
          } else if (!studio.preview) {
            this.disposeBuild(kept);
            this.parked.delete(studio.id);
          }
        }
        if (!b || b.key !== key) {
          if (b && studio.preview && !b.preview && !this.parked.has(studio.id)) this.parked.set(studio.id, b);
          else if (b) this.disposeBuild(b);
          building = studio.id;
          this.parts = [];
          this.tools = new Map();
          this.links = {};
          // Edit in context: other Part Studios' parts placed round the part being edited, for sketches that use them.
          const notBuilt = new Set<string>();
          // (Any left by a build stopped part-way are freed first.)
          this.contextParts.forEach((p) => p.shape.delete());
          // Parts it uses from other Part Studios (Derived, in context) held their view mesh when it was built without the
          // mesh cache: so they do now (a part whose mesh came from the cache isn't meshed yet; see ensureShown).
          this.ensureShown(sourcesOf(studio).flatMap((id) => this.sourceBuild(id)?.parts ?? []));
          this.contextParts = studio.contexts?.length && usesContext(studio) ? this.placeContextParts(studio.contexts, notBuilt) : [];
          setCurrentScope(studio.variables ?? variables);
          // What each sketch could snap to is kept (cheaply) for when one is opened — not for other configurations.
          this.snaps = studio.partSuffix ? null : new Map();
          // Parts brought in from other Part Studios (Derived) count too.
          this.buildShared = shared + JSON.stringify([studio.variables ?? null, deps]);
          let errors: Record<string, string>;
          // Built on from the last build's state where nothing before it changed (see rebuildCache.ts).
          // (The variables' values aren't in it: see rebuildCache.ts' globalKey, which takes only those the features name.)
          const base = JSON.stringify([studio.partSuffix ?? null, studio.contexts?.length && usesContext(studio) ? studio.contexts : null, deps, [...this.measuredInStudios].sort(), this.contextParts.map((p) => p.id)]);
          const plan = this.planBuild(studio, base);
          let stepped = false;
          try {
            errors = yield* this.featureSteps(studio.features, plan ?? undefined);
            stepped = true;
          } catch (e) {
            this.disposeSnaps(this.snaps);
            this.snaps = null;
            this.contextParts.forEach((p) => p.shape.delete());
            this.contextParts = [];
            throw e;
          } finally {
            // Failed or stopped part-way: the states it kept go (the last build's stay as they were).
            if (!stepped && plan) plan.kept.forEach((st) => GeometryEngine.freeState(st));
          }
          if (plan) this.keepChain(studio, base, plan);
          this.contextParts.forEach((p) => p.shape.delete());
          this.contextParts = [];
          // Context parts from a Part Studio that itself needs this one's parts (each uses the other's in context):
          // they can't both be built, so the sketches using them say so plainly.
          if (notBuilt.size) {
            for (const f of studio.features) {
              const text = JSON.stringify(f);
              if (!f.suppressed && (studio.contexts ?? []).some((c) => c.parts.some((cp) => notBuilt.has(cp.studioId) && text.includes(`"partId":"${cp.id}"`)))) {
                errors[f.id] = "This uses edges or faces of parts shown in context from another Part Studio, but that Part Studio's own sketches use this one's parts in context too, so neither can be built first. Take those references out of one of them (or remove one context).";
              }
            }
          }
          setCurrentScope(variables);
          // (Before the parts are renamed for another configuration: connectors are kept by the parts' own ids.)
          this.reassignOwners();
          // Names the user gave parts (used in the lists and in exported files).
          const names = studio.partNames ?? partNames;
          for (const p of this.parts) if (names[p.id]) p.name = names[p.id];
          for (const p of this.parts) for (const m of p.members ?? []) if (names[m.id]) m.name = names[m.id];
          // Another configuration's copies of the parts (for assemblies).
          if (studio.partSuffix) for (const p of this.parts) Object.assign(p, { id: p.id + studio.partSuffix, configured: true });
          b = { key, parts: this.parts, tools: this.tools, errors, warnings: this.warnings, notes: this.notes, centres: this.centres, framePaths: this.framePaths, links: this.links, snaps: this.snaps ?? new Map(), followed: this.followed, owned: this.owned, curves: this.curves, curveLines: this.curveLines, ...(Object.keys(this.measured).length ? { measured: this.measured } : {}), ...(studio.preview ? { preview: true } : {}) };
          this.curves = new Map();
          this.snaps = null;
          this.builds.set(studio.id, b);
          building = null;
          rebuilt.push(studio.id);
          const configuration = studio.partSuffix?.replace(/^@/, "");
          for (const p of b.parts) {
            const owned = b.owned?.[studio.partSuffix ? p.id.slice(0, -studio.partSuffix.length) : p.id];
            meshes.push({ ...this.meshPart(p), studioId: studio.id, ...(configuration ? { configuration } : {}), ...(owned?.length ? { connectors: owned } : {}) });
          }
        } else if (restored) {
          // Its whole build taken back: only meshed again.
          rebuilt.push(studio.id);
          for (const p of b.parts) {
            const owned = b.owned?.[p.id];
            meshes.push({ ...this.meshPart(p), studioId: studio.id, ...(owned?.length ? { connectors: owned } : {}) });
          }
        }
        // Problems are shown for the configuration on show only.
        if (!studio.partSuffix) {
          Object.assign(featureErrors, b.errors);
          Object.assign(featureWarnings, b.warnings ?? {});
          Object.assign(featureNotes, b.notes ?? {});
          Object.assign(transformCentres, b.centres ?? {});
          Object.assign(framePaths, b.framePaths ?? {});
          // Rolled back for an edit: the later features' problems (from the whole build) stay on their rows.
          const whole = studio.preview ? this.parked.get(studio.id) : undefined;
          if (whole) {
            const here = new Set(studio.features.map((f) => f.id));
            const later = (from: Record<string, string> | undefined, to: Record<string, string>) => {
              for (const [id, text] of Object.entries(from ?? {})) if (!here.has(id) && !(id in to)) to[id] = text;
            };
            later(whole.errors, featureErrors);
            later(whole.warnings, featureWarnings);
            later(whole.notes, featureNotes);
          }
        }
        this.studiosBuilt.add(studio.id);
      }
      finished = true;
    } finally {
      if (!finished) this.forgetUnfinished(building, rebuilt);
    }
    this.parts = studios.flatMap((s) => this.builds.get(s.id)?.parts ?? []);
    this.tools = new Map();
    // Edit in context: each Part Studio's context parts, placed again when they or what they show changed.
    const contextRebuilt = this.placeAllContexts(studios, contextMeshes);
    // Every Part Studio's sketch links (in the configuration on show), whether rebuilt now or before.
    const sketchLinks: Record<string, SketchLinkInfo> = {};
    for (const s of studios) if (!s.partSuffix) Object.assign(sketchLinks, this.builds.get(s.id)?.links ?? {});
    for (const s of studios) if (!s.partSuffix) Object.assign(followed, this.builds.get(s.id)?.followed ?? {});
    for (const s of studios) if (!s.partSuffix) Object.assign(curves, this.builds.get(s.id)?.curveLines ?? {});
    for (const s of studios) if (!s.partSuffix) Object.assign(measuredValues, this.builds.get(s.id)?.measured ?? {});
    return {
      parts: meshes,
      ...(contextMeshes.length ? { contextParts: contextMeshes } : {}),
      ...(contextRebuilt.length ? { contextRebuilt } : {}),
      featureErrors,
      ...(Object.keys(featureWarnings).length ? { featureWarnings } : {}),
      ...(Object.keys(featureNotes).length ? { featureNotes } : {}),
      ...(Object.keys(transformCentres).length ? { transformCentres } : {}),
      ...(Object.keys(framePaths).length ? { framePaths } : {}),
      ...(Object.keys(followed).length ? { followed } : {}),
      ...(Object.keys(curves).length ? { curves } : {}),
      ...(Object.keys(measuredValues).length ? { measuredValues } : {}),
      durationMs: Math.round(performance.now() - started),
      rebuilt,
      studioOrder: studios.map((s) => s.id),
      sketchLinks,
    };
  }

  /**
   * Delete face can only close up a hole or boss, so a fillet or chamfer
   * rounding the edges next to it gets in the way. Works out which earlier
   * Fillet / Chamfer features on that part are in the way (turning them off
   * lets the Delete face work), or made the picked face itself. Leaves what's
   * already built untouched.
   */
  deleteFaceBlockers(features: Feature[], featureId: string, variables: Record<string, number> = {}): { blockers: string[]; makers: string[] } {
    const none = { blockers: [] as string[], makers: [] as string[] };
    const idx = features.findIndex((f) => f.id === featureId);
    const target = features[idx];
    const partId = target?.picks?.find((p) => p.ref.kind === "face")?.partId;
    if (idx < 0 || target.type !== "deleteFace" || !partId) return none;
    setCurrentScope(variables);
    const upto = features.slice(0, idx + 1);
    const saved = { parts: this.parts, tools: this.tools };
    const run = (off: Set<string>): { error?: string; featureIds: string[] } => {
      this.parts = [];
      this.tools = new Map();
      // Trial builds mustn't touch the links of the Part Studios already built.
      const links = this.links;
      this.links = {};
      try {
        const errors = this.buildFeatures(upto.map((f) => (off.has(f.id) ? { ...f, suppressed: true } : f)));
        return { error: errors[featureId], featureIds: [...(this.parts.find((p) => p.id === partId)?.featureIds ?? [])] };
      } finally {
        this.disposeBuild({ key: "", parts: this.parts, tools: this.tools, errors: {}, links: {}, snaps: new Map() });
        this.parts = saved.parts;
        this.tools = saved.tools;
        this.links = links;
      }
    };
    try {
      const base = run(new Set());
      if (!base.error) return none;
      const candidates = upto.filter((f) => (f.type === "fillet" || f.type === "chamfer") && !f.suppressed && base.featureIds.includes(f.id)).map((f) => f.id);
      const makers: string[] = [];
      for (const id of candidates) {
        const r = run(new Set([id]));
        if (!r.error) return { blockers: [id], makers: [] };
        // The picked face disappears with this feature: it made that face.
        if (/can't be found|no longer exists/.test(r.error)) makers.push(id);
      }
      if (makers.length) return { blockers: [], makers };
      if (candidates.length > 1 && !run(new Set(candidates)).error) return { blockers: candidates, makers: [] };
      return none;
    } catch {
      return none;
    }
  }

  /** Replays one feature list from scratch (a document with a single Part Studio). */
  rebuild(features: Feature[], variables: Record<string, number> = {}, partNames: Record<string, string> = {}): RebuildResult {
    const old = this.builds.get(MAIN_STUDIO_ID);
    if (old) old.key = "";
    return this.rebuildStudios([{ id: MAIN_STUDIO_ID, features }], variables, partNames);
  }

  /** Part Studios built so far in this rebuild (Derived may only use those). */
  private studiosBuilt = new Set<string>();
  /** The Part Studios in the document (being built now). */
  private studiosWanted = new Set<string>();

  /** The part a Derived feature brings in, as built in its own Part Studio (null if it can't be found). */
  private derivedSource(feature: Feature): BuiltPart | null {
    const d = feature.derived;
    if (!d || !this.studiosBuilt.has(d.studioId)) return null;
    return this.sourceBuild(d.studioId)?.parts.find((p) => p.id === d.partId) ?? null;
  }

  /** A copy of the part a Derived feature brings in, moved by its X, Y, Z. */
  private derivedSolid(feature: Feature, v: Record<string, number>): Shape3D {
    const d = feature.derived;
    if (!d) throw new Error("Choose a part from another Part Studio.");
    if (!this.studiosWanted.has(d.studioId)) throw new Error("The Part Studio this part came from has been deleted.");
    if (!this.studiosBuilt.has(d.studioId)) throw new Error("That Part Studio uses parts from this one, so this one can't use its parts too.");
    const src = this.derivedSource(feature);
    if (!src) throw new Error("That part isn't in its Part Studio any more. Edit this and choose another.");
    let shape = src.shape.clone();
    if (v.x || v.y || v.z) shape = shape.translate([v.x ?? 0, v.y ?? 0, v.z ?? 0]);
    return shape;
  }

  /**
   * Links from a sketch to curve features' edges, found again (see followSketch). Per curve feature, edge k is trusted
   * when every link to it still fits its edge k — the right kind (an open edge for ends, a round one for centres, never
   * a closed edge's seam) and, for lines, arcs and circles, the right size (as it was, or stretched as the other links
   * show). Otherwise all its links are matched again together: for each kind of link, one edge per link (an assignment
   * by `assignCheapest`), scored by size and by position after the move (per-axis scale and shift) the fitting links
   * show; a link whose edge is neither near nor the only one of its size, or which has an equally good rival, is lost.
   */
  private followCurveLinks(
    data: SketchData,
    linked: SketchCurve[],
    linkedPts: SketchPoint[],
    frame: PlaneFrame,
    links: Record<string, RefEdge | null>,
    pointLinks: Record<string, [number, number] | null>,
    done: Set<string>,
    sameKind: (c: { type: string }, e: RefEdge | null) => RefEdge | null,
    shaped: (c: SketchCurve, e: RefEdge | null, edge: Edge) => RefEdge | null,
  ): void {
    type P = [number, number];
    const parse = (item: string): { k: number; end?: "a" | "b" | "c" } => {
      const m = /^e(\d+)(?:\.([abc]))?$/.exec(item);
      return m ? { k: Number(m[1]), ...(m[2] ? { end: m[2] as "a" | "b" | "c" } : {}) } : { k: -1 };
    };
    const pos = (id: string): P | null => {
      const q = data.points.find((x) => x.id === id);
      return q ? [q.x, q.y] : id === "origin" ? [0, 0] : null;
    };
    const d2 = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    /** A link's size: a line's length (and its run, to stretch it), an arc's or circle's radius. */
    type Size = { kind: "length"; old: number; run: P } | { kind: "radius"; old: number };
    interface Fit {
      at: P[];
      value: RefEdge | P;
      size?: number;
      /** How big the edge is (for how near counts as near). */
      span: number;
    }
    interface Use {
      id: string;
      k: number;
      /** Links of one group compete for edges (curves; each end of points). */
      group: string;
      old: P[];
      size?: Size;
      fit: (got: { seen: RefEdge | null; edge: Edge; ref: EdgeRef }) => Fit | null;
      pierce?: true;
      set: (v: RefEdge | P | null) => void;
    }
    const byCurve = new Map<string, Use[]>();
    const add = (curveId: string, u: Use) => byCurve.set(curveId, [...(byCurve.get(curveId) ?? []), u]);
    const closedRef = (r: EdgeRef) => Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1], r.a[2] - r.b[2]) < 1e-6;
    const spanOf = (r: EdgeRef) => Math.max(Math.hypot(r.a[0] - r.b[0], r.a[1] - r.b[1], r.a[2] - r.b[2]), 2 * Math.hypot(r.mid[0] - r.a[0], r.mid[1] - r.a[1], r.mid[2] - r.a[2]));
    for (const c of linked) {
      const link = (c as { link?: CurveLink }).link;
      if (!link || isPartLink(link) || !this.curves.has(link.sketch)) continue;
      const { k } = parse(link.item);
      const round = c.type === "circle" || c.type === "ellipse" || (c.type === "spline" && c.closed);
      const ids = c.type === "line" ? [c.p1, c.p2] : c.type === "arc" ? [c.start, c.end] : c.type === "circle" || c.type === "ellipse" ? [c.center] : c.type === "spline" ? (c.closed ? [] : [c.points[0], c.points[c.points.length - 1]]) : [];
      const old = ids.map(pos).filter((x): x is P => !!x);
      let size: Size | undefined;
      if (c.type === "line" && old.length === 2) size = { kind: "length", old: d2(old[0], old[1]), run: [old[1][0] - old[0][0], old[1][1] - old[0][1]] };
      if (c.type === "circle") size = { kind: "radius", old: c.radius };
      if (c.type === "arc") {
        const cc = pos(c.center);
        if (cc && old[0]) size = { kind: "radius", old: d2(cc, old[0]) };
      }
      add(link.sketch, {
        id: c.id,
        k,
        group: "curve",
        old,
        ...(size ? { size } : {}),
        fit: (got) => {
          const seen = got.seen ? sameKind(c, shaped(c, got.seen, got.edge)) : null;
          if (!seen) return null;
          const span = spanOf(got.ref);
          const sz = c.type === "line" ? d2(seen.a, seen.b) : seen.radius;
          if (round) return { at: seen.centre ? [seen.centre] : [], value: seen, ...(sz !== undefined ? { size: sz } : {}), span };
          if (closedRef(got.ref)) return null;
          return { at: [seen.a, seen.b], value: seen, ...(sz !== undefined ? { size: sz } : {}), span };
        },
        set: (v) => (links[c.id] = v as RefEdge | null),
      });
    }
    for (const p of linkedPts) {
      const link = p.link;
      if (!link || "partId" in link || !this.curves.has(link.sketch)) continue;
      const { k, end } = parse(link.item);
      add(link.sketch, {
        id: p.id,
        k,
        group: link.end === "pierce" ? `pierce:${p.id}` : `point:${end ?? link.end ?? ""}`,
        old: [[p.x, p.y]],
        ...(link.end === "pierce" ? { pierce: true as const } : {}),
        fit: (got) => {
          if (link.end === "pierce") {
            const walk = remembered(edgeAt(got.edge));
            const at = nearestPlace(edgePierces(frame, walk, got.ref.curve === "LINE" ? 1 : pierceSamples(walk, edgeSpans(got.edge))), [p.x, p.y]);
            return at ? { at: [at], value: at, span: spanOf(got.ref) } : null;
          }
          if ((end === "a" || end === "b") && closedRef(got.ref)) return null;
          if (end === "c" && got.ref.curve !== "CIRCLE") return null;
          const q = edgePoint3(got.ref, end === "a" ? "a" : end === "b" ? "b" : end === "c" ? "centre" : "mid");
          if (!q) return null;
          const at = toSketch(frame, q);
          return { at: [at], value: at, span: spanOf(got.ref) };
        },
        set: (v) => (pointLinks[p.id] = v as P | null),
      });
    }
    /** The per-axis scale and shift taking old places to new ones, from pairs (none: no move). */
    const moveFrom = (pairs: [P, P][]): { map: (o: P) => P; kx: number; ky: number } => {
      const axis = (ax: 0 | 1): { f: (x: number) => number; k: number } => {
        if (!pairs.length) return { f: (x) => x, k: 1 };
        const xs = pairs.map((q) => q[0][ax]);
        const ys = pairs.map((q) => q[1][ax]);
        const mx = xs.reduce((t, x) => t + x, 0) / xs.length;
        const my = ys.reduce((t, y) => t + y, 0) / ys.length;
        let sxx = 0;
        let sxy = 0;
        xs.forEach((x, i) => {
          sxx += (x - mx) ** 2;
          sxy += (x - mx) * (ys[i] - my);
        });
        const k = sxx > 1e-6 ? sxy / sxx : 1;
        return { f: (x) => my + k * (x - mx), k };
      };
      const X = axis(0);
      const Y = axis(1);
      return { map: (o) => [X.f(o[0]), Y.f(o[1])], kx: X.k, ky: Y.k };
    };
    /** How far a size is from the link's: from as it was or as stretched by the move, whichever is nearer (no size: 0). */
    const sizeGap = (u: Use, f: Fit, kx: number, ky: number): number => {
      if (!u.size || f.size === undefined) return 0;
      const stretched = u.size.kind === "length" ? Math.hypot(u.size.run[0] * kx, u.size.run[1] * ky) : u.size.old * Math.sqrt(Math.abs(kx * ky));
      return Math.min(Math.abs(f.size - u.size.old), Math.abs(f.size - stretched));
    };
    for (const [curveId, uses] of byCurve) {
      const built = this.curves.get(curveId)!;
      const { byItem } = this.curveFeatureRefs(curveId, "", built.wires, frame);
      try {
        uses.forEach((u) => done.add(u.id));
        const edges = [...byItem.entries()];
        const kAt = (u: Use) => edges.findIndex(([i]) => i === u.k);
        const fitsAll = uses.map((u) => edges.map(([, got]) => u.fit(got)));
        // The move the links show at their own numbers: a per-axis scale and shift, fitted again without the pairs
        // that stray from it (a hole that moved on its own, or loops that swapped).
        const pairs: [P, P][] = [];
        uses.forEach((u, i) => {
          const j = kAt(u);
          const f = j >= 0 ? fitsAll[i][j] : null;
          if (f && f.at.length === u.old.length) u.old.forEach((o, n) => pairs.push([o, f.at[n]]));
        });
        // (Fitted only from three or more links: with fewer, a move can "explain" any swap, so none is assumed.)
        const linksAtK = uses.filter((u, i) => {
          const j = kAt(u);
          return j >= 0 && !!fitsAll[i][j];
        }).length;
        let move = moveFrom(linksAtK >= 3 ? pairs : []);
        if (linksAtK >= 3 && pairs.length > 2) {
          const res = pairs.map(([o, q]) => d2(move.map(o), q));
          const median = [...res].sort((x, y) => x - y)[Math.floor(res.length / 2)];
          const kept = pairs.filter((_, i) => res[i] <= Math.max(0.5, 2 * median));
          if (kept.length >= 2 && kept.length < pairs.length) move = moveFrom(kept);
        }
        const where = (u: Use, f: Fit) => {
          const want = u.old.map(move.map);
          if (!want.length || f.at.length !== want.length) return 0;
          return want.length === 2 ? Math.min(d2(want[0], f.at[0]) + d2(want[1], f.at[1]), d2(want[0], f.at[1]) + d2(want[1], f.at[0])) / 2 : d2(want[0], f.at[0]);
        };
        const BIG = 1e12;
        const groups = new Map<string, number[]>();
        uses.forEach((u, i) => groups.set(u.group, [...(groups.get(u.group) ?? []), i]));
        for (const [, idx] of groups) {
          if (uses[idx[0]].pierce) {
            for (const i of idx) {
              const j = kAt(uses[i]);
              const f = j >= 0 ? fitsAll[i][j] : null;
              uses[i].set(f ? f.value : null);
            }
            continue;
          }
          // Cost of each link on each edge: how far from where the move puts it, plus 3 × how much its size changed.
          const sizeCost = idx.map((i) => edges.map((_, j) => (fitsAll[i][j] ? 3 * sizeGap(uses[i], fitsAll[i][j]!, move.kx, move.ky) : 0)));
          const cost = idx.map((i, n) => edges.map((_, j) => (fitsAll[i][j] ? where(uses[i], fitsAll[i][j]!) + sizeCost[n][j] : BIG)));
          const kCols = idx.map((i) => kAt(uses[i]));
          const kFeasible = kCols.every((j, n) => j >= 0 && cost[n][j] < BIG);
          const total = (cols: number[], of: number[][]) => cols.reduce((t, j, n) => t + (j >= 0 ? of[n][j] : BIG), 0);
          const kCost = kFeasible ? total(kCols, cost) : Infinity;
          const best = assignCheapest(cost, BIG);
          const bestCost = total(best, cost);
          // The numbers stand unless a clearly cheaper way to match them all up exists — cheaper overall AND by size, as
          // places alone can't tell a swap from a move.
          const clearlyBetter = bestCost < kCost - Math.max(1, 0.1 * bestCost) && total(best, sizeCost) < total(kCols, sizeCost) - 0.5;
          if (kFeasible && !clearlyBetter) {
            idx.forEach((i, n) => uses[i].set(fitsAll[i][kCols[n]]!.value));
            continue;
          }
          idx.forEach((i, n) => {
            const u = uses[i];
            const j = best[n];
            const f = j >= 0 && cost[n][j] < BIG ? fitsAll[i][j] : null;
            if (!f) return u.set(null);
            // Truly unclear (another free edge as good): lost rather than a guess.
            const taken = new Set(best.filter((x, m) => m !== n && x >= 0));
            const rival = cost[n].some((c, jj) => jj !== j && !taken.has(jj) && c < BIG && Math.abs(c - cost[n][j]) < 1e-6);
            if (rival) return u.set(null);
            // Its own number gone or of another kind: only an edge near where it was, or the only one of its size.
            if (kCols[n] < 0 || cost[n][kCols[n]] >= BIG) {
              const near = where(u, f) <= Math.max(0.5, 0.3 * f.span);
              const sameSize = (x: Fit | null) => !!x && !!u.size && x.size !== undefined && sizeGap(u, x, move.kx, move.ky) <= Math.max(0.2, 0.25 * u.size.old);
              const onlyOne = sameSize(f) && fitsAll[i].filter(sameSize).length === 1;
              if (!near && !onlyOne) return u.set(null);
            }
            u.set(f.value);
          });
        }
      } finally {
        this.freeCurveRefs(byItem);
      }
    }
  }

  /**
   * A curve feature's edges (in its wires' order: item "e<k>"), each as a reference seen square-on to a sketch — the
   * same as a part edge, but `source` names the curve feature (`{sketch: <curve id>, item: "e<k>"}`, its ends
   * "e<k>.a"/"e<k>.b", a round edge's centre "e<k>.c"), so links to it are SketchItemLinks that follow the curve and
   * Delete with dependents sees them like any other feature they use. Pierce places too (`pierces`). The caller
   * frees nothing: the edges are freed here.
   */
  private curveFeatureRefs(id: string, name: string, wires: Wire[], frame: PlaneFrame, opts: { pierces?: boolean; only?: number } = {}): { refs: RefEdge[]; byItem: Map<number, { seen: RefEdge | null; edge: Edge; ref: EdgeRef }> } {
    const edges = wires.flatMap((w) => edgesOf(w));
    const byItem = new Map<number, { seen: RefEdge | null; edge: Edge; ref: EdgeRef }>();
    const refs: RefEdge[] = [];
    edges.forEach((e, k) => {
      if (opts.only !== undefined && k !== opts.only) {
        e.delete();
        return;
      }
      const bounds = boundsOf(e as unknown as Shape3D);
      const ref = edgeRefOf(e, bounds);
      const item = `e${k}`;
      const closed = Math.hypot(ref.a[0] - ref.b[0], ref.a[1] - ref.b[1], ref.a[2] - ref.b[2]) < 1e-6;
      const raw = seeEdge(frame, { partId: "", ref }, edgeSamples(e, ref));
      let seen: RefEdge | null = null;
      if (raw) {
        const { pick: _p, project: _q, ...rest } = raw;
        const ends = closed ? { ...(rest.centre ? { c: `${item}.c` } : {}) } : { a: `${item}.a`, b: `${item}.b`, ...(rest.kind === "arc" ? { c: `${item}.c` } : {}) };
        seen = { ...rest, source: { sketch: id, item, ends, name } };
        // A curve other than a line or circle carries its exact shape, so it can be used.
        if (seen.kind === "curve" && !seen.shape) {
          const sh = edgeShape(e);
          const shape = sh ? seeShape(frame, sh) : null;
          if (shape) seen = { ...seen, shape };
        }
        refs.push(seen);
      }
      if (opts.pierces && (ref.curve === "LINE" || straddles(frame, bounds))) {
        const lerp = (f: number): Vec3 => [ref.a[0] + (ref.b[0] - ref.a[0]) * f, ref.a[1] + (ref.b[1] - ref.a[1]) * f, ref.a[2] + (ref.b[2] - ref.a[2]) * f];
        const at = ref.curve === "LINE" ? edgePierceRefs(frame, { partId: "", ref }, lerp) : edgePierceRefs(frame, { partId: "", ref }, edgeAt(e), edgeSpans(e));
        for (const pr of at) {
          const { pick: _p, project: _q, ...rest } = pr;
          refs.push({ ...rest, source: { sketch: id, item, name } });
        }
      }
      byItem.set(k, { seen, edge: e, ref });
    });
    return { refs, byItem };
  }

  /** Free what curveFeatureRefs kept. */
  private freeCurveRefs(byItem: Map<number, { edge: Edge }>): void {
    for (const { edge } of byItem.values()) {
      try {
        edge.delete();
      } catch {
        // already freed
      }
    }
  }

  /**
   * A sketch on a part's face, or using part edges or other sketches, as they
   * are now: the face's edges (to show and snap to in the sketch), the sketch
   * moved with its face, and its linked lines, circles, arcs and points moved
   * to what they follow (re-solved, so what's constrained to them follows).
   * For the sketch being edited, also everything else it could use (other
   * sketches, every part's edges, seen square-on to it). What was found is
   * kept in this.links for the app. Old sketches (no face, no links) come back
   * as they are. `sketches`: the sketches before this one, as built.
   */
  private followSketch(feature: Feature, sketches: SketchMap = new Map()): Feature {
    const sk = feature.sketch!;
    const plane = sk.plane!;
    const facePick = plane.kind === "face" ? plane.face : undefined;
    const linked = sk.data.curves.filter((c) => "link" in c && c.link);
    const linkedPts = sk.data.points.filter((p) => p.link);
    if (!facePick && !linked.length && !linkedPts.length) return feature;
    let followed = plane;
    let faceLost = false;
    const edges: RefEdge[] = [];
    const sizeOf = (b: Bounds) => Math.hypot(b[1][0] - b[0][0], b[1][1] - b[0][1], b[1][2] - b[0][2]);
    if (facePick && plane.kind === "face") {
      const part = this.partOrContext(facePick.partId);
      // Found strictly: a face that's gone is reported, rather than the sketch jumping onto another face.
      let face: Face | null = null;
      if (part) {
        const faces = facesOf(part.shape);
        const fb = boundsOf(part.shape);
        const m = strictMatch(facePick.ref, faces.map((f) => faceRefOf(f, fb)), sizeOf(fb));
        face = m === null ? null : faces[m];
        faces.forEach((f) => f !== face && f.delete());
      }
      if (!face || !part) faceLost = true;
      else {
        try {
          const bounds = boundsOf(part.shape);
          const ref = faceRefOf(face, bounds);
          // The sketch moves with its face (along the face's normal; it keeps its directions).
          let frame = planeFrame(plane);
          const n = frame.n;
          const shift = (ref.center[0] - plane.origin[0]) * n[0] + (ref.center[1] - plane.origin[1]) * n[1] + (ref.center[2] - plane.origin[2]) * n[2];
          // Face centres are kept to 0.1 µm, so on a sloping face a tiny leftover never counts as a move (that would rebuild for ever).
          if (ref.surface === "PLANE" && Math.abs(shift) > 1e-3) {
            followed = { ...plane, origin: [plane.origin[0] + shift * n[0], plane.origin[1] + shift * n[1], plane.origin[2] + shift * n[2]], face: { ...facePick, ref } };
            frame = planeFrame(followed);
          }
          for (const e of edgesOf(face)) {
            try {
              const eref = edgeRefOf(e, bounds);
              const samples = eref.curve === "LINE" || eref.curve === "CIRCLE" ? undefined : Array.from({ length: 17 }, (_, i) => take(e.pointAt(i / 16)));
              const seen = projectEdge(frame, { partId: part.id, ref: eref }, samples);
              // A curved edge (a spline or an ellipse) carries its exact shape, so it can be used too.
              const sh = seen?.kind === "curve" ? edgeShape(e) : null;
              const shape = sh ? seeShape(frame, sh) : null;
              if (seen) edges.push(shape ? { ...seen, shape } : seen);
            } finally {
              e.delete();
            }
          }
        } finally {
          face.delete();
        }
      }
    }
    const frame = planeFrame(followed);
    // Linked curves: find each edge again on its part, or each curve in its sketch.
    const links: Record<string, RefEdge | null> = {};
    const pointLinks: Record<string, [number, number] | null> = {};
    // A spline or ellipse follows a curved edge by its exact shape (worked out with as many pieces as the spline has).
    const sameKind = (c: { type: string }, e: RefEdge | null) => (!e ? null : c.type === "spline" || c.type === "ellipse" ? (e.shape?.kind === c.type ? e : null) : e.kind === c.type ? e : null);
    const shaped = (c: SketchCurve, e: RefEdge | null, edge: Edge): RefEdge | null => {
      if (!e || (c.type !== "spline" && c.type !== "ellipse")) return e;
      // A spline is followed with as many pieces as it has (so its points keep their ids), unless that no longer keeps close
      // enough to the edge: then with as many as it takes (followLinks gives it new points in between).
      let sh = edgeShape(edge, c.type === "spline" ? (c.closed ? c.points.length : c.points.length - 1) : undefined, c.type === "ellipse");
      if (sh && c.type === "spline" && sh.miss > USE_TOLERANCE) sh = edgeShape(edge) ?? sh;
      // An ellipse may follow a circle or ellipse at a slant to the sketch (it's seen as an ellipse).
      const seen = sh ? (c.type === "ellipse" ? seeShapeAll(frame, sh) : seeShape(frame, sh)) : null;
      // An open edge that's now closed (or the other way round) isn't the same curve any more: it's lost.
      if (seen?.kind === "spline" && c.type === "spline" && shapeIsClosed(seen) !== c.closed) return null;
      return seen ? { ...e, shape: seen } : null;
    };
    const partLinked = linked.filter((c) => isPartLink((c as { link: CurveLink }).link));
    const partPoints = linkedPts.filter((p) => "partId" in p.link!);
    if (partLinked.length || partPoints.length) {
      const byPart = new Map<string, { curves: typeof linked; points: typeof linkedPts }>();
      const group = (id: string) => byPart.get(id) ?? byPart.set(id, { curves: [], points: [] }).get(id)!;
      for (const c of partLinked) group(((c as { link: CurveLink }).link as PartLink).partId).curves.push(c);
      for (const p of partPoints) group((p.link as { partId: string }).partId).points.push(p);
      for (const [partId, { curves, points }] of byPart) {
        const part = this.partOrContext(partId);
        if (!part) {
          for (const c of curves) links[c.id] = null;
          for (const p of points) pointLinks[p.id] = null;
          continue;
        }
        const all = edgesOf(part.shape);
        try {
          const bounds = boundsOf(part.shape);
          const refs = all.map((e) => edgeRefOf(e, bounds));
          // Only edges that could be the copy: lying in the sketch's face (when it's on one and that was found),
          // else at least flat to the sketch. Among those an edge may move further (a hole moved) and still be found.
          const height = (p: Vec3) => (p[0] - frame.origin[0]) * frame.n[0] + (p[1] - frame.origin[1]) * frame.n[1] + (p[2] - frame.origin[2]) * frame.n[2];
          const inFace = facePick && !faceLost;
          const candidates = refs.map((r) => {
            const hs = [height(r.a), height(r.b), height(r.mid)];
            const flat = Math.max(...hs) - Math.min(...hs) < 1e-3;
            return flat && (!inFace || Math.abs(hs[2]) < 1e-3) ? r : null;
          });
          // Intersect's curves: found again among where the plane cuts the part (or their face) now.
          const cutsBy = new Map<string, EdgeRef[] | null>();
          const cutsFor = (face?: FaceRef) => {
            const key = face ? JSON.stringify(face) : "";
            if (!cutsBy.has(key)) cutsBy.set(key, this.cutRefs(part, frame, face));
            return cutsBy.get(key)!;
          };
          curves.forEach((c) => {
            const link = (c as { link: CurveLink }).link as PartLink;
            if (link.cut) {
              const cuts = cutsFor(link.cut.face);
              const m = cuts ? strictMatch(link.ref, cuts, sizeOf(bounds), 0.3) : null;
              links[c.id] = m === null ? null : projectEdge(frame, { partId, ref: cuts![m] });
              return;
            }
            if (link.project) {
              // From anywhere on the part, seen square-on to the sketch.
              const m = strictMatch(link.ref, refs, sizeOf(bounds), 0.3);
              links[c.id] = m === null ? null : sameKind(c, shaped(c, seeEdge(frame, { partId, ref: refs[m] }, edgeSamples(all[m], refs[m])), all[m]));
              return;
            }
            const m = strictMatch(link.ref, candidates, sizeOf(bounds), 0.3);
            links[c.id] = m === null ? null : c.type === "spline" || c.type === "ellipse" ? sameKind(c, shaped(c, projectEdge(frame, { partId, ref: refs[m] }), all[m])) : projectEdge(frame, { partId, ref: refs[m] });
          });
          // Points following a corner, the middle or the centre of an edge, from anywhere on the part.
          // Points following a corner (Use on a vertex): found again among the part's corners.
          const corners = points.some((p) => p.link?.end === "corner") ? shapeCorners(part.shape) : [];
          points.forEach((p) => {
            if (p.link && "partId" in p.link && p.link.end === "corner") {
              const m = matchVertex(p.link.ref, corners, sizeOf(bounds));
              pointLinks[p.id] = m === null ? null : toSketch(frame, corners[m].p);
              return;
            }
            const link = p.link as { ref: EdgeRef; end: "a" | "b" | "centre" | "mid" | "pierce" };
            const m = strictMatch(link.ref, refs, sizeOf(bounds), 0.3);
            if (link.end === "pierce") {
              // Where the edge passes through the plane now: the place nearest where the point was, so it keeps to its own.
              pointLinks[p.id] = m === null ? null : nearestPlace((() => {
                    const walk = remembered(edgeAt(all[m]));
                    return edgePierces(frame, walk, refs[m].curve === "LINE" ? 1 : pierceSamples(walk, edgeSpans(all[m])));
                  })(), [p.x, p.y]);
              return;
            }
            const at = m === null ? null : edgePoint3(refs[m], link.end);
            pointLinks[p.id] = at ? toSketch(frame, at) : null;
          });
        } finally {
          all.forEach((e) => e.delete());
        }
      }
    }
    // Curves and points from other sketches: only ones earlier in the list are built yet (so a later one counts as not found).
    const sourceOf = (id: string): SourceSketch | null => {
      const f = sketches.get(id);
      return f?.sketch?.plane ? { id, name: f.name, plane: f.sketch.plane, data: f.sketch.data } : null;
    };
    // Curves and points following a curve feature (built earlier in the list): its edge "e<k>". When every link to
    // that curve still fits its edge k (there's an edge k of the right kind — an open one for ends, a round one for
    // centres) the numbers are trusted, however much the curve moved or grew. Otherwise (its pieces changed) each is
    // matched to the nearest edge of the right kind, measured after the move the fitting links show (`followCurves`).
    const curveLinked = new Set<string>();
    this.followCurveLinks(sk.data, linked, linkedPts, frame, links, pointLinks, curveLinked, sameKind, shaped);
    // Lines where planes cross the sketch, and the origin (planeRefs.ts): found again from the planes built so far.
    const planesNow = new Map([...this.planeFrames].map(([id, p]) => [id, p.frame]));
    for (const c of linked) {
      const link = (c as { link: CurveLink }).link;
      if (isPartLink(link) || curveLinked.has(c.id) || !isPlaneLink(link)) continue;
      curveLinked.add(c.id);
      links[c.id] = c.type === "line" ? seePlaneLink(frame, link, planesNow) : null;
    }
    for (const p of linkedPts) {
      const link = p.link!;
      if ("partId" in link || curveLinked.has(p.id) || !isPlaneLink(link)) continue;
      curveLinked.add(p.id);
      const seen = seePlaneLink(frame, link, planesNow);
      pointLinks[p.id] = seen?.kind === "point" ? seen.a : null;
    }
    for (const c of linked) {
      const link = (c as { link: CurveLink }).link;
      if (isPartLink(link) || curveLinked.has(c.id)) continue;
      const src = sourceOf(link.sketch);
      links[c.id] = src ? sameKind(c, seeSketchCurve(src, link.item, frame)) : null;
    }
    for (const p of linkedPts) {
      const link = p.link!;
      if ("partId" in link || curveLinked.has(p.id)) continue;
      const src = sourceOf(link.sketch);
      if (link.end === "pierce") pointLinks[p.id] = src ? nearestPlace(sketchCurvePierces(src, link.item, frame), [p.x, p.y]) : null;
      else pointLinks[p.id] = src ? sketchPointAt(src, link as typeof link & { end?: "mid" }, frame) : null;
    }
    const data = followLinks(sk.data, links, pointLinks);
    const changed = data !== sk.data || followed !== plane;
    this.links[feature.id] = {
      edges,
      links,
      ...(linkedPts.length ? { pointLinks } : {}),
      ...(followed !== plane ? { plane: followed } : {}),
      ...(faceLost ? { faceLost: true } : {}),
      ...(changed ? { sketch: { plane: followed, data } } : {}),
    };
    return changed ? { ...feature, sketch: { plane: followed, data } } : feature;
  }

  /** While a Part Studio is being built: what each sketch could snap to, kept for when it's opened (see sketchCandidates). */
  private snaps: Map<string, SketchSnap> | null = null;
  /** What decides the variables in this build (part of the candidates' cache key). */
  private buildShared = "";
  /** The last list of things to snap to, and what it was worked out from (opening a sketch and drawing in it reuses it). */
  private candidateCache: { key: string; list: RefEdge[]; version: number } | null = null;
  /** How many times the list has been worked out rather than reused (for tests). */
  candidateRuns = 0;

  /** Keep what a sketch could snap to, as things are where it sits in the list (copies of the parts are cheap: they share the shapes). */
  private recordSnap(feature: Feature, followed: Feature, sketches: SketchMap, features: Feature[]): void {
    if (!this.snaps || !followed.sketch?.plane) return;
    const old = this.snaps.get(feature.id);
    if (old) this.disposeSnaps(new Map([[feature.id, old]]));
    this.snaps.set(feature.id, {
      sketch: followed,
      index: features.indexOf(feature),
      features,
      earlier: [...sketches.entries()],
      parts: this.parts.map((p) => ({ id: p.id, shape: p.shape.clone() })),
      faceEdges: this.links[feature.id]?.edges ?? [],
      shared: this.buildShared,
    });
  }

  private disposeSnaps(snaps: Map<string, SketchSnap> | null | undefined): void {
    for (const snap of snaps?.values() ?? [])
      for (const p of snap.parts) {
        try {
          p.shape.delete();
        } catch {
          // already freed
        }
      }
    snaps?.clear();
  }

  /**
   * Everything a sketch can snap to besides its face's edges: every part's
   * edges as they were where the sketch sits in the list (seen square-on to
   * it), and every other sketch — those earlier in the list as built, later
   * ones as drawn (shown, but they say why they can't be used). Worked out
   * from the last build without building anything again, and kept while
   * nothing before the sketch (and no other sketch) changes, so opening a
   * sketch and drawing in it stay quick. Null when that sketch isn't built.
   */
  sketchCandidates(studioId: string, sketchId: string): RefEdge[] | null {
    return this.sketchCandidatesSince(studioId, sketchId)?.list ?? null;
  }

  /**
   * The same, numbered: `known` is the number of a list the app already has —
   * when that's still right, no list is sent back (they can be big).
   */
  sketchCandidatesSince(studioId: string, sketchId: string, known?: number): { version: number; list?: RefEdge[] } | null {
    const r = this.workOutCandidates(studioId, sketchId);
    if (!r) return null;
    return r.version === known ? { version: r.version } : { version: r.version, list: r.list };
  }

  private workOutCandidates(studioId: string, sketchId: string): { list: RefEdge[]; version: number } | null {
    const snap = this.builds.get(studioId)?.snaps.get(sketchId);
    const plane = snap?.sketch.sketch?.plane;
    if (!snap || !plane) return null;
    const frame = planeFrame(plane);
    const { features, index } = snap;
    const before = index >= 0 ? features.slice(0, index) : [];
    const later = index >= 0 ? features.slice(index + 1).filter((f) => f.type === "sketch" && !f.suppressed && f.sketch?.plane) : [];
    // (Parts shown in context, Edit in context, can be snapped to too.)
    const context = this.contextBuilds.get(studioId);
    const key = JSON.stringify([frame, before, later.map((f) => [f.id, f.name, f.sketch]), snap.shared, snap.faceEdges.map((e) => e.pick), context?.key ?? ""]);
    if (this.candidateCache?.key === key) return this.candidateCache;
    this.candidateRuns++;
    const out: RefEdge[] = [];
    const LIMIT = 20000;
    for (const part of [...snap.parts, ...(context?.parts ?? [])]) {
      if (out.length >= LIMIT) break;
      const all = edgesOf(part.shape);
      try {
        const bounds = boundsOf(part.shape);
        all.forEach((e) => {
          if (out.length >= LIMIT) return;
          const ref = edgeRefOf(e, bounds);
          // The face's own edges are already shown (and work as before).
          if (snap.faceEdges.some((f) => f.pick?.partId === part.id && sameRef(f.pick.ref, ref))) return;
          const seen = seeEdge(frame, { partId: part.id, ref }, edgeSamples(e, ref));
          if (seen) out.push(seen);
          // Where it passes through the sketch's plane (to snap to, or Pierce). A straight edge's ends say exactly where.
          const lerp = (f: number): Vec3 => [ref.a[0] + (ref.b[0] - ref.a[0]) * f, ref.a[1] + (ref.b[1] - ref.a[1]) * f, ref.a[2] + (ref.b[2] - ref.a[2]) * f];
          // Only edges that reach both sides of the plane (or touch it) are walked along: most don't, and walking a curve is slow.
          if (ref.curve === "LINE" || straddles(frame, boundsOf(e as unknown as Shape3D))) out.push(...(ref.curve === "LINE" ? edgePierceRefs(frame, { partId: part.id, ref }, lerp) : edgePierceRefs(frame, { partId: part.id, ref }, edgeAt(e), edgeSpans(e))));
        });
      } finally {
        all.forEach((e) => e.delete());
      }
    }
    // Curve features earlier in the list (as built), like part edges.
    const builtCurves = this.builds.get(studioId)?.curves;
    for (const f of before) {
      if (f.type !== "curve" || f.suppressed || out.length >= LIMIT) continue;
      const c = builtCurves?.get(f.id);
      if (!c?.wires.length) continue;
      const { refs, byItem } = this.curveFeatureRefs(f.id, f.name, c.wires, frame, { pierces: true });
      this.freeCurveRefs(byItem);
      out.push(...refs);
    }
    for (const [id, f] of snap.earlier) {
      if (id === sketchId || !f.sketch?.plane) continue;
      const src = { id, name: f.name, plane: f.sketch.plane, data: f.sketch.data };
      out.push(...sketchRefs(src, frame), ...sketchPierceRefs(src, frame));
    }
    for (const f of later) {
      const src = { id: f.id, name: f.name, plane: f.sketch!.plane!, data: f.sketch!.data, later: true };
      out.push(...sketchRefs(src, frame), ...sketchPierceRefs(src, frame));
    }
    const list = out.length > LIMIT ? out.slice(0, LIMIT) : out;
    this.candidateCache = { key, list, version: this.candidateRuns };
    return this.candidateCache;
  }

  /** Build one Part Studio's features into this.parts and this.tools; returns the features' problems. */
  /** Warnings from the latest `buildFeatures` (features built, but with something to tell). */
  private warnings: Record<string, string> = {};
  /** Notes from the latest `buildFeatures` (plain information, such as what Simplify did). */
  private notes: Record<string, string> = {};
  /** Move / copy features' turning points from the latest `buildFeatures` (for the triad in the 3D view). */
  private centres: Record<string, Vec3> = {};
  /** Simplify part results, by everything that went into them (simplifying a big part takes a while). */
  private simplified = new Map<string, { shapes: [string, Shape3D][]; note: string; error?: string }>();

  /**
   * Simplify part: each chosen part's shape tidied into real faces (see
   * simplify.ts). Kept between rebuilds by everything that went into it, as a
   * big part takes a few seconds.
   */
  private applySimplify(feature: Feature, features: Feature[]): { error?: string; note?: string } {
    const ids = feature.simplifyParts ?? [];
    if (!ids.length) return { error: "Click the parts to simplify." };
    const level = feature.simplify ?? "normal";
    const at = features.indexOf(feature);
    // By what shapes the features make: an imported file by its short key (not its whole contents), and no feature names.
    const key = JSON.stringify([
      features
        .slice(0, at + 1)
        .filter((f) => !f.suppressed)
        .map(({ name: _n, ...f }) => (f.import ? { ...f, import: importKey(f.import) } : f)),
      this.buildShared ?? "",
    ]);
    let done = this.simplified.get(key);
    if (!done) {
      const shapes: [string, Shape3D][] = [];
      const summaries: SimplifySummary[] = [];
      // (A failure is kept too, so it isn't tried again on every rebuild.)
      let failure: string | null = null;
      for (const p of this.parts.filter((x) => ids.includes(x.id))) {
        try {
          const r = simplifyShape(p.shape, level);
          shapes.push([p.id, r.shape]);
          summaries.push(r.summary);
        } catch (e) {
          shapes.forEach(([, x]) => x.delete());
          shapes.length = 0;
          summaries.length = 0;
          failure = describeError(e, "This part couldn't be simplified.");
          break;
        }
      }
      const note = summaries.length
        ? summaries.map((x) => simplifyReport(x)).join(" ")
        : "";
      const missing = ids.filter((id) => !this.parts.some((p) => p.id === id));
      const error = failure ?? (missing.length ? `${missing.length === 1 ? "One of its parts no longer exists" : "Some of its parts no longer exist"}. Edit this feature and pick again.` : null);
      done = { shapes, note, ...(error ? { error } : {}) };
      this.simplified.set(key, done);
      while (this.simplified.size > 6) {
        const [oldest, old] = this.simplified.entries().next().value as [string, { shapes: [string, Shape3D][] }];
        this.simplified.delete(oldest);
        old.shapes.forEach(([, x]) => x.delete());
      }
    } else {
      this.simplified.delete(key);
      this.simplified.set(key, done);
    }
    for (const [id, shape] of done.shapes) {
      const p = this.parts.find((x) => x.id === id);
      if (!p) continue;
      try {
        p.shape.delete();
      } catch {
        // already freed
      }
      p.shape = shape.clone();
      p.featureIds = [...p.featureIds, feature.id];
      delete p.meshKey;
    }
    return { ...(done.error ? { error: done.error } : {}), ...(done.note ? { note: done.note } : {}) };
  }

  /**
   * A rebuild stopped part-way (or failed): free what the Part Studio being
   * built had made so far, and mark the ones rebuilt in it to be built again
   * (their new parts were never handed back), so the next rebuild starts clean.
   */
  private forgetUnfinished(building: string | null, rebuilt: string[]): void {
    if (building) {
      this.disposeBuild({ key: "", parts: this.parts, tools: this.tools, errors: {}, links: {}, snaps: this.snaps ?? new Map() });
      this.snaps = null;
      // (Its old build was freed before it started.)
      this.builds.delete(building);
    }
    for (const id of rebuilt) {
      const b = this.builds.get(id);
      if (b) b.key = "";
    }
    this.parts = [];
    this.tools = new Map();
    this.links = {};
    this.studiosBuilt = new Set();
  }

  /** A copy of a part with its own handle on the shape (the shape itself is shared: OpenCascade never changes one). */
  private static copyPart(p: BuiltPart): BuiltPart {
    const { shape, faceMakers: _m, ...rest } = p;
    void _m;
    const copy = shape.clone();
    sameKey(copy, shape);
    return { ...structuredClone(rest), shape: copy };
  }

  /** Everything a build has made up to here (see BuildState), copied, with its own handles on the shapes. */
  private saveState(index: number, l: StateLocals): BuildState {
    const parts = this.parts.map((p) => GeometryEngine.copyPart(p));
    const state: BuildState = {
      index,
      parts,
      tools: [...this.tools].map(([id, t]) => [id, { ...t, shape: t.shape.clone() }]),
      curves: [...this.curves].map(([id, c]) => [id, { ...c, wires: c.wires.map((w) => w.clone() as Wire) }]),
      links: { ...this.links },
      errors: { ...l.featureErrors },
      warnings: { ...l.warnings },
      notes: { ...l.infoNotes },
      centres: structuredClone(this.centres),
      framePaths: structuredClone(this.framePaths),
      followed: structuredClone(this.followed),
      curveLines: structuredClone(this.curveLines),
      owned: structuredClone(this.owned),
      measured: structuredClone(this.measured),
      planeFrames: structuredClone([...this.planeFrames]),
      connectorFrames: structuredClone([...this.connectorFrames]),
      mergedInto: [...this.mergedInto],
      frameMembers: structuredClone([...this.frameMembers]),
      lastBuiltName: this.lastBuiltName,
      faceMakers: this.faceMakers.saveState(this.parts.map((p) => p.shape)),
      // Only what this build added to the scope (measured variables): the variables themselves are this build's.
      scope: Object.fromEntries(Object.entries(getCurrentScope()).filter(([k, v]) => l.startScope[k] !== v)),
      partCounter: l.partCounter,
      surfaceCounter: l.surfaceCounter,
      sketches: [...l.sketches],
      moved: [...l.moved],
      measuredNames: [...l.measuredNames],
      unmeasured: [...l.unmeasured],
      lastBuilt: l.lastBuilt,
      lastMoved: l.lastMoved,
      prefix: l.prefix,
    };
    return state;
  }

  /** Put a saved state back as the build's own (fresh handles: the state stays as it was, for next time). */
  private restoreState(st: BuildState): void {
    this.parts = st.parts.map((p) => GeometryEngine.copyPart(p));
    this.tools = new Map(st.tools.map(([id, t]) => [id, { ...t, shape: t.shape.clone() }]));
    // Shapes made in an earlier build were meshed for the view since (a mesh OpenCascade keeps on them): taken off, so
    // the features from here work on shapes just as a build from scratch has them.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const oc = getOC() as any;
    for (const s of [...this.parts.map((p) => p.shape), ...[...this.tools.values()].map((t) => t.shape)]) oc.BRepTools.Clean(s.wrapped, false);
    this.disposeCurves(this.curves);
    this.curves = new Map(st.curves.map(([id, c]) => [id, { ...c, wires: c.wires.map((w) => w.clone() as Wire) }]));
    this.links = { ...st.links };
    this.centres = structuredClone(st.centres);
    this.framePaths = structuredClone(st.framePaths);
    this.followed = structuredClone(st.followed);
    this.curveLines = structuredClone(st.curveLines);
    this.owned = structuredClone(st.owned);
    this.measured = structuredClone(st.measured);
    this.planeFrames = new Map(structuredClone(st.planeFrames));
    this.connectorFrames = new Map(structuredClone(st.connectorFrames));
    this.mergedInto = new Map(st.mergedInto);
    this.frameMembers = new Map(structuredClone(st.frameMembers) as [string, never][]);
    this.lastBuiltName = st.lastBuiltName;
    this.faceMakers = FaceMakers.fromState(st.faceMakers, this.parts.map((p) => p.shape));
    setCurrentScope({ ...getCurrentScope(), ...st.scope });
  }

  /**
   * Incremental rebuilds: each Part Studio's last build, kept as states before some of its features (see BuildState,
   * rebuildCache.ts). `incrementalOn` false (or anything going wrong) builds every Part Studio from scratch.
   */
  incrementalOn = true;
  private chains = new Map<string, BuildChain>();
  /** Where the last builds started from, by Part Studio (0 = from scratch; for tests and timings). */
  lastStarts: Record<string, number> = {};

  /** At most this many states kept in all (each holds its own handles on every part's shape at that point). */
  static readonly MOST_STATES = 60;

  /** OpenCascade's memory (bytes) past which no states are kept at all (WebAssembly's memory never shrinks). */
  static readonly MOST_MEMORY = 3 * 1024 ** 3;
  /** Set once OpenCascade's memory passed MOST_MEMORY: no more states are saved (they'd only be dropped again). */
  private statesOff = false;

  /** How much memory OpenCascade has taken (bytes), or null when it can't be told. */
  private static wasmBytes(): number | null {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const oc = getOC() as any;
      // (replicad-opencascadejs sets Module.wasmMemory; older Emscripten builds have only the heap views.)
      const buffer = oc.wasmMemory?.buffer ?? oc.HEAPU8?.buffer ?? oc.HEAP8?.buffer;
      return typeof buffer?.byteLength === "number" ? buffer.byteLength : null;
    } catch {
      return null;
    }
  }

  /** Past MOST_MEMORY: every kept state dropped and none saved from now on (true). Unknown memory: counts only. */
  private memoryFull(): boolean {
    if (!this.statesOff) {
      const bytes = GeometryEngine.wasmBytes();
      if (bytes === null || bytes <= GeometryEngine.MOST_MEMORY) return false;
      this.statesOff = true;
    }
    this.dropChains();
    return true;
  }

  private planBuild(studio: StudioInput, base: string): StepPlan | null {
    if (!this.incrementalOn || this.memoryFull()) {
      this.lastStarts[studio.id] = 0;
      return null;
    }
    try {
      const features = studio.features;
      const texts = featureTexts(features);
      const scope = getCurrentScope();
      const chain = this.chains.get(studio.id);
      let changed = 0;
      let from: BuildState | undefined;
      const same = chain ? samePrefix(chain.texts, texts) : 0;
      // (Words of features the same as last time are taken from then: a big imported file's JSON isn't read again.)
      const words = texts.map((t, i) => (i < same ? chain!.words[i] : wordsIn(t)));
      const keys = prefixKeys(base, { ...scope }, words);
      if (chain) {
        changed = same;
        // A variable's value changed: from the first feature naming it.
        for (let i = 0; i < changed; i++) if (keys(i + 1) !== chain.keys(i + 1)) {
          changed = i;
          break;
        }
        const places = [...chain.states.keys()].filter((k) => k <= changed && k <= features.length).sort((a, b) => b - a);
        for (const k of places) {
          if (keys(k) !== chain.keys(k)) continue;
          if (lens(features, texts, k) !== lens(chain.features, chain.texts, k)) continue;
          from = chain.states.get(k);
          break;
        }
      }
      const recent = chain && changed < texts.length ? withRecent(chain.recent, changed) : (chain?.recent ?? []);
      this.lastStarts[studio.id] = from?.index ?? 0;
      return { ...(from ? { from } : {}), keep: keptPlaces(features.length, changed, recent), kept: new Map(), ...(chain ? { snaps: chain.snaps } : {}), recent, texts, scope: { ...scope }, words, keys };
    } catch {
      this.dropChains();
      return null;
    }
  }

  /** After a Part Studio's build: its states replace the last build's (those still right for it are kept too). */
  private keepChain(studio: StudioInput, base: string, plan: StepPlan): void {
    const old = this.chains.get(studio.id);
    try {
      if (plan.failed) throw new Error("not kept");
      const features = studio.features;
      const texts = plan.texts!;
      const scope = plan.scope!;
      const states = plan.kept;
      // Earlier states of the last build that still hold for this one (nothing before them changed).
      const start = plan.from?.index ?? 0;
      if (old) {
        for (const [k, st] of old.states) {
          if (k > start || states.has(k) || !plan.keep.has(k)) continue;
          if (plan.keys!(k) !== old.keys(k) || lens(features, texts, k) !== lens(old.features, old.texts, k)) continue;
          states.set(k, st);
          old.states.delete(k);
        }
      }
      const snaps = new Map<string, { snap: SketchSnap; copied: boolean }>();
      for (const [id, snap] of this.snaps ?? []) {
        snaps.set(id, { snap: { ...snap, features: [], parts: snap.parts.map((x) => ({ id: x.id, shape: x.shape.clone() })) }, copied: snap.features !== features });
      }
      if (old) this.freeChain(old);
      this.chains.set(studio.id, { texts, features, base, scope, states, recent: plan.recent ?? [], snaps, words: plan.words!, keys: plan.keys! });
      this.trimChains(studio.id);
    } catch {
      plan.kept.forEach((st) => GeometryEngine.freeState(st));
      if (old) this.freeChain(old);
      this.chains.delete(studio.id);
    }
  }

  private freeChain(c: BuildChain): void {
    c.states.forEach((st) => GeometryEngine.freeState(st));
    c.states.clear();
    this.disposeSnaps(new Map([...c.snaps].map(([id, s]) => [id, s.snap])));
    c.snaps.clear();
  }

  /** Keep within MOST_STATES (the Part Studios built longest ago lose theirs first) and within the memory OpenCascade has. */
  private trimChains(latest: string): void {
    if (this.memoryFull()) return;
    // Most recently built last.
    const c = this.chains.get(latest);
    if (c) {
      this.chains.delete(latest);
      this.chains.set(latest, c);
    }
    let total = [...this.chains.values()].reduce((n, x) => n + x.states.size, 0);
    for (const [id, x] of this.chains) {
      if (total <= GeometryEngine.MOST_STATES || id === latest) break;
      total -= x.states.size;
      this.freeChain(x);
      this.chains.delete(id);
    }
  }

  /** Forget every kept state (the next builds are from scratch). */
  dropChains(): void {
    for (const c of this.chains.values()) this.freeChain(c);
    this.chains.clear();
  }

  /** Free a saved state's handles. */
  private static freeState(st: BuildState): void {
    const free = (x: { delete(): void }) => {
      try {
        x.delete();
      } catch {
        // already freed
      }
    };
    st.parts.forEach((p) => free(p.shape));
    st.tools.forEach(([, t]) => free(t.shape));
    st.curves.forEach(([, c]) => c.wires.forEach(free));
  }

  private buildFeatures(features: Feature[]): Record<string, string> {
    const steps = this.featureSteps(features);
    let r = steps.next();
    while (!r.done) r = steps.next();
    return r.value;
  }

  /** Build a list of features (see buildFeatures), yielding before each one. */
  private *featureSteps(features: Feature[], plan?: StepPlan): Generator<void, Record<string, string>, void> {
    const featureErrors: Record<string, string> = {};
    const warnings: Record<string, string> = {};
    this.warnings = warnings;
    const infoNotes: Record<string, string> = {};
    this.notes = infoNotes;
    this.centres = {};
    this.framePaths = {};
    let partCounter = 0;
    let surfaceCounter = 0;
    const sketches: SketchMap = new Map();
    // Newer Plane features and mate connectors, where they're found this build (things on them follow).
    this.followed = {};
    this.planeFrames = new Map();
    this.disposeCurves(this.curves);
    this.curves = new Map();
    this.curveLines = {};
    this.connectorFrames = new Map();
    this.owned = {};
    this.lastBuiltName = "";
    this.mergedInto = new Map();
    this.frameMembers = new Map();
    const moved = new Map<string, SketchPlane>();
    const listed = features;
    // Measured variables (see measuredVariable.ts): each one's value joins the scope where it sits, for the features after it.
    this.measured = {};
    const known = new Set(Object.keys(getCurrentScope()));
    const measuredHere = measuredFeatures(listed);
    for (const n of known) measuredHere.delete(n);
    const measuredNames = new Set<string>();
    const unmeasured = new Map<string, string>();
    // Measured variables switched off, and names measured only in other Part Studios: their users say so plainly.
    const switchedOff = new Map(listed.filter((f) => f.type === "variable" && f.suppressed && f.measured?.name && !known.has(f.measured.name) && !measuredHere.has(f.measured.name)).map((f) => [f.measured!.name, f.name] as const));
    const elsewhere = [...this.measuredInStudios].filter((n) => !known.has(n) && !measuredHere.has(n) && !switchedOff.has(n));
    // Which feature made each face (see faceMakers.ts): looked at after each feature.
    this.faceMakers = new FaceMakers();
    let lastBuilt: string | null = null;
    // A Move / copy that moves parts without copying them: their faces keep their makers.
    let lastMoved = false;

    // A cut or add that turns out to change nothing (a Remove pointing out into the air): said as a warning.
    let unchanged: ChangeWatch | null = null;
    const settleWatch = () => {
      if (unchanged && !featureErrors[unchanged.id]) {
        const note = this.noChangeNote(unchanged);
        if (note) warnings[unchanged.id] = warnings[unchanged.id] ? `${warnings[unchanged.id]} ${note}` : note;
      }
      unchanged = null;
    };

    // Built on from a state kept by an earlier build (see BuildState): everything as it stood before feature `start`.
    const startScope = { ...getCurrentScope() };
    let start = 0;
    const from = plan?.from;
    if (from) {
      this.restoreState(from);
      Object.assign(featureErrors, from.errors);
      Object.assign(warnings, from.warnings);
      Object.assign(infoNotes, from.notes);
      partCounter = from.partCounter;
      surfaceCounter = from.surfaceCounter;
      for (const [k, v] of from.sketches) sketches.set(k, v);
      for (const [k, v] of from.moved) moved.set(k, v);
      from.measuredNames.forEach((n) => measuredNames.add(n));
      for (const [k, v] of from.unmeasured) unmeasured.set(k, v);
      lastBuilt = from.lastBuilt;
      lastMoved = from.lastMoved;
      if (from.prefix) features = [...from.prefix, ...listed.slice(from.index)];
      // Sketches before it: what they could snap to, as they were (their lists of features as this build has them).
      if (this.snaps && plan?.snaps) {
        for (const [id, kept] of plan.snaps) {
          if (kept.snap.index < 0 || kept.snap.index >= from.index) continue;
          this.snaps.set(id, { ...kept.snap, shared: this.buildShared, features: kept.copied ? features : listed, parts: kept.snap.parts.map((x) => ({ id: x.id, shape: x.shape.clone() })) });
        }
      }
      start = from.index;
    }
    const keepHere = (index: number) => {
      if (!plan?.keep.has(index) || plan.failed) return;
      try {
        plan.kept.set(index, this.saveState(index, { featureErrors, warnings, infoNotes, partCounter, surfaceCounter, sketches, moved, measuredNames, unmeasured, lastBuilt, lastMoved, prefix: features === listed ? null : features.slice(0, index), startScope }));
      } catch {
        // Something unexpected: keep no more states in this build (it goes on as it always did).
        plan.failed = true;
      }
    };

    for (let index = start; index < listed.length; index++) {
      settleWatch();
      keepHere(index);
      const feature = this.followedFeature(listed[index], moved);
      if (feature !== listed[index]) {
        if (features === listed) features = [...listed];
        features[index] = feature;
      }
      if (feature.type === "loft") loftCurves.set(features, (id) => this.curves.get(id));
      if (feature.suppressed) continue;
      if (lastBuilt) this.faceMakers.after(lastBuilt, this.parts, lastMoved);
      lastBuilt = feature.id;
      lastMoved = feature.type === "transform" && !feature.transform?.copy;
      // A safe place to stop: between features.
      yield;
      // Mate connectors whose part was merged into another (a Boolean, an Add joining parts) belong to that one now.
      this.reassignOwners();
      this.lastBuiltName = feature.name;
      if (watchesChange(feature, features)) unchanged = this.watchChange(feature);
      if (measuredHere.size || switchedOff.size || elsewhere.length) {
        // A measured variable used before it's measured (or when it couldn't be, or is switched off, or is another
        // Part Studio's): said plainly.
        const used = namesUsedBy(feature);
        const early = used.find((n) => measuredHere.has(n) && !measuredNames.has(n) && measuredHere.get(n)!.id !== feature.id);
        const off = used.find((n) => switchedOff.has(n));
        const other = used.find((n) => elsewhere.includes(n));
        if (early) {
          featureErrors[feature.id] = unmeasured.has(early) ? notMeasuredMessage(early, unmeasured.get(early)!) : tooEarlyMessage(early, measuredHere.get(early)!.name);
          continue;
        }
        if (off) {
          featureErrors[feature.id] = switchedOffMessage(off, switchedOff.get(off)!);
          continue;
        }
        if (other) {
          featureErrors[feature.id] = otherStudioMessage(other);
          continue;
        }
      }
      if (feature.type === "variable") {
        const r = this.applyMeasured(feature, known, measuredNames);
        const name = feature.measured?.name;
        if (typeof r === "string") {
          featureErrors[feature.id] = r;
          if (name) unmeasured.set(name, feature.name);
        } else {
          setCurrentScope({ ...getCurrentScope(), [r.name]: r.value, ...(r.angle ? { [ANGLE_KEY(r.name)]: 1 } : {}) });
          measuredNames.add(r.name);
          this.measured[feature.id] = r;
        }
        continue;
      }
      if (feature.type === "mateConnector") {
        const err = this.placeConnector(feature, sketches, features, moved);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "curve") {
        const err = this.buildCurve(feature, sketches, features);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "plane" && feature.planeDef && isMorePlaneMode(feature.planeDef.mode)) {
        const err = this.placeMorePlane(feature, sketches, features, moved);
        if (err) featureErrors[feature.id] = err;
        else {
          const at = moved.get(feature.id);
          if (at) this.planeFrames.set(feature.id, { id: feature.id, name: feature.name, frame: planeFrame(at) });
        }
        continue;
      }
      if (feature.type === "plane") {
        // Construction planes make no solid; just say if one can't be placed.
        const { values, errors } = resolveParams(feature);
        const bad = FEATURE_DEFS.plane.params.find((p) => errors[p.key]);
        const frame = feature.planeDef ? planeFeatureFrame(feature.planeDef, values) : "Choose what the plane is based on.";
        if (bad) featureErrors[feature.id] = `${bad.label}: ${errors[bad.key]}`;
        else if (typeof frame === "string") featureErrors[feature.id] = frame;
        // Based on a plane that follows the model: it follows too (and so does anything on it, in this same build).
        else if (feature !== listed[index]) this.place(moved, feature, frame);
        if (!bad && typeof frame !== "string") this.planeFrames.set(feature.id, { id: feature.id, name: feature.name, frame });
        continue;
      }
      if (feature.type === "sketch") {
        // Sketches make no solid themselves; extrudes later in the list use them.
        if (!feature.sketch?.plane) featureErrors[feature.id] = "Pick a plane or flat face to sketch on.";
        else {
          // Dimensions using measured variables: solved again with the values measured in this build.
          let solved = feature;
          if (measuredNames.size && feature.sketch.data.constraints.some((c) => c.value !== undefined && namesIn(c.value).some((n) => measuredNames.has(n)))) {
            const r = solveSketch(feature.sketch.data);
            if (!r.ok) {
              featureErrors[feature.id] = "This sketch can't be solved with the measured variables' values as they are now. Check its dimensions.";
              continue;
            }
            solved = { ...feature, sketch: { ...feature.sketch, data: r.sketch } };
          }
          // Horizontal/vertical lines exactly level (older files kept a hair-off solve, which made fillets fail).
          const level = levelSketch(solved.sketch!.data);
          const followed = this.followSketch(level === solved.sketch!.data ? solved : { ...solved, sketch: { ...solved.sketch!, data: level } }, sketches);
          if (solved !== feature && !this.links[feature.id]?.sketch)
            this.links[feature.id] = { ...(this.links[feature.id] ?? { edges: [], links: {} }), sketch: { plane: followed.sketch?.plane ?? feature.sketch.plane, data: followed.sketch!.data } };
          // On a plane or mate connector that follows the model: the app shows (and edits) it where it's built.
          if (feature !== listed[index] && feature.sketch.plane !== listed[index].sketch?.plane && !this.links[feature.id]?.plane) {
            this.links[feature.id] = { ...(this.links[feature.id] ?? { edges: [], links: {} }), plane: followed.sketch?.plane ?? feature.sketch.plane };
          }
          this.recordSnap(feature, followed, sketches, features);
          sketches.set(feature.id, followed);
          const problem = linkProblem(this.links[feature.id], feature.sketch.data);
          if (problem) featureErrors[feature.id] = problem;
        }
        continue;
      }
      const def = FEATURE_DEFS[feature.type];
      if (!def) {
        featureErrors[feature.id] = "JuraCAD doesn't know this kind of feature.";
        continue;
      }
      if (isPickFeature(feature.type)) {
        const err = feature.type === "shell" ? this.applyShell(feature) : this.applyEdgeFeature(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "wrap" && feature.wrap?.mode === "imprint") {
        const err = this.applyWrapImprint(feature, sketches);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "split" && feature.splitDef?.mode === "face") {
        const err = this.applySplitFace(feature, sketches);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "modifyFillet") {
        const err = this.applyModifyFillet(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "split") {
        const r = this.applySplit(feature, partCounter + 1);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.newPart) partCounter++;
        continue;
      }
      if (feature.type === "thicken") {
        const r = this.applyThicken(feature, partCounter + 1);
        if (r.error) featureErrors[feature.id] = r.error;
        // (A merge scope's Add can make several new parts.)
        partCounter += r.newParts ?? (r.newPart ? 1 : 0);
        continue;
      }
      if (feature.type === "sheetMetal") {
        const r = this.applySheetMetal(feature, sketches, partCounter + 1);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.newPart) partCounter++;
        continue;
      }
      if (feature.type === "extendSurface") {
        const err = this.applyExtendSurface(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "bend" || feature.type === "jog") {
        const err = this.applyLineBend(feature, sketches);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "tab") {
        const err = this.applyTab(feature, sketches);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "cornerBreak") {
        const err = this.applyCornerBreak(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "flange" || feature.type === "hem") {
        const err = this.applyFlange(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "thread") {
        const err = this.applyThread(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "fullRound") {
        const err = this.applyFullRound(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "draft" && feature.draftDef) {
        const r = this.applyDraftMore(feature);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.note) infoNotes[feature.id] = r.note;
        continue;
      }
      if (feature.type === "draft" || feature.type === "moveFace" || feature.type === "replaceFace" || feature.type === "deleteFace") {
        const err = this.applyFaceEdit(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "rib") {
        const err = this.applyRib(feature, sketches, partCounter, (n) => (partCounter += n));
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "simplify") {
        const r = this.applySimplify(feature, features);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.note) infoNotes[feature.id] = r.note;
        continue;
      }
      if (feature.type === "composite") {
        const err = this.applyComposite(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "frame" || feature.type === "trimFrame" || feature.type === "gusset") {
        const err = feature.type === "frame" ? this.applyFrame(feature, sketches, features) : feature.type === "trimFrame" ? this.applyTrimFrame(feature) : this.applyGusset(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "deletePart") {
        const ids = feature.deleteParts ?? [];
        if (!ids.length) {
          featureErrors[feature.id] = "Click the parts to delete.";
          continue;
        }
        const missing = ids.filter((id) => !this.parts.some((p) => p.id === id));
        for (const p of this.parts.filter((x) => ids.includes(x.id))) {
          try {
            p.shape.delete();
          } catch {
            // already freed
          }
        }
        this.parts = this.parts.filter((p) => !ids.includes(p.id));
        if (missing.length) featureErrors[feature.id] = `${missing.length === 1 ? "One of its parts no longer exists" : "Some of its parts no longer exist"}. Edit this feature and pick again.`;
        continue;
      }
      if (feature.type === "boolean") {
        const err = this.applyBoolean(feature);
        if (err) featureErrors[feature.id] = err;
        continue;
      }
      if (feature.type === "transform") {
        this.lastMotion = null;
        const r = this.applyTransform(feature, partCounter + 1);
        if (r.error) featureErrors[feature.id] = r.error;
        else if (r.note) warnings[feature.id] = r.note;
        if (r.newPart) partCounter++;
        // Mate connectors owned by the moved part go with it (not with a copy).
        else if (!r.error && this.lastMotion && feature.transform?.partId) this.moveOwnedConnectors(feature.transform.partId, this.lastMotion, moved, features);
        continue;
      }
      if (feature.type === "mirror" && feature.mirror?.part !== undefined) {
        const r = this.applyMirrorPart(feature, partCounter + 1, features);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.newPart) partCounter++;
        continue;
      }
      if (isPatternFeature(feature.type)) {
        const r = this.applyPattern(feature, features, partCounter);
        if (r.error) featureErrors[feature.id] = r.error;
        partCounter += r.newParts ?? 0;
        continue;
      }

      const { values, errors } = resolveParams(feature);
      // (A Wrap surface has no thickness: its hidden depth box isn't checked.)
      const noDepth = feature.type === "wrap" && feature.wrap?.mode === "surface";
      const badParam = def.params.find((p) => errors[p.key] && !(noDepth && p.key === "depth"));
      if (badParam) {
        featureErrors[feature.id] = `${badParam.label}: ${errors[badParam.key]}`;
        continue;
      }

      // Face blend: a new surface, or the faces it touches trimmed and joined to it, or a solid's edge rounded.
      if (feature.type === "faceBlend") {
        const r = this.applyFaceBlend(feature, values.radius, surfaceCounter + 1);
        if (r.error) featureErrors[feature.id] = r.error;
        if (r.newSurface) surfaceCounter++;
        continue;
      }
      // Surfaces are always new parts; Enclose closes surfaces up into a solid.
      if (feature.surface || feature.type === "fill" || feature.type === "offsetSurface" || feature.type === "enclose" || feature.type === "ruled" || feature.type === "boundary" || (feature.type === "wrap" && feature.wrap?.mode === "surface")) {
        if (feature.type === "enclose") {
          const r = this.applyEnclose(feature, partCounter + 1);
          if (r.error) featureErrors[feature.id] = r.error;
          if (r.newPart) partCounter++;
          continue;
        }
        try {
          const skin = feature.type === "boundary" ? this.boundaryShape(feature, sketches, features) : buildSolid(feature, values, sketches, features, this.parts, this.threadedHoles, undefined, this.pathLookup(features, sketches));
          surfaceCounter++;
          this.tools.set(feature.id, { shape: skin.clone(), operation: "new", partId: feature.id });
          this.parts.push({ id: feature.id, name: `Surface ${surfaceCounter}`, featureIds: [feature.id], shape: skin, surface: true });
        } catch (e) {
          featureErrors[feature.id] = describeError(e, `Couldn't make this ${def.label.toLowerCase()}.`);
        }
        continue;
      }
      // Wrap goes on the part whose face it's wrapped round; everything else on the latest solid part.
      const wrapOn = feature.type === "wrap" ? this.parts.find((p) => p.id === feature.picks?.find((x) => x.ref.kind === "face")?.partId) : undefined;
      let target = wrapOn ?? [...this.parts].reverse().find((p) => !p.surface);
      // Onshape-style cuts (features made since separate pieces became parts): every solid part the cut reaches.
      // Intersect too, for features made since then (`intersectAll`): it keeps the overlap in every part it reaches.
      const cutsAll =
        !wrapOn &&
        this.parts.filter((p) => !p.surface).length > 1 &&
        ((!!feature.apart && feature.operation === "remove") || (!!feature.intersectAll && feature.operation === "intersect"));
      // Merge scope (Onshape's): only the chosen parts are joined, cut or intersected.
      const scoped = !wrapOn && feature.mergeScope !== undefined && (feature.operation === "add" || feature.operation === "remove" || feature.operation === "intersect");
      let scopeParts: BuiltPart[] | undefined;
      const scopeNotes: string[] = [];
      if (scoped) {
        const sc = this.scopeOf(feature);
        if ("error" in sc) {
          featureErrors[feature.id] = sc.error;
          continue;
        }
        scopeParts = sc.parts;
        if (sc.warning) scopeNotes.push(sc.warning);
        target = scopeParts[scopeParts.length - 1];
      }
      if (feature.operation !== "new" && !target) {
        featureErrors[feature.id] =
          feature.type === "hole"
            ? "There's no part to drill into yet. Make a part first."
            : feature.operation === "add"
            ? "There's no part to add to yet. Use New for the first solid."
            : "There's no part to remove from yet. Use New for the first solid.";
        continue;
      }

      // A hole with modelled threads is slow to cut: reuse the result while nothing before it (or it) has changed.
      const at = features.indexOf(feature);
      const threadKey =
        feature.type === "hole" &&
        feature.hole?.modelThread &&
        target &&
        // Sheet metal cuts are also traced for the flat pattern, so they're always done afresh.
        !(cutsAll || scoped ? (scopeParts ?? this.parts).some((p) => p.sheet && !p.surface) : target.sheet) &&
        !features.slice(0, at).some((f) => f.type === "derived")
          ? JSON.stringify([getCurrentScope(), features.slice(0, at + 1)])
          : null;
      const done = threadKey ? this.threadedResults.get(threadKey) : undefined;
      // (The key is the whole list up to here, so the same parts are there and reached as when it was cut.)
      if (done && target && done.shapes.every(([id]) => this.parts.some((p) => p.id === id))) {
        this.threadedReused++;
        for (const [id, shape] of done.shapes) {
          const part = this.parts.find((p) => p.id === id)!;
          part.shape.delete();
          part.shape = shape.clone();
          part.featureIds.push(feature.id);
        }
        this.tools.set(feature.id, { shape: done.tool.clone(), operation: "remove", partId: done.partId });
        if (done.error) featureErrors[feature.id] = done.error;
        continue;
      }

      let tool: Shape3D;
      const notes: string[] = [...scopeNotes];
      try {
        // (A scoped hole measures its depth in the chosen parts only.)
        const partsFor = feature.type === "hole" && scopeParts ? scopeParts : this.parts;
        tool = feature.type === "derived" ? this.derivedSolid(feature, values) : buildSolid(feature, values, sketches, features, partsFor, this.threadedHoles, notes, this.pathLookup(features, sketches));
      } catch (e) {
        featureErrors[feature.id] = describeError(e, `Couldn't make this ${def.label.toLowerCase()}.`);
        continue;
      }
      // An outline that's an offset crossing itself: built, but probably not as meant.
      if ((feature.type === "extrude" || feature.type === "revolve") && feature.sketchRef && !feature.thin) {
        const uses = [{ sketch: feature.sketchRef, areas: feature.areas }, ...(feature.moreAreas ?? [])];
        for (const u of uses) {
          const data = sketches.get(u.sketch)?.sketch?.data;
          const note = data ? crossingOutlineNote(data, u.areas as (number | string)[][] | undefined) : null;
          if (note && !notes.includes(note)) notes.push(note);
        }
      }
      // Built, but with something to tell (a lost extra sketch): a warning, not a failure.
      if (notes.length) warnings[feature.id] = notes.join(" ");

      if (feature.type === "import" && feature.simplify && feature.import) {
        const report = importReport(feature.import, feature.simplify, featureImportFactor(feature, values.scale));
        if (report) infoNotes[feature.id] = report;
      }
      if (feature.operation === "new" && feature.type === "import") {
        // A STEP file may hold several parts: each solid becomes its own part, and any surfaces one surface part.
        this.tools.set(feature.id, { shape: tool.clone(), operation: "new", partId: feature.id });
        const solids = solidsOf(tool);
        // (Scaled imports: the same file at another size is another mesh.)
        const factor = featureImportFactor(feature, values.scale);
        const key = importCacheKey(feature.import!, feature.simplify) + scaleKey(factor);
        solids.forEach((solid, i) => {
          partCounter++;
          const id = i === 0 ? feature.id : `${feature.id}~${i + 1}`;
          this.parts.push({ id, name: `Part ${partCounter}`, featureIds: [feature.id], shape: solid, meshKey: `${key}#${i}` });
        });
        const skin = importedSurface(feature.import!, feature.simplify, factor);
        if (skin) {
          surfaceCounter++;
          const id = solids.length === 0 ? feature.id : `${feature.id}~${solids.length + 1}`;
          this.parts.push({ id, name: `Surface ${surfaceCounter}`, featureIds: [feature.id], shape: skin, surface: true, meshKey: `${key}#s` });
        }
        tool.delete();
        continue;
      }

      if (scoped && scopeParts) {
        const error = this.applyScoped(feature, tool, scopeParts, partCounter, features, threadKey, () => buildSolid({ ...feature, hole: feature.hole && { ...feature.hole, modelThread: undefined } }, values, sketches, features, scopeParts!));
        if (typeof error === "number") partCounter += error;
        else if (error) featureErrors[feature.id] = error;
        tool.delete();
        continue;
      }
      if (cutsAll) {
        const hits = this.partsReached(tool);
        if (hits.length === 1) target = hits[0];
        else if (hits.length > 1) {
          const error = this.cutParts(feature, tool, hits, () => buildSolid({ ...feature, hole: feature.hole && { ...feature.hole, modelThread: undefined } }, values, sketches, features, this.parts), threadKey);
          if (error) featureErrors[feature.id] = error;
          tool.delete();
          continue;
        } else if (feature.operation === "intersect") {
          featureErrors[feature.id] = "This doesn't overlap any part, so nothing would be left. Check its direction (Flip), depth and where the sketch is.";
          tool.delete();
          continue;
        }
        // Reaching no part: the latest part, so the usual "doesn't reach any part" message is given.
      }
      // Onshape-style (features made since separate pieces became parts): each separate piece is a part.
      if (feature.operation === "new" && feature.apart) {
        const pieces = solidsOf(tool);
        if (pieces.length > 1) {
          this.tools.set(feature.id, { shape: tool.clone(), operation: "new", partId: feature.id });
          pieces.forEach((solid, i) => {
            partCounter++;
            this.parts.push({ id: i === 0 ? feature.id : `${feature.id}~${i + 1}`, name: `Part ${partCounter}`, featureIds: [feature.id], shape: solid });
          });
          tool.delete();
          continue;
        }
        pieces.forEach((p) => p.delete());
      }
      if (feature.operation === "add" && feature.apart && target) {
        try {
          const made = this.addApart(feature, tool, target, partCounter);
          partCounter += made;
        } catch (e) {
          featureErrors[feature.id] = describeError(e, "Couldn't merge this into the part.");
        } finally {
          tool.delete();
        }
        continue;
      }

      if (feature.operation === "new") {
        partCounter++;
        this.tools.set(feature.id, { shape: tool.clone(), operation: "new", partId: feature.id });
        // Fasteners are named for what they are ("M6 × 20 hex bolt"); derived parts keep their name.
        const name =
          feature.type === "fastener" && feature.fastener
            ? fastenerName(feature.fastener.kind, feature.fastener.size, values.length)
            : feature.type === "derived" && feature.derived
              ? (this.derivedSource(feature)?.name ?? `Part ${partCounter}`)
              : `Part ${partCounter}`;
        this.parts.push({ id: feature.id, name, featureIds: [feature.id], shape: tool, ...(feature.type === "fastener" ? { threads: fastenerThreads(feature, values) } : {}) });
        continue;
      }

      try {
        if (!target) throw new Error("There's no part to change yet.");
        let result = feature.operation === "add" ? target.shape.fuse(tool) : feature.operation === "intersect" ? (target.shape.intersect(tool) as Shape3D) : target.shape.cut(tool);
        if (solidsOf(result).length === 0) {
          result.delete();
          throw new Error(feature.operation === "intersect" ? "This doesn't overlap the part, so nothing would be left." : "This would remove the whole part.");
        }
        // A modelled thread must leave one sound piece with less in it; if not, drill the plain hole and say so.
        // (Checked against the plain hole: the thread can only take more away.)
        if (feature.type === "hole" && feature.hole?.modelThread) {
          const plain = buildSolid({ ...feature, hole: { ...feature.hole, modelThread: undefined } }, values, sketches, features, this.parts);
          const plainResult: Shape3D = target.shape.cut(plain);
          if (this.soundCut(plainResult, result)) {
            plain.delete();
            plainResult.delete();
          } else {
            result.delete();
            tool.delete();
            tool = plain;
            result = plainResult;
            featureErrors[feature.id] = "The hole is drilled, but its thread couldn't be cut cleanly here (too little room past it, perhaps). Untick \"Model the thread\", or change the thread depth.";
          }
        }
        // An exact Wrap's raised shapes must sit on the round face: any off it (past a partial face's edge, beyond
        // the rod's end) would float beside the part as separate lumps. Engraved ones off it cut nothing: say so.
        const exactWrap = feature.type === "wrap" && !!feature.wrap;
        if (exactWrap && feature.operation === "add" && solidCount(result) > solidCount(target.shape)) {
          result.delete();
          throw new Error("Some of the wrapped shapes don't sit on the round face, so they'd float off the part. Move them onto the face (Move round / Move along), or make them smaller.");
        }
        const wrapMissed = exactWrap && feature.operation === "remove" && Math.abs(measureVolume(target.shape) - measureVolume(result)) < 1e-9;
        // An extrude cut that's nowhere near any part is almost always a mistake: say so (it still counts, so
        // patterns and mirrors of it — a seed cut off the part — keep working).
        const missed =
          feature.type === "extrude" &&
          feature.operation === "remove" &&
          !features.some((f) => (f.pattern?.sources ?? f.mirror?.sources ?? []).includes(feature.id)) &&
          !this.parts.some((p) => !p.surface && boxesOverlap(boundsOf(p.shape), boundsOf(tool))) &&
          Math.abs(measureVolume(target.shape) - measureVolume(result)) < 1e-9;
        target.shape.delete();
        target.shape = result;
        target.featureIds.push(feature.id);
        this.tools.set(feature.id, { shape: tool.clone(), operation: feature.operation, partId: target.id });
        if (target.sheet && feature.operation === "remove") this.traceSheetCut(target, feature.id, tool);
        if (wrapMissed) featureErrors[feature.id] = "The wrapped shapes don't reach the round face here, so nothing is engraved. Move them onto the face (Move round / Move along).";
        if (missed)
          featureErrors[feature.id] = feature.apart
            ? "This doesn't reach any part, so it cuts nothing. Check the direction (Flip), the depth and where the sketch is."
            : `This doesn't reach any part, so it cuts nothing (Remove cuts the latest part, ${target.name}). Check the direction (Flip), the depth and where the sketch is.`;
        if (threadKey) this.rememberThreaded(threadKey, [[target.id, result]], tool, target.id, featureErrors[feature.id]);
      } catch (e) {
        featureErrors[feature.id] = describeError(
          e,
          feature.operation === "add" ? "Couldn't merge this into the part." : feature.operation === "intersect" ? "Couldn't intersect this with the part." : "Couldn't cut this from the part.",
        );
      } finally {
        tool.delete();
      }
    }

    settleWatch();
    keepHere(listed.length);
    if (lastBuilt) this.faceMakers.after(lastBuilt, this.parts, lastMoved);
    for (const p of this.parts) p.faceMakers = this.faceMakers;
    return featureErrors;
  }

  /** Volumes and face counts of shapes already measured (a part's shape object is replaced whenever it changes). */
  private shapeSizes = new WeakMap<Shape3D, { volume: number; faces: number }>();
  private sizeOf(shape: Shape3D): { volume: number; faces: number } {
    let m = this.shapeSizes.get(shape);
    if (!m) {
      let volume = NaN;
      let faces = -1;
      try {
        volume = measureVolume(shape);
        const oc = getOC();
        const ex = new oc.TopExp_Explorer(shape.wrapped, oc.TopAbs_ShapeEnum.TopAbs_FACE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
        try {
          faces = 0;
          for (; ex.More(); ex.Next()) faces++;
        } finally {
          ex.delete();
        }
      } catch {
        volume = NaN;
      }
      m = { volume, faces };
      this.shapeSizes.set(shape, m);
    }
    return m;
  }

  /** The solid parts as they are before a feature that should change them. */
  private watchChange(feature: Feature): ChangeWatch {
    return { id: feature.id, operation: feature.operation, ...(feature.type === "hole" ? { hole: true } : {}), parts: this.parts.filter((p) => !p.surface).map((p) => ({ id: p.id, shape: p.shape, ...this.sizeOf(p.shape) })), count: this.parts.length };
  }

  /**
   * "This doesn't change anything" when every solid part is as it was (same parts, same volumes, as many faces), else
   * null. The face count tells a tiny hole in a big part (its volume within the tolerance) from no change at all.
   */
  private noChangeNote(w: ChangeWatch): string | null {
    if (this.parts.length !== w.count) return null;
    const now = this.parts.filter((p) => !p.surface);
    if (now.length !== w.parts.length) return null;
    for (let i = 0; i < now.length; i++) {
      const was = w.parts[i];
      const p = now[i];
      if (p.id !== was.id) return null;
      if (p.shape === was.shape) continue;
      const { volume: v, faces } = this.sizeOf(p.shape);
      if (faces < 0 || faces !== was.faces) return null;
      if (!Number.isFinite(v) || !Number.isFinite(was.volume) || Math.abs(v - was.volume) > 1e-8 * Math.max(1, Math.abs(was.volume))) return null;
    }
    return w.hole ? HOLE_MISSES : noChangeMessage(w.operation);
  }
  /** Which feature made each face, from the latest `featureSteps` (see faceMakers.ts). */
  private faceMakers = new FaceMakers();

  /**
   * A feature's merge scope as the parts are now: each picked part followed
   * through the parts it was merged into; some gone = left out with a warning,
   * all gone (or none picked) = an error.
   */
  private scopeOf(feature: Feature, scope = feature.mergeScope ?? []): { parts: BuiltPart[]; warning?: string } | { error: string } {
    const solid = (id: string) => this.parts.some((p) => p.id === id && !p.surface);
    const { ids, lost } = resolveScope(scope, solid, this.mergedInto);
    const msg = scopeMessage(feature, scope.length, ids.length ? lost.length : scope.length);
    if (msg.error) return { error: msg.error };
    // Oldest first, as the parts list is.
    const parts = this.parts.filter((p) => ids.includes(p.id));
    return { parts, ...(msg.warning ? { warning: msg.warning } : {}) };
  }

  /**
   * Add / Remove / Intersect / Hole with a merge scope: Add joins only the
   * scope's parts it touches (else it's a new part); Remove and Intersect cut
   * only the scope's parts it reaches. Returns how many new parts (Add), or
   * an error message.
   */
  private applyScoped(feature: Feature, tool: Shape3D, scope: BuiltPart[], partCounter: number, features: Feature[], threadKey: string | null, plainHole: () => Shape3D): number | string | undefined {
    const last = scope[scope.length - 1];
    if (feature.operation === "add") {
      try {
        return this.addApart(feature, tool, last, partCounter, scope);
      } catch (e) {
        return describeError(e, "Couldn't merge this into the parts.");
      }
    }
    const hits = this.partsReached(tool).filter((p) => scope.includes(p));
    if (hits.length) return this.cutParts(feature, tool, hits, plainHole, threadKey);
    // Reaching none of them: nothing changes (a pattern of it may still reach them).
    this.tools.set(feature.id, { shape: tool.clone(), operation: feature.operation, partId: last.id });
    const names = scope.map((p) => p.name).join(", ");
    if (feature.operation === "intersect") return `This doesn't overlap any of the parts chosen to intersect with (${names}), so nothing would be left. Check its direction (Flip), depth and where the sketch is, or the parts chosen.`;
    const patterned = features.some((f) => (f.pattern?.sources ?? f.mirror?.sources ?? []).includes(feature.id));
    return patterned ? undefined : `This doesn't reach any of the parts chosen to cut (${names}), so it cuts nothing. Check the direction (Flip), the depth and where the sketch is, or the parts chosen.`;
  }

  /**
   * Add, as in Onshape: each separate piece of the new solid joins the parts
   * it touches (every one of them, merged into the oldest); a piece that
   * touches no part becomes a part of its own. All or nothing: the parts are
   * only changed once everything has worked. Returns how many new parts were
   * made. A single piece touching only the latest part is fused exactly as an
   * older Add is.
   */
  private addApart(feature: Feature, tool: Shape3D, target: BuiltPart, partCounter: number, only?: BuiltPart[]): number {
    const all = solidsOf(tool);
    const pieces = all.length > 1 ? all : [tool];
    if (all.length <= 1) all.forEach((p) => p.delete());
    // (A merge scope: only its parts are joined.)
    const order = [target, ...[...(only ?? this.parts)].reverse().filter((p) => p !== target && !p.surface)];
    const plan = { working: new Map<string, Shape3D>(), removed: new Map<string, string>(), created: [] as Shape3D[] };
    try {
      this.joinApart(pieces, order, plan);
    } catch (e) {
      this.dropPlan(plan);
      throw e;
    } finally {
      if (all.length > 1) all.forEach((p) => p.delete());
    }
    const { made, home } = this.commitPlan(feature, plan, partCounter, target.id);
    this.tools.set(feature.id, { shape: tool.clone(), operation: "add", partId: home });
    return made;
  }

  /** The solid parts a cutting tool really reaches (shares some volume with), oldest first. */
  private partsReached(tool: Shape3D): BuiltPart[] {
    const box = boundsOf(tool);
    return this.parts.filter((p) => {
      if (p.surface || !boxesOverlap(boundsOf(p.shape), box)) return false;
      try {
        const common = p.shape.intersect(tool) as Shape3D;
        try {
          return measureVolume(common) > 1e-9;
        } finally {
          common.delete();
        }
      } catch {
        return true;
      }
    });
  }

  /** Keep a threaded hole's results for the next rebuild (copies; the six most recent are kept). */
  private rememberThreaded(key: string, shapes: [string, Shape3D][], tool: Shape3D, partId: string, error?: string): void {
    this.threadedResults.set(key, { shapes: shapes.map(([id, x]) => [id, x.clone()]), tool: tool.clone(), partId, ...(error ? { error } : {}) });
    for (const [k, old] of this.threadedResults) {
      if (this.threadedResults.size <= 6) break;
      old.shapes.forEach(([, x]) => x.delete());
      old.tool.delete();
      this.threadedResults.delete(k);
    }
  }

  /**
   * Cut a tool from several parts — or, for Intersect, keep only the overlap in
   * each — all or nothing. A hole with a modelled thread is checked part by
   * part: where the thread can't be cut cleanly, that part gets the plain hole
   * (`plainHole` makes it) and the feature says so. Returns an error message, or undefined.
   */
  private cutParts(feature: Feature, tool: Shape3D, parts: BuiltPart[], plainHole: () => Shape3D, threadKey: string | null): string | undefined {
    const intersect = feature.operation === "intersect";
    const threaded = feature.type === "hole" && !!feature.hole?.modelThread;
    const results: Shape3D[] = [];
    let plain: Shape3D | null = null;
    let fallback = false;
    try {
      for (const part of parts) {
        let result = intersect ? (part.shape.intersect(tool) as Shape3D) : part.shape.cut(tool);
        results.push(result);
        const solids = solidsOf(result);
        const empty = solids.length === 0;
        solids.forEach((x) => x.delete());
        if (empty) throw new Error(intersect ? `This doesn't overlap ${part.name}, so nothing of it would be left.` : `This would remove the whole of ${part.name}.`);
        // A modelled thread must leave one sound piece with less in it; if not, this part gets the plain hole.
        if (threaded) {
          plain ??= plainHole();
          const plainResult: Shape3D = part.shape.cut(plain);
          if (this.soundCut(plainResult, result)) plainResult.delete();
          else {
            result.delete();
            result = plainResult;
            results[results.length - 1] = result;
            fallback = true;
          }
        }
      }
    } catch (e) {
      results.forEach((r) => r.delete());
      plain?.delete();
      return describeError(e, intersect ? "Couldn't intersect this with the parts." : "Couldn't cut this from the parts.");
    }
    parts.forEach((part, i) => {
      part.shape.delete();
      part.shape = results[i];
      part.featureIds.push(feature.id);
      if (part.sheet && !intersect) this.traceSheetCut(part, feature.id, tool);
    });
    const error = fallback
      ? "The hole is drilled, but its thread couldn't be cut cleanly in every part (too little room past it, perhaps), so some parts have the plain hole. Untick \"Model the thread\", or change the thread depth."
      : undefined;
    const partId = parts[parts.length - 1].id;
    this.tools.set(feature.id, { shape: tool.clone(), operation: feature.operation, partId });
    if (threadKey) this.rememberThreaded(threadKey, parts.map((p, i) => [p.id, results[i]] as [string, Shape3D]), tool, partId, error);
    plain?.delete();
    return error;
  }

  /**
   * Work out where pieces go when they join what they touch (Add, and pattern
   * or mirror copies of such features): each piece is fused with every part
   * (in `order`) or earlier new piece it touches — touching meaning the fuse
   * leaves no more separate solids than the part had — and those are merged
   * into the oldest of them; a piece touching nothing is a new part.
   * Shapes are worked on in `plan` (owned there), never on the parts.
   */
  private joinApart(pieces: Shape3D[], order: BuiltPart[], plan: { working: Map<string, Shape3D>; removed: Map<string, string>; created: Shape3D[] }): void {
    const count = (s: Shape3D) => {
      const xs = solidsOf(s);
      xs.forEach((x) => x.delete());
      return xs.length;
    };
    const age = (p: BuiltPart) => this.parts.indexOf(p);
    for (const piece of pieces) {
      const box = boundsOf(piece);
      const shapeOf = (p: BuiltPart) => plan.working.get(p.id) ?? p.shape;
      const touching: { part: BuiltPart; joined: Shape3D }[] = [];
      for (const part of order) {
        if (plan.removed.has(part.id) || !boxesOverlap(boundsOf(shapeOf(part)), box)) continue;
        const before = count(shapeOf(part));
        const joined = shapeOf(part).fuse(piece);
        if (count(joined) <= before) touching.push({ part, joined });
        else joined.delete();
      }
      // New pieces made earlier in this feature (pattern copies can touch each other).
      const touchingNew: number[] = [];
      plan.created.forEach((c, i) => {
        if (!boxesOverlap(boundsOf(c), box)) return;
        const joined = c.fuse(piece);
        if (count(joined) <= count(c)) touchingNew.push(i);
        joined.delete();
      });
      if (!touching.length) {
        // A new part (joined with the new pieces it touches).
        let shape = piece.clone();
        for (const i of [...touchingNew].reverse()) {
          const next = shape.fuse(plan.created[i]);
          shape.delete();
          plan.created[i].delete();
          plan.created.splice(i, 1);
          shape = next;
        }
        plan.created.push(shape);
        continue;
      }
      touching.sort((a, b) => age(a.part) - age(b.part));
      const keep = touching[0];
      let merged = keep.joined;
      for (const other of touching.slice(1)) {
        other.joined.delete();
        const next = merged.fuse(shapeOf(other.part));
        merged.delete();
        merged = next;
        plan.working.get(other.part.id)?.delete();
        plan.working.delete(other.part.id);
        plan.removed.set(other.part.id, keep.part.id);
        for (const [gone, into] of plan.removed) if (into === other.part.id) plan.removed.set(gone, keep.part.id);
      }
      for (const i of [...touchingNew].reverse()) {
        const next = merged.fuse(plan.created[i]);
        merged.delete();
        plan.created[i].delete();
        plan.created.splice(i, 1);
        merged = next;
      }
      plan.working.get(keep.part.id)?.delete();
      plan.working.set(keep.part.id, merged);
    }
  }

  private dropPlan(plan: { working: Map<string, Shape3D>; created: Shape3D[] }): void {
    plan.working.forEach((s) => s.delete());
    plan.created.forEach((s) => s.delete());
    plan.working.clear();
    plan.created.length = 0;
  }

  /** Make a `joinApart` plan real: changed parts, merged parts taken out (their features go to the part they joined), new parts added. Returns how many new parts, and the first part changed or made. */
  private commitPlan(feature: Feature, plan: { working: Map<string, Shape3D>; removed: Map<string, string>; created: Shape3D[] }, partCounter: number, fallbackId: string): { made: number; home: string } {
    let home: string | undefined;
    for (const [id, shape] of plan.working) {
      const part = this.parts.find((p) => p.id === id)!;
      part.shape.delete();
      part.shape = shape;
      if (!part.featureIds.includes(feature.id)) part.featureIds.push(feature.id);
      home ??= id;
    }
    for (const [gone, into] of plan.removed) {
      const part = this.parts.find((p) => p.id === gone);
      const keep = this.parts.find((p) => p.id === into);
      if (!part) continue;
      if (keep) {
        for (const f of part.featureIds) if (!keep.featureIds.includes(f)) keep.featureIds.push(f);
        const entry = keep.joined?.find((j) => j.feature === feature.id);
        if (entry) entry.names.push(part.name);
        else keep.joined = [...(keep.joined ?? []), { feature: feature.id, names: [part.name] }];
      }
      // Earlier features on it now belong to the part it joined (patterns of them work on that).
      for (const t of this.tools.values()) if (t.partId === gone) t.partId = into;
      if (keep) this.mergedInto.set(gone, into);
      part.shape.delete();
      this.parts = this.parts.filter((p) => p !== part);
    }
    const taken = new Set(this.parts.map((p) => p.id));
    plan.created.forEach((shape, i) => {
      let id = feature.id;
      for (let k = 2; taken.has(id); k++) id = `${feature.id}~${k}`;
      taken.add(id);
      this.parts.push({ id, name: `Part ${partCounter + i + 1}`, featureIds: [feature.id], shape });
      home ??= id;
    });
    const made = plan.created.length;
    plan.working.clear();
    plan.created.length = 0;
    return { made, home: home ?? fallbackId };
  }

  /** Split a part in two along a plane: both halves as parts, or just one side kept. */
  /** Wrap's Imprint: the round face split along the wrapped outlines (the part keeps its shape, with more faces). */
  private applyWrapImprint(feature: Feature, sketches: SketchMap): string | null {
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.wrap.params.find((p) => errors[p.key] && p.key !== "depth");
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    let skin: Shape3D | null = null;
    let faces: Face[] = [];
    try {
      const { placement, regions, partId } = wrapSetUp(feature, values, sketches, this.parts);
      const part = this.parts.find((p) => p.id === partId)!;
      skin = wrappedSkin(placement, regions);
      faces = [findPickedFace(part.shape, feature.picks!.find((p) => p.ref.kind === "face")!)];
      const r = splitFaces(part.shape, faces, skin, { onFace: true, surface: !!part.surface });
      part.shape.delete();
      part.shape = r.shape;
      part.featureIds.push(feature.id);
      return null;
    } catch (e) {
      return describeError(e, "Couldn't mark the wrapped outlines on the face.");
    } finally {
      skin?.delete();
      faces.forEach((f) => f.delete());
    }
  }

  /**
   * Split face (Onshape's Split, "Face"): the picked faces of one part divided along a plane, a sketch's curves
   * (pushed along the sketch's normal) or picked edges lying on them. The part keeps its shape, with more faces.
   */
  private applySplitFace(feature: Feature, sketches: SketchMap): string | null {
    const sp = feature.splitDef!;
    const facePicks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (facePicks.length === 0) return "Click the faces to split.";
    const partIds = [...new Set(facePicks.map((p) => p.partId))];
    if (partIds.length > 1) return "Split face works on one part at a time. Remove the faces picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this feature and pick the faces again.";
    const tool = sp.tool ?? "plane";
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, facePicks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    let cutter: Shape3D | null = null;
    try {
      let onFace = false;
      if (tool === "sketch") {
        if (!feature.sketchRef) return "Choose the sketch whose lines split the faces.";
        const sketch = sketches.get(feature.sketchRef);
        if (!sketch?.sketch?.plane) return "The sketch it uses can't be found (deleted, suppressed, or after this in the list).";
        const far = 2 * reach(sketch.sketch.plane, this.parts) + 10;
        try {
          cutter = extrudeSurface(sketch.sketch.plane, sketch.sketch.data, { depth: far, end: "symmetric", flip: false });
        } catch (e) {
          return describeError(e, "The sketch has no lines or curves to split with.");
        }
      } else if (tool === "edges") {
        const edgePicks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
        if (edgePicks.length === 0) return "Click the edges (lying on the faces) to split them along.";
        const edges: Edge[] = [];
        for (const id of [...new Set(edgePicks.map((p) => p.partId))]) {
          const owner = this.parts.find((p) => p.id === id);
          if (!owner) return "A part the edges were on no longer exists. Edit this feature and pick them again.";
          edges.push(...findPickedEdges(owner.shape, edgePicks.filter((p) => p.partId === id)));
        }
        cutter = makeCompound(edges) as unknown as Shape3D;
        edges.forEach((e) => e.delete());
        onFace = true;
      } else {
        const frame = planeFrame(sp.plane);
        const bounds = boundsOf(part.shape);
        const edges = faces.flatMap((f) => planeCutEdges(f, frame, bounds));
        if (edges.length === 0) return "The plane doesn't cross the picked faces, so there's nothing to split them along.";
        cutter = makeCompound(edges) as unknown as Shape3D;
        edges.forEach((e) => e.delete());
        onFace = true;
      }
      const r = splitFaces(part.shape, faces, cutter, { onFace, surface: !!part.surface });
      part.shape.delete();
      part.shape = r.shape;
      part.featureIds.push(feature.id);
      return null;
    } catch (e) {
      return describeError(e, "Couldn't split those faces.");
    } finally {
      cutter?.delete();
      faces.forEach((f) => f.delete());
    }
  }

  /** Modify fillet: the picked rounded faces given a new radius, or taken off (the sharp edges put back). */
  private applyModifyFillet(feature: Feature): string | null {
    const def = FEATURE_DEFS.modifyFillet;
    const remove = !!feature.modifyFillet?.remove;
    const { values, errors } = resolveParams(feature);
    const bad = def.params.find((p) => errors[p.key] && !(remove && p.key === "radius"));
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (picks.length === 0) return "Click the rounded faces (fillets) to change.";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return "Modify fillet works on one part at a time. Remove the faces picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this feature and pick the faces again.";
    if (part.surface) return `Modify fillet works on solid parts; ${part.name} is a surface.`;
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    try {
      const r = modifyFillets(part.shape, faces, { radius: remove ? undefined : values.radius, propagate: !feature.modifyFillet?.noPropagate });
      part.shape.delete();
      part.shape = r.shape;
      part.featureIds.push(feature.id);
      if (r.faces > faces.length) {
        const more = r.faces - faces.length;
        this.notes[feature.id] = `Also ${remove ? "took off" : "changed"} ${more} rounded face${more === 1 ? "" : "s"} running on smoothly from the ${faces.length === 1 ? "one" : "ones"} picked${r.also ? `: ${r.also}` : ""}. Untick “Propagate” to change only those picked.`;
      }
      return null;
    } catch (e) {
      if (e instanceof NotAFillet) return e.message;
      return describeError(e, remove ? "Couldn't take these fillets off." : "Couldn't change these fillets.");
    } finally {
      faces.forEach((f) => f.delete());
    }
  }

  private applySplit(feature: Feature, nextPartNumber: number): { error?: string; newPart?: boolean } {
    const sp = feature.splitDef;
    if (!sp?.partId) return { error: "Click the part to split." };
    const part = this.parts.find((p) => p.id === sp.partId);
    if (!part) return { error: "The part it splits no longer exists. Edit this feature and pick it again." };
    let front: Shape3D | null = null;
    let back: Shape3D | null = null;
    if (sp.toolPartId) {
      // Split with a surface: the pieces on the side its faces point to, and the pieces behind it.
      const tool = this.parts.find((p) => p.id === sp.toolPartId);
      if (!tool) return { error: "The surface it splits with no longer exists. Edit this feature and pick another." };
      if (tool === part) return { error: "A surface can't split itself. Pick a different surface to split with." };
      if (!tool.surface) return { error: `${tool.name} is a solid. Split with a surface, a plane or a flat face.` };
      try {
        const sides = splitBySurface(part.shape, tool.shape, !!part.surface);
        if (sides.front.length === 0 || sides.back.length === 0) {
          [...sides.front, ...sides.back].forEach((x) => x.delete());
          return { error: `${tool.name} doesn't go right through ${part.name}, so there's nothing to split. Extend the surface first.` };
        }
        front = gathered(sides.front, !!part.surface);
        back = gathered(sides.back, !!part.surface);
      } catch (e) {
        return { error: describeError(e, "Couldn't split this part with that surface.") };
      }
    } else {
      const f = planeFrame(sp.plane);
      try {
        const keepFront = halfSpace(part.shape, f.origin, [-f.n[0], -f.n[1], -f.n[2]]);
        const keepBack = halfSpace(part.shape, f.origin, f.n);
        try {
          front = part.shape.cut(keepFront);
          back = part.shape.cut(keepBack);
        } finally {
          keepFront.delete();
          keepBack.delete();
        }
      } catch (e) {
        front?.delete();
        back?.delete();
        return { error: describeError(e, "Couldn't split this part.") };
      }
      const count = (s: Shape3D) => {
        // A surface splits into faces rather than solids.
        const pieces = part.surface ? facesOf(s) : solidsOf(s);
        pieces.forEach((x) => x.delete());
        return pieces.length;
      };
      if (count(front) === 0 || count(back) === 0) {
        front.delete();
        back.delete();
        return { error: "The plane doesn't go through this part, so there's nothing to split." };
      }
    }
    part.shape.delete();
    part.featureIds.push(feature.id);
    if (sp.keep === "front") {
      back.delete();
      part.shape = front;
      return {};
    }
    if (sp.keep === "back") {
      front.delete();
      part.shape = back;
      return {};
    }
    part.shape = back;
    this.parts.push({ id: feature.id, name: part.surface ? `${part.name} (cut)` : `Part ${nextPartNumber}`, featureIds: [...part.featureIds], shape: front, ...(part.surface ? { surface: true } : {}) });
    return { newPart: !part.surface };
  }

  /**
   * Whether new tab solids (`extra`, the last `count` tabs of wall `wallId`)
   * run into other parts of the sheet: "bend", "wall" or null.
   */
  private tabClash(shape: Shape3D, folded: FoldedSheet, wallId: string, count: number, extra: Shape3D, T: number): "bend" | "wall" | null {
    const w = folded.walls.find((x) => x.id === wallId);
    if (!w) return null;
    const overlap = (a: Shape3D, b: Shape3D) => {
      try {
        const both = a.intersect(b);
        try {
          return measureVolume(both);
        } finally {
          both.delete();
        }
      } catch {
        return 0;
      }
    };
    for (const b of folded.bends) {
      const bs = bendSolid(b);
      try {
        if (overlap(bs, extra) > 1e-3) return "bend";
      } finally {
        bs.delete();
      }
    }
    const own = wallSolid({ ...w, holes: [], tabs: (w.tabs ?? []).slice(0, -count) }, T);
    try {
      const others = shape.cut(own);
      try {
        return overlap(others, extra) > 1e-3 ? "wall" : null;
      } finally {
        others.delete();
      }
    } catch {
      return null;
    } finally {
      own.delete();
    }
  }

  /** Grow picked flat faces into a solid, then make it a new part or add it to, cut it from or intersect it with their part. */
  /** Tab: closed shapes sketched on a face of a sheet metal part, joined onto that wall as more sheet. */
  private applyTab(feature: Feature, sketches: SketchMap): string | null {
    if (!feature.sketchRef) return "Choose the sketch with the tab's shape.";
    const sketch = sketches.get(feature.sketchRef);
    if (!sketch?.sketch?.plane) return "The sketch it uses can't be found (deleted, suppressed, or after this in the list).";
    const { regions, problems } = findRegions(sketch.sketch.data);
    if (regions.length === 0) return `The sketch has no closed shape for the tab.${problems.length ? ` ${problems.join(" ")}` : ""}`;
    const sf = planeFrame(sketch.sketch.plane);
    // The sheet metal part (latest first) with a wall in the sketch's plane.
    for (const part of [...this.parts].reverse()) {
      if (!part.sheet) continue;
      const spec = part.sheet;
      const wall = wallOnPlane(foldSheet(spec), spec.thickness, sf.origin, sf.n);
      if (!wall) continue;
      const f = wall.frame;
      const toWall = (p: [number, number]): [number, number] => {
        const w = toWorld(sf, p[0], p[1]);
        const d: Vec3 = [w[0] - f.origin[0], w[1] - f.origin[1], w[2] - f.origin[2]];
        return [dot3(d, f.u), dot3(d, f.v)];
      };
      const tabs = regions.map((r, i) => ({
        id: `${feature.id}:${i}`,
        wall: wall.id,
        outline: mapSegments(r.outer.segments, toWall),
        holes: r.holes.map((h) => mapSegments(h.segments, toWall)),
        ...(feature.tabSubtract ? { subtract: true } : {}),
      }));
      const next: SheetSpec = { ...spec, tabs: [...(spec.tabs ?? []), ...tabs] };
      const folded = foldSheet(next);
      const problem = tabs.map((t) => folded.errors[t.id]).find(Boolean);
      if (problem) return problem;
      const ids = new Set(tabs.map((t) => t.id));
      // Just the new tabs, as solids on the wall.
      const solids = folded.walls
        .filter((w) => w.id === wall.id)
        .flatMap((w) => (w.tabs ?? []).slice(-tabs.length).map((t) => wallSolid({ ...w, outline: t.outline, holes: t.holes, tabs: [] }, spec.thickness)));
      const extra = fusePieces(solids);
      if (!extra || ids.size === 0) return "The sketch has no closed shape for the tab.";
      // What else of the sheet the tab runs into (other walls or bends — not the wall it's on).
      const clash = this.tabClash(part.shape, folded, wall.id, tabs.length, extra, spec.thickness);
      if (clash === "bend") {
        extra.delete();
        return "The tab runs into a bend of the sheet. Make it smaller (or move it) so it only overlaps flat walls.";
      }
      if (clash === "wall" && !feature.tabSubtract)
        this.warnings[feature.id] = "The tab runs into another wall of the sheet, so the flat pattern has that metal twice. Tick “Cut it out of the walls it runs into”.";
      let result: Shape3D;
      try {
        result = part.shape.fuse(extra);
      } catch (e) {
        return describeError(e, "Couldn't join this tab onto the sheet.");
      } finally {
        extra.delete();
      }
      if (solidsOf(result).length !== 1) {
        solidsOf(result).forEach((x) => x.delete());
        result.delete();
        return "The tab doesn't touch the sheet. Draw it so it overlaps or meets the wall's edge.";
      }
      part.shape.delete();
      part.shape = result;
      part.sheet = next;
      part.featureIds.push(feature.id);
      part.sheetFeatures = [...(part.sheetFeatures ?? []), feature.id];
      return null;
    }
    return "Sketch the tab on a face of a sheet metal part (its top or bottom face, or a flange's face): use that face as the sketch's plane.";
  }

  /**
   * Bend (and Jog): a flat wall of a sheet metal part bent along a line
   * sketched on its face. The material on the moving side (with any holes or
   * cuts in it) is turned up into place; the flat pattern keeps its shape.
   */
  private applyLineBend(feature: Feature, sketches: SketchMap): string | null {
    const jog = feature.type === "jog";
    const what = jog ? "jog" : "bend";
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS[feature.type].params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    if (!feature.sketchRef) return `Choose the sketch with the line to ${jog ? "step" : "bend"} along.`;
    const sketch = sketches.get(feature.sketchRef);
    if (!sketch?.sketch?.plane) return "The sketch it uses can't be found (deleted, suppressed, or after this in the list).";
    const data = sketch.sketch.data;
    const lines = data.curves.filter((c) => !c.construction && c.type === "line");
    if (lines.length !== 1 || data.curves.some((c) => !c.construction && c.type !== "line"))
      return lines.length > 1 || data.curves.some((c) => !c.construction && c.type !== "line")
        ? `Draw just one line in the sketch: the line to ${jog ? "step" : "bend"} along. (Make any others construction lines.)`
        : "Draw a line in the sketch, across the face, where the sheet should bend.";
    const pos = (id: string): [number, number] => {
      if (id === "origin") return [0, 0];
      const p = data.points.find((q) => q.id === id);
      return p ? [p.x, p.y] : [NaN, NaN];
    };
    const line = lines[0] as Extract<(typeof lines)[number], { type: "line" }>;
    const sf = planeFrame(sketch.sketch.plane);
    for (const part of [...this.parts].reverse()) {
      if (!part.sheet) continue;
      const spec = part.sheet;
      const T = spec.thickness;
      const wall = wallOnPlane(foldSheet(spec), T, sf.origin, sf.n);
      if (!wall) continue;
      const f = wall.frame;
      const toWall = (p: [number, number]): P2 => {
        const w = toWorld(sf, p[0], p[1]);
        const d: Vec3 = [w[0] - f.origin[0], w[1] - f.origin[1], w[2] - f.origin[2]];
        return [dot3(d, f.u), dot3(d, f.v)];
      };
      let from = toWall(pos(line.p1));
      let to = toWall(pos(line.p2));
      const L = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (!(L > 1e-9)) return "The bend line has no length. Draw a line across the face.";
      if ((spec.tabs ?? []).some((t) => t.wall === wall.id)) return `This wall has a tab on it. Make the ${what} first: drag it above the Tab in the feature list.`;
      if ((spec.corners ?? []).some((c) => c.wall === wall.id)) return `This wall has corners rounded or cut off. Make the ${what} first: drag it above the Corner break in the feature list.`;
      // Which side moves: the one on the line's right (going from → to).
      const dir: P2 = [(to[0] - from[0]) / L, (to[1] - from[1]) / L];
      const rightOf = (p: P2) => (p[0] - from[0]) * dir[1] - (p[1] - from[1]) * dir[0];
      let flip: boolean;
      if (wall.bendEdge !== undefined) {
        // A wall bent off another: the side joined to it stays still.
        if (feature.keepOtherSide) return "This wall is joined to the rest of the sheet on one side, so that side has to stay still. Untick “Keep the other side still”.";
        const e = wall.outline[wall.bendEdge];
        const mid: P2 = e.kind === "line" ? [(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2] : from;
        flip = rightOf(mid) > 0;
      } else {
        // The side with flanges or bends already on it stays still; otherwise the smaller piece moves (or the other, if asked).
        const folded = foldSheet(spec);
        const sides = folded.bends
          .filter((b) => b.parent === wall.id)
          .map((b) => {
            const e = wall.outline[b.edge];
            return e.kind === "line" ? Math.sign(rightOf([(e.from[0] + e.to[0]) / 2, (e.from[1] + e.to[1]) / 2])) : 0;
          });
        const [left, right] = sideAreas(wall.outline, from, dir);
        const smallerRight = right <= left + 1e-9;
        const rightMoves = sides.some((x) => x > 0) && !sides.some((x) => x < 0) ? false : sides.some((x) => x < 0) && !sides.some((x) => x > 0) ? true : smallerRight;
        flip = rightMoves === !!feature.keepOtherSide;
      }
      if (flip) [from, to] = [to, from];
      // Cuts already made through the wall mustn't cross the bend (their material can't be bent).
      const R = values.radius > 0 ? values.radius : spec.radius;
      const half = (((values.angle * Math.PI) / 180) * (R + spec.k * T)) / 2;
      const d2: P2 = [(to[0] - from[0]) / L, (to[1] - from[1]) / L];
      const across = (p: [number, number]) => (p[0] - from[0]) * d2[1] - (p[1] - from[1]) * d2[0];
      if ((part.sheetCuts ?? []).some((c) => c.wall === wall.id && !c.bend && c.lines.some(([a, b]) => Math.min(across(a), across(b)) < half && Math.max(across(a), across(b)) > -half)))
        return `A cut through the sheet crosses the ${what}. Move the line so the ${what} misses it, or drag the ${what} above that cut in the feature list.`;
      const radius = values.radius > 0 ? { radius: values.radius } : {};
      const down = !!feature.flipSide;
      const added: FlangeSpec[] = [{ id: `${feature.id}:0`, wall: wall.id, edge: -1, length: 0, angle: values.angle, down, ...radius, line: { from, to } }];
      if (jog) {
        const s = jogSpacing(values.height, values.angle, R, T, spec.k);
        if (typeof s === "string") return s;
        // Both bends and some straight after them must fit on the moving side.
        const a = 2 * half;
        const room = Math.max(...outlinePoints(wall.outline).map((p) => across(p)));
        if (room < s + a + 0.01)
          return `Not enough room past the line for a step this high (it needs ${Math.ceil((s + a + 0.01) * 100) / 100} mm, there's ${Math.floor(room * 100) / 100} mm): move the line further from the edge, make the step lower, or tick “Keep the other side still”.`;
        // The second bend, the other way, across the piece the first one turned up (its y runs on from the bend).
        added.push({ id: `${feature.id}:1`, wall: `${feature.id}:0`, edge: -1, length: 0, angle: values.angle, down: !down, ...radius, line: { from: [1, s], to: [0, s] } });
      }
      let shape = part.shape;
      let next = spec;
      try {
        for (const fl of added) {
          const prev = next;
          next = { ...prev, flanges: [...prev.flanges, fl] };
          const before = foldSheet(prev);
          const after = foldSheet(next);
          const problem = after.errors[fl.id];
          if (problem) return problem;
          const w0 = before.walls.find((w) => w.id === fl.wall)!;
          const w1 = after.walls.find((w) => w.id === fl.wall)!;
          const child = after.walls.find((w) => w.id === fl.id)!;
          const bend = after.bends.find((b) => b.flangeId === fl.id)!;
          const bent = this.bendMaterial(shape, w0, w1, child, bend, T);
          if (shape !== part.shape) shape.delete();
          shape = bent;
        }
      } catch (e) {
        if (shape !== part.shape) shape.delete();
        return describeError(e, `Couldn't make this ${what}.`);
      }
      if (!isValidSolid(shape) || solidsOf(shape).length !== 1) {
        shape.delete();
        return `The bent part runs into the rest of the sheet. Try a different angle, bend the other way, or keep the other side still.`;
      }
      part.shape.delete();
      part.shape = shape;
      part.sheet = next;
      part.featureIds.push(feature.id);
      part.sheetFeatures = [...(part.sheetFeatures ?? []), feature.id];
      return null;
    }
    return `Sketch the ${what} line on a flat face of a sheet metal part (its top or bottom face, or a flange's face): use that face as the sketch's plane.`;
  }

  /**
   * One bend along a line, made in the part's solid: the wall's material past
   * the fixed piece (`w0` was the whole wall, `w1` is the piece that stays)
   * is taken off, the moving piece's material turned into its new place,
   * and the bend joined in between. Returns a new shape (the old one is kept).
   */
  private bendMaterial(shape: Shape3D, w0: FoldedSheet["walls"][number], w1: FoldedSheet["walls"][number], child: FoldedSheet["walls"][number], bend: FoldedSheet["bends"][number], T: number): Shape3D {
    const whole = wallSolid({ ...w0, holes: [], tabs: [] }, T);
    const fixed = wallSolid({ ...w1, holes: [], tabs: [] }, T);
    const region: Shape3D = whole.cut(fixed);
    whole.delete();
    fixed.delete();
    let piece: Shape3D | null = null;
    let rest: Shape3D | null = null;
    try {
      piece = shape.intersect(region) as Shape3D;
      rest = shape.cut(region) as Shape3D;
      // Turn the moving material from the wall's frame to where it goes (each step frees the one before).
      const to = bend.moved!;
      const turn = turnBetween(w0.frame, to);
      piece = piece.translate([-w0.frame.origin[0], -w0.frame.origin[1], -w0.frame.origin[2]]);
      if (turn.angle > 1e-9) piece = piece.rotate(turn.angle, [0, 0, 0], turn.axis);
      piece = piece.translate(to.origin);
      // Only what's past the bend: the strip it came from is the bend now.
      const slab = wallSolid({ ...child, holes: [], tabs: [] }, T);
      const kept = piece.intersect(slab) as Shape3D;
      slab.delete();
      piece.delete();
      piece = kept;
      const joined = fusePieces([rest, bendSolid(bend), piece])!;
      rest = null;
      piece = null;
      return joined;
    } finally {
      region.delete();
      piece?.delete();
      rest?.delete();
    }
  }

  /** Sheet metal: a flat sheet from a closed sketch, kept as a sheet so flanges can be bent off it. */
  private applySheetMetal(feature: Feature, sketches: SketchMap, nextPartNumber: number): { error?: string; newPart?: boolean } {
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.sheetMetal.params.find((p) => errors[p.key]);
    if (bad) return { error: `${bad.label}: ${errors[bad.key]}` };
    if (values.kFactor > 1) return { error: "K-factor: use a value from 0 to 1 (0.45 is usual)." };
    if (feature.sheetConvert) {
      const error = this.applySheetConvert(feature, values);
      return error ? { error } : {};
    }
    if (!feature.sketchRef) return { error: "Choose the sketch with the sheet's shape." };
    const sketch = sketches.get(feature.sketchRef);
    if (!sketch?.sketch?.plane) return { error: "The sketch it uses can't be found (deleted, suppressed, or after this in the list)." };
    const { regions } = findRegions(sketch.sketch.data);
    if (regions.length > 1)
      return {
        error: `Sheet metal needs one closed outline (holes inside it are fine), but this sketch has ${regions.length}. Shapes that overlap each other count separately: use Trim to cut away the pieces where they cross, so they make one outline, or move the other shapes to another sketch.`,
      };
    const frame = planeFrame(sketch.sketch.plane);
    const T = values.thickness;
    if (regions.length === 0) {
      // Connected lines: a bent sheet, its corners the bends.
      const chain = openChain(sketch.sketch.data);
      if (typeof chain === "string") return { error: chain };
      const spec = profileSheet(frame, chain, { depth: values.depth, thickness: T, radius: values.radius, k: values.kFactor, reverse: !!feature.flipSide, idPrefix: feature.id });
      if (typeof spec === "string") return { error: spec };
      const folded = foldSheet(spec);
      const problem = Object.values(folded.errors)[0];
      if (problem) return { error: problem };
      let shape: Shape3D | null = null;
      try {
        shape = fusePieces([...folded.walls.map((w) => wallSolid(w, T)), ...folded.bends.map((b) => bendSolid(b))]);
      } catch (e) {
        return { error: describeError(e, "Couldn't make the sheet.") };
      }
      if (!shape) return { error: "Draw the sheet's side view as connected lines." };
      this.tools.set(feature.id, { shape: shape.clone(), operation: "new", partId: feature.id });
      this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [feature.id], shape, sheet: spec, sheetFeatures: [feature.id] });
      return { newPart: true };
    }
    // Flipped: the sheet sits below the sketch.
    const origin = feature.flipSide ? ([frame.origin[0] - frame.n[0] * T, frame.origin[1] - frame.n[1] * T, frame.origin[2] - frame.n[2] * T] as Vec3) : frame.origin;
    const spec: SheetSpec = {
      thickness: T,
      radius: values.radius,
      k: values.kFactor,
      base: { frame: { origin, u: frame.u, v: frame.v, n: frame.n }, outer: regions[0].outer.segments, holes: regions[0].holes.map((h) => h.segments) },
      flanges: [],
    };
    let shape: Shape3D;
    try {
      shape = wallSolid(foldSheet(spec).walls[0], T);
    } catch (e) {
      return { error: describeError(e, "Couldn't make the sheet.") };
    }
    this.tools.set(feature.id, { shape: shape.clone(), operation: "new", partId: feature.id });
    this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [feature.id], shape, sheet: spec, sheetFeatures: [feature.id] });
    return { newPart: true };
  }

  /**
   * Sheet metal from a part (Onshape's Convert): the picked flat faces become
   * the walls of a sheet (see sheetmetal/convert.ts), bent where they meet and
   * left open at the picked rip edges. The part becomes that sheet.
   */
  private applySheetConvert(feature: Feature, values: Record<string, number>): string | null {
    const picks = feature.picks ?? [];
    const facePicks = picks.filter((p) => p.ref.kind === "face");
    const ripPicks = picks.filter((p) => p.ref.kind === "edge");
    if (!facePicks.length) return "Click the flat faces of the part that become the sheet's walls (the first one stays flat in the flat pattern).";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return "Sheet metal is made from one part at a time. Remove the faces or edges picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this and pick the faces again.";
    if (part.surface) return `${part.name} is a surface. Pick faces of a solid part (or Thicken the surface first).`;
    if (part.sheet) return `${part.name} is already sheet metal. Add flanges to it instead.`;
    const T = values.thickness;
    let faces: Face[] = [];
    let ripEdges: Edge[] = [];
    try {
      faces = findPickedFaces(part.shape, facePicks);
      ripEdges = ripPicks.length ? findPickedEdges(part.shape, ripPicks) : [];
    } catch (e) {
      faces.forEach((f) => f.delete());
      return describeError(e, "Couldn't find the picked faces and edges.");
    }
    const solidEdge = (e: Edge): SolidEdge => {
      const curve = e.geomType === "LINE" ? "LINE" : e.geomType === "CIRCLE" ? "CIRCLE" : "OTHER";
      const n = curve === "LINE" ? 1 : curve === "CIRCLE" ? 24 : 32;
      return { curve, pts: Array.from({ length: n + 1 }, (_, i) => (i === 0 ? take(e.startPoint) : i === n ? take(e.endPoint) : take(e.pointAt(i / n)))) };
    };
    const edgesOfWire = (w: { wrapped: unknown; delete(): void }): SolidEdge[] => {
      const list = edgesOf(w);
      try {
        return list.map(solidEdge);
      } finally {
        list.forEach((e) => e.delete());
        w.delete();
      }
    };
    let solid: SolidFace[];
    let rips: [Vec3, Vec3][];
    // Faces of the part that aren't walls and don't lie within a wall's thickness (a boss, a rib, a thicker wall…):
    // left out of the sheet, which the flat pattern won't mention, so it's noted.
    let leftOut = false;
    try {
      const into = (f: Face): Vec3 => {
        const n = take(f.normalAt());
        return feature.flipSide ? n : [-n[0], -n[1], -n[2]];
      };
      const slabs = faces.map((f) => ({ n: into(f), at: take(f.center) }));
      const eps = Math.max(1e-4, T * 1e-3);
      const others = facesOf(part.shape);
      try {
        for (const f of others) {
          if (faces.some((w) => w.isSame(f))) continue;
          // Points round its edges (its centre may be in a hole, as a box's rim's is).
          const pts: Vec3[] = [];
          for (const e of edgesOf(f)) {
            for (const t of [0, 0.25, 0.5, 0.75, 1]) pts.push(take(e.pointAt(t)));
            e.delete();
          }
          // Every point within some wall's thickness (a rim round the top of a box spans several walls).
          const inSlab = pts.every((p) => slabs.some(({ n, at }) => {
            const h = (p[0] - at[0]) * n[0] + (p[1] - at[1]) * n[1] + (p[2] - at[2]) * n[2];
            return h >= -eps && h <= T + eps;
          }));
          if (!inSlab) {
            leftOut = true;
            break;
          }
        }
      } finally {
        others.forEach((f) => f.delete());
      }
      solid = faces.map((f): SolidFace => {
        const flat = f.geomType === "PLANE";
        const normal = take(f.normalAt());
        const outer = edgesOfWire(f.clone().outerWire());
        const holes = flat ? f.clone().innerWires().map(edgesOfWire) : [];
        return { flat, normal, outer, holes };
      });
      rips = [];
      for (const e of ripEdges) {
        if (e.geomType !== "LINE") return "Rips go along straight edges where two walls meet. Remove the curved edge.";
        rips.push([take(e.startPoint), take(e.endPoint)]);
      }
    } catch (e) {
      return describeError(e, "Couldn't read the picked faces.");
    } finally {
      faces.forEach((f) => f.delete());
      ripEdges.forEach((e) => e.delete());
    }
    const plan = convertToSheet(solid, rips, { thickness: T, radius: values.radius, k: values.kFactor, gap: values.ripGap, flip: !!feature.flipSide, idPrefix: feature.id });
    if (typeof plan === "string") return plan;
    const folded = foldSheet(plan.spec);
    const problem = Object.values(folded.errors)[0];
    if (problem) return problem;
    let shape: Shape3D | null = null;
    try {
      shape = fusePieces([...folded.walls.map((w) => wallSolid(w, T)), ...folded.bends.map((b) => bendSolid(b))]);
    } catch (e) {
      return describeError(e, "Couldn't make the sheet.");
    }
    if (!shape) return "Click the flat faces of the part that become the sheet's walls.";
    if (!isValidSolid(shape)) {
      shape.delete();
      return "The walls run into each other once they have thickness. Try thinner metal or a smaller bend radius, or make more of the edges where walls meet into rips.";
    }
    if (leftOut)
      this.warnings[feature.id] =
        "Some of the part isn't in the sheet and is left out: shapes on faces that aren't walls (a boss or a rib, say), or walls thicker than the sheet. Make them with sheet metal features afterwards (Tab, Flange), or set the thickness to match the walls.";
    // The dialog is still open: checked, but the part is left as it was so its faces can still be clicked.
    if (feature.sheetConvertCheck) {
      shape.delete();
      return null;
    }
    part.shape.delete();
    part.shape = shape;
    delete part.threads;
    part.sheet = plan.spec;
    // Everything that made the part is now in the sheet (so the flat pattern shows it all).
    part.sheetFeatures = [feature.id, ...part.featureIds];
    part.featureIds.push(feature.id);
    return null;
  }

  /** A cut through a sheet metal part: where it goes through each wall, so the flat pattern shows it. */
  private traceSheetCut(part: BuiltPart, featureId: string, tool: Shape3D): void {
    if (!part.sheet) return;
    let found = false;
    try {
      const folded = foldSheet(part.sheet);
      for (const wall of folded.walls) {
        const lines = wallCutLines(wall, part.sheet.thickness, tool);
        if (!lines.length) continue;
        (part.sheetCuts ??= []).push({ wall: wall.id, lines });
        found = true;
      }
      // Through the bends too (a slot across a fold), unrolled flat.
      for (const bend of folded.bends) {
        const lines = bendCutLines(bend, part.sheet.thickness, tool);
        if (!lines.length) continue;
        (part.sheetCuts ??= []).push({ wall: bend.parent, bend: bend.flangeId, lines });
        found = true;
      }
    } catch {
      // Not traced: it's listed as not shown in the flat pattern.
    }
    if (found) part.sheetFeatures = [...(part.sheetFeatures ?? []), featureId];
  }

  /** Flange: a wall bent up (or down) off each picked straight edge of a sheet metal part. */
  private applyFlange(feature: Feature): string | null {
    const hem = feature.type === "hem";
    const what = hem ? "hem" : "flange";
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS[feature.type].params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    if (feature.mitreCorners && values.cornerGap < 0.01) return "Gap at mitred corners: make it at least 0.01 mm (the walls can't be cut to meet exactly).";
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
    if (picks.length === 0) return hem ? "Click the straight edges of the sheet to fold over." : "Click the straight edges of the sheet to bend flanges off.";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return `A ${what} works on one sheet metal part at a time. Remove the edges picked on the other part.`;
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return `The part these edges were on no longer exists. Edit this ${what} and pick the edges again.`;
    if (!part.sheet) return "That isn't a sheet metal part. Make one with Sheet metal (from a sketch) first.";
    let spec = part.sheet;
    const added: FlangeSpec[] = [];
    // A hem's fold, from its type and sizes (the same for every edge picked).
    const hemNow = hem ? hemShape(feature.hemDef, { length: values.length, gap: values.gap, radius: values.radius, rollAngle: values.rollAngle }, spec.thickness) : null;
    if (typeof hemNow === "string") return hemNow;
    for (let i = 0; i < picks.length; i++) {
      const ref = picks[i].ref;
      if (ref.kind !== "edge" || ref.curve !== "LINE") return `${hem ? "Hems fold" : "Flanges bend"} straight edges. Remove the curved edge.`;
      // Edges of flanges made earlier in this same feature count too. (Picked on the part as it was, before this
      // feature's flanges cut any edges back to sit flush.)
      const asPicked = { ...spec, flanges: spec.flanges.map((f) => (added.includes(f) && f.position ? { ...f, position: undefined } : f)) };
      const where = findSheetEdge(foldSheet(asPicked), spec.thickness, ref.a, ref.b, 0.01);
      if (!where) {
        // Say why when it's an edge that's already bent (a hem can't go on a bend).
        if (hem && findSheetEdge({ ...foldSheet(asPicked), bends: [] }, spec.thickness, ref.a, ref.b, 0.01))
          return "One of the edges is already bent (it has a flange or bend on it, or it's where a flange joins the sheet). Hems fold free straight edges: pick the flange's tip instead.";
        return `One of the edges isn't a free straight edge along the sheet's top or bottom face (or it's already bent). Edit this ${what} and pick it again.`;
      }
      const fl: FlangeSpec = hemNow
        ? {
            id: `${feature.id}:${i}`,
            wall: where.wall,
            edge: where.edge,
            length: 0,
            angle: hemNow.angle,
            down: !!feature.flipSide,
            hem: true,
            ...(hemNow.rolled ? { rolled: true } : {}),
            // Folded flat against the sheet (a closed hem) needs a tiny bend radius; a gap opens it up.
            radius: hemNow.radius,
            straight: hemNow.straight,
            ...(hemNow.outer ? { position: "outside" as const } : {}),
            ...(values.inset > 0 ? { inset: values.inset } : {}),
            ...(feature.mitreCorners ? { mitre: values.cornerGap } : {}),
          }
        : {
            id: `${feature.id}:${i}`,
            wall: where.wall,
            edge: where.edge,
            length: values.length,
            angle: values.angle,
            down: !!feature.flipSide,
            ...(values.inset > 0 ? { inset: values.inset } : {}),
            ...(feature.closeCorners ? { closeCorners: true } : {}),
            ...(feature.reliefShape && feature.reliefShape !== "rectangle" ? { reliefShape: feature.reliefShape } : {}),
            ...(feature.cornerRelief ? { cornerRelief: feature.cornerRelief } : {}),
            ...(feature.flangePosition ? { position: feature.flangePosition } : {}),
            ...(feature.mitreCorners ? { mitre: values.cornerGap } : {}),
          };
      added.push(fl);
      spec = { ...spec, flanges: [...spec.flanges, fl] };
    }
    const oldFold = foldSheet(part.sheet);
    const mitredBefore = new Set((oldFold.mitres ?? []).flatMap((m) => m.walls));
    if (added.some((f) => f.position && mitredBefore.has(f.wall)))
      return "A flange on a mitred flange can only bend off the edge (it can't sit flush there). Set the position to “Bend off the edge”.";
    const folded = foldSheet(spec);
    const problem = added.map((f) => folded.errors[f.id]).find(Boolean);
    if (problem) return problem;
    const ids = new Set(added.map((f) => f.id));
    // Walls cut back so the new flanges sit flush: not next to a flange made before (it was bent off the whole edge).
    const trims = (folded.trims ?? []).filter((t) => ids.has(t.flangeId));
    for (const t of trims) {
      const wall = folded.walls.find((w) => w.id === t.wall)!;
      const fl = added.find((f) => f.id === t.flangeId)!;
      const k = wall.outline.length;
      const old = folded.bends.find((b) => b.parent === wall.id && !ids.has(b.flangeId) && (b.edge === (fl.edge + 1) % k || b.edge === (fl.edge - 1 + k) % k));
      if (old && part.sheetFeatures?.[0] && old.flangeId.startsWith(`${part.sheetFeatures[0]}:`))
        return "That edge is next to a bend of the sheet, so the flange can't sit flush there. Set the position to “Bend off the edge”.";
      if (old && hem) return "To line up with the edge, this hem cuts back the edge next to a flange made earlier. Set the alignment to “In place”, or make the hem first (drag it above that flange in the feature list).";
      if (old) return "To sit flush, this flange cuts back the edge next to a flange made earlier. Pick both edges in one Flange (so they're made together), or set the position to “Bend off the edge”.";
    }
    // Walls of flanges made before, trimmed now where they meet the new ones at mitred corners: what comes off them.
    const mitred = new Set((folded.mitres ?? []).filter((m) => m.flanges.some((id) => ids.has(id))).flatMap((m) => m.walls).filter((id) => !ids.has(id)));
    const reshaped = [...mitred]
      .map((id) => ({ was: oldFold.walls.find((w) => w.id === id), now: folded.walls.find((w) => w.id === id) }))
      .filter((x): x is { was: NonNullable<typeof x.was>; now: NonNullable<typeof x.now> } => !!x.was && !!x.now && JSON.stringify(x.was.outline) !== JSON.stringify(x.now.outline));
    let pieces: Shape3D[] = [];
    let result: Shape3D | null = null;
    let base: Shape3D = part.shape;
    try {
      for (const r of reshaped) {
        const was = wallSolid({ ...r.was, holes: [], tabs: [] }, spec.thickness);
        const now = wallSolid({ ...r.now, holes: [], tabs: [] }, spec.thickness);
        try {
          const off = was.cut(now);
          try {
            const cut = base.cut(off);
            if (base !== part.shape) base.delete();
            base = cut;
          } finally {
            off.delete();
          }
        } finally {
          was.delete();
          now.delete();
        }
      }
      if (trims.length) {
        const strips = fusePieces(trims.map((t) => wallSolid({ ...folded.walls.find((w) => w.id === t.wall)!, outline: t.outline, holes: [], tabs: [] }, spec.thickness)))!;
        try {
          const cut = base.cut(strips);
          if (base !== part.shape) base.delete();
          base = cut;
        } finally {
          strips.delete();
        }
      }
      pieces = [
        ...folded.bends.filter((b) => ids.has(b.flangeId)).map((b) => bendSolid(b)),
        ...folded.walls.filter((w) => ids.has(w.id)).map((w) => wallSolid(w, spec.thickness)),
      ];
      // Hems' pieces only touch each other (bend to its wall): if their volumes don't add up, two hems run into each other.
      // (Only hems with a type: the first Hems were let overlap at corners, and still build as they did.)
      const checkClash = hem && !!feature.hemDef;
      const pieceVolume = checkClash ? pieces.reduce((t, x) => t + measureVolume(x), 0) : 0;
      const extra = fusePieces(pieces);
      pieces = [];
      if (!extra) return hem ? "Click the straight edges of the sheet to fold over." : "Click the straight edges of the sheet to bend flanges off.";
      // A hem must not run into the rest of the part (another hem or flange beside it): fusing would quietly merge them.
      if (checkClash) {
        let clash = pieceVolume - measureVolume(extra);
        try {
          const shared = base.intersect(extra);
          try {
            clash = Math.max(clash, measureVolume(shared));
          } finally {
            shared.delete();
          }
        } catch {
          // Not measured: left to the checks below.
        }
        if (clash > 1e-3) {
          extra.delete();
          return "The hem runs into another part of the sheet (a hem or flange on the next edge?). Tick “Mitre corners where they meet others”, shorten its ends (Shorten each end by), or make it shorter.";
        }
      }
      try {
        result = base.fuse(extra);
      } finally {
        extra.delete();
      }
      // Bend reliefs: notches cut into the wall each shortened flange bends off.
      const reliefs = folded.bends
        .filter((b) => ids.has(b.flangeId) && b.reliefs.length)
        .flatMap((b) => {
          const parent = folded.walls.find((w) => w.id === b.parent)!;
          return b.reliefs.map((r) => wallSolid({ ...parent, outline: r, holes: [], tabs: [] }, spec.thickness));
        });
      // Corner reliefs where the new flanges meet others.
      for (const c of folded.cornerReliefs ?? []) {
        if (!c.flanges.some((id) => ids.has(id))) continue;
        const wall = folded.walls.find((w) => w.id === c.wall);
        if (wall) reliefs.push(cornerReliefSolid(wall, c, spec.thickness));
      }
      const notches = fusePieces(reliefs);
      if (notches) {
        try {
          const cut: Shape3D = result.cut(notches);
          result.delete();
          result = cut;
        } finally {
          notches.delete();
        }
      }
      if (!isValidSolid(result)) {
        result.delete();
        return hem
          ? "The hem runs into the rest of the part. Shorten its ends (Shorten each end by), or make it shorter."
          : "The flange runs into the rest of the part. Shorten its ends (Shorten each end by), or try a shorter flange or a different angle.";
      }
    } catch (e) {
      pieces.forEach((p) => p.delete());
      return describeError(e, `Couldn't ${hem ? "fold this hem" : "bend this flange"}.`);
    } finally {
      if (base !== part.shape) base.delete();
    }
    part.shape.delete();
    part.shape = result;
    part.sheet = spec;
    part.featureIds.push(feature.id);
    part.sheetFeatures = [...(part.sheetFeatures ?? []), feature.id];
    return null;
  }

  /** Corner break: outside corners of a sheet metal part's walls rounded or cut off (the flat pattern follows). */
  private applyCornerBreak(feature: Feature): string | null {
    const { values, errors } = resolveParams(feature);
    if (errors.size) return `${feature.breakStyle === "chamfer" ? "Distance" : "Radius"}: ${errors.size}`;
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
    if (!picks.length) return "Click the short edge through the sheet at each corner to round off.";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return "A corner break works on one sheet metal part at a time. Remove the corners picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these corners were on no longer exists. Edit this and pick the corners again.";
    if (!part.sheet) return "That isn't a sheet metal part. Corner break rounds the corners of sheet metal; use Fillet on other parts.";
    const spec = part.sheet;
    const folded = foldSheet(spec);
    const kind = feature.breakStyle === "chamfer" ? "chamfer" : "round";
    const added: CornerBreak[] = [];
    const cutters: Shape3D[] = [];
    try {
      for (let i = 0; i < picks.length; i++) {
        const ref = picks[i].ref;
        if (ref.kind !== "edge") continue;
        const where = findSheetCorner(folded, spec.thickness, ref.a, ref.b, 0.01);
        if (!where) return "One of the picked edges isn't at a corner of the sheet. Pick the short edge that runs through the sheet, from one face to the other, at an outside corner.";
        const near = (q: [number, number]) => Math.hypot(q[0] - where.at[0], q[1] - where.at[1]) < 1e-6;
        if ([...(spec.corners ?? []), ...added].some((x) => x.wall === where.wall && near(x.at))) return "That corner has already been rounded or cut off. Edit the earlier corner break to change it.";
        const c: CornerBreak = { id: `${feature.id}:${i}`, wall: where.wall, at: where.at, kind, size: values.size };
        const cut = cornerBreakCut(folded, c);
        if (typeof cut === "string") return cut;
        const wall = folded.walls.find((w) => w.id === where.wall)!;
        cutters.push(wallSolid({ ...wall, outline: cut, holes: [], tabs: [] }, spec.thickness));
        added.push(c);
      }
      const cutter = fusePieces(cutters.splice(0))!;
      let result: Shape3D;
      try {
        result = part.shape.cut(cutter);
      } finally {
        cutter.delete();
      }
      if (!isValidSolid(result)) {
        result.delete();
        return "Couldn't round those corners cleanly. Try a smaller radius.";
      }
      part.shape.delete();
      part.shape = result;
    } catch (e) {
      return describeError(e, "Couldn't round those corners.");
    } finally {
      cutters.forEach((c) => c.delete());
    }
    part.sheet = { ...spec, corners: [...(spec.corners ?? []), ...added] };
    part.featureIds.push(feature.id);
    part.sheetFeatures = [...(part.sheetFeatures ?? []), feature.id];
    return null;
  }

  /** Extend surface: the surface grown out past the picked edges. */
  private applyExtendSurface(feature: Feature): string | null {
    const { values, errors } = resolveParams(feature);
    if (errors.distance) return `Distance: ${errors.distance}`;
    const upTo = feature.extendTo;
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "edge");
    if (!picks.length) return "Click the edges of the surface to extend.";
    const ids = [...new Set(picks.map((p) => p.partId))];
    if (ids.length > 1) return "Extend one surface at a time. Remove the edges picked on the other.";
    const part = this.parts.find((p) => p.id === ids[0]);
    if (!part) return "The surface no longer exists. Edit this and pick the edges again.";
    if (!part.surface) return "Extend surface works on surfaces (skins), not solid parts.";
    // Up to a face or part: what it stops at, and a length sure to get past it.
    let limit: Shape3D | null = null;
    let ownLimit = false;
    let reach = values.distance;
    if (upTo) {
      if (!upTo.target) return upTo.mode === "face" ? "Click the face to extend up to." : "Click a face of the part to extend up to.";
      const other = this.parts.find((p) => p.id === upTo.target!.partId);
      if (!other) return `The ${upTo.mode} it extends up to can't be found any more. Click it again.`;
      if (other === part) return "Pick a face of another part or surface, not of the surface being extended.";
      if (upTo.mode === "part") {
        if (other.surface) return "“Up to a part” stops at a solid part. To stop at a surface, choose “Up to a face” and click it.";
        limit = other.shape;
      } else {
        const [face] = findPickedFaces(other.shape, [upTo.target]);
        if (!face) return "The face it extends up to can't be found any more (that part has changed). Click it again.";
        limit = face as unknown as Shape3D;
        ownLimit = true;
      }
      const a = boundsOf(part.shape);
      const b = boundsOf(other.shape);
      const lo = [0, 1, 2].map((i) => Math.min(a[0][i], b[0][i]));
      const hi = [0, 1, 2].map((i) => Math.max(a[1][i], b[1][i]));
      reach = 2 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 1;
    }
    let edges: Edge[] = [];
    try {
      edges = findPickedEdges(part.shape, picks);
      if (limit && upTo && edges.some((e) => measureDistanceBetween(e as unknown as Shape3D, limit!) < 1e-6))
        return `That ${upTo.mode} already touches an edge being extended, so there's nothing to extend up to there. Pick a ${upTo.mode} further along, or extend by a distance.`;
      const grown = extendSurface(part.shape, edges, reach, limit ?? undefined);
      part.shape.delete();
      part.shape = grown;
      part.featureIds.push(feature.id);
      return null;
    } catch (e) {
      return describeError(e, "Couldn't extend this surface.");
    } finally {
      edges.forEach((e) => e.delete());
      if (ownLimit) limit?.delete();
    }
  }

  /** Enclose: the surfaces whose faces were picked, sewn and closed into one solid (the surfaces are used up). */
  private applyEnclose(feature: Feature, nextPartNumber: number): { error?: string; newPart?: boolean } {
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    const ids = [...new Set(picks.map((p) => p.partId))];
    const surfaces = ids.map((id) => this.parts.find((p) => p.id === id)).filter((p): p is BuiltPart => !!p);
    if (!surfaces.length) return { error: "Click a face of each surface to close up into a solid." };
    if (surfaces.some((p) => !p.surface)) return { error: "Enclose closes up surfaces (skins). Remove the faces picked on solid parts." };
    let solid: Shape3D;
    try {
      solid = encloseSurfaces(surfaces.map((p) => p.shape));
    } catch (e) {
      return { error: describeError(e, "Couldn't close these surfaces into a solid.") };
    }
    if (solidsOf(solid).length === 0 || !isValidSolid(solid)) {
      solid.delete();
      return { error: gapReport(surfaces.map((p) => p.shape)) };
    }
    for (const p of surfaces) {
      this.parts.splice(this.parts.indexOf(p), 1);
      p.shape.delete();
    }
    this.tools.set(feature.id, { shape: solid.clone(), operation: "new", partId: feature.id });
    this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [...new Set([...surfaces.flatMap((p) => p.featureIds), feature.id])], shape: solid });
    return { newPart: true };
  }

  private applyThicken(feature: Feature, nextPartNumber: number): { error?: string; newPart?: boolean; newParts?: number } {
    const { values, errors } = resolveParams(feature);
    if (errors.thickness) return { error: `Thickness: ${errors.thickness}` };
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (picks.length === 0) return { error: "Click the flat faces to thicken." };
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return { error: "Thicken works on one part at a time. Remove the faces picked on the other part." };
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return { error: "The part these faces were on no longer exists. Edit this feature and pick the faces again." };
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return { error: describeError(e, "Couldn't find the picked faces.") };
    }
    let solid: Shape3D | null = null;
    try {
      // A surface (skin): the whole of it thickened into a solid, curved faces and all.
      if (part.surface) {
        faces.forEach((f) => f.delete());
        faces = [];
        solid = thickenSurface(part.shape, values.thickness * (feature.flipSide && !feature.bothSides ? -1 : 1), !!feature.bothSides);
        if (feature.operation === "new") {
          // The skin becomes the solid: it's no longer listed as a surface of its own.
          this.parts.splice(this.parts.indexOf(part), 1);
          part.shape.delete();
          this.tools.set(feature.id, { shape: solid.clone(), operation: "new", partId: feature.id });
          this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [...part.featureIds, feature.id], shape: solid });
          return { newPart: true };
        }
        if (feature.mergeScope !== undefined) return this.thickenScoped(feature, solid, nextPartNumber);
        const onto = [...this.parts].reverse().find((p) => !p.surface);
        if (!onto) return { error: "There's no solid part to add this to yet. Use New to make one from the surface." };
        const result = feature.operation === "add" ? onto.shape.fuse(solid) : feature.operation === "intersect" ? (onto.shape.intersect(solid) as Shape3D) : onto.shape.cut(solid);
        solid.delete();
        if (solidsOf(result).length === 0) {
          result.delete();
          return { error: "This would remove the whole part." };
        }
        onto.shape.delete();
        onto.shape = result;
        onto.featureIds.push(feature.id);
        return {};
      }
      for (const face of faces) {
        if (face.geomType !== "PLANE") throw new Error("Thicken works on flat faces. Remove the curved face.");
        const n = take(face.normalAt());
        const t = values.thickness * (feature.flipSide && !feature.bothSides ? -1 : 1);
        // Both sides: from half the thickness behind the face to half in front.
        const from = feature.bothSides ? face.clone().translate([(-n[0] * t) / 2, (-n[1] * t) / 2, (-n[2] * t) / 2]) : face;
        const v = new Vector([n[0] * t, n[1] * t, n[2] * t]);
        let piece: Shape3D;
        try {
          piece = basicFaceExtrusion(from, v) as Shape3D;
        } finally {
          v.delete();
          if (from !== face) from.delete();
        }
        if (!solid) solid = piece;
        else {
          const next: Shape3D = solid.fuse(piece);
          solid.delete();
          piece.delete();
          solid = next;
        }
      }
    } catch (e) {
      solid?.delete();
      return { error: describeError(e, "Couldn't thicken these faces.") };
    } finally {
      faces.forEach((f) => f.delete());
    }
    if (!solid) return { error: "Click the flat faces to thicken." };
    if (feature.operation === "new") {
      this.tools.set(feature.id, { shape: solid.clone(), operation: "new", partId: feature.id });
      this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [feature.id], shape: solid });
      return { newPart: true };
    }
    if (feature.mergeScope !== undefined) return this.thickenScoped(feature, solid, nextPartNumber);
    try {
      const result =
        feature.operation === "add" ? part.shape.fuse(solid) : feature.operation === "intersect" ? (part.shape.intersect(solid) as Shape3D) : part.shape.cut(solid);
      const solids = solidsOf(result);
      solids.forEach((x) => x.delete());
      if (solids.length === 0) {
        result.delete();
        return { error: "This would remove the whole part." };
      }
      part.shape.delete();
      part.shape = result;
      part.featureIds.push(feature.id);
      this.tools.set(feature.id, { shape: solid.clone(), operation: feature.operation, partId: part.id });
      return {};
    } catch (e) {
      return { error: describeError(e, "Couldn't combine the thickened faces with the part.") };
    } finally {
      solid.delete();
    }
  }

  /** Thicken with a merge scope: joined with / cut from only the chosen parts (the solid is used up). */
  private thickenScoped(feature: Feature, solid: Shape3D, nextPartNumber: number): { error?: string; newParts?: number } {
    try {
      const sc = this.scopeOf(feature);
      if ("error" in sc) return { error: sc.error };
      if (sc.warning) this.warnings[feature.id] = sc.warning;
      const r = this.applyScoped(feature, solid, sc.parts, nextPartNumber - 1, [], null, () => solid.clone());
      if (typeof r === "string") return { error: r };
      return typeof r === "number" && r > 0 ? { newParts: r } : {};
    } finally {
      solid.delete();
    }
  }

  /** Draft, Move face or Delete face on the picked faces of one part. */
  /** Thread: cut a helical V groove round each picked round face (outside of a rod, or inside a hole). */
  private applyThread(feature: Feature): string | null {
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.thread.params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (picks.length === 0) return "Click the round face to thread — the outside of a rod (bolt) or the inside of a hole (nut).";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return "Thread works on one part at a time. Remove the faces picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this feature and pick the faces again.";
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    let shape = part.shape;
    const marks: ThreadMark[] = [];
    try {
      for (const face of faces) {
        const cyl = cylinderOfFace(face);
        if (!cyl) throw new Error("Threads go on round (cylinder) faces. Remove the other faces.");
        // How far the face runs along its axis.
        const heights: number[] = [];
        for (const e of edgesOf(face)) {
          try {
            for (const t of [0, 0.5, 1]) {
              const q = take(e.pointAt(t));
              heights.push(dot3([q[0] - cyl.origin[0], q[1] - cyl.origin[1], q[2] - cyl.origin[2]], cyl.axis));
            }
          } finally {
            e.delete();
          }
        }
        const lo = Math.min(...heights);
        const hi = Math.max(...heights);
        // Rod or hole: which way the face points at its middle.
        const c = take(face.center);
        const h = dot3([c[0] - cyl.origin[0], c[1] - cyl.origin[1], c[2] - cyl.origin[2]], cyl.axis);
        const off: Vec3 = [c[0] - cyl.origin[0] - cyl.axis[0] * h, c[1] - cyl.origin[1] - cyl.axis[1] * h, c[2] - cyl.origin[2] - cyl.axis[2] * h];
        let radial: Vec3 = Math.hypot(...off) > 1e-6 ? off : Math.abs(cyl.axis[2]) < 0.9 ? cross3(cyl.axis, [0, 0, 1]) : cross3(cyl.axis, [1, 0, 0]);
        const l = Math.hypot(...radial);
        radial = [radial[0] / l, radial[1] / l, radial[2] / l];
        const onSurface: Vec3 = [cyl.origin[0] + cyl.axis[0] * h + radial[0] * cyl.radius, cyl.origin[1] + cyl.axis[1] * h + radial[1] * cyl.radius, cyl.origin[2] + cyl.axis[2] * h + radial[2] * cyl.radius];
        let external = true;
        try {
          external = dot3(take(face.normalAt(onSurface)), radial) > 0;
        } catch {
          // assume a rod
        }
        const pitch = values.pitch;
        const full = !(values.length > 0) || values.length >= hi - lo - 1e-6;
        // Runs out past the open end (and past the far end too when it's the full length), so the groove ends cleanly.
        const from = full ? lo - pitch : hi - values.length;
        // A groove depth given (more than 0) replaces the standard one, up to the deepest that leaves a flat on each tooth.
        const deepest = maxGrooveDepth(pitch);
        const depth = values.depth > 0 ? Math.min(values.depth, deepest) : undefined;
        if (values.depth > deepest + 1e-9) {
          this.warnings[feature.id] = `The groove is ${Math.round(deepest * 1000) / 1000} mm deep, not ${values.depth} mm: that's the deepest a thread of this pitch can be and still leave a flat on each tooth.`;
        }
        const next = cutThread(shape, cyl, from, hi + pitch, lo, hi, pitch, external, depth);
        if (shape !== part.shape) shape.delete();
        shape = next;
        // For drawings: where it runs, and its outside and root sizes (60° metric: root = outside − 1.0825 × pitch; with a
        // groove depth given, the root is that far in from the rod, or out from the hole, each side).
        const across = depth !== undefined ? 2 * depth : 1.0825 * pitch;
        const d = external ? 2 * cyl.radius : 2 * cyl.radius + across;
        marks.push({ origin: cyl.origin, axis: cyl.axis, from: Math.max(lo, from), to: hi, major: d, minor: d - across, external });
      }
      const solids = solidsOf(shape);
      solids.forEach((x) => x.delete());
      if (solids.length === 0 || !isValidSolid(shape)) throw new Error("The thread couldn't be cut cleanly — try a different pitch or length.");
      part.shape.delete();
      part.shape = shape;
      part.featureIds.push(feature.id);
      part.threads = [...(part.threads ?? []), ...marks];
      return null;
    } catch (e) {
      if (shape !== part.shape) shape.delete();
      return describeError(e, "Couldn't cut the thread.");
    } finally {
      faces.forEach((f) => f.delete());
    }
  }

  /**
   * Draft with Onshape's further choices (`draftDef`): tangent propagation, every side face, Parting line
   * (src/kernel/draftMore.ts). Older drafts (no draftDef) take applyFaceEdit as before.
   */
  private applyDraftMore(feature: Feature): { error: string | null; note: string | null } {
    const def = feature.draftDef ?? {};
    const fail = (error: string) => ({ error, note: null });
    const { values, errors } = resolveParams(feature);
    if (errors.angle) return fail(`Angle: ${errors.angle}`);
    if (Math.abs(values.angle) < 1e-9) return fail("Enter an angle to taper by.");
    if (Math.abs(values.angle) >= 45) return fail("The draft angle must be less than 45°.");
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return fail("Draft works on one part at a time. Remove the faces picked on the other part.");
    if (!picks.length && !def.allSides) return fail("Click the faces to change.");
    const solids = this.parts.filter((p) => !p.surface);
    const part = partIds.length ? this.parts.find((p) => p.id === partIds[0]) : def.part ? this.parts.find((p) => p.id === def.part) : solids[solids.length - 1];
    if (!part) return fail(picks.length || def.part ? "The part these faces were on no longer exists. Edit this feature and pick the faces again." : "There's no part to draft yet.");
    if (part.surface) return fail(`Draft works on solid parts; ${part.name} is a surface.`);
    const parting = def.type === "parting";
    const frame = planeFrame(feature.neutral ?? { kind: "default", name: "Top" });
    const sign = !parting && feature.flipSide ? -1 : 1;
    const pull: Vec3 = [frame.n[0] * sign, frame.n[1] * sign, frame.n[2] * sign];
    const owned: Face[] = [];
    try {
      let picked: Face[];
      try {
        picked = picks.length ? findPickedFaces(part.shape, picks) : [];
      } catch (e) {
        return fail(describeError(e, "Couldn't find the picked faces."));
      }
      owned.push(...picked);
      const chosen: Face[] = [...picked];
      let sides = 0;
      if (def.allSides) {
        for (const f of sideFaces(part.shape, pull)) {
          owned.push(f);
          if (chosen.some((c) => c.isSame(f))) continue;
          chosen.push(f);
          sides++;
        }
        if (!chosen.length) return fail("No faces of the part run along the pull (square to the neutral plane), so there's nothing to taper.");
      }
      // Faces running smoothly on from these: OpenCascade always tapers them along with the picked ones.
      const chain = tangentChain(part.shape, chosen);
      owned.push(...chain);
      const extra = chain.length - chosen.length;
      if (!def.tangent && extra > 0)
        return fail("The faces picked run smoothly into others (such as rounded edges), and a draft always takes those along. Tick “Tangent propagation”, or pick faces with sharp edges all round.");
      const faces = def.tangent ? chain : chosen;
      // A parting line's faces each lean their own way; checked against the pull either way up.
      const problem = draftProblem(faces, pull, extra);
      if (problem) return fail(problem);
      let note: string | null;
      let result: Shape3D;
      try {
        if (parting) {
          const [lo, hi] = boundsOf(part.shape);
          const centre: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
          const size = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10;
          const r = partingDraft(part.shape, faces, frame, values.angle, centre, size);
          result = r.shape;
          note = draftNote({ picked: picked.length, tangent: def.tangent ? extra : 0, sides, above: r.above, below: r.below });
        } else {
          result = neutralDraft(part.shape, faces, frame, !!feature.flipSide, values.angle);
          note = draftNote({ picked: picked.length, tangent: def.tangent ? extra : 0, sides });
        }
      } catch (e) {
        return fail(describeError(e, "Couldn't apply this draft. Try a smaller angle, or other faces."));
      }
      const solids = solidsOf(result);
      solids.forEach((x) => x.delete());
      if (solids.length === 0 || !isValidSolid(result)) {
        result.delete();
        return fail("That would leave the part broken — try a smaller angle.");
      }
      part.shape.delete();
      part.shape = result;
      part.featureIds.push(feature.id);
      return { error: null, note };
    } finally {
      const seen: Face[] = [];
      for (const f of owned) {
        if (seen.includes(f)) continue;
        seen.push(f);
        try {
          f.delete();
        } catch {
          // already freed
        }
      }
    }
  }

  private applyFaceEdit(feature: Feature): string | null {
    const def = FEATURE_DEFS[feature.type];
    const { values, errors } = resolveParams(feature);
    const bad = def.params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (picks.length === 0) return feature.type === "deleteFace" ? "Click the faces to remove (a fillet, a hole's wall…)." : "Click the faces to change.";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return `${def.label} works on one part at a time. Remove the faces picked on the other part.`;
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this feature and pick the faces again.";
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    let result: Shape3D | null = null;
    // Delete face on a surface, or leaving the hole open on a solid: the faces just taken away (a solid becomes a surface).
    if (part.surface || (feature.type === "deleteFace" && feature.leaveOpen)) {
      if (feature.type !== "deleteFace") return `${def.label} works on solid parts; ${part.name} is a surface.`;
      try {
        result = removeFaces(part.shape, faces);
      } catch (e) {
        return describeError(e, "Couldn't remove those faces.");
      } finally {
        faces.forEach((f) => f.delete());
      }
      part.shape.delete();
      part.shape = result;
      part.featureIds.push(feature.id);
      if (!part.surface) {
        part.surface = true;
        delete part.sheet;
      }
      return null;
    }
    try {
      if (feature.type === "draft") {
        if (Math.abs(values.angle) < 1e-9) return "Enter an angle to taper by.";
        result = draftFaces(part.shape, faces, planeFrame(feature.neutral ?? { kind: "default", name: "Top" }), !!feature.flipSide, values.angle);
      } else if (feature.type === "deleteFace") {
        result = deleteFaces(part.shape, faces);
      } else if (feature.type === "moveFace" && feature.moveFace) {
        // Onshape's Offset / Translate / Rotate (older Move faces, with no type, take the original path below).
        const moved = this.moveFaceTypes(feature, part.shape, faces, values);
        if (typeof moved === "string") return moved;
        result = moved;
      } else {
        // How far each flat face moves along its own outward normal.
        const moves: { face: Face; d: number }[] = [];
        if (feature.type === "replaceFace") {
          const target = feature.replaceDef?.target;
          if (!target) return "Click the face (or plane) to move them onto: press “Pick the face to move them onto”, then click it.";
          const frame = planeFrame(target);
          for (const face of faces) {
            if (face.geomType !== "PLANE") return "Replace face works on flat faces. Remove the curved face.";
            const n = take(face.normalAt());
            if (Math.abs(dot3(n, frame.n)) < 0.9999) return "The faces must be parallel to the face they're moved onto (it can't tilt them). Pick a parallel face or plane.";
            const c = take(face.center);
            const gap = dot3([frame.origin[0] - c[0], frame.origin[1] - c[1], frame.origin[2] - c[2]], n);
            moves.push({ face, d: gap + values.offset });
          }
          if (moves.every((m) => Math.abs(m.d) < 1e-9)) return "The faces are already on that face — nothing to move.";
        } else {
          const d = values.distance;
          if (Math.abs(d) < 1e-9) return "Enter a distance to move the faces by.";
          for (const face of faces) {
            if (face.geomType !== "PLANE") throw new Error("Move face works on flat faces. Remove the curved face.");
            moves.push({ face, d });
          }
        }
        // Each face swept out (or in) along its normal: what's swept outwards is added, inwards is cut.
        const join = (a: Shape3D | null, b: Shape3D): Shape3D => {
          if (!a) return b;
          const next: Shape3D = a.fuse(b);
          a.delete();
          b.delete();
          return next;
        };
        let grow: Shape3D | null = null;
        let shrink: Shape3D | null = null;
        for (const { face, d } of moves) {
          if (Math.abs(d) < 1e-9) continue;
          const n = take(face.normalAt());
          const piece = basicFaceExtrusion(face, new Vector([n[0] * d, n[1] * d, n[2] * d])) as Shape3D;
          if (d > 0) grow = join(grow, piece);
          else shrink = join(shrink, piece);
        }
        if (!grow && !shrink) return "Click the faces to move.";
        let shape: Shape3D = part.shape;
        try {
          if (grow) shape = shape.fuse(grow);
          if (shrink) {
            const cut: Shape3D = shape.cut(shrink);
            if (shape !== part.shape) shape.delete();
            shape = cut;
          }
          result = shape;
        } finally {
          grow?.delete();
          shrink?.delete();
        }
      }
      const solids = solidsOf(result);
      solids.forEach((x) => x.delete());
      if (solids.length === 0 || !isValidSolid(result)) {
        result.delete();
        return feature.type === "deleteFace" ? "Those faces can't be removed cleanly." : "That would leave the part broken — try a smaller amount.";
      }
      part.shape.delete();
      part.shape = result;
      part.featureIds.push(feature.id);
      return null;
    } catch (e) {
      result?.delete();
      return describeError(e, `Couldn't apply this ${def.label.toLowerCase()}.`);
    } finally {
      faces.forEach((f) => f.delete());
    }
  }

  /** Move face's Offset / Translate / Rotate (see kernel/moveFace.ts); a string = why it can't. */
  private moveFaceTypes(feature: Feature, shape: Shape3D, faces: Face[], values: Record<string, number>): Shape3D | string {
    const mv = feature.moveFace!;
    try {
      if (mv.mode === "offset") {
        if (Math.abs(values.distance) < 1e-9) return "Enter a distance to move the faces by.";
        const r = moveFacesBy(shape, faces, { offset: values.distance });
        if (r.warning) this.warnings[feature.id] = r.warning;
        return r.shape;
      }
      const axis = mv.along
        ? this.pickedAxis(mv.along, mv.mode === "rotate")
        : { dir: ({ x: [1, 0, 0], y: [0, 1, 0], z: [0, 0, 1] } as Record<string, Vec3>)[mv.axis ?? "z"], through: [0, 0, 0] as Vec3 };
      const k = mv.flip ? -1 : 1;
      if (mv.mode === "translate") {
        const d = values.distance * k;
        if (Math.abs(d) < 1e-9) return "Enter a distance to move the faces by.";
        // Round faces picked: they move as a whole hole, boss or pocket.
        if (faces.some((f) => f.geomType !== "PLANE")) return movePieceOfFaces(shape, faces, { move: [axis.dir[0] * d, axis.dir[1] * d, axis.dir[2] * d] });
        const r = moveFacesBy(shape, faces, { move: [axis.dir[0] * d, axis.dir[1] * d, axis.dir[2] * d] });
        if (r.warning) this.warnings[feature.id] = r.warning;
        return r.shape;
      }
      if (Math.abs(values.angle) < 1e-9) return "Enter an angle to turn the faces by.";
      if (faces.some((f) => f.geomType !== "PLANE")) return movePieceOfFaces(shape, faces, { turn: { through: axis.through, dir: axis.dir, degrees: values.angle * k } });
      return rotateFaces(shape, faces, axis.through, axis.dir, values.angle * k);
    } catch (e) {
      if (e instanceof MoveFaceError) return e.message;
      throw e;
    }
  }

  /**
   * Full round: each picked flat face — the top of a rib or wall, a strip
   * with two long straight parallel sides — replaced by a half-round as wide
   * as the strip, tangent to both sides. Built directly: the strip is cut back
   * by half its width and a half-cylinder put in its place (a fillet of
   * exactly half the width is too much for OpenCascade's fillets).
   */
  private applyFullRound(feature: Feature): string | null {
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    if (picks.length === 0) return "Click the flat top face of a rib or wall to round over.";
    const partIds = [...new Set(picks.map((p) => p.partId))];
    if (partIds.length > 1) return "A full round works on one part at a time. Remove the faces picked on the other part.";
    const part = this.parts.find((p) => p.id === partIds[0]);
    if (!part) return "The part these faces were on no longer exists. Edit this feature and pick the faces again.";
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    let shape: Shape3D | null = part.shape.clone();
    try {
      for (const face of faces) {
        if (face.geomType !== "PLANE") return "Full round works on flat faces. Pick the flat top of the rib or wall.";
        const n = take(face.normalAt());
        // The two longest straight edges: the sides, which must be parallel.
        const lines = edgesOf(face)
          .map((e) => {
            try {
              if (e.geomType !== "LINE") return null;
              const a = take(e.startPoint);
              const b = take(e.endPoint);
              return { a, b, len: Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) };
            } finally {
              e.delete();
            }
          })
          .filter((x): x is { a: Vec3; b: Vec3; len: number } => !!x)
          .sort((x, y) => y.len - x.len);
        if (lines.length < 2) return "Full round needs a face with two long straight sides (the top of a straight rib or wall).";
        const [s1, s2] = lines;
        const axis: Vec3 = [(s1.b[0] - s1.a[0]) / s1.len, (s1.b[1] - s1.a[1]) / s1.len, (s1.b[2] - s1.a[2]) / s1.len];
        const d2: Vec3 = [(s2.b[0] - s2.a[0]) / s2.len, (s2.b[1] - s2.a[1]) / s2.len, (s2.b[2] - s2.a[2]) / s2.len];
        if (Math.abs(Math.abs(dot3(axis, d2)) - 1) > 1e-6) return "The face's two long sides aren't parallel. Full round works on straight ribs and walls.";
        const across0 = cross3(n, axis);
        const off = (p: Vec3) => dot3([p[0] - s1.a[0], p[1] - s1.a[1], p[2] - s1.a[2]], across0);
        const width = Math.abs(off(s2.a));
        if (width < 1e-6) return "That face has no width to round over.";
        const across: Vec3 = off(s2.a) > 0 ? across0 : [-across0[0], -across0[1], -across0[2]];
        const r = width / 2;
        // Along the strip: from its first end to its last.
        const ts = [s1.a, s1.b, s2.a, s2.b].map((p) => dot3([p[0] - s1.a[0], p[1] - s1.a[1], p[2] - s1.a[2]], axis));
        const t0 = Math.min(...ts);
        const t1 = Math.max(...ts);
        const at = (t: number, w: number, h: number): Vec3 => [
          s1.a[0] + axis[0] * t + across[0] * w + n[0] * h,
          s1.a[1] + axis[1] * t + across[1] * w + n[1] * h,
          s1.a[2] + axis[2] * t + across[2] * w + n[2] * h,
        ];
        // The block taken away: the strip, half its width deep (and a little above, to be sure).
        const base = makePolygon([at(t0, 0, -r), at(t1, 0, -r), at(t1, width, -r), at(t0, width, -r)]);
        const lift = new Vector([n[0] * (r + 1), n[1] * (r + 1), n[2] * (r + 1)]);
        let block: Shape3D;
        try {
          block = basicFaceExtrusion(base, lift) as Shape3D;
        } finally {
          base.delete();
          lift.delete();
        }
        // Is the part solid all the way down there? (Otherwise the sides are too short for a full round.)
        const inside = shape.intersect(block) as Shape3D;
        const filled = measureVolume(inside);
        inside.delete();
        if (filled < (t1 - t0) * width * r * 0.999) {
          block.delete();
          return `The sides aren't tall enough for a full round: it needs ${Math.round(r * 100) / 100} mm of straight side below the face.`;
        }
        const cyl = makeCylinder(r, t1 - t0, at(t0, r, -r), axis);
        let round: Shape3D;
        try {
          round = cyl.intersect(block) as Shape3D;
        } finally {
          cyl.delete();
        }
        try {
          const trimmed: Shape3D = shape.cut(block);
          shape.delete();
          shape = trimmed;
          const rounded: Shape3D = shape.fuse(round);
          shape.delete();
          shape = rounded;
        } finally {
          block.delete();
          round.delete();
        }
      }
      if (!isValidSolid(shape)) return "That would leave the part broken.";
      part.shape.delete();
      part.shape = shape;
      part.featureIds.push(feature.id);
      shape = null;
      return null;
    } catch (e) {
      return describeError(e, "Couldn't round this over.");
    } finally {
      faces.forEach((f) => f.delete());
      shape?.delete();
    }
  }

  /**
   * Rib: a wall of the given thickness along each line of a sketch, filling
   * the space between the line and the part (within the part's overall box),
   * and joined to the latest part — for gussets and webs. Of the two sides of
   * each line, the one that adds less material is filled (the corner a gusset
   * braces); Flip picks the other.
   */
  private applyRib(feature: Feature, sketches: SketchMap, partCounter = 0, made: (n: number) => void = () => {}): string | null {
    const { values, errors } = resolveParams(feature);
    if (errors.thickness) return `Thickness: ${errors.thickness}`;
    if (!feature.sketchRef) return "Choose the sketch with the rib's lines.";
    const sketch = sketches.get(feature.sketchRef);
    if (!sketch?.sketch?.plane) return "The sketch it uses can't be found (deleted or suppressed).";
    // With a merge scope, the rib goes on the newest of the chosen parts (and joins only those).
    const sc = feature.mergeScope !== undefined ? this.scopeOf(feature) : null;
    if (sc && "error" in sc) return sc.error;
    if (sc?.warning) this.warnings[feature.id] = sc.warning;
    const part = sc ? sc.parts[sc.parts.length - 1] : [...this.parts].reverse().find((p) => !p.surface);
    if (!part) return "There's no part to add a rib to yet.";
    const frame = planeFrame(sketch.sketch.plane);
    const data = sketch.sketch.data;
    const lines = data.curves.filter((c) => c.type === "line" && !c.construction);
    if (lines.length === 0) return "Draw the rib as straight lines (not construction) in the sketch.";
    const [lo, hi] = boundsOf(part.shape);
    const L = 2 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10;
    const half = values.thickness / 2;
    const n = frame.n;
    let rib: Shape3D | null = null;
    const pos = (id: string) => {
      const p = data.points.find((x) => x.id === id);
      return p ? toWorld(frame, p.x, p.y) : toWorld(frame, 0, 0);
    };
    try {
      for (const line of lines) {
        if (line.type !== "line") continue;
        const a = pos(line.p1);
        const b = pos(line.p2);
        const e: Vec3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        const len = Math.hypot(...e);
        if (len < 1e-9) continue;
        const d = cross3(n, [e[0] / len, e[1] / len, e[2] / len]);
        const off = (p: Vec3, s: number): Vec3 => [p[0] + n[0] * s, p[1] + n[1] * s, p[2] + n[2] * s];
        /** The wall on one side of the line, inside the part's box, and how much it adds. */
        const side = (sign: number) => {
          const face = makePolygon([off(a, -half), off(b, -half), off(b, half), off(a, half)]);
          const slab = basicFaceExtrusion(face, new Vector([d[0] * L * sign, d[1] * L * sign, d[2] * L * sign])) as Shape3D;
          face.delete();
          const box = makeBox(lo, hi);
          const shape = slab.intersect(box) as Shape3D;
          slab.delete();
          box.delete();
          let added = 0;
          try {
            const extra = shape.cut(part.shape);
            added = measureVolume(extra);
            extra.delete();
          } catch {
            added = Infinity;
          }
          return { shape, added };
        };
        const one = side(1);
        const other = side(-1);
        // The side that adds less (but something), or the other one when flipped.
        const ranked = [one, other].filter((x) => x.added > 1e-6).sort((x, y) => x.added - y.added);
        const choice = ranked.length === 0 ? null : feature.flipSide && ranked.length > 1 ? ranked[1] : ranked[0];
        for (const x of [one, other]) if (x !== choice) x.shape.delete();
        if (!choice) continue;
        const piece = choice.shape;
        if (!rib) rib = piece;
        else {
          const next: Shape3D = rib.fuse(piece);
          rib.delete();
          piece.delete();
          rib = next;
        }
      }
      if (!rib) return "Draw the rib as straight lines (not construction) in the sketch.";
      if (sc) {
        const r = this.applyScoped({ ...feature, operation: "add" }, rib, sc.parts, partCounter, [], null, () => rib!.clone());
        if (typeof r === "number") made(r);
        return typeof r === "string" ? r : null;
      }
      const result = part.shape.fuse(rib);
      part.shape.delete();
      part.shape = result;
      part.featureIds.push(feature.id);
      this.tools.set(feature.id, { shape: rib.clone(), operation: "add", partId: part.id });
      return null;
    } catch (e) {
      return describeError(e, "Couldn't make this rib.");
    } finally {
      rib?.delete();
    }
  }

  /**
   * Boolean: join parts into the first one, cut some parts with others, or
   * keep only where parts overlap. Parts used up disappear from the list.
   */
  private applyBoolean(feature: Feature): string | null {
    const b = feature.booleanDef;
    if (!b) return "Choose the parts.";
    const find = (ids: string[]) => ids.map((id) => this.parts.find((p) => p.id === id));
    const targets = find(b.targets);
    const tools = find(b.tools);
    if (targets.some((p) => !p) || tools.some((p) => !p)) return "One of its parts no longer exists. Edit this feature and pick again.";
    const ts = targets as BuiltPart[];
    const tls = (tools as BuiltPart[]).filter((p) => !ts.includes(p));
    const skin = [...ts, ...tls].find((p) => p.surface);
    if (skin) return `${skin.name} is a surface, with no inside to join or cut. Thicken it or Enclose it into a solid first.`;
    const fuseAll = (shapes: Shape3D[]): Shape3D => {
      let out = shapes[0].clone();
      for (const s of shapes.slice(1)) {
        const next = out.fuse(s);
        out.delete();
        out = next;
      }
      return out;
    };
    const used = new Set<BuiltPart>();
    try {
      if (b.op === "union" || b.op === "intersect") {
        if (ts.length < 2) return `Pick at least two parts to ${b.op === "union" ? "join" : "intersect"} — click them in the 3D view or the Parts list.`;
        let shape = ts[0].shape.clone();
        for (const p of ts.slice(1)) {
          const next = b.op === "union" ? shape.fuse(p.shape) : (shape.intersect(p.shape) as Shape3D);
          shape.delete();
          shape = next;
        }
        if (solidsOf(shape).length === 0) {
          shape.delete();
          return "These parts don't overlap, so nothing would be left.";
        }
        ts[0].shape.delete();
        ts[0].shape = shape;
        ts.slice(1).forEach((p) => used.add(p));
        ts[0].featureIds.push(feature.id, ...ts.slice(1).flatMap((p) => p.featureIds));
        // What made the joined parts is now part of the first one, so a later pattern or mirror of it repeats on that.
        // (Only for Join: repeating a feature of an intersected part would add its whole solid back.)
        const joined = new Set(b.op === "union" ? ts.slice(1).map((p) => p.id) : []);
        for (const tool of this.tools.values()) if (joined.has(tool.partId)) tool.partId = ts[0].id;
        for (const id of joined) this.mergedInto.set(id, ts[0].id);
      } else {
        if (ts.length === 0) return "Pick the parts to cut — click them in the 3D view or the Parts list.";
        if (tls.length === 0) return "Now pick the parts to cut with: choose “Cut with” below, then click them.";
        const cutter = fuseAll(tls.map((p) => p.shape));
        try {
          const results = ts.map((p) => p.shape.cut(cutter));
          if (results.some((r) => solidsOf(r).length === 0)) {
            results.forEach((r) => r.delete());
            return "This would cut away a whole part.";
          }
          ts.forEach((p, i) => {
            p.shape.delete();
            p.shape = results[i];
            p.featureIds.push(feature.id);
          });
        } finally {
          cutter.delete();
        }
        if (!b.keepTools) tls.forEach((p) => used.add(p));
      }
    } catch (e) {
      return describeError(e, "Couldn't combine these parts.");
    }
    for (const p of used) {
      p.shape.delete();
      this.parts.splice(this.parts.indexOf(p), 1);
    }
    return null;
  }

  /** Move and/or turn a part, or a copy of it. */
  private applyTransform(feature: Feature, nextPartNumber: number): { error?: string; newPart?: boolean; note?: string } {
    const def = FEATURE_DEFS.transform;
    const { values, errors } = resolveParams(feature);
    const badParam = def.params.find((p) => errors[p.key]);
    if (badParam) return { error: `${badParam.label}: ${errors[badParam.key]}` };
    const t = feature.transform;
    if (!t?.partId) return { error: "Choose the part to move." };
    const part = this.parts.find((p) => p.id === t.partId);
    if (!part) return { error: "The part it moves no longer exists. Edit this feature and choose another part." };
    const turns: [number, Vec3][] = [
      [values.rx, [1, 0, 0]],
      [values.ry, [0, 1, 0]],
      [values.rz, [0, 0, 1]],
    ];
    const [lo, hi] = boundsOf(part.shape);
    const centre: [number, number, number] = t.about === "origin" ? [0, 0, 0] : [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
    // (For the triad in the 3D view: where the turns go about, before the move.)
    this.centres[feature.id] = centre;
    // The original way (turns about X, Y, Z through the centre, then the move) is done exactly as it always was;
    // every other way (a triad put somewhere, Translate by line, Rotate, mate connectors…) is one worked-out move.
    const classic = isClassicTransform(t);
    const motion = classic ? null : transformMotion(t, values, centre);
    if (typeof motion === "string") return { error: motion };
    const turning = turns.some(([a]) => Math.abs(a) > 1e-12);
    // Scale uniformly: the part made bigger or smaller about a point (not a turn and a move).
    const scaled = transformMode(t) === "scale" ? scaleOf(t, values, centre) : null;
    if (typeof scaled === "string") return { error: scaled };
    if (scaled && Math.abs(scaled.factor - 1) < 1e-12 && !t.copy) return { error: "Nothing to do yet — type a scale other than 1 (2 makes it twice the size, 0.5 half)." };
    if (classic ? !turning && Math.abs(values.dx) + Math.abs(values.dy) + Math.abs(values.dz) < 1e-12 && !t.copy : isStill(motion!) && !t.copy) {
      return { error: "Nothing to do yet — enter a distance to move or an angle to turn." };
    }
    const turned = motion && !scaled ? toAxisAngle(motion) : null;
    const asRigid = motion ?? transformMotion({ ...t, mode: "free" }, values, centre);
    this.lastMotion = typeof asRigid === "string" ? null : asRigid;
    const move = (s: Shape3D): Shape3D => {
      let out = s;
      if (scaled) {
        if (Math.abs(scaled.factor - 1) < 1e-12) return out;
        out = scaledShape(s, scaled.factor, scaled.about);
        s.delete();
        return out;
      }
      if (turned) {
        if (turned.degrees > 1e-12) out = out.rotate(turned.degrees, [0, 0, 0], turned.axis);
        if (Math.abs(turned.t[0]) + Math.abs(turned.t[1]) + Math.abs(turned.t[2]) > 0) out = out.translate(turned.t);
        return out;
      }
      for (const [a, axis] of turns) if (Math.abs(a) > 1e-12) out = out.rotate(a, centre, axis);
      if (Math.abs(values.dx) + Math.abs(values.dy) + Math.abs(values.dz) > 0) out = out.translate([values.dx, values.dy, values.dz]);
      return out;
    };
    let shape = part.shape.clone();
    try {
      shape = move(shape);
    } catch (e) {
      shape.delete();
      return { error: describeError(e, "Couldn't move this part.") };
    }
    // Its threads (for drawings) go with it.
    const turnVec = (p: Vec3, withCentre: boolean): Vec3 => {
      if (motion) return withCentre ? applyPoint(motion, p) : applyVec(motion, p);
      let q: Vec3 = withCentre ? [p[0] - centre[0], p[1] - centre[1], p[2] - centre[2]] : p;
      for (const [a, axis] of turns) if (Math.abs(a) > 1e-12) q = rotateAbout(q, axis, (a * Math.PI) / 180);
      return withCentre ? [q[0] + centre[0] + values.dx, q[1] + centre[1] + values.dy, q[2] + centre[2] + values.dz] : q;
    };
    // (A part made bigger or smaller keeps neither: its threads and sheet thickness are no longer those sizes.)
    const resized = !!scaled && Math.abs(scaled.factor - 1) > 1e-12;
    const lost = resized ? [part.threads?.length ? "its modelled threads" : "", part.sheet ? "its sheet metal settings (flanges and the flat pattern)" : ""].filter(Boolean) : [];
    const note = lost.length ? `The ${t.copy ? "scaled copy" : "part"} is now plain solid: ${lost.join(" and ")} no longer fit${lost.length > 1 ? "" : "s"} its new size, so ${lost.length > 1 ? "they're" : "it's"} left out.` : undefined;
    const threads = resized ? undefined : part.threads?.map((m) => ({ ...m, origin: turnVec(m.origin, true), axis: turnVec(m.axis, false) }));
    // A sheet metal part's sheet moves with it, so flanges can still be added and its flat pattern still drawn.
    const f0 = resized ? undefined : part.sheet?.base.frame;
    const sheet = part.sheet && f0 ? { ...part.sheet, base: { ...part.sheet.base, frame: { origin: turnVec(f0.origin, true), u: turnVec(f0.u, false), v: turnVec(f0.v, false), n: turnVec(f0.n, false) } } } : undefined;
    const sheetCopy = sheet ? { sheet, sheetFeatures: [...(part.sheetFeatures ?? []), feature.id], ...(part.sheetCuts ? { sheetCuts: part.sheetCuts.map((c) => ({ ...c, lines: c.lines.map((l) => l.map((q) => [...q]) as [[number, number], [number, number]]) })) } : {}) } : {};
    if (t.copy) {
      // A copy of a surface is another surface.
      if (part.surface) {
        this.parts.push({ id: feature.id, name: `${part.name} (copy)`, featureIds: [feature.id], shape, surface: true });
        return {};
      }
      this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [feature.id], shape, ...(threads ? { threads } : {}), ...sheetCopy });
      return { newPart: true, ...(note ? { note } : {}) };
    }
    part.shape.delete();
    part.shape = shape;
    part.featureIds.push(feature.id);
    if (resized) {
      delete part.threads;
      delete part.sheet;
      delete part.sheetFeatures;
      delete part.sheetCuts;
    }
    if (threads) part.threads = threads;
    if (sheet) {
      part.sheet = sheet;
      part.sheetFeatures = [...(part.sheetFeatures ?? []), feature.id];
    }
    // The features that made this part move with it, so a later pattern or mirror of them starts from where the part is now.
    for (const tool of this.tools.values()) {
      if (tool.partId !== part.id) continue;
      try {
        tool.shape = move(tool.shape);
      } catch {
        // Leave it where it was; a pattern of it would then start from the old place.
      }
    }
    return note ? { note } : {};
  }

  /**
   * Mirror or pattern: repeat what earlier features did (add or cut their
   * solid) at mirrored, shifted or turned positions. Returns an error message, or null.
   */
  private applyPattern(feature: Feature, all: Feature[], partCounter = 0): { error?: string; newParts?: number } {
    const def = FEATURE_DEFS[feature.type];
    const { values, errors } = resolveParams(feature);
    const badParam = def.params.find((p) => errors[p.key]);
    if (badParam) return { error: `${badParam.label}: ${errors[badParam.key]}` };
    const mirror = feature.type === "mirror";
    // Onshape's Pattern type: whole parts, or faces of one part, instead of features.
    const of = mirror ? feature.mirror?.of : feature.pattern?.of;
    const sourceIds = of ? [] : ((mirror ? feature.mirror?.sources : feature.pattern?.sources) ?? []);
    if (!of && sourceIds.length === 0) {
      return { error: `Pick the features to ${mirror ? "mirror" : "repeat"} — click them in the feature list while this dialog is open.` };
    }

    // Use the sources in the order they were built.
    const ordered = all.filter((f) => sourceIds.includes(f.id));
    const at = all.indexOf(feature);
    for (const id of sourceIds) {
      const f = all.find((x) => x.id === id);
      if (!f) return { error: "One of the features it repeats has been deleted. Edit this feature and pick again." };
      if (all.indexOf(f) > at) return { error: `${f.name} comes after this ${def.label.toLowerCase()} in the list.` };
      if (!isSolidFeature(f.type)) return { error: `${f.name} can't be ${mirror ? "mirrored" : "patterned"} — pick features that add or cut a solid.` };
      if (f.operation === "intersect") return { error: `${f.name} intersects, so it can't be ${mirror ? "mirrored" : "patterned"} — pick features that add or cut a solid.` };
      if (f.suppressed) return { error: `${f.name} is suppressed, so there's nothing to ${mirror ? "mirror" : "repeat"}.` };
      if (!this.tools.has(id)) return { error: `${f.name} couldn't be built, so it can't be ${mirror ? "mirrored" : "repeated"}.` };
    }

    // Where each copy goes (skipped copies are left out).
    const placements: ((s: Shape3D) => Shape3D)[] = [];
    // Each placement's copy number (the original is 1), for notes about single copies.
    const numbers: number[] = [];
    const skip = feature.pattern?.skip;
    // A direction or axis picked in the 3D view, found on the part as it is now.
    let along: { dir: Vec3; through: Vec3 } | null = null;
    let along2: Vec3 | null = null;
    if (!mirror && feature.type !== "curvePattern") {
      const p = feature.pattern;
      if (p?.unset && !p.along && !p.line) {
        return {
          error:
            feature.type === "circularPattern"
              ? "Choose the axis to go round: click a round face (a hole or boss), a round or straight edge, or a sketch line in the 3D view — or pick X, Y or Z."
              : "Choose the direction: click a straight edge, a flat face or a sketch line in the 3D view — or pick X, Y or Z.",
        };
      }
      const later = [p?.line, p?.line2].find((l) => l && all.findIndex((f) => f.id === l.sketch) > at);
      if (later) return { error: "The sketch with the picked line comes after this pattern in the list. Move it up, or click another line or edge." };
      try {
        if (p?.line) along = lineAxis(all, p.line);
        else if (p?.along) along = this.pickedAxis(p.along, feature.type === "circularPattern");
        if (feature.type === "linearPattern" && p?.line2) along2 = lineAxis(all, p.line2).dir;
        else if (feature.type === "linearPattern" && p?.along2) along2 = this.pickedAxis(p.along2, false).dir;
      } catch (e) {
        return { error: describeError(e, "Couldn't find the picked direction.") };
      }
    }
    if (mirror) {
      const frame = this.mirrorPlane(feature, all);
      if (typeof frame === "string") return { error: frame };
      placements.push((s) => s.mirror(frame.n, frame.origin));
    } else {
      const axis = AXES[feature.pattern?.axis ?? "x"];
      const sign = feature.pattern?.flip ? -1 : 1;
      const count = values.count;
      if (feature.type === "curvePattern") {
        const sk = all.find((f) => f.id === feature.pathRef);
        // Along a curve feature or picked part edges: walked as closely spaced points.
        let spine: { wire: Wire; frenet: boolean } | null = null;
        try {
          spine = this.sweepSpine(feature, all);
        } catch (e) {
          return { error: describeError(e, "Couldn't follow that path.") };
        }
        const spinePoints = spine ? [wirePolyline(spine.wire)] : null;
        const spineClosed = spine?.wire.isClosed ?? false;
        spine?.wire.delete();
        if (!spinePoints) {
          if (!feature.pathRef || !sk) return { error: "Choose the sketch with the path to follow." };
          if (all.indexOf(sk) > all.indexOf(feature)) return { error: `${sk.name} comes after this curve pattern in the list.` };
          if (sk.suppressed || !sk.sketch?.plane) return { error: `${sk.name} can't be used as the path.` };
        }
        // Walk the path from the end nearest the first thing being repeated.
        const firstTool = this.tools.get(ordered[0]?.id ?? "");
        const firstPart = of === "part" ? this.parts.find((p) => p.id === feature.pattern?.parts?.[0]) : undefined;
        let near: Vec3 | undefined;
        const seed = firstTool?.shape ?? firstPart?.shape;
        if (seed) {
          const [lo, hi] = boundsOf(seed);
          near = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
        } else if (of === "face") {
          const centres = (feature.picks ?? []).flatMap((p) => (p.ref.kind === "face" ? [p.ref.center] : []));
          if (centres.length) near = [0, 1, 2].map((k) => centres.reduce((t, c) => t + c[k], 0) / centres.length) as Vec3;
        }
        const walk = spinePoints ? walkPoints(joinPolylines(spinePoints), spineClosed, near) : walkPath(sk!.sketch!.plane!, sk!.sketch!.data, near);
        if (typeof walk === "string") return { error: walk };
        const stations = pathStations(walk, count);
        const first = walk.at(0);
        const flipped = !!feature.pattern?.flip;
        // From the end instead of the start.
        const along = (d: number) => walk.at(flipped ? walk.length - d : d);
        const origin = flipped ? walk.at(walk.length) : first;
        for (const [k, d] of stations.entries()) {
          if (k === 0 || isSkipped(skip, k + 1)) continue;
          const here = along(d);
          const move: Vec3 = [here.point[0] - origin.point[0], here.point[1] - origin.point[1], here.point[2] - origin.point[2]];
          if (feature.pattern?.follow) {
            // Turn with the path: by the angle between the directions at the start and here, about the start.
            const t0 = origin.tangent;
            const t1 = here.tangent;
            const axis = cross3(t0, t1);
            const sin = Math.hypot(...axis);
            const angle = (Math.atan2(sin, dot3(t0, t1)) * 180) / Math.PI;
            placements.push((s) => {
              const turned = sin > 1e-9 ? s.rotate(angle, origin.point, axis) : s;
              return turned.translate(move);
            });
          } else placements.push((s) => s.translate(move));
          numbers.push(k + 1);
        }
      } else if (feature.type === "linearPattern") {
        // A grid when there's more than one row: rows of `count`, `count2` of them along the second direction.
        const rows = values.count2 ?? 1;
        const axis2Name = feature.pattern?.axis2 ?? (feature.pattern?.axis === "y" ? "x" : "y");
        const dir = along?.dir ?? axis;
        const axis2 = along2 ?? AXES[axis2Name];
        if (rows > 1 && Math.abs(dot3(dir, axis2)) > 0.999) return { error: "The rows must go along a different axis from the copies in each row. Choose (or click) another second direction." };
        const sign2 = feature.pattern?.flip2 ? -1 : 1;
        for (let j = 0; j < rows; j++) {
          for (let i = 0; i < count; i++) {
            if ((i === 0 && j === 0) || isSkipped(skip, copyNumber(i, j, count))) continue;
            const d = values.spacing * i * sign;
            const d2 = (values.spacing2 ?? 0) * j * sign2;
            placements.push((s) => s.translate([dir[0] * d + axis2[0] * d2, dir[1] * d + axis2[1] * d2, dir[2] * d + axis2[2] * d2]));
            numbers.push(copyNumber(i, j, count));
          }
        }
      } else {
        if (values.angle > 360) return { error: "Spread over: must be at most 360°" };
        const step = values.angle >= 360 - 1e-9 ? 360 / count : values.angle / (count - 1);
        // The axis goes through (cx, cy, cz) — the origin unless moved.
        const through: Vec3 = along?.through ?? [values.cx ?? 0, values.cy ?? 0, values.cz ?? 0];
        const turnAxis = along?.dir ?? axis;
        for (let i = 1; i < count; i++)
          if (!isSkipped(skip, i + 1)) {
            placements.push((s) => s.rotate(step * i * sign, through, turnAxis));
            numbers.push(i + 1);
          }
      }
    }

    if (placements.length === 0) return { error: "Every copy is skipped, so the pattern does nothing. Take some numbers out of Skip copies." };
    if (of === "part") return this.patternParts(feature, placements, partCounter);
    if (of === "face") return this.patternFaces(feature, placements, numbers);

    // Work on copies of the parts, and only keep them if everything succeeds.
    const working = new Map<string, Shape3D>();
    // Copies of Onshape-style features (`apart`): parts merged together, and new parts.
    const plan = { working, removed: new Map<string, string>(), created: [] as Shape3D[] };
    const release = () => this.dropPlan(plan);
    // Copies of cuts that reach no part at all (a hole patterned off the edge): told in a note, as face patterns do.
    const cutting = new Array<boolean>(placements.length).fill(false);
    let cuts = false;
    try {
      for (const source of ordered) {
        const tool = this.tools.get(source.id)!;
        const part = this.parts.find((p) => p.id === tool.partId);
        if (!part) {
          release();
          return { error: `The part ${source.name} belonged to no longer exists.` };
        }
        // A merge scope (the pattern's own, else the feature's): its copies change only those parts.
        const scopeIds = feature.mergeScope ?? source.mergeScope;
        let only: BuiltPart[] | undefined;
        if (scopeIds !== undefined && !part.surface && tool.operation !== "new") {
          const sc = this.scopeOf(feature.mergeScope ? feature : source, scopeIds);
          if ("error" in sc) {
            release();
            return { error: feature.mergeScope ? sc.error : `${source.name}: ${sc.error}` };
          }
          if (sc.warning) this.warnings[feature.id] = sc.warning;
          only = sc.parts;
        }
        if ((source.apart || only) && !part.surface) {
          const copies = placements.map((place) => place(tool.shape.clone()));
          try {
            if (tool.operation === "remove") {
              cuts = true;
              // Each copy cuts every solid part it reaches.
              for (const [k, copy] of copies.entries()) {
                const box = boundsOf(copy);
                for (const p of only ?? this.parts) {
                  if (p.surface || plan.removed.has(p.id)) continue;
                  const now = working.get(p.id) ?? p.shape;
                  if (!boxesOverlap(boundsOf(now), box)) continue;
                  cutting[k] = true;
                  const next = now.cut(copy);
                  working.get(p.id)?.delete();
                  working.set(p.id, next);
                }
              }
              for (const [id, shape] of working) {
                if (solidsOf(shape).length === 0) {
                  release();
                  return { error: `This would remove the whole of ${this.parts.find((p) => p.id === id)?.name ?? "a part"}.` };
                }
              }
            } else if (tool.operation === "new") {
              // Copies of a New feature are new parts (each separate piece its own), as in Onshape.
              for (const copy of copies) {
                const xs = solidsOf(copy);
                if (xs.length > 1) plan.created.push(...xs);
                else {
                  xs.forEach((x) => x.delete());
                  plan.created.push(copy.clone());
                }
              }
            } else {
              // Copies of an Add join what they touch, or are parts of their own (as the feature itself does).
              const home = only && !only.includes(part) ? only[only.length - 1] : part;
              const order = [home, ...[...(only ?? this.parts)].reverse().filter((p) => p !== home && !p.surface)];
              const split = copies.map((c) => solidsOf(c));
              const pieces = copies.flatMap((c, i) => (split[i].length > 1 ? split[i] : [c]));
              try {
                this.joinApart(pieces, order, plan);
              } finally {
                split.forEach((xs) => xs.forEach((x) => x.delete()));
              }
            }
          } finally {
            copies.forEach((c) => c.delete());
          }
          continue;
        }
        let shape = working.get(part.id) ?? part.shape.clone();
        if (part.surface) {
          // Copies of a surface are joined on as more of the same skin (sewn where they touch).
          const copies = placements.map((place) => place(tool.shape.clone()));
          try {
            const next = joinSurfaces([shape, ...copies]);
            shape.delete();
            shape = next;
          } finally {
            copies.forEach((c) => c.delete());
          }
          working.set(part.id, shape);
          continue;
        }
        if (tool.operation === "remove") cuts = true;
        for (const [k, place] of placements.entries()) {
          const copy = place(tool.shape.clone());
          try {
            if (tool.operation === "remove" && boxesOverlap(boundsOf(shape), boundsOf(copy))) cutting[k] = true;
            const next = tool.operation === "remove" ? shape.cut(copy) : shape.fuse(copy);
            shape.delete();
            shape = next;
          } finally {
            copy.delete();
          }
        }
        if (solidsOf(shape).length === 0) {
          shape.delete();
          working.delete(part.id);
          release();
          return { error: "This would remove the whole part." };
        }
        working.set(part.id, shape);
      }
    } catch (e) {
      release();
      return { error: describeError(e, `Couldn't make this ${def.label.toLowerCase()}.`) };
    }
    const { made } = this.commitPlan(feature, plan, partCounter, "");
    const idle = cuts ? placements.flatMap((_, k) => (cutting[k] ? [] : [mirror ? "the mirror image" : `copy ${numbers[k] ?? k + 2}`])) : [];
    if (idle.length) {
      const which = idle.length === 1 ? idle[0] : `${idle.slice(0, -1).join(", ")} and ${idle.at(-1)}`;
      const none = idle.length === placements.length && !mirror;
      this.warnings[feature.id] =
        `${none ? "None of the copies reach" : `${which.replace(/^./, (c) => c.toUpperCase())} ${idle.length === 1 ? "doesn't" : "don't"} reach`} any part, so ${idle.length === 1 && !none ? "it cuts" : "they cut"} nothing. ` +
        `Check the ${mirror ? "mirror plane" : "direction (Flip), spacing and number of copies"}.`;
    }
    return made ? { newParts: made } : {};
  }

  /**
   * Part pattern (Onshape's Pattern type "Part"): each picked part copied to
   * every place, each copy a new part (numbered on, like Move / copy's copies;
   * a surface's copies named after it).
   */
  private patternParts(feature: Feature, placements: ((s: Shape3D) => Shape3D)[], partCounter: number): { error?: string; newParts?: number } {
    const ids = [...new Set(feature.pattern?.parts ?? [])];
    if (!ids.length) return { error: "Click the parts to repeat — in the 3D view or in the Parts list." };
    const parts = ids.map((id) => this.parts.find((p) => p.id === id));
    if (parts.some((p) => !p)) return { error: "One of the parts it repeats no longer exists (or is made later in the list). Edit this pattern and pick the parts again." };
    for (const p of parts as BuiltPart[]) {
      if (p.sheet) return { error: `${p.name} is sheet metal, which can't be patterned whole yet (its flat pattern couldn't follow). Copy it with Move / copy, or pattern the features that made it.` };
    }
    const made: BuiltPart[] = [];
    const taken = new Set(this.parts.map((p) => p.id));
    let solids = 0;
    try {
      for (const part of parts as BuiltPart[]) {
        for (const [k, place] of placements.entries()) {
          const shape = place(part.shape.clone());
          let id = feature.id;
          for (let i = 2; taken.has(id); i++) id = `${feature.id}~${i}`;
          taken.add(id);
          if (part.surface) made.push({ id, name: `${part.name} (copy ${k + 1})`, featureIds: [feature.id], shape, surface: true });
          else {
            solids++;
            made.push({
              id,
              name: `Part ${partCounter + solids}`,
              featureIds: [feature.id],
              shape,
              // A copy of a composite part is a composite of copies of its parts.
              // ("#" never appears in part ids or assembly keys.)
              ...(part.members?.length ? { members: part.members.map((m) => ({ id: `${id}#${m.id}`, name: m.name })) } : {}),
            });
          }
        }
      }
    } catch (e) {
      made.forEach((p) => p.shape.delete());
      return { error: describeError(e, "Couldn't copy the parts.") };
    }
    this.parts.push(...made);
    return solids ? { newParts: solids } : {};
  }

  /**
   * Face pattern / face mirror (Onshape's Pattern type "Face"): the boss,
   * pocket or hole the picked faces bound (see facePattern.ts) is copied to
   * every place on the same part — added for a boss, cut for a pocket or hole.
   */
  private patternFaces(feature: Feature, placements: ((s: Shape3D) => Shape3D)[], numbers: number[] = []): { error?: string } {
    const picks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    const verb = feature.type === "mirror" ? "mirror" : "repeat";
    if (!picks.length) return { error: `Click the faces to ${verb} — for example the side and top of a boss, or the walls and floor of a pocket or hole.` };
    if (new Set(picks.map((p) => p.partId)).size > 1) return { error: `Face ${feature.type === "mirror" ? "mirrors" : "patterns"} work on one part at a time. Take out the faces picked on the other part.` };
    const part = this.parts.find((p) => p.id === picks[0].partId);
    if (!part) return { error: "The part these faces were on no longer exists. Edit this feature and pick the faces again." };
    if (part.surface) return { error: `${part.name} is a surface. Face ${feature.type === "mirror" ? "mirrors" : "patterns"} work on solid parts.` };
    let region: ReturnType<typeof regionOfFaces>;
    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return { error: describeError(e, "Couldn't find the picked faces.") };
    }
    try {
      region = regionOfFaces(faces, part.shape);
    } catch (e) {
      return { error: describeError(e, "Couldn't work out what the picked faces enclose.") };
    } finally {
      faces.forEach((f) => f.delete());
    }
    const count = (x: Shape3D) => {
      const list = solidsOf(x);
      list.forEach((y) => y.delete());
      return list.length;
    };
    const before = count(part.shape);
    let shape = part.shape.clone();
    // Copies that change nothing (a hole's copy off the part, a boss's copy landing inside it): told in a note.
    const idle: string[] = [];
    try {
      let volume = measureVolume(shape);
      for (const [k, place] of placements.entries()) {
        const copy = place(region.tool.clone());
        try {
          const next = region.operation === "remove" ? shape.cut(copy) : shape.fuse(copy);
          shape.delete();
          shape = next;
        } finally {
          copy.delete();
        }
        const now = measureVolume(shape);
        if (Math.abs(now - volume) < 1e-4) idle.push(feature.type === "mirror" ? "the mirror image" : `copy ${numbers[k] ?? k + 2}`);
        volume = now;
      }
    } catch (e) {
      shape.delete();
      return { error: describeError(e, `Couldn't ${verb} these faces.`) };
    } finally {
      region.tool.delete();
    }
    const after = count(shape);
    if (after === 0) {
      shape.delete();
      return { error: "This would remove the whole part." };
    }
    if (region.operation === "add" && after > before) {
      shape.delete();
      return { error: `A copy doesn't touch ${part.name}, so it would be a loose piece. Check the ${feature.type === "mirror" ? "mirror plane" : "direction, spacing and number of copies"} — each copy must sit on the part.` };
    }
    part.shape.delete();
    part.shape = shape;
    if (!part.featureIds.includes(feature.id)) part.featureIds.push(feature.id);
    if (idle.length) {
      const which = idle.length === 1 ? idle[0][0].toUpperCase() + idle[0].slice(1) : `${idle.slice(0, -1).join(", ")} and ${idle.at(-1)}`.replace(/^./, (c) => c.toUpperCase());
      const does = region.operation === "remove" ? `${idle.length === 1 ? "doesn't" : "don't"} reach ${part.name}, so ${idle.length === 1 ? "it cuts" : "they cut"} nothing` : `${idle.length === 1 ? "lands" : "land"} inside ${part.name}, so ${idle.length === 1 ? "it adds" : "they add"} nothing`;
      this.warnings[feature.id] = `${which} ${does}. Check the ${feature.type === "mirror" ? "mirror plane" : "direction, spacing and number of copies"}.`;
    }
    return {};
  }

  // -------------------------------------------------------------------------
  // Frames (Onshape's Frame, Trim frame and Gusset): see model/frame.ts (the plan) and kernel/frame.ts (the solids).

  /** Frame members built so far this build: the cut list line, the plan, (straight ones) where they run, the centre line. */
  private frameMembers = new Map<string, { info: FrameMemberInfo; member: StraightMember | null; shape: ProfileShape; plan: MemberPlan; line: Vec3[] }>();

  /** The frame's profile, placed as it sits on the path, or a plain message. */
  private frameProfile(feature: Feature, sketches: SketchMap, features: Feature[], values: Record<string, number>): ProfileShape | string {
    const def = feature.frame!;
    let base: ProfileShape | string;
    if (def.profile.kind === "sketch") {
      const id = def.profile.sketch;
      const sk = sketches.get(id);
      if (!sk?.sketch?.plane) {
        const f = features.find((x) => x.id === id);
        return f ? `${f.name} (the profile) can't be used — it's suppressed, comes after this frame, or isn't on a plane.` : "The profile's sketch has been deleted. Pick another profile.";
      }
      const { regions } = findRegions(sk.sketch.data);
      if (!regions.length) return `${sk.name} has no closed shapes to use as the profile. Draw the frame's cross-section as a closed shape.`;
      base = {
        label: `${sk.name} profile`,
        regions: regions.map((r) => ({ outer: { kind: "poly" as const, pts: r.outer.polygon.map((p) => [p[0], p[1]] as [number, number]) }, holes: r.holes.map((h) => ({ kind: "poly" as const, pts: h.polygon.map((p) => [p[0], p[1]] as [number, number]) })) })),
      };
    } else base = builtInProfile(def.profile.kind, def.profile.size, { width: values.width ?? 40, height: values.height ?? 40, wall: values.wall ?? 2 });
    if (typeof base === "string") return base;
    return placedProfile(base, def.anchor, !!def.mirror, values.angle ?? 0);
  }

  private applyFrame(feature: Feature, sketches: SketchMap, features: Feature[]): string | null {
    const def = feature.frame;
    if (!def) return "Choose the sketch lines for the frame and a profile.";
    const { values, errors } = resolveParams(feature);
    const shown = visibleParamKeys(feature);
    const bad = FEATURE_DEFS.frame.params.find((p) => errors[p.key] && shown.has(p.key));
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    const shape = this.frameProfile(feature, sketches, features, values);
    if (typeof shape === "string") return shape;
    const segs: PathSeg[] = [];
    let skipped = 0;
    for (const p of def.paths) {
      const sk = sketches.get(p.sketch);
      if (!sk?.sketch?.plane) {
        const f = features.find((x) => x.id === p.sketch);
        return f ? `${f.name} can't be used for the path — it's suppressed or comes after this frame.` : "A sketch of the frame's path has been deleted. Edit the frame and pick its lines again.";
      }
      const r = sketchPathSegments(p.sketch, sk.sketch.plane, sk.sketch.data, p.items);
      segs.push(...r.segs);
      skipped += r.skipped;
    }
    // Part edges and curve features followed too (their curved pieces swept along the real edges).
    const spines: FrameSpines = new Map();
    const more = this.framePathPieces(feature, features, spines);
    if (typeof more === "string") {
      spines.forEach((w) => w.delete());
      return more;
    }
    if (more.length) this.framePaths[feature.id] = more;
    segs.push(...more);
    // The same curve picked twice is used once.
    const unique = segs.filter((s, i) => segs.findIndex((x) => x.id === s.id) === i);
    const plan = planFrame(unique, def, shape, Math.max(0, values.gap ?? 0));
    if (typeof plan === "string") {
      spines.forEach((w) => w.delete());
      return plan;
    }
    const solids: Shape3D[] = [];
    const envelopes = new Map<number, Shape3D>();
    const env = envelopeOf(shape);
    try {
      for (const m of plan.members) solids.push(memberSolid(m, shape, spines));
      // Coped ends: cut to the outside of the member(s) running through (no slots or holes), keeping the biggest piece.
      plan.members.forEach((m, i) => {
        for (const end of [0, 1] as const) {
          for (const t of m.ends[end].cope ?? []) {
            let tool = envelopes.get(t);
            if (!tool) {
              tool = memberSolid(plan.members[t], env, spines);
              envelopes.set(t, tool);
            }
            const cut = solids[i].cut(tool) as Shape3D;
            solids[i].delete();
            solids[i] = biggestSolid(cut);
          }
        }
      });
    } catch (e) {
      solids.forEach((x) => x.delete());
      // Our own plain messages pass on; OpenCascade's own text never reaches the user.
      const said = e instanceof Error ? e.message : "";
      return said && !/Standard_|BRep|Geom|TopoDS|OCC|BindingError|is not a function|undefined/.test(said) ? said : "Couldn't make this frame. Try a smaller profile, or a smoother path with gentler bends.";
    } finally {
      envelopes.forEach((x) => x.delete());
      spines.forEach((w) => w.delete());
    }
    plan.members.forEach((m, i) => {
      // Named by the member's first curve, so ids stay put when other lines are added or taken away.
      const id = `${feature.id}~${m.member.key.replace(/[^A-Za-z0-9_.-]/g, "_")}`;
      const info = memberInfo(plan, i, shape, feature.id, usualMaterial(def.profile.kind));
      this.frameMembers.set(id, { info, member: straightMember(plan, i, shape), shape, plan: m, line: centreLine(m) });
      this.parts.push({ id, name: `${feature.name} member ${i + 1}`, featureIds: [feature.id], shape: solids[i], frame: info });
    });
    const notes: string[] = [...plan.notes];
    if (skipped) notes.push(`${skipped === 1 ? "One curve was" : `${skipped} curves were`} left out: frames follow lines, arcs and circles (not splines or ellipses).`);
    if (plan.corners.some((c) => c.ends.length > 3 && c.type !== "none")) notes.push("Where more than three members meet, check the corners don't overlap (Trim frame can tidy them).");
    if (notes.length) this.warnings[feature.id] = notes.join(" ");
    return null;
  }

  /** Frames' path pieces from part edges and curve features, this build (see RebuildResult.framePaths). */
  private framePaths: Record<string, PathSeg[]> = {};

  /**
   * A frame's path pieces from part edges and curve features: lines, arcs or sampled curves (edgeSegment), the
   * curved ones' real edges put in `spines` (walked the way their samples run). A plain message when one is missing.
   */
  private framePathPieces(feature: Feature, features: Feature[], spines: FrameSpines): PathSeg[] | string {
    const def = feature.frame!;
    const fromEdge = (e: Edge, id: string, frenet: boolean): PathSeg | null => {
      const length = measureLength(e);
      const kind = e.geomType;
      // (Even, so a closed curve's middle sample is the middle of its parameter: kernel/frame.ts cuts it there.)
      const n = kind === "LINE" ? 4 : kind === "CIRCLE" ? 48 : 2 * Math.min(180, Math.max(24, Math.ceil(length / 4)));
      const pts: Vec3[] = [];
      const tans: Vec3[] = [];
      for (let i = 0; i <= n; i++) {
        pts.push(takeVec(e.pointAt(i / n)));
        const t = takeVec(e.tangentAt(i / n));
        const l = Math.hypot(...t) || 1;
        tans.push([t[0] / l, t[1] / l, t[2] / l]);
      }
      // Tangents the way the points run.
      const d: Vec3 = [pts[1][0] - pts[0][0], pts[1][1] - pts[0][1], pts[1][2] - pts[0][2]];
      if (d[0] * tans[0][0] + d[1] * tans[0][1] + d[2] * tans[0][2] < 0) tans.forEach((t, i) => (tans[i] = [-t[0], -t[1], -t[2]]));
      const seg = edgeSegment(id, pts, tans, length, { frenet });
      if (seg?.kind === "curve") {
        let w = assembleWire([e]);
        if (dist3(takeVec(w.startPoint), pts[0]) > 1e-5 * Math.max(1, length)) {
          const r = reversedWire(w);
          w.delete();
          w = r;
        }
        spines.set(id, w);
      }
      return seg;
    };
    const out: PathSeg[] = [];
    // Part edges: one group (they lie in one plane, or the profile stands up).
    const fromEdges: PathSeg[] = [];
    // All of a part's picked edges found again together, so no two can land on the same edge.
    const byPart = new Map<string, NonNullable<typeof def.edges>>();
    for (const e of def.edges ?? []) byPart.set(e.partId, [...(byPart.get(e.partId) ?? []), e]);
    for (const [partId, picks] of byPart) {
      const part = this.parts.find((p) => p.id === partId);
      if (!part) return "A part whose edges the frame follows no longer exists (or comes later in the list). Edit the frame and pick its edges again.";
      let edges: Edge[];
      try {
        edges = findPickedEdges(part.shape, picks);
      } catch {
        return `${picks.length === 1 ? "An edge" : "Some of the edges"} the frame follows on ${part.name} can't be found any more (the part has changed too much). Edit the frame and pick ${picks.length === 1 ? "it" : "them"} again.`;
      }
      const same = edges.some((e, i) => edges.some((o, j) => j > i && e.isSame(o)));
      if (same) {
        edges.forEach((e) => e.delete());
        return `Two of the edges the frame follows on ${part.name} are now the same edge (the part has changed). Edit the frame and pick its edges again.`;
      }
      edges.forEach((e, i) => {
        const seg = fromEdge(e, edgeSegId(partId, picks[i].key), false);
        e.delete();
        if (seg) fromEdges.push(seg);
      });
    }
    out.push(...withPathNormal(fromEdges));
    for (const id of def.curves ?? []) {
      const target = features.find((f) => f.id === id);
      if (!target || features.indexOf(target) > features.indexOf(feature)) return target ? `${target.name} comes after this frame in the list. Move it above, or leave it out of the path.` : "A curve the frame follows has been deleted. Edit the frame and pick its path again.";
      const built = this.curves.get(id);
      if (!built?.wires.length) return target.suppressed ? `${target.name} is suppressed, so the frame can't follow it.` : `${target.name} couldn't be made, so the frame can't follow it.`;
      const pieces: PathSeg[] = [];
      built.wires.forEach((w, wi) => {
        const edges = edgesOf(w);
        edges.forEach((e, ei) => {
          const seg = fromEdge(e, curveSegId(id, wi, ei), !!built.frenet);
          if (seg) pieces.push(seg);
        });
        edges.forEach((e) => e.delete());
      });
      out.push(...withPathNormal(pieces));
    }
    return out;
  }

  private applyTrimFrame(feature: Feature): string | null {
    const def = feature.trimFrame;
    if (!def?.parts.length) return "Click the frame members to trim.";
    if (!def.plane && !def.to) return "Choose what to trim them to: a plane, a flat face or another part.";
    const target = def.to ? this.parts.find((p) => p.id === def.to) : undefined;
    if (def.to && !target) return "The part to trim to no longer exists. Edit this and pick another.";
    // A frame member is met by its outside only (not into its slots or holes).
    const targetMember = def.to ? this.frameMembers.get(def.to) : undefined;
    let tool: Shape3D | null = null;
    try {
      if (target) tool = targetMember && !targetMember.plan.member.segs.some((x) => x.kind === "curve") ? memberSolid(targetMember.plan, envelopeOf(targetMember.shape)) : target.shape.clone();
      for (const id of def.parts) {
        const part = this.parts.find((p) => p.id === id);
        if (!part) return "One of the members to trim no longer exists. Edit this and pick them again.";
        if (id === def.to) return `${part.name} can't be trimmed to itself.`;
        const fm = this.frameMembers.get(id);
        if (!fm || !part.frame) return `${part.name} isn't a frame member. Trim frame trims parts made by a Frame.`;
        const before = measureVolume(part.shape);
        let next: Shape3D;
        let info: FrameMemberInfo = part.frame;
        try {
          if (tool) {
            next = biggestSolid(part.shape.cut(tool) as Shape3D);
            if (fm.member) {
              const was = memberRange(fm.member, fm.shape);
              const now = alongRange(next, fm.member);
              if (was && now) {
                const end: 0 | 1 = Math.abs(now[0] - was[0]) > Math.abs(now[1] - was[1]) ? 0 : 1;
                // Measured from the cut solid: its longest point at the trimmed end.
                const m = fm.member;
                const member: StraightMember = { ...m, cuts: [...m.cuts, end === 0 ? { n: m.dir, o: add3(m.start, scale3(m.dir, now[0])) } : { n: scale3(m.dir, -1), o: add3(m.start, scale3(m.dir, now[1])) }] };
                const ends: FrameMemberInfo["ends"] = [...info.ends];
                ends[end] = "coped";
                info = { ...info, length: Math.round(cutLength(member, fm.shape) * 100) / 100, ends };
                fm.member = member;
              }
            }
          } else {
            const f = planeFrame(def.plane!);
            const [lo, hi] = boundsOf(part.shape);
            const size = 4 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 100;
            const front = keepSide(part.shape, f.n, f.origin, size);
            const back = keepSide(part.shape, [-f.n[0], -f.n[1], -f.n[2]], f.origin, size);
            const keepFront = measureVolume(front) >= measureVolume(back) !== !!def.flip;
            next = keepFront ? front : back;
            (keepFront ? back : front).delete();
            const n: Vec3 = keepFront ? f.n : [-f.n[0], -f.n[1], -f.n[2]];
            if (fm.member) {
              const t = trimmedInfo(info, fm.member, fm.shape, { n, o: f.origin });
              info = t.info;
              fm.member = t.member;
            } else {
              // Curved: measured along its middle, what's left of it.
              const side = (p: Vec3) => dot3(n, [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]]);
              const kept = clipPolyline(fm.line, n, f.origin);
              if (kept.length > 1) {
                const end: 0 | 1 = side(fm.line[0]) < 0 ? 0 : 1;
                const a = end === 0 ? kept[0] : kept[kept.length - 1];
                const b = end === 0 ? kept[1] : kept[kept.length - 2];
                const ends: FrameMemberInfo["ends"] = [...info.ends];
                ends[end] = angleFromSquare(n, [b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
                info = { ...info, length: Math.round(polylineLength(kept) * 100) / 100, ends };
                fm.line = kept;
              }
            }
          }
        } catch (e) {
          return describeError(e, `Couldn't trim ${part.name}.`);
        }
        const after = measureVolume(next);
        if (!(after > 1e-6)) {
          next.delete();
          return `Trimming would leave nothing of ${part.name}. Try Flip, or another plane.`;
        }
        if (Math.abs(after - before) < 1e-6 * Math.max(1, before)) {
          next.delete();
          return `${part.name} doesn't reach ${target ? target.name : "the plane"}, so there's nothing to trim.`;
        }
        part.frame = info;
        fm.info = info;
        part.shape.delete();
        part.shape = next;
        part.featureIds.push(feature.id);
      }
    } finally {
      tool?.delete();
    }
    return null;
  }

  private applyGusset(feature: Feature): string | null {
    const ids = feature.gusset?.parts ?? [];
    if (ids.length < 2) return "Click the two frame members that meet at the corner.";
    const [a, b] = ids.map((id) => this.frameMembers.get(id));
    const names = ids.map((id) => this.parts.find((p) => p.id === id)?.name ?? "A member");
    if (!a || !b) return `${!a ? names[0] : names[1]} isn't a frame member (or no longer exists). Pick two members of a frame.`;
    if (!a.member || !b.member) return "Gussets go between straight members. Pick two straight ones.";
    const { values, errors } = resolveParams(feature);
    const shown = visibleParamKeys(feature);
    const bad = FEATURE_DEFS.gusset.params.find((p) => errors[p.key] && shown.has(p.key));
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    const g = gussetOutline(a.member, b.member, a.shape, b.shape, values.size, feature.gusset?.chamfer ? values.chamfer : 0, !!feature.gusset?.flip);
    if (typeof g === "string") return g;
    const t = values.thickness;
    try {
      const pts = g.pts.map((p) => [p[0] - (g.n[0] * t) / 2, p[1] - (g.n[1] * t) / 2, p[2] - (g.n[2] * t) / 2] as Vec3);
      const face = makePolygon(pts);
      const v = new Vector([g.n[0] * t, g.n[1] * t, g.n[2] * t]);
      const solid = basicFaceExtrusion(face, v) as Shape3D;
      face.delete();
      v.delete();
      this.parts.push({ id: feature.id, name: feature.name, featureIds: [feature.id], shape: solid });
    } catch (e) {
      return describeError(e, "Couldn't make this gusset.");
    }
    return null;
  }

  /**
   * Composite part (Onshape's, "closed"): the picked parts become one part — its
   * shape a compound of theirs, so they stay separate solids inside — picked,
   * listed, coloured, exported and put in assemblies as one. It goes at the end
   * of the parts (so it's the latest part, as a new part would be).
   */
  private applyComposite(feature: Feature): string | null {
    const ids = [...new Set(feature.compositeParts ?? [])];
    if (ids.length < 2) return "Pick two or more parts to group into a composite part — in the 3D view or in the Parts list.";
    const parts = ids.map((id) => this.parts.find((p) => p.id === id));
    if (parts.some((p) => !p)) return "One of its parts no longer exists (or is made later in the list). Edit this composite part and pick the parts again.";
    const members = parts as BuiltPart[];
    for (const p of members) {
      if (p.surface) return `${p.name} is a surface. A composite part is made of solid parts — thicken it first, or leave it out.`;
      if (p.sheet) return `${p.name} is sheet metal, which can't go in a composite part yet (its flat pattern couldn't follow).`;
    }
    let shape: Shape3D;
    try {
      shape = makeCompound(members.map((p) => p.shape)) as Shape3D;
    } catch (e) {
      return describeError(e, "Couldn't group these parts.");
    }
    const threads = members.flatMap((p) => p.threads ?? []);
    const featureIds = [...new Set([...members.flatMap((p) => p.featureIds), feature.id])];
    // A composite inside another: its own members are listed.
    const list = members.flatMap((p) => p.members ?? [{ id: p.id, name: p.name }]);
    for (const p of members) {
      p.shape.delete();
      for (const t of this.tools.values()) if (t.partId === p.id) t.partId = feature.id;
      // Its mate connectors belong to the composite now.
      this.mergedInto.set(p.id, feature.id);
    }
    this.parts = this.parts.filter((p) => !members.includes(p));
    this.parts.push({ id: feature.id, name: feature.name, featureIds, shape, members: list, ...(threads.length ? { threads } : {}) });
    return null;
  }

  /** A cut came out right: a valid solid, with as many solids and shells as `plain` (the same cut without the extras), and less in it. */
  private soundCut(before: Shape3D, after: Shape3D): boolean {
    if (!isValidSolid(after)) return false;
    const count = (s: Shape3D) => {
      const shells = shellsOf(s);
      shells.forEach((x) => x.delete());
      return shells.length;
    };
    const solids = (s: Shape3D) => {
      const list = solidsOf(s);
      list.forEach((x) => x.delete());
      return list.length;
    };
    return count(after) === count(before) && solids(after) === solids(before) && measureVolume(after) < measureVolume(before) - 1e-3;
  }

  // ---------------------------------------------------------------------------
  // Onshape's other Plane types and Part Studio mate connectors: what they were
  // clicked on, found again on the model as it is at their place in the list.

  /** Newer planes and mate connectors whose numbers changed this build (see RebuildResult.followed). */
  private followed: Record<string, FollowedFrame> = {};
  /** Plane features placed so far this build (for sketches' plane lines, see planeRefs.ts). */
  private planeFrames = new Map<string, PlaneSource>();

  /** A plane or mate connector placed in this build: things on it follow it, and it's reported where it is. */
  private place(moved: Map<string, SketchPlane>, f: Feature, frame: PlaneFrame): void {
    moved.set(f.id, planeAsSketchPlane(f, frame));
    this.followed[f.id] = { origin: roundVec(frame.origin), u: roundVec(frame.u), v: roundVec(frame.v), n: roundVec(frame.n) };
  }
  /** Mate connector features placed so far this build (id → frame). */
  private connectorFrames = new Map<string, FullFrame>();
  /** Mate connectors by the part that owns them. */
  private owned: Record<string, PartConnector[]> = {};
  /** Parts merged into another this build (a Boolean union, an Add joining parts): gone id → the part it joined. */
  private mergedInto = new Map<string, string>();
  private lastBuiltName = "";

  /**
   * Mate connectors whose owner part has gone: a part merged into another (a Boolean union, an Add joining parts) hands
   * them on to that part. Otherwise (cut away by a Subtract, deleted…) they belong to no part any more, with a note.
   */
  private reassignOwners(): void {
    for (const id of Object.keys(this.owned)) {
      if (this.parts.some((p) => p.id === id)) continue;
      const list = this.owned[id];
      delete this.owned[id];
      let heir: string | undefined = id;
      const seen = new Set<string>();
      while (heir && !this.parts.some((p) => p.id === heir) && !seen.has(heir)) {
        seen.add(heir);
        heir = this.mergedInto.get(heir);
      }
      if (heir && this.parts.some((p) => p.id === heir)) (this.owned[heir] ??= []).push(...list);
      else for (const c of list) this.warnings[c.id] = `Its part was used up by ${this.lastBuiltName || "a later feature"}, so it no longer belongs to a part (assemblies can't mate to it).`;
    }
  }

  /** The last Move / copy's move (for the mate connectors that go with its part). */
  private lastMotion: Rigid | null = null;

  /** A feature with things placed on newer planes / mate connectors put where those are now, and Move / copy's connectors filled in. */
  private followedFeature(f: Feature, moved: ReadonlyMap<string, SketchPlane>): Feature {
    let g = moved.size ? repointFeature(f, moved) : f;
    const t = g.transform;
    if (t && (t.fromConnector || t.toConnector)) {
      const frame = (id: string | undefined): TransformFrame | undefined => {
        const c = id ? this.connectorFrames.get(id) : undefined;
        return c ? asTransformFrame(c) : undefined;
      };
      const from = frame(t.fromConnector) ?? t.from;
      const to = frame(t.toConnector) ?? t.to;
      g = { ...g, transform: { ...t, ...(from ? { from } : {}), ...(to ? { to } : {}) } };
    }
    return g;
  }

  /** A clicked point or line found again: its point and (for a line or a face) direction. Throws a plain message when it can't be. */
  private findGeom(g: GeomPick, as: "point" | "line" | "curve", sketches: SketchMap, all: Feature[], position = 0.5): { p: Vec3; dir?: Vec3 } {
    const unit = (v: Vec3): Vec3 => {
      const l = Math.hypot(...v);
      return l > 1e-12 ? [v[0] / l, v[1] / l, v[2] / l] : v;
    };
    if (g.axis) return { p: [0, 0, 0], dir: g.axis === "x" ? [1, 0, 0] : g.axis === "y" ? [0, 1, 0] : [0, 0, 1] };
    if (g.curve) return this.curveGeom(g, as, position);
    if (g.vertex) {
      const corner = findCorner(this.parts, g.vertex);
      if (typeof corner === "string") throw new Error(corner);
      return { p: corner };
    }
    if (g.connector) {
      const c = this.connectorFrames.get(g.connector);
      if (!c) throw new Error("The mate connector it uses is gone, suppressed or comes later in the list. Click something else.");
      return { p: c.origin, dir: c.z };
    }
    if (g.sketchPoint || g.sketchLine) {
      const id = (g.sketchPoint ?? g.sketchLine)!.sketch;
      const sk = sketches.get(id) ?? all.find((f) => f.id === id);
      if (!sk || sk.type !== "sketch" || !sk.sketch?.plane || sk.suppressed) throw new Error("The sketch it uses is gone, suppressed or comes later in the list. Click something else.");
      if (g.sketchLine) {
        const line = sketchLine3D([sk], g.sketchLine);
        if (typeof line === "string") throw new Error(line);
        return { p: line.a, dir: unit([line.b[0] - line.a[0], line.b[1] - line.a[1], line.b[2] - line.a[2]]) };
      }
      const frame = planeFrame(sk.sketch.plane);
      const pid = g.sketchPoint!.point;
      const pt = pid === "origin" ? { x: 0, y: 0 } : sk.sketch.data.points.find((q) => q.id === pid);
      if (!pt) throw new Error(`The point picked in ${sk.name} has been deleted. Click another point.`);
      return { p: toWorld(frame, pt.x, pt.y), dir: frame.n };
    }
    if (!g.pick) return { p: g.p, ...(g.dir ? { dir: g.dir } : {}) };
    const pick = g.pick;
    const part = this.parts.find((p) => p.id === pick.partId);
    if (!part) throw new Error("The part it was clicked on no longer exists (or comes later in the list). Click something else.");
    if (pick.ref.kind === "face") {
      if (as === "point" && pick.ref.surface === "PLANE") {
        const face = findPickedFace(part.shape, pick);
        try {
          const c = take(face.center);
          return { p: c, dir: unit(take(face.normalAt(c))) };
        } finally {
          face.delete();
        }
      }
      const axis = this.pickedAxis(pick, pick.ref.surface !== "PLANE");
      return { p: axis.through, dir: axis.dir };
    }
    if (as === "line") {
      const axis = this.pickedAxis(pick, true);
      return { p: axis.through, dir: axis.dir };
    }
    const ref = pick.ref;
    const [edge] = findPickedEdges(part.shape, [pick]);
    try {
      const a = take(edge.startPoint);
      const b = take(edge.endPoint);
      // OpenCascade may number the ends the other way round from when it was picked.
      const swapped = Math.hypot(a[0] - ref.a[0], a[1] - ref.a[1], a[2] - ref.a[2]) > Math.hypot(b[0] - ref.a[0], b[1] - ref.a[1], b[2] - ref.a[2]) + 1e-9;
      if (as === "curve") {
        // `position` is a share of the edge's length (as the app measures a click along it), so turn it into the curve's own parameter.
        const at = edge.geomType === "LINE" || edge.geomType === "CIRCLE" ? (swapped ? 1 - position : position) : paramAtLength(edge, swapped ? 1 - position : position);
        const p = take(edge.pointAt(at));
        let dir = unit(take(edge.tangentAt(at)));
        if (swapped) dir = [-dir[0], -dir[1], -dir[2]];
        return { p, dir };
      }
      if (g.end === "a") return { p: swapped ? b : a };
      if (g.end === "b") return { p: swapped ? a : b };
      if (edge.geomType === "CIRCLE" && g.end !== "mid") {
        const axis = this.pickedAxis(pick, true);
        return { p: axis.through, dir: axis.dir };
      }
      return { p: take(edge.pointAt(0.5)) };
    } finally {
      edge.delete();
    }
  }

  /** A newer Plane feature: its points and line found again, then the plane worked out (an error message, or null). */
  private placeMorePlane(feature: Feature, sketches: SketchMap, all: Feature[], moved: Map<string, SketchPlane>): string | null {
    const def = feature.planeDef!;
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.plane.params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    let now: PlaneOptions;
    try {
      const mode = def.mode as PlaneMoreMode;
      const points = (def.points ?? []).map((g) => ({ ...g, ...this.findGeom(g, mode === "curvePoint" ? "curve" : "point", sketches, all, def.position ?? 0.5) }));
      // Curve point: the edge gives the point and the direction at it.
      const line = mode === "curvePoint" ? (points[0] ? { ...points[0] } : def.line) : def.line ? { ...def.line, ...this.findGeom(def.line, "line", sketches, all) } : undefined;
      let ref = def.ref;
      // Plane point: the face it's parallel to, as it is now.
      if (mode === "point" && ref.kind === "face" && ref.face && !ref.planeRef) {
        const found = this.findGeom({ p: ref.origin, pick: ref.face }, "point", sketches, all);
        if (found.dir) {
          const n0 = planeFrame(ref).n;
          const n = found.dir[0] * n0[0] + found.dir[1] * n0[1] + found.dir[2] * n0[2] < 0 ? ([-found.dir[0], -found.dir[1], -found.dir[2]] as Vec3) : found.dir;
          const frame = planeFrame(ref);
          // Keep its directions unless the face turned.
          if (Math.abs(n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2]) < 1 - 1e-9) {
            const shown = planeFeatureFrame({ ...def, mode: "pointNormal", points: [{ p: found.p }], line: { p: found.p, dir: n } }, {});
            if (typeof shown !== "string") ref = { ...ref, origin: shown.origin, u: shown.u, v: shown.v };
          } else ref = { ...ref, origin: found.p, u: frame.u, v: frame.v };
        }
      }
      now = { ...def, ref, ...(def.points ? { points: points.map((p) => tidyPick(p)) } : {}), ...(line ? { line: tidyPick(line) } : {}) };
      if (mode === "curvePoint") delete now.line;
    } catch (e) {
      return describeError(e, "Couldn't find what this plane was made from. Edit it and click again.");
    }
    const frame = planeFeatureFrame(now, values);
    if (typeof frame === "string") return frame;
    this.place(moved, feature, frame);
    return null;
  }

  /** Where a mate connector sits before its moves and turns, found on the model as it is now. */
  private connectorBase(def: MateConnectorDef, sketches: SketchMap, all: Feature[]): TransformFrame {
    const at = def.at;
    const perp = (z: Vec3): Vec3 => {
      const r: Vec3 = Math.abs(z[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0];
      const d = r[0] * z[0] + r[1] * z[1] + r[2] * z[2];
      const x: Vec3 = [r[0] - z[0] * d, r[1] - z[1] * d, r[2] - z[2] * d];
      const l = Math.hypot(...x);
      return [x[0] / l, x[1] / l, x[2] / l];
    };
    const unit = (v: Vec3): Vec3 => {
      const l = Math.hypot(...v);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    if (at.connector) {
      const c = this.connectorFrames.get(at.connector);
      if (!c) throw new Error("The mate connector it's on is gone or comes later in the list.");
      return { origin: c.origin, x: c.x, z: c.z };
    }
    if (at.sketchPoint) {
      const found = this.findGeom(at, "point", sketches, all);
      const sk = sketches.get(at.sketchPoint.sketch) ?? all.find((f) => f.id === at.sketchPoint!.sketch);
      const frame = sk?.sketch?.plane ? planeFrame(sk.sketch.plane) : null;
      return { origin: found.p, x: frame?.u ?? [1, 0, 0], z: frame?.n ?? [0, 0, 1] };
    }
    if (at.vertex) {
      // A corner: there, lined up with X, Y and Z (as Onshape places one on a vertex).
      const corner = findCorner(this.parts, at.vertex);
      if (typeof corner === "string") throw new Error(corner);
      return { origin: corner, x: [1, 0, 0], z: [0, 0, 1] };
    }
    if (!at.pick) {
      const frame = planeFrame(def.plane ?? { kind: "default", name: "Top" });
      // On a plane: at the clicked point brought onto it (the plane's origin when nothing was clicked).
      const d = (at.p[0] - frame.origin[0]) * frame.n[0] + (at.p[1] - frame.origin[1]) * frame.n[1] + (at.p[2] - frame.origin[2]) * frame.n[2];
      return { origin: [at.p[0] - frame.n[0] * d, at.p[1] - frame.n[1] * d, at.p[2] - frame.n[2] * d], x: frame.u, z: frame.n };
    }
    const pick = at.pick;
    const part = this.parts.find((p) => p.id === pick.partId);
    if (!part) throw new Error("The part it's on no longer exists (or comes later in the list). Edit it and click again.");
    const project = (q: Vec3, o: Vec3, z: Vec3): Vec3 => {
      const d = (q[0] - o[0]) * z[0] + (q[1] - o[1]) * z[1] + (q[2] - o[2]) * z[2];
      return [o[0] + z[0] * d, o[1] + z[1] * d, o[2] + z[2] * d];
    };
    if (pick.ref.kind === "face") {
      const face = findPickedFace(part.shape, pick);
      try {
        const c = take(face.center);
        if (face.geomType === "PLANE") {
          const z = unit(take(face.normalAt(c)));
          let origin = c;
          if (at.spot === "clicked" && at.point) {
            const d = (at.point[0] - c[0]) * z[0] + (at.point[1] - c[1]) * z[1] + (at.point[2] - c[2]) * z[2];
            origin = [at.point[0] - z[0] * d, at.point[1] - z[1] * d, at.point[2] - z[2] * d];
          }
          return { origin, x: perp(z), z };
        }
        const cyl = cylinderOfFace(face);
        if (!cyl) throw new Error("That face is neither flat nor round. Click a flat face, a round face, an edge or a corner.");
        const origin = project(at.spot === "clicked" && at.point ? at.point : c, cyl.origin, cyl.axis);
        return { origin, x: perp(cyl.axis), z: cyl.axis };
      } finally {
        face.delete();
      }
    }
    const ref = pick.ref;
    const [edge] = findPickedEdges(part.shape, [pick]);
    try {
      const a = take(edge.startPoint);
      const b = take(edge.endPoint);
      const swapped = Math.hypot(a[0] - ref.a[0], a[1] - ref.a[1], a[2] - ref.a[2]) > Math.hypot(b[0] - ref.a[0], b[1] - ref.a[1], b[2] - ref.a[2]) + 1e-9;
      const start = swapped ? b : a;
      const end = swapped ? a : b;
      if (edge.geomType === "CIRCLE") {
        const axis = this.pickedAxis(pick, true);
        const z = axis.dir;
        let origin = axis.through;
        if (at.spot === "middle") origin = take(edge.pointAt(0.5));
        else if (at.spot === "start") origin = start;
        else if (at.spot === "end") origin = end;
        else if (at.spot === "clicked" && at.point) {
          // The nearest point on the circle.
          const c = axis.through;
          const r = Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2]);
          const q = at.point;
          const d = (q[0] - c[0]) * z[0] + (q[1] - c[1]) * z[1] + (q[2] - c[2]) * z[2];
          const w: Vec3 = [q[0] - c[0] - z[0] * d, q[1] - c[1] - z[1] * d, q[2] - c[2] - z[2] * d];
          const l = Math.hypot(...w);
          if (l > 1e-9) origin = [c[0] + (w[0] * r) / l, c[1] + (w[1] * r) / l, c[2] + (w[2] * r) / l];
        }
        return { origin, x: perp(z), z };
      }
      let z = unit(take(edge.tangentAt(0.5)));
      if (swapped) z = [-z[0], -z[1], -z[2]];
      let origin = take(edge.pointAt(0.5));
      if (at.spot === "start") origin = start;
      else if (at.spot === "end") origin = end;
      else if (at.spot === "clicked" && at.point && edge.geomType === "LINE") {
        const d = unit([end[0] - start[0], end[1] - start[1], end[2] - start[2]]);
        origin = project(at.point, start, d);
      }
      return { origin, x: perp(z), z };
    } finally {
      edge.delete();
    }
  }

  /** A mate connector feature: where it sits now, with its moves and turns, and which part owns it (an error message, or null). */
  private placeConnector(feature: Feature, sketches: SketchMap, all: Feature[], moved: Map<string, SketchPlane>): string | null {
    const def = feature.connector;
    if (!def) return "Click where the mate connector goes: a face, an edge, a corner, a sketch point or a plane.";
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.mateConnector.params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    let base: TransformFrame;
    try {
      base = this.connectorBase(def, sketches, all);
    } catch (e) {
      return describeError(e, "Couldn't find where this mate connector goes. Edit it and click again.");
    }
    const tidied: TransformFrame = { origin: roundVec(base.origin), x: roundVec(base.x), z: roundVec(base.z) };
    const now = { ...def, base: tidied };
    const frame = connectorFrame(now, values);
    this.connectorFrames.set(feature.id, frame);
    this.place(moved, feature, connectorPlane(frame));
    // Owned by the part chosen, else the part it's on, else the latest part.
    const owner = def.owner ?? def.at.pick?.partId ?? def.at.vertex?.partId ?? this.parts.filter((p) => !p.surface).at(-1)?.id;
    if (owner && this.parts.some((p) => p.id === owner)) (this.owned[owner] ??= []).push({ id: feature.id, name: feature.name, origin: frame.origin, x: frame.x, z: frame.z });
    else if (def.owner) return "The part chosen to own this mate connector no longer exists. Edit it and choose another.";
    return null;
  }

  /** Move / copy moved a part: the mate connectors it owns go with it (and so does anything placed on them). */
  private moveOwnedConnectors(partId: string, m: Rigid, moved: Map<string, SketchPlane>, all: Feature[]): void {
    for (const c of this.owned[partId] ?? []) {
      const was = this.connectorFrames.get(c.id);
      if (!was) continue;
      // (Scaled: the directions keep their length.)
      const k = Math.hypot(m.r[0], m.r[3], m.r[6]);
      const dir = (v: Vec3): Vec3 => {
        const w = applyVec(m, v);
        return Math.abs(k - 1) > 1e-9 ? [w[0] / k, w[1] / k, w[2] / k] : w;
      };
      const frame: FullFrame = { origin: applyPoint(m, was.origin), x: dir(was.x), y: dir(was.y), z: dir(was.z) };
      this.connectorFrames.set(c.id, frame);
      Object.assign(c, { origin: frame.origin, x: frame.x, z: frame.z });
      const f = all.find((x) => x.id === c.id);
      if (f) this.place(moved, f, connectorPlane(frame));
    }
  }

  /**
   * A direction or axis picked in the 3D view, found on its part as it is now:
   * a straight edge (along it, as picked), a flat face (straight out of it),
   * or — for an axis — a round face or round edge (through its centre).
   */
  private pickedAxis(pick: TopoPick, round: boolean): { dir: Vec3; through: Vec3 } {
    const part = this.parts.find((p) => p.id === pick.partId);
    if (!part) throw new Error("The part with the picked direction no longer exists. Edit this pattern and click another edge.");
    const unit = (v: Vec3): Vec3 => {
      const l = Math.hypot(...v);
      return [v[0] / l, v[1] / l, v[2] / l];
    };
    if (pick.ref.kind === "edge") {
      const ref = pick.ref;
      const [edge] = findPickedEdges(part.shape, [pick]);
      try {
        const a = take(edge.startPoint);
        const b = take(edge.endPoint);
        if (edge.geomType === "LINE") {
          let dir = unit([b[0] - a[0], b[1] - a[1], b[2] - a[2]]);
          // The way it pointed when picked (OpenCascade may number the ends the other way round).
          if (dot3(dir, [ref.b[0] - ref.a[0], ref.b[1] - ref.a[1], ref.b[2] - ref.a[2]]) < 0) dir = [-dir[0], -dir[1], -dir[2]];
          return { dir, through: a };
        }
        if (round && edge.geomType === "CIRCLE") {
          const p0 = take(edge.pointAt(0));
          const p1 = take(edge.pointAt(1 / 3));
          const p2 = take(edge.pointAt(2 / 3));
          const c = circleThrough3D(p0, p1, p2);
          const n = cross3([p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]], [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]);
          if (c && Math.hypot(...n) > 1e-12) return { dir: unit(n), through: c.centre };
        }
      } finally {
        edge.delete();
      }
      throw new Error(round ? "That edge is neither straight nor round. Click a straight edge, a round edge or a round face for the axis." : "That edge is curved. Click a straight edge, or a flat face, for the direction.");
    }
    if (round && pick.ref.kind === "face" && pick.ref.surface === "CYLINDRE" && pick.at) {
      const cyl = pickedCylinder(part.shape, pick);
      if (cyl) return { dir: cyl.axis, through: cyl.origin };
    }
    const [face] = pick.at ? [findPickedFace(part.shape, pick)] : findPickedFaces(part.shape, [pick]);
    try {
      if (round) {
        const cyl = cylinderOfFace(face);
        if (cyl) return { dir: cyl.axis, through: cyl.origin };
        throw new Error("That face isn't round. Click a round face (such as a hole or boss), a round edge or a straight edge for the axis.");
      }
      if (face.geomType !== "PLANE") throw new Error("That face is curved. Click a flat face (the copies go straight out of it) or a straight edge.");
      const c = take(face.center);
      return { dir: unit(take(face.normalAt(c))), through: c };
    } finally {
      face.delete();
    }
  }

  /**
   * The plane a mirror goes across, found as the design is now: a sketch line
   * (the plane through it, square to its sketch), a flat face clicked on a part
   * (followed as the part changes), or a default plane or Plane feature.
   * Returns a plain-English problem instead when it can't be found.
   */
  private mirrorPlane(feature: Feature, all: Feature[]): { origin: Vec3; n: Vec3 } | string {
    const m = feature.mirror!;
    if (m.unset) return "Choose the mirror plane: click a flat face, a plane or a sketch line in the 3D view — or pick Top, Front or Right.";
    if (m.line) {
      const line = sketchLine3D(all, m.line);
      if (typeof line === "string") return line;
      const at = all.findIndex((f) => f.id === m.line!.sketch);
      if (at > all.indexOf(feature)) return "The sketch with the mirror line comes after this mirror in the list. Move it up, or click another line or plane.";
      return planeThroughLine(line);
    }
    if (m.planePick) {
      const part = this.parts.find((p) => p.id === m.planePick!.partId);
      if (!part) return "The part with the mirror face no longer exists. Edit this mirror and click another face or plane.";
      let face: Face;
      try {
        face = findPickedFace(part.shape, m.planePick);
      } catch (e) {
        return describeError(e, "Couldn't find the mirror face.");
      }
      try {
        if (face.geomType !== "PLANE") return "The mirror face isn't flat any more. Edit this mirror and click a flat face or a plane.";
        const c = take(face.center);
        const n = take(face.normalAt(c));
        return { origin: c, n };
      } finally {
        face.delete();
      }
    }
    const frame = planeFrame(m.plane);
    return { origin: frame.origin, n: frame.n };
  }

  /**
   * Mirror a whole part across a plane: as a new part, or joined onto the
   * original (model one half, mirror it for the other).
   */
  private applyMirrorPart(feature: Feature, nextPartNumber: number, all: Feature[]): { error?: string; newPart?: boolean } {
    const m = feature.mirror!;
    if (!m.part) return { error: "Choose the part to mirror." };
    const part = this.parts.find((p) => p.id === m.part);
    if (!part) return { error: "The part it mirrors no longer exists (or is made later in the list). Edit this mirror and choose another part." };
    if (part.sheet) return { error: "Sheet metal parts can't be mirrored whole yet — the flat pattern couldn't follow. Mirror the features that made it, or copy it with Move / copy." };
    const frame = this.mirrorPlane(feature, all);
    if (typeof frame === "string") return { error: frame };
    // Its threads (for drawings), mirrored too.
    const reflect = (p: Vec3, point: boolean): Vec3 => {
      const k = 2 * dot3(point ? [p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]] : p, frame.n);
      return [p[0] - k * frame.n[0], p[1] - k * frame.n[1], p[2] - k * frame.n[2]];
    };
    const threads = part.threads?.map((t) => ({ ...t, origin: reflect(t.origin, true), axis: reflect(t.axis, false) }));
    let copy: Shape3D;
    try {
      copy = part.shape.clone().mirror(frame.n, frame.origin);
    } catch (e) {
      return { error: describeError(e, "Couldn't mirror this part.") };
    }
    if (m.join) {
      let joined: Shape3D;
      try {
        joined = part.surface ? joinSurfaces([part.shape, copy]) : part.shape.fuse(copy);
      } catch (e) {
        return { error: describeError(e, "Couldn't join the mirror image onto the part.") };
      } finally {
        copy.delete();
      }
      if (!part.surface) {
        const count = (x: Shape3D) => {
          const list = solidsOf(x);
          list.forEach((y) => y.delete());
          return list.length;
        };
        if (count(joined) > count(part.shape)) {
          joined.delete();
          return { error: "The mirror image doesn't touch the part, so they can't be joined into one. Untick Join to make it a new part, or mirror across a plane the part touches." };
        }
      }
      part.shape.delete();
      part.shape = joined;
      part.featureIds.push(feature.id);
      if (threads?.length) part.threads = [...(part.threads ?? []), ...threads];
      return {};
    }
    if (part.surface) {
      this.parts.push({ id: feature.id, name: `${part.name} (mirror)`, featureIds: [feature.id], shape: copy, surface: true });
      return {};
    }
    this.tools.set(feature.id, { shape: copy.clone(), operation: "new", partId: feature.id });
    this.parts.push({ id: feature.id, name: `Part ${nextPartNumber}`, featureIds: [feature.id], shape: copy, ...(threads?.length ? { threads } : {}) });
    return { newPart: true };
  }

  /** Hollow out a part, removing the picked faces. Returns an error message, or null. */
  private applyShell(feature: Feature): string | null {
    const { values, errors } = resolveParams(feature);
    if (errors.thickness) return `Wall thickness: ${errors.thickness}`;
    const facePicks = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    const partIds = [...new Set(facePicks.map((p) => p.partId))];
    if (partIds.length > 1) return "Shell works on one part at a time. Remove the faces picked on the other part.";
    const part = facePicks.length ? this.parts.find((p) => p.id === partIds[0]) : [...this.parts].reverse().find((p) => !p.surface);
    // Hollow: sealed inside, so the picked face only says which part.
    const picks = feature.hollow ? [] : facePicks;
    if (!part) return picks.length ? "The part these faces were on no longer exists. Edit this feature and pick the faces again." : "There's no part to hollow yet.";
    if (part.surface) return `${part.name} is a surface, with no inside to hollow. Use Thicken to give it walls instead.`;
    // Walls outside: the part itself becomes the space inside.
    const outward = !!feature.flipSide;
    // No faces picked — or every face (a ball has only one) — hollows it closed inside, with no opening.
    const all = facesOf(part.shape);
    const faceCount = all.length;
    all.forEach((f) => f.delete());
    if (picks.length === 0 || picks.length >= faceCount) {
      let inner: Shape3D | null = null;
      try {
        if (outward) {
          inner = offsetSolid(part.shape, values.thickness);
          const hollow = inner.cut(part.shape);
          if (!isValidSolid(hollow) || !grewWithin(part.shape, hollow, values.thickness)) {
            hollow.delete();
            return OUTWARD_FAILED;
          }
          part.shape.delete();
          part.shape = hollow;
          part.featureIds.push(feature.id);
          return null;
        }
        inner = offsetSolid(part.shape, -values.thickness);
        const hollow = part.shape.cut(inner);
        if (!isValidSolid(hollow) || !shrankWithin(part.shape, hollow)) {
          hollow.delete();
          return "Couldn't hollow this part. Try thinner walls — rounded corners and thin areas must be thicker than the walls.";
        }
        part.shape.delete();
        part.shape = hollow;
        part.featureIds.push(feature.id);
        return null;
      } catch {
        return outward ? OUTWARD_FAILED : "Couldn't hollow this part. Try thinner walls — rounded corners and thin areas must be thicker than the walls.";
      } finally {
        inner?.delete();
      }
    }

    let faces: Face[];
    try {
      faces = findPickedFaces(part.shape, picks);
    } catch (e) {
      return describeError(e, "Couldn't find the picked faces.");
    }
    const failed =
      "Couldn't hollow this part. Try thinner walls — rounded corners and thin areas must be thicker than the walls.";
    let shape: Shape3D | null = null;
    // A hollowed part must be valid, lighter than before, and no bigger than before. (With walls
    // thicker than the part, OpenCascade can "succeed" with a strange inside-out solid.)
    const pieceCount = (x: Shape3D) => {
      const list = solidsOf(x);
      list.forEach((y) => y.delete());
      return list.length;
    };
    const startPieces = pieceCount(part.shape);
    const curvedOpen = faces.some((f) => f.geomType !== "PLANE");
    // Walls outside that come apart (more separate pieces than the part had) aren't accepted.
    let cameApart = false;
    const good = (s: Shape3D) => {
      if (!isValidSolid(s)) return false;
      if (!outward) return shrankWithin(part.shape, s);
      if (!grewWithin(part.shape, s, values.thickness)) return false;
      if (pieceCount(s) > startPieces) {
        cameApart = true;
        return false;
      }
      return true;
    };
    try {
      try {
        // Walls outside: sealed walls with the openings cut away first — OpenCascade's own outward shell
        // can lose or add walls where an open face meets the part's other faces.
        shape = outward ? outwardByCutting(part.shape, faces, values.thickness) : part.shape.shell(values.thickness, (f) => f.inList(faces));
        if (!good(shape)) {
          shape.delete();
          shape = null;
        }
      } catch {
        shape = null;
      }
      // Round fillets OpenCascade's shell can come out broken: hollow it closed and cut the opening instead.
      // Walls outside: then OpenCascade's outward shell, sharp then with round joins.
      for (const attempt of outward ? [() => outwardShell(part.shape, faces, values.thickness), () => part.shape.shell(-values.thickness, (f) => f.inList(faces))] : []) {
        if (shape) break;
        try {
          shape = attempt();
          if (!good(shape)) {
            shape.delete();
            shape = null;
          }
        } catch {
          shape = null;
        }
      }
      if (!shape && !outward) {
        try {
          shape = shellByCutting(part.shape, faces, values.thickness);
          if (!good(shape)) {
            shape.delete();
            shape = null;
          }
        } catch {
          shape = null;
        }
      }
    } finally {
      faces.forEach((f) => f.delete());
    }
    if (!shape) return outward ? (cameApart ? OUTWARD_APART : curvedOpen ? OUTWARD_CURVED_OPEN : OUTWARD_OPEN_FAILED) : failed;
    part.shape.delete();
    part.shape = shape;
    part.featureIds.push(feature.id);
    return null;
  }

  /** Fillet or chamfer the picked edges of their parts. Returns an error message, or null. */
  private applyEdgeFeature(feature: Feature): string | null {
    const def = FEATURE_DEFS[feature.type];
    const { values, errors } = resolveParams(feature);
    const badParam = def.params.find((p) => errors[p.key]);
    if (badParam) return `${badParam.label}: ${errors[badParam.key]}`;
    const picks = feature.picks ?? [];
    if (picks.length === 0) return "Click the edges (or faces) you want to " + (feature.type === "fillet" ? "round." : "bevel.");
    const size = feature.type === "fillet" ? values.radius : values.distance;
    const variable = feature.type === "fillet" && !feature.allEdges ? radiusPointsOf(feature) : null;
    if (typeof variable === "string") return variable;
    const lopsided = feature.type === "chamfer" && feature.chamferType ? feature.chamferType : null;
    if (lopsided === "distanceAngle" && !(values.angle < 90)) return "Angle: use an angle between 0° and 90° (45° makes an even bevel).";

    // Apply part by part; picks remember which part they're on.
    const partIds = [...new Set(picks.map((p) => p.partId))];
    for (const partId of partIds) {
      const part = this.parts.find((p) => p.id === partId);
      if (!part) return "The part these edges were on no longer exists. Edit this feature and pick the edges again.";
    }
    const results: { part: BuiltPart; shape: Shape3D }[] = [];
    try {
      for (const partId of partIds) {
        const part = this.parts.find((p) => p.id === partId)!;
        if (lopsided) {
          // Two distances, or a distance and an angle: each edge needs the face its first distance runs along.
          const failed = "Couldn't bevel these edges. Try smaller distances — they have to fit on the faces next to each edge.";
          let shape: Shape3D;
          try {
            shape = lopsidedChamfer(part.shape, picks.filter((p) => p.partId === partId), lopsided, size, lopsided === "twoDistances" ? values.distance2 : values.angle, !!feature.flipSide);
          } catch (e) {
            if (e instanceof Error && /can't be found|no edges here/.test(e.message)) throw e;
            throw new Error(failed);
          }
          if (!isValidSolid(shape, !!part.surface)) {
            shape.delete();
            throw new Error(failed);
          }
          results.push({ part, shape });
          continue;
        }
        // Every edge of the part (Onshape's picking a whole part), or the picked ones.
        const chosen = feature.allEdges ? edgesOf(part.shape) : findPickedEdges(part.shape, picks.filter((p) => p.partId === partId));
        // A variable fillet runs from one radius at the start of each edge to another at its end.
        const end = feature.type === "fillet" && !feature.variableFillet ? (values.endRadius ?? 0) : 0;
        const radius: number | [number, number] = end > 0 && Math.abs(end - size) > 1e-9 ? [size, end] : size;
        const pick = (e: Edge) => (chosen.some((c) => c.isSame(e)) ? radius : null);
        const failed =
          feature.type === "fillet"
            ? "Couldn't round these edges. Try a smaller radius — it has to fit on the faces next to each edge."
            : "Couldn't bevel these edges. Try a smaller distance — it has to fit on the faces next to each edge.";
        let shape: Shape3D;
        // Variable fillet: radii at points on the picked edges (edge picks come first in `chosen`, in order).
        const varied = variable ? variableEdges(variable, picks.filter((p) => p.partId === partId), chosen) : null;
        try {
          if (varied) shape = variableFillet(part.shape, varied, size, !!feature.variableFillet?.straight);
          else shape = feature.type === "fillet" ? part.shape.fillet(pick) : part.shape.chamfer((e: Edge) => (chosen.some((c) => c.isSame(e)) ? size : null));
        } catch (e) {
          if (e instanceof VariableFilletError) throw e;
          throw new Error(failed);
        } finally {
          chosen.forEach((c) => c.delete());
        }
        // OpenCascade sometimes "succeeds" with a broken solid when the size is too big.
        if (!isValidSolid(shape, !!part.surface)) {
          shape.delete();
          throw new Error(failed);
        }
        if (part.surface) {
          // The rounded surface comes back in pieces: one skin again.
          const sewnUp = joinSurfaces([shape]);
          shape.delete();
          shape = sewnUp;
        }
        results.push({ part, shape });
      }
    } catch (e) {
      results.forEach((r) => r.shape.delete());
      return describeError(e, `Couldn't make this ${def.label.toLowerCase()}.`);
    }
    // Its edges being clicked (the dialog's picking): checked, but the parts left as they were, as they're what's clicked.
    if (feature.edgesCheck) {
      results.forEach((r) => r.shape.delete());
      return null;
    }
    for (const { part, shape } of results) {
      part.shape.delete();
      part.shape = shape;
      part.featureIds.push(feature.id);
    }
    return null;
  }

  /** Checks the chosen parts (all when the list is empty) are sound, closed solids. */
  check(quality: MeshQuality, partIds: string[] = []): CheckResult {
    const oc = getOC();
    const tol = MESH_TOLERANCES[quality];
    const chosen = partIds.length ? this.parts.filter((p) => partIds.includes(p.id)) : this.parts.filter((p) => !p.configured);
    // Each part's findings depend on its exact shape alone: kept by the shape's key (see meshCache.ts).
    const keys = new Map<BuiltPart, string>();
    if (this.meshCacheOn) {
      try {
        for (const p of chosen) keys.set(p, keyOf(p.shape));
      } catch {
        keys.clear();
      }
    }
    return {
      overlaps: this.findOverlaps(chosen, keys),
      parts: chosen.map((p) => {
        const key = keys.get(p) ? `${keys.get(p)}|${quality}|${p.surface ? "s" : ""}` : null;
        const known = key ? partChecks.get(key) : undefined;
        if (known) {
          // Meshed at this quality all the same, as checking always left it (work on it afterwards goes as it did).
          this.unshown.delete(p.shape);
          p.shape.mesh(tol);
          return { partId: p.id, name: p.name, ...known, ...(p.surface ? { surface: true } : {}), ...(p.members?.length ? { members: p.members.length } : {}) };
        }
        // (Meshed below at this quality: its view mesh would be replaced anyway.)
        this.unshown.delete(p.shape);
        let geometryValid: boolean | null = null;
        try {
          const analyzer = new oc.BRepCheck_Analyzer(p.shape.wrapped, true, false, false);
          geometryValid = analyzer.IsValid();
          analyzer.delete();
        } catch {
          geometryValid = null;
        }
        let exactVolume: number | null = null;
        try {
          exactVolume = p.surface ? 0 : measureVolume(p.shape);
        } catch {
          exactVolume = null;
        }
        const m = p.shape.mesh(tol);
        const mesh = analyzeMesh(m.vertices, m.triangles);
        // OpenCascade's check passes some inside-out solids: those aren't sound either.
        geometryValid = geometrySound(geometryValid, exactVolume, !!p.surface);
        // Measuring wall thickness only makes sense on a closed surface.
        const thinnest = mesh.watertight && !p.surface ? estimateThickness(m.vertices, m.triangles) : null;
        if (key) partChecks.set(key, { geometryValid, exactVolume, mesh, thinnest });
        return { partId: p.id, name: p.name, geometryValid, exactVolume, mesh, thinnest, ...(p.surface ? { surface: true } : {}), ...(p.members?.length ? { members: p.members.length } : {}) };
      }),
    };
  }

  /** Separate parts that occupy the same space (they would clash). */
  private findOverlaps(parts: BuiltPart[], keys = new Map<BuiltPart, string>()): NonNullable<CheckResult["overlaps"]> {
    const found: NonNullable<CheckResult["overlaps"]> = [];
    const boxes = parts.map((p) => boundsOf(p.shape));
    const apart = (a: Bounds, b: Bounds) => [0, 1, 2].some((i) => a[1][i] < b[0][i] || b[1][i] < a[0][i]);
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) {
        if (apart(boxes[i], boxes[j])) continue;
        const ka = keys.get(parts[i]);
        const kb = keys.get(parts[j]);
        const pairKey = ka && kb ? `${ka}&${kb}` : null;
        const known = pairKey ? pairOverlaps.get(pairKey) : undefined;
        if (known !== undefined) {
          if (known > 1e-3) found.push({ a: parts[i].name, b: parts[j].name, volume: known });
          continue;
        }
        this.ensureShown([parts[i], parts[j]]);
        try {
          const common = parts[i].shape.intersect(parts[j].shape);
          const volume = measureVolume(common);
          common.delete();
          if (pairKey) pairOverlaps.set(pairKey, volume);
          if (volume > 1e-3) found.push({ a: parts[i].name, b: parts[j].name, volume });
        } catch {
          // couldn't tell; say nothing rather than guess
        }
      }
    }
    return found;
  }

  /** One binary STL containing the chosen parts (all parts when the list is empty). */
  /**
   * The shapes to export: the chosen parts (all when the list is empty), or —
   * for an assembly — a copy of each instance's part moved into place.
   * Copies are freed after `fn` runs.
   */
  private withChosen<T>(partIds: string[], instances: InstanceInput[] | undefined, fn: (items: { id: string; name: string; shape: Shape3D }[]) => T): T {
    if (!instances?.length) {
      const chosen = partIds.length ? this.parts.filter((p) => partIds.includes(p.id)) : this.parts.filter((p) => !p.configured);
      if (chosen.length === 0) throw new Error("There's nothing to export yet.");
      return fn(chosen.map((p) => ({ id: p.id, name: p.name, shape: p.shape })));
    }
    const placed = this.placeInstances(instances);
    try {
      if (placed.length === 0) throw new Error("There's nothing in this assembly to export yet.");
      return fn(placed.map((p) => ({ id: p.partId, name: p.name, shape: p.shape })));
    } finally {
      placed.forEach((p) => p.shape.delete());
    }
  }

  /**
   * Problems met while cutting assembly copies in the last placeInstances (an
   * assembly feature that couldn't be made or couldn't cut): plain sentences,
   * handed back with exports so they're said, not dropped.
   */
  private cutNotes: string[] = [];

  /** A copy of each instance's part, turned and moved into its place in the assembly (caller frees them). */
  private placeInstances(instances: InstanceInput[]): { id: string; partId: string; name: string; shape: Shape3D; surface?: boolean }[] {
    const out: { id: string; partId: string; name: string; shape: Shape3D; surface?: boolean }[] = [];
    const notes = new Set<string>();
    for (const i of instances) {
      // A part in another configuration, or (in the one on show) the ordinary part.
      const part = this.parts.find((p) => p.id === i.partId) ?? this.parts.find((p) => p.id === i.partId.split("@")[0]);
      if (!part) continue;
      let shape: Shape3D;
      // Cut by the assembly's own features (in the part's own coordinates afterwards).
      if (i.cuts?.length && !part.surface) {
        const r = this.cutCopy(part, i.cuts);
        for (const [id, text] of Object.entries(r.errors)) notes.add(`${r.names[id] ?? "An assembly feature"}: ${text}`);
        shape = r.shape;
      } else shape = part.shape.clone();
      // A mirrored copy: the part's mirror image, flipped across its own YZ plane.
      if (i.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
      const [x, y, z, w] = i.rotation;
      const s = Math.sqrt(Math.max(0, 1 - w * w));
      const angle = (2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI;
      if (s > 1e-9 && Math.abs(angle) > 1e-9) shape = shape.rotate(angle, [0, 0, 0], [x / s, y / s, z / s]);
      if (Math.abs(i.position[0]) + Math.abs(i.position[1]) + Math.abs(i.position[2]) > 0) shape = shape.translate(i.position);
      out.push({ id: i.id, partId: i.partId, name: i.name, shape, ...(part.surface ? { surface: true } : {}) });
    }
    this.cutNotes = [...notes];
    return out;
  }

  /** The problems placeInstances met cutting assembly copies, for an export's result (none for plain parts). */
  private notesOf(instances: InstanceInput[] | undefined): { cutNotes?: string[] } {
    return instances?.length && this.cutNotes.length ? { cutNotes: [...this.cutNotes] } : {};
  }

  /** Copies already cut by assembly features: by part and cuts (see cutCopy). At most 48, the least recently used freed first. */
  private cutCopies = new Map<string, { part: BuiltPart; shape: Shape3D; cut: boolean; by: string[]; errors: Record<string, string>; names: Record<string, string> }>();

  /**
   * One assembly copy cut by assembly features, in the part's own (unmirrored)
   * coordinates. Each stage is one assembly level's features (the assembly's
   * own, then those of each sub-assembly it's inside), with where the copy sits
   * in that level's coordinates (`at`) and whether it's the mirror image there:
   * the part is placed so, the tools are made and cut away (only where a tool's
   * box meets the copy's), and it's moved back. `by`: features that took
   * material. A feature that can't be made, or can't cut, is left out (its
   * problem in `errors`), so the rest still cut. The caller frees the shape.
   */
  private cutCopy(part: BuiltPart, stages: CutStage[]): { shape: Shape3D; cut: boolean; by: string[]; errors: Record<string, string>; names: Record<string, string> } {
    const key = JSON.stringify([part.id, stages]);
    const kept = this.cutCopies.get(key);
    if (kept && kept.part === part) {
      // Used again: it's the most recent now.
      this.cutCopies.delete(key);
      this.cutCopies.set(key, kept);
      return { shape: kept.shape.clone(), cut: kept.cut, by: kept.by, errors: kept.errors, names: kept.names };
    }
    if (kept) {
      kept.shape.delete();
      this.cutCopies.delete(key);
    }
    const errors: Record<string, string> = {};
    const names: Record<string, string> = {};
    const by: string[] = [];
    let shape: Shape3D = part.shape.clone();
    for (const stage of stages) {
      const [x, y, z, w] = stage.at.rotation;
      const s = Math.sqrt(Math.max(0, 1 - w * w));
      const angle = (2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI;
      const turns = s > 1e-9 && Math.abs(angle) > 1e-9;
      const axis: Vec3 = turns ? [x / s, y / s, z / s] : [0, 0, 1];
      const at = stage.at.position;
      const moves = Math.abs(at[0]) + Math.abs(at[1]) + Math.abs(at[2]) > 0;
      if (stage.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
      if (turns) shape = shape.rotate(angle, [0, 0, 0], axis);
      if (moves) shape = shape.translate(at);
      const list = stage.features;
      const sketches: SketchMap = new Map();
      for (const f of list) if (f.type === "sketch" && !f.suppressed && f.sketch?.plane) sketches.set(f.id, f);
      let volume = measureVolume(shape);
      for (const f of list) {
        if (f.type === "sketch" || f.suppressed) continue;
        names[f.id] = f.name;
        const { values, errors: bad } = resolveParams(f);
        const def = FEATURE_DEFS[f.type];
        const wrong = def?.params.find((p) => bad[p.key] && visibleParamKeys(f).has(p.key));
        if (wrong) {
          errors[f.id] = `${wrong.label}: ${bad[wrong.key]}`;
          continue;
        }
        if (f.type === "fillet" || f.type === "chamfer") {
          // Edges picked on the copy as it is (in the part's own coordinates): taken back there, rounded, put back.
          if (moves) shape = shape.translate([-at[0], -at[1], -at[2]]);
          if (turns) shape = shape.rotate(-angle, [0, 0, 0], axis);
          if (stage.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
          const own: BuiltPart = { id: part.id, name: part.name, featureIds: [], shape, ...(part.surface ? { surface: true } : {}) };
          const problem = this.edgeFeatureOnCopy(own, { ...f, picks: (f.picks ?? []).map((p) => ({ ...p, partId: part.id })) });
          shape = own.shape;
          if (stage.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
          if (turns) shape = shape.rotate(angle, [0, 0, 0], axis);
          if (moves) shape = shape.translate(at);
          if (problem) {
            errors[f.id] = problem;
            continue;
          }
          const now = measureVolume(shape);
          // (Rounding an outside edge takes material away, an inside corner adds some: either way it changed the copy.)
          if (Math.abs(volume - now) > 1e-6) by.push(f.id);
          volume = now;
          continue;
        }
        const here: BuiltPart = { id: part.id, name: part.name, featureIds: [], shape };
        let tool: Shape3D;
        try {
          // (Always a cut, whatever the record says: assemblies only take material away.)
          tool = buildSolid({ ...f, operation: "remove", moreAreas: undefined }, values, sketches, list, [here], this.threadedHoles);
        } catch (e) {
          errors[f.id] = describeError(e, `Couldn't make ${f.name}.`);
          continue;
        }
        try {
          // Quick test first: a tool whose box doesn't meet the copy's can't cut it.
          const [ta, tb] = boundsOf(tool);
          const [sa, sb] = boundsOf(shape);
          if ([0, 1, 2].some((k) => ta[k] > sb[k] + 1e-6 || tb[k] < sa[k] - 1e-6)) continue;
          const next: Shape3D = shape.cut(tool);
          const now = measureVolume(next);
          // (Nothing left, or a cut OpenCascade got wrong: kept as it was, and said.)
          if (!(now > 1e-6) || !Number.isFinite(now)) {
            next.delete();
            errors[f.id] = `${f.name} would cut ${part.name} away completely, so it's left uncut. Choose the parts it cuts ("Parts…").`;
            continue;
          }
          shape.delete();
          shape = next;
          if (volume - now > 1e-6) by.push(f.id);
          volume = now;
        } catch (e) {
          errors[f.id] = describeError(e, `${f.name} couldn't cut ${part.name}.`);
        } finally {
          tool.delete();
        }
      }
      if (moves) shape = shape.translate([-at[0], -at[1], -at[2]]);
      if (turns) shape = shape.rotate(-angle, [0, 0, 0], axis);
      if (stage.mirrored) shape = shape.mirror("YZ", [0, 0, 0]);
    }
    const cut = by.length > 0;
    this.cutCopies.set(key, { part, shape: shape.clone(), cut, by, errors, names });
    while (this.cutCopies.size > 48) {
      const [oldest, entry] = this.cutCopies.entries().next().value as [string, { shape: Shape3D }];
      entry.shape.delete();
      this.cutCopies.delete(oldest);
    }
    return { shape, cut, by, errors, names };
  }

  /** An assembly Fillet or Chamfer on one copy (`own`, whose shape is replaced when it works): the Part Studio's own code, on that copy alone. */
  private edgeFeatureOnCopy(own: BuiltPart, f: Feature): string | null {
    const saved = this.parts;
    this.parts = [own];
    try {
      return this.applyEdgeFeature(f);
    } finally {
      this.parts = saved;
    }
  }

  /**
   * The assembly copies its own features (and its sub-assemblies' features)
   * cut, for the 3D view and the mate solver: each one's mesh in its part's own
   * coordinates (moved into place as any copy is), which copies lost material,
   * which feature reached which copy, and each feature's problem.
   */
  assemblyCuts(instances: InstanceInput[]): AssemblyCutsResult {
    this.ensureShown();
    const meshes: PartMesh[] = [];
    const cut: string[] = [];
    const errors: Record<string, string> = {};
    const reached: Record<string, string[]> = {};
    for (const i of instances) {
      if (!i.cuts?.length) continue;
      const part = this.parts.find((p) => p.id === i.partId) ?? this.parts.find((p) => p.id === i.partId.split("@")[0]);
      if (!part || part.surface) continue;
      const r = this.cutCopy(part, i.cuts);
      try {
        Object.assign(errors, r.errors);
        if (!r.cut) continue;
        let mesh: PartMesh;
        try {
          mesh = { ...this.meshPart({ id: i.id, name: i.name, featureIds: [], shape: r.shape }), id: i.id, name: i.name, featureIds: [] };
        } catch (e) {
          for (const f of r.by) errors[f] = describeError(e, `${r.names[f] ?? "An assembly feature"} left ${part.name} in a shape that can't be shown.`);
          continue;
        }
        for (const f of r.by) (reached[f] ??= []).push(i.id);
        cut.push(i.id);
        meshes.push(mesh);
      } finally {
        r.shape.delete();
      }
    }
    return { meshes, cut, reached, errors };
  }

  /**
   * Drawing views: the chosen parts (or an assembly's placed copies) seen from
   * each direction, with the lines hidden behind the part worked out.
   */
  project(partIds: string[], instances: InstanceInput[] | undefined, views: ViewKind[], withHidden = true, sections: SectionRequest[] = [], breakouts: BreakOutRequest[] = [], tangent = true): ViewProjection[] {
    this.ensureShown();
    const placed = instances?.length ? this.placeInstances(instances) : [];
    const chosen = partIds.length ? this.parts.filter((p) => partIds.includes(p.id)) : this.parts.filter((p) => !p.configured);
    const shapes = placed.length ? placed.map((p) => p.shape) : chosen.map((p) => p.shape);
    const empty = (kind: string): ViewProjection => ({ kind, visible: [], hidden: [], circles: [], points: [], bounds: null });
    // The flat pattern view: the one sheet metal part drawn (nothing for assemblies or several parts).
    const flatView = (): ViewProjection => {
      const sheets = placed.length ? [] : chosen.filter((p) => p.sheet);
      const flat = sheets.length === 1 ? this.flatOf(sheets[0]) : null;
      return flat ? flatProjection(flat) : empty("flat");
    };
    const standard = views.filter((k) => k !== "section" && k !== "flat");
    const flats = views.filter((k) => k === "flat").map(flatView);
    if (shapes.length === 0) {
      placed.forEach((p) => p.shape.delete());
      return [...standard.map(empty), ...flats, ...sections.map((s) => empty(s.key))];
    }
    const whole = (shapes.length === 1 ? shapes[0] : makeCompound(shapes)) as Shape3D;
    let wholeAxes: [Vec3, Vec3][] | null = null;
    try {
      const out: ViewProjection[] = standard.map((kind) => {
        const { toward, right } = VIEW_CAMERAS[kind];
        // Centre lines of round faces seen from the side (not in the 3D view).
        return projectView(whole, kind, toward, right, withHidden, kind === "iso" ? [] : (wholeAxes ??= cylinderAxes(whole)), tangent);
      });
      // Holes seen end-on, for hole callouts (single parts only).
      if (!placed.length) {
        let found: FoundHole[] | null = null;
        out.forEach((view, i) => {
          const kind = standard[i];
          if (kind === "iso") return;
          found ??= findHoles(whole);
          const { toward, right } = VIEW_CAMERAS[kind];
          const up = cross3(toward, right);
          view.holes = found
            // Seen end-on, from the side it's drilled from (through holes from either side).
            .filter((h) => Math.abs(dot3(h.into, toward)) > 0.999 && (h.through || dot3(h.into, toward) < 0))
            .map((h) => ({
              cx: dot3(h.entry, right),
              cy: dot3(h.entry, up),
              d: h.diameter,
              through: h.through,
              depth: h.depth,
              ...(h.cbore ? { cbore: h.cbore } : {}),
              ...(h.csk ? { csk: h.csk } : {}),
            }));
          // Seen from the side: the hole's length on the view, for thread symbols on tapped holes.
          const flatP = (p: Vec3): [number, number] => [dot3(p, right), dot3(p, up)];
          const side = found
            .filter((h) => Math.abs(dot3(h.into, toward)) < 1e-3)
            .map((h) => ({ a: flatP(h.entry), b: flatP([h.entry[0] + h.into[0] * h.depth, h.entry[1] + h.into[1] * h.depth, h.entry[2] + h.into[2] * h.depth]), d: h.diameter }));
          if (side.length) view.sideHoles = side;
        });
        // Threads on rods and in holes (Thread features and fasteners), drawn the standard way.
        const marks = chosen.flatMap((p) => p.threads ?? []);
        if (marks.length) {
          out.forEach((view, i) => {
            const kind = standard[i];
            if (kind === "iso") return;
            const { toward, right } = VIEW_CAMERAS[kind];
            const up = cross3(toward, right);
            const lines = threadMarkLines(marks, toward, right, up);
            if (lines.length) view.threadMarks = lines;
          });
        }
      }
      // How deep each flat view sees the part (front to back), for broken-out cuts.
      const [blo, bhi] = boundsOf(whole);
      const corners: Vec3[] = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => [i & 1 ? bhi[0] : blo[0], i & 2 ? bhi[1] : blo[1], i & 4 ? bhi[2] : blo[2]]);
      const along = (t: Vec3) => corners.map((c) => dot3(c, t));
      out.forEach((view, i) => {
        if (standard[i] === "iso") return;
        const a = along(VIEW_CAMERAS[standard[i]].toward);
        view.depth = Math.max(...a) - Math.min(...a);
      });
      // Broken-out cuts: the view drawn again with the material inside each rectangle cut away to its depth.
      for (const host of [...new Set(breakouts.map((b) => b.host))]) {
        const at = out.findIndex((p) => p.kind === host);
        const plain = out[at];
        if (at < 0 || !plain?.bounds) continue;
        const { toward, right } = VIEW_CAMERAS[host];
        const up = cross3(toward, right);
        const front = Math.max(...along(toward));
        const diag = Math.hypot(bhi[0] - blo[0], bhi[1] - blo[1], bhi[2] - blo[2]);
        const mine = breakouts.filter((b) => b.host === host);
        const rects = mine.map((b) => {
          const p = fromRel(plain.bounds!, b.a);
          const q = fromRel(plain.bounds!, b.b);
          return { x0: Math.min(p[0], q[0]), y0: Math.min(p[1], q[1]), x1: Math.max(p[0], q[0]), y1: Math.max(p[1], q[1]), h: front - b.depth };
        });
        const at3 = (x: number, y: number, h: number): Vec3 => [x * right[0] + y * up[0] + h * toward[0], x * right[1] + y * up[1] + h * toward[1], x * right[2] + y * up[2] + h * toward[2]];
        let cut: Shape3D | null = null;
        try {
          const L = 2 * diag + 10;
          const boxes = rects.filter((r) => r.x1 - r.x0 > 1e-6 && r.y1 - r.y0 > 1e-6).map((r) => {
            const face = makePolygon([at3(r.x0, r.y0, r.h), at3(r.x1, r.y0, r.h), at3(r.x1, r.y1, r.h), at3(r.x0, r.y1, r.h)]);
            const v = new Vector([toward[0] * L, toward[1] * L, toward[2] * L]);
            try {
              return basicFaceExtrusion(face, v) as Shape3D;
            } finally {
              face.delete();
              v.delete();
            }
          });
          const cutter = fusePieces(boxes);
          if (!cutter) continue;
          try {
            cut = whole.cut(cutter);
          } finally {
            cutter.delete();
          }
          const view = projectView(cut, host, toward, right, withHidden, cylinderAxes(cut), tangent);
          // The faces left at the bottom of each cut, hatched like a section.
          const m = cut.mesh(MESH_TOLERANCES.display);
          const vs = m.vertices;
          const tol = 1e-4 * Math.max(1, diag);
          const faces: number[] = [];
          for (let i = 0; i + 2 < m.triangles.length; i += 3) {
            const ids = [m.triangles[i], m.triangles[i + 1], m.triangles[i + 2]];
            const pts = ids.map((k): Vec3 => [vs[3 * k], vs[3 * k + 1], vs[3 * k + 2]]);
            const r = rects.find((rc) => pts.every((p) => Math.abs(dot3(p, toward) - rc.h) < tol && dot3(p, right) > rc.x0 - tol && dot3(p, right) < rc.x1 + tol && dot3(p, up) > rc.y0 - tol && dot3(p, up) < rc.y1 + tol));
            if (r) for (const p of pts) faces.push(dot3(p, right), dot3(p, up));
          }
          view.cutFaces = faces;
          view.breakLines = rects.map((r) => [r.x0, r.y0, r.x1, r.y0, r.x1, r.y1, r.x0, r.y1, r.x0, r.y0]);
          view.depth = plain.depth;
          view.holes = plain.holes;
          // Thread symbols stay (the plain view's).
          if (plain.threadMarks) view.threadMarks = plain.threadMarks;
          if (plain.sideHoles) view.sideHoles = plain.sideHoles;
          // Keep the plain view's box, so dimensions and other views stay where they were.
          view.bounds = plain.bounds;
          out[at] = view;
        } catch {
          // Left as it was: the plain view.
        } finally {
          cut?.delete();
        }
      }
      out.push(...flats);
      for (const req of sections) {
        let host = out.find((p) => p.kind === req.host);
        if (!host) {
          const { toward, right } = VIEW_CAMERAS[req.host];
          host = projectView(whole, req.host, toward, right, false, []);
        }
        const geo = host.bounds ? sectionGeometry(req.host, fromRel(host.bounds, req.a), fromRel(host.bounds, req.b), req.flip) : null;
        if (!geo) {
          out.push(empty(req.key));
          continue;
        }
        if (req.aux) {
          // Auxiliary view: the whole part, looked at square-on to the line.
          out.push(projectView(whole, req.key, geo.toward, geo.right, withHidden, (wholeAxes ??= cylinderAxes(whole)), tangent));
          continue;
        }
        const up = cross3(geo.toward, geo.right);
        const flat = (p: Vec3): [number, number] => [dot3(p, geo.right), dot3(p, up)];
        const cut = sectionCut(whole, geo.origin, geo.normal, flat);
        if (!cut) {
          out.push(empty(req.key));
          continue;
        }
        try {
          const view = projectView(cut.shape, req.key, geo.toward, geo.right, false, cylinderAxes(cut.shape), tangent);
          view.cutFaces = cut.faces;
          out.push(view);
        } finally {
          cut.shape.delete();
        }
      }
      return out;
    } finally {
      if (whole !== shapes[0] || shapes.length > 1) {
        try {
          whole.delete();
        } catch {
          // already freed
        }
      }
      placed.forEach((p) => p.shape.delete());
    }
  }

  /**
   * How pairs of assembly instances meet: overlapping, or within `tolerance` (mm) of each other (see clash.ts);
   * with `fitRange`, also solids up to that far apart, with pins in holes measured all round (the fit check) —
   * only for `fitPairs` (instance ids) when given.
   */
  clashes(instances: InstanceInput[], tolerance = 0, withGaps = true, fitRange = 0, fitPairs?: [string, string][]): ContactMeasure[] {
    this.ensureShown();
    const placed = this.placeInstances(instances);
    try {
      return measureContacts(placed, tolerance, withGaps, fitRange, fitPairs);
    } finally {
      placed.forEach((p) => p.shape.delete());
    }
  }

  exportStl(partIds: string[], quality: MeshQuality, instances?: InstanceInput[]): ExportResult {
    this.ensureShown();
    const tol = MESH_TOLERANCES[quality];
    return this.withChosen(partIds, instances, (chosen) => {
    const meshes = chosen.map((p) => {
      const m = p.shape.mesh(tol);
      return { vertices: m.vertices, triangles: withoutDegenerateTriangles(m.vertices, m.triangles) };
    });
    const triangleCount = meshes.reduce((n, m) => n + m.triangles.length / 3, 0);
    const names = chosen.map((p) => p.name).join(", ");
    return { stl: writeBinaryStl(meshes, `JuraCAD export: ${names}`), triangleCount, ...this.notesOf(instances) };
    });
  }

  /**
   * Intersect (in a sketch): where the sketch's plane cuts through a part, or
   * through just one face of it (`face`). Edges as references to link to, or a
   * plain-English problem.
   */
  intersect(partId: string, plane: SketchPlane, face?: FaceRef): { edges: EdgeRef[] } | { error: string } {
    this.ensureShown();
    const part = this.parts.find((p) => p.id === partId);
    if (!part) return { error: "That part isn't there any more. Click another." };
    const r = this.cutRefs(part, planeFrame(plane), face);
    if (r === null) return { error: "That face can't be found on the part any more. Click it again." };
    if (!r.length) return { error: face ? "The sketch's plane doesn't cut through that face. Click a face the sketch passes through (seen side-on), or turn on \"Whole part\"." : "The sketch's plane doesn't cut through that part." };
    return { edges: r };
  }

  /**
   * "Use" on a curved edge (a spline, an ellipse, or a circle at a slant to
   * the sketch): the edge as seen in the sketch, with its exact shape to copy
   * in — an ellipse when it is one lying flat to the sketch, else a spline
   * that keeps within half a micron of it. The copy follows the edge after.
   */
  useEdge(partId: string, ref: EdgeRef, plane: SketchPlane): { edge: RefEdge } | { error: string } {
    this.ensureShown();
    // (A part shown in context lives in the build of the Part Studio it's shown in.)
    const part = this.parts.find((p) => p.id === partId) ?? [...this.contextBuilds.values()].flatMap((b) => b.parts).find((p) => p.id === partId);
    if (!part) return { error: "That part isn't there any more. Click another edge." };
    const frame = planeFrame(plane);
    const all = edgesOf(part.shape);
    try {
      const bounds = boundsOf(part.shape);
      const refs = all.map((e) => edgeRefOf(e, bounds));
      const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
      const m = strictMatch(ref, refs, size);
      if (m === null) return { error: "That edge can't be found on the part any more. Click it again." };
      const pick = { partId, ref: refs[m] };
      const seen = projectEdge(frame, pick, edgeSamples(all[m], refs[m])) ?? seeEdge(frame, pick, edgeSamples(all[m], refs[m]));
      if (!seen) return { error: "That edge can't be seen in this sketch." };
      if (seen.kind !== "curve") return { edge: seen };
      // A circle or ellipse at a slant comes in as the ellipse it's seen as; other curves as splines.
      const sh = edgeShape(all[m], undefined, true);
      const shape = sh ? seeShapeAll(frame, sh) : null;
      if (!shape) return { error: "That edge is seen side-on from this sketch (it looks like a straight line or a dot), so there's no curve to copy in. Pick an edge that runs across the sketch." };
      return { edge: { ...seen, shape } };
    } finally {
      all.forEach((e) => e.delete());
    }
  }

  /** The edges (as references) where a plane cuts a part, or one face of it; null when that face can't be found. */
  private cutRefs(part: BuiltPart, frame: PlaneFrame, face?: FaceRef): EdgeRef[] | null {
    const bounds = boundsOf(part.shape);
    let target: Shape3D | Face = part.shape;
    let picked: Face | null = null;
    if (face) {
      const faces = facesOf(part.shape);
      const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
      const m = strictMatch(face, faces.map((f) => faceRefOf(f, bounds)), size);
      picked = m === null ? null : faces[m];
      faces.forEach((f) => f !== picked && f.delete());
      if (!picked) return null;
      target = picked;
    }
    const edges = planeCutEdges(target, frame, bounds);
    try {
      return edges.map((e) => edgeRefOf(e, bounds));
    } finally {
      edges.forEach((e) => e.delete());
      picked?.delete();
    }
  }

  /**
   * Measure one or two picked edges/faces/corners: lengths, areas, round sizes, and the gap and angle between them.
   * In an assembly (`instances` + `copies`: the copy each pick is on, by InstanceInput id) each pick is found on its
   * copy's part as the assembly's features cut it, then measured where the copy is placed (mirrored, turned, moved).
   */
  measure(picks: (TopoPick | VertexPick)[], instances?: InstanceInput[], copies?: string[]): Measurement {
    this.ensureShown();
    const found: { item: MeasuredItem; shape: Edge | Face | Vertex; ref?: TopoRef }[] = [];
    const list = picks.slice(0, 2);
    for (let k = 0; k < list.length; k++) {
      const pick = list[k];
      const inst = instances && copies ? instances.find((i) => i.id === copies[k]) : undefined;
      if (instances && !inst) continue;
      const wanted = inst ? inst.partId : pick.partId;
      const part = this.parts.find((p) => p.id === wanted) ?? (inst ? this.parts.find((p) => p.id === wanted.split("@")[0]) : undefined);
      if (!part) continue;
      // A copy in an assembly: its part as the assembly's own features cut it (in the part's own coordinates).
      const cut = inst?.cuts?.length && !part.surface ? this.cutCopy(part, inst.cuts).shape : null;
      try {
        const hit = this.measuredPick({ id: part.id, name: part.name, shape: cut ?? part.shape }, pick);
        if (!hit) continue;
        if (inst) {
          hit.shape = placedCopy(hit.shape, inst);
          if (hit.item.centre) hit.item.centre = placedPoint(inst, hit.item.centre);
          if (hit.item.point) hit.item.point = placedPoint(inst, hit.item.point);
          if (hit.ref) hit.ref = placedRef(hit.ref, inst);
        }
        found.push(hit);
      } finally {
        cut?.delete();
      }
    }
    const result: Measurement = { items: found.map((f) => f.item) };
    if (found.length === 2) {
      const near = closestPoints(found[0].shape, found[1].shape);
      if (near) {
        result.distance = near.distance;
        result.closest = [near.a, near.b];
      }
      const [ra, rb] = [found[0].ref, found[1].ref];
      const angle = ra && rb ? angleBetween(ra, rb) : null;
      if (angle !== null) result.angle = angle;
      const [a, b] = found.map((f) => f.item.centre ?? f.item.point);
      if (a && b && (found[0].item.centre || found[1].item.centre)) result.centreDistance = centreGap(a, b);
    }
    found.forEach((f) => f.shape.delete());
    return result;
  }

  /** Measured variables made this build (by feature id). */
  private measured: Record<string, MeasuredValue> = {};
  /** Every measured variable's name in the Part Studios being rebuilt (so another studio's can be named as such). */
  private measuredInStudios = new Set<string>();

  /**
   * A measured variable (Onshape's Variable › Measured), at its place in the list: the picks found again on the parts
   * as built so far (strictly, as sketches find faces), then measured. A plain reason when it can't be.
   */
  private applyMeasured(feature: Feature, known: ReadonlySet<string>, earlier: ReadonlySet<string>): MeasuredValue | string {
    const def = feature.measured;
    if (!def) return "Choose what to measure.";
    const nameError = checkName(def.name, []);
    if (nameError) return `Name: ${nameError}.`;
    if (known.has(def.name)) return `The Variables table already has a variable called "${def.name}". Give this one another name.`;
    if (earlier.has(def.name)) return `Another measured variable is already called "${def.name}". Give this one another name.`;
    const problem = measuredProblem(def);
    if (problem) return problem;
    type Found = { shape?: Edge | Face | Vertex; ref?: TopoRef; item?: MeasuredItem; plane?: PlaneFrame; bounds?: Bounds };
    const found: Found[] = [];
    const planeName = (id: string) => this.planeFrames.get(id)?.name ?? "That plane";
    try {
      for (const t of def.targets) {
        if (isPlaneTarget(t)) {
          const frame = (["Top", "Front", "Right"] as string[]).includes(t.plane) ? planeFrame({ kind: "default", name: t.plane as "Top" }) : this.planeFrames.get(t.plane)?.frame;
          if (!frame) return `The plane it measures to can't be found (deleted, switched off or further down the list). Edit ${feature.name} and pick another.`;
          found.push({ plane: frame });
          continue;
        }
        const part = this.parts.find((p) => p.id === t.partId);
        if (!part) return `The part it measures on is gone. Edit ${feature.name} and pick again.`;
        const hit = this.measuredPick(part, t, true);
        if (!hit) return `The ${targetLabel(t, planeName).toLowerCase()} it measures can't be found on ${part.name} any more. Edit ${feature.name} and pick it again.`;
        found.push({ ...hit, bounds: boundsOf(part.shape) });
      }
      const done = (value: number, angle?: boolean): MeasuredValue => ({ name: def.name, value: Math.round(value * 1e9) / 1e9, ...(angle ? { angle: true as const } : {}) });
      if (def.kind === "length") return done(found.reduce((sum, f) => sum + (f.item?.length ?? 0), 0));
      if (def.kind === "diameter" || def.kind === "radius") {
        const r = found[0].item?.radius;
        if (r === undefined) return "That isn't round: pick a round edge or a round face.";
        return done(def.kind === "diameter" ? 2 * r : r);
      }
      if (def.kind === "angle") {
        // Directions from the faces and edges as found in this build (not as clicked), so it follows the model.
        const ends: (Vec3[] | null)[] = found.map((f) => (f.shape && f.ref?.kind === "edge" ? [take((f.shape as Edge).pointAt(0)), take((f.shape as Edge).pointAt(1))] : null));
        const dirs = found.map((f, i): MeasuredDirection | null => (f.plane ? { dir: f.plane.n, kind: "plane" } : f.shape ? foundDirection(f.shape, ends[i]) : null));
        if (!dirs[0] || !dirs[1]) return "Angles are between flat faces, straight edges and planes.";
        // Two straight edges meeting at a corner: each taken leaving it, so the angle there is 0–180°.
        let atCorner = false;
        const [ea, eb] = ends;
        if (ea && eb && dirs[0].kind === "line" && dirs[1].kind === "line") {
          const close = (p: Vec3, q: Vec3) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 1e-6;
          const shared = [ea[0], ea[1]].find((p) => close(p, eb[0]) || close(p, eb[1]));
          if (shared) {
            const away = (e: Vec3[]): [number, number, number] => {
              const [p, q] = close(e[0], shared) ? [e[0], e[1]] : [e[1], e[0]];
              return [q[0] - p[0], q[1] - p[1], q[2] - p[2]];
            };
            dirs[0] = { dir: away(ea), kind: "line" };
            dirs[1] = { dir: away(eb), kind: "line" };
            atCorner = true;
          }
        }
        return done(measuredAngle(dirs[0], dirs[1], atCorner), true);
      }
      // A distance: the shortest one between them, or its part along X, Y or Z.
      const [a, b] = found;
      let near: { distance: number; a: Vec3; b: Vec3 } | null;
      if (a.plane && b.plane) {
        const dot = (u: Vec3, v: Vec3) => u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
        const gap: Vec3 = [b.plane.origin[0] - a.plane.origin[0], b.plane.origin[1] - a.plane.origin[1], b.plane.origin[2] - a.plane.origin[2]];
        const parallel = Math.abs(Math.abs(dot(a.plane.n, b.plane.n)) - 1) < 1e-9;
        const h = parallel ? dot(gap, a.plane.n) : 0;
        near = { distance: Math.abs(h), a: a.plane.origin, b: [a.plane.origin[0] + h * a.plane.n[0], a.plane.origin[1] + h * a.plane.n[1], a.plane.origin[2] + h * a.plane.n[2]] };
      } else if (a.plane || b.plane) {
        const plane = (a.plane ?? b.plane)!;
        const other = (a.plane ? b : a) as Found;
        const sheet = measureSheet(plane, other.bounds!);
        try {
          const n = closestPoints(sheet, other.shape!);
          near = n && (a.plane ? n : { distance: n.distance, a: n.b, b: n.a });
        } finally {
          sheet.delete();
        }
      } else near = closestPoints(a.shape!, b.shape!);
      if (!near) return "The distance between them couldn't be measured. Pick other faces, edges or corners.";
      if (!def.along) return done(near.distance);
      const k = def.along === "x" ? 0 : def.along === "y" ? 1 : 2;
      return done(Math.abs(near.b[k] - near.a[k]));
    } catch (e) {
      return describeError(e, "This couldn't be measured. Pick other faces, edges or corners.");
    } finally {
      found.forEach((f) => f.shape?.delete());
    }
  }

  /** One picked edge, face or corner found on a part's shape, with what can be measured of it alone (null if it isn't there). */
  private measuredPick(part: { id: string; name: string; shape: Shape3D }, pick: TopoPick | VertexPick, strict = false): { item: MeasuredItem; shape: Edge | Face | Vertex; ref?: TopoRef } | null {
    if (pick.ref.kind === "vertex") {
      // A corner: a point.
      const corner = findCorner([part], { ...(pick as VertexPick), partId: part.id });
      if (typeof corner === "string") return null;
      return { item: { label: "Corner", point: corner }, shape: makeVertex(corner) };
    }
    const pickT = pick as TopoPick;
    const bounds = boundsOf(part.shape);
    const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
    const item = describePick(pickT.ref);
    if (pickT.ref.kind === "edge") {
      const edges = edgesOf(part.shape);
      const edgeRefs = edges.map((e) => edgeRefOf(e, bounds));
      const [i] = strict ? [strictMatch(pickT.ref, edgeRefs, size, 0.3)] : matchRefs([pickT.ref], edgeRefs, size);
      if (i === null) {
        edges.forEach((e) => e.delete());
        return null;
      }
      const edge = edges[i];
      edges.forEach((e, j) => j !== i && e.delete());
      item.length = measureLength(edge);
      if (pickT.ref.curve === "CIRCLE") {
        const c = circleThrough3D(take(edge.pointAt(0)), take(edge.pointAt(1 / 3)), take(edge.pointAt(2 / 3)));
        if (c) Object.assign(item, { radius: c.radius, centre: c.centre });
      }
      return { item, shape: edge, ref: pickT.ref };
    }
    const faces = facesOf(part.shape);
    const faceRefs = faces.map((f) => faceRefOf(f, bounds));
    const [i] = strict ? [strictMatch(pickT.ref, faceRefs, size)] : matchRefs([pickT.ref], faceRefs, size);
    if (i === null) {
      faces.forEach((f) => f.delete());
      return null;
    }
    const face = faces[i];
    faces.forEach((f, j) => j !== i && f.delete());
    item.area = measureArea(face);
    if (pickT.ref.surface === "CYLINDRE") {
      // A round face's size comes from one of its round edges.
      for (const e of edgesOf(face)) {
        if (!item.radius && e.geomType === "CIRCLE") {
          const c = circleThrough3D(take(e.pointAt(0)), take(e.pointAt(1 / 3)), take(e.pointAt(2 / 3)));
          if (c) Object.assign(item, { radius: c.radius, centre: c.centre });
        }
        e.delete();
      }
      // No round edge (a slanted hole between two elliptical rims): from the surface itself.
      if (!item.radius) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const oc = getOC() as any;
        const surf = new oc.BRepAdaptor_Surface(face.wrapped, true);
        const cyl = surf.Cylinder();
        item.radius = cyl.Radius();
        cyl.delete();
        surf.delete();
      }
    }
    return { item, shape: face, ref: pickT.ref };
  }

  /**
   * A sheet metal part laid out flat: its walls (with whatever was cut from
   * them) laid down, its bends unrolled into strips with any cuts through them,
   * and corner reliefs cut out. Null if it can't be.
   */
  private laidFlat(p: BuiltPart, folded: FoldedSheet): Shape3D | null {
    if (!p.sheet) return null;
    const T = p.sheet.thickness;
    let out = unfoldedSolid(p.shape, folded, T);
    if (!out) return null;
    if (folded.cornerReliefs?.length) out = cutFlatCornerReliefs(out, folded, T);
    const loops = (p.sheetCuts ?? []).flatMap((c) => {
      const bend = c.bend ? folded.bends.find((b) => b.flangeId === c.bend) : undefined;
      return bend ? chainLoops(c.lines, 1e-5).map((loop) => loop.map((q) => flatPoint(bend.flat, q))) : [];
    });
    if (loops.length) out = cutFlatLoops(out, folded.walls[0].frame, loops, T);
    return out;
  }

  /** A sheet metal part laid out flat (its walls laid down, bends unrolled into strips), meshed for display. */
  unfold(partId: string): PartMesh | null {
    this.ensureShown();
    const part = this.parts.find((p) => p.id === partId);
    if (!part?.sheet) return null;
    let solid: Shape3D | null = null;
    try {
      solid = this.laidFlat(part, foldSheet(part.sheet));
      if (!solid) return null;
      return this.meshPartShape({ id: part.id, name: part.name, featureIds: [...part.featureIds], shape: solid });
    } catch {
      return null;
    } finally {
      solid?.delete();
    }
  }

  /**
   * Export for laser: exact flat outlines (see laserFaces.ts) of clicked flat
   * faces, of whole parts (their biggest flat face) or of sheet metal parts laid
   * out flat (with their bend lines), each in its own flat coordinates. A
   * problem with one (a curved face) comes back as a plain-English error for it.
   */
  laserOutlines(sources: LaserSource[]): LaserOutline[] {
    this.ensureShown();
    return sources.flatMap((src): LaserOutline | LaserOutline[] => {
      const part = this.parts.find((p) => p.id === (src.kind === "face" ? src.pick.partId : src.partId));
      if (!part) return { ok: false, error: "That part isn't there any more." };
      try {
        if (src.kind === "flat") {
          if (!part.sheet) return { ok: false, partId: part.id, error: `${part.name} isn't a sheet metal part, so it has no flat pattern.` };
          const folded = foldSheet(part.sheet);
          const unfolded = this.laidFlat(part, folded);
          if (!unfolded) return { ok: false, partId: part.id, error: `${part.name} couldn't be laid out flat.` };
          try {
            const base = folded.walls[0].frame;
            const frame = { origin: base.origin, u: base.u, v: base.v, n: base.n } as FlatFrame;
            const edges = planeOutline(unfolded, frame);
            if (!edges.length) return { ok: false, partId: part.id, error: `${part.name}'s flat pattern has no outline to cut.` };
            const flat = this.flatOf(part);
            return { ok: true, name: `${part.name} flat pattern`, partId: part.id, wires: [edges], bends: flat?.bendLines ?? [] };
          } finally {
            unfolded.delete();
          }
        }
        if (src.kind === "part" && part.members?.length) {
          // A composite part: each of its pieces is a panel of its own (named after its part while they still match).
          const pieces = solidsOf(part.shape);
          const names = membersNow(part).map((m) => m.name);
          try {
            return pieces.map((piece, i): LaserOutline => {
              const name = names[i] ?? `${part.name} piece ${i + 1}`;
              const found = biggestFlatFace(piece, src.toward);
              if (!found) return { ok: false, partId: part.id, error: `${name} (in ${part.name}) has no flat face to cut round.` };
              try {
                return { ok: true, name, partId: part.id, wires: faceWires(found.face, faceFrame(found.normal)) };
              } finally {
                found.face.delete();
              }
            });
          } finally {
            pieces.forEach((x) => x.delete());
          }
        }
        if (src.kind === "part") {
          const found = biggestFlatFace(part.shape, src.toward);
          if (!found) return { ok: false, partId: part.id, error: `${part.name} has no flat face to cut round. Pick a flat face.` };
          try {
            return { ok: true, name: part.name, partId: part.id, wires: faceWires(found.face, faceFrame(found.normal)) };
          } finally {
            found.face.delete();
          }
        }
        const face = findPickedFace(part.shape, src.pick);
        try {
          const normal = flatFaceNormal(face);
          if (!normal) return { ok: false, partId: part.id, error: `That face of ${part.name} is curved, so it can't be laid flat. Pick a flat face.` };
          return { ok: true, name: part.name, partId: part.id, wires: faceWires(face, faceFrame(normal)) };
        } finally {
          face.delete();
        }
      } catch (e) {
        return { ok: false, partId: part.id, error: describeError(e, `The outline of ${part.name} couldn't be read. Pick a flat face.`) };
      }
    });
  }

  /**
   * Mass properties of whole parts (all solid parts when none are named), exactly from the solid model. In an
   * assembly (`instances`): one entry per copy (by its InstanceInput id), placed and cut as the assembly has it.
   */
  massProperties(partIds: string[], instances?: InstanceInput[]): PartMassProps[] {
    this.ensureShown();
    if (instances?.length) {
      const placed = this.placeInstances(instances);
      try {
        const out: PartMassProps[] = [];
        for (const p of placed) {
          try {
            out.push(massPropsOf(p.id, p.name, p.shape, !!p.surface));
          } catch {
            // leave it out
          }
        }
        return out;
      } finally {
        placed.forEach((p) => p.shape.delete());
      }
    }
    const chosen = partIds.length ? partIds.map((id) => this.parts.find((p) => p.id === id)).filter((p): p is BuiltPart => !!p) : this.parts.filter((p) => !p.configured);
    const out: PartMassProps[] = [];
    for (const p of chosen) {
      try {
        out.push(massPropsOf(p.id, p.name, p.shape, !!p.surface));
      } catch {
        // leave it out
      }
    }
    return out;
  }

  /**
   * Measure whole parts: each one's size, and between two of them the gap (0 if touching) and any overlap. In an
   * assembly (`instances`): `partIds` are copies (InstanceInput ids), measured where they're placed.
   */
  measureParts(partIds: string[], instances?: InstanceInput[]): Measurement {
    this.ensureShown();
    if (instances?.length) {
      const placed = this.placeInstances(partIds.slice(0, 2).map((id) => instances.find((i) => i.id === id)).filter((i): i is InstanceInput => !!i));
      try {
        return wholeMeasure(placed);
      } finally {
        placed.forEach((p) => p.shape.delete());
      }
    }
    return wholeMeasure(partIds.slice(0, 2).map((id) => this.parts.find((p) => p.id === id)).filter((p): p is BuiltPart => !!p));
  }

  /** One 3MF file with each chosen part as a separate, named object. */
  export3mf(partIds: string[], quality: MeshQuality, title: string, colours: Record<string, string> = {}, instances?: InstanceInput[], faces?: FilamentColours): ThreeMfResult {
    this.ensureShown();
    const tol = MESH_TOLERANCES[quality];
    // Faces coloured on any part chosen: a multi-colour file (filaments + painting); else the plain file, as before.
    if (faces && Object.keys(faces.faceAppearance).length) {
      const painted = this.withChosen(partIds, instances, (chosen) => {
        if (!chosen.some((p) => faces.faceAppearance[this.basePartOf(p.id)?.id ?? p.id]?.length)) return null;
        let lost = 0;
        const meshes: PaintedPart[] = chosen.map((p) => {
          const part = this.basePartOf(p.id);
          const list = faces.faceAppearance[part?.id ?? p.id] ?? [];
          const m = p.shape.mesh(tol);
          const own = { colour: colours[p.id] ?? DEFAULT_PART_COLOUR, ...(faces.partSpools?.[part?.id ?? p.id] ? { spool: faces.partSpools[part?.id ?? p.id] } : {}) };
          const painting = list.length && part ? this.facePainting(part.shape, p.shape, m.faceGroups, m.triangles.length / 3, list) : null;
          if (painting) lost += painting.lost;
          const kept = keptTriangles(m.vertices, m.triangles);
          const triangles: number[] = [];
          const paint: number[] = [];
          for (const t of kept) {
            triangles.push(m.triangles[3 * t], m.triangles[3 * t + 1], m.triangles[3 * t + 2]);
            paint.push(painting?.paint[t] ?? 0);
          }
          return { name: p.name, vertices: m.vertices, triangles, own, faceFilaments: painting?.filaments ?? [], paint };
        });
        const { bytes, filaments } = writeFilament3mf(meshes, title);
        const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        return { data, triangleCount: meshes.reduce((n, m) => n + m.triangles.length / 3, 0), filaments, ...(lost ? { lostFaces: lost } : {}), ...this.notesOf(instances) };
      });
      if (painted) return painted;
    }
    return this.withChosen(partIds, instances, (chosen) => {
    const meshes = chosen.map((p) => {
      const m = p.shape.mesh(tol);
      return { name: p.name, vertices: m.vertices, triangles: withoutDegenerateTriangles(m.vertices, m.triangles), colour: colours[p.id] };
    });
    const bytes = write3mf(meshes, title);
    const data = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    return { data, triangleCount: meshes.reduce((n, m) => n + m.triangles.length / 3, 0), ...this.notesOf(instances) };
    });
  }

  /**
   * The chosen parts (or an assembly's placed copies) as meshes with their colour, finish and face colours, at the
   * same quality STL/3MF use — for OBJ and glTF export.
   */
  private exportMeshes(partIds: string[], quality: MeshQuality, colours: Record<string, string>, finishes: Record<string, string>, instances?: InstanceInput[], faces?: FilamentColours): { meshes: ExportMesh[]; lost: number } {
    this.ensureShown();
    const tol = MESH_TOLERANCES[quality];
    return this.withChosen(partIds, instances, (chosen) => {
      let lost = 0;
      const meshes = chosen.map((p): ExportMesh => {
        const part = this.basePartOf(p.id);
        const base = part?.id ?? p.id;
        const m = p.shape.mesh(tol);
        const f = finishOf(finishes[p.id] ?? finishes[base]);
        const look: ExportLook = { name: f.id, roughness: f.roughness, metalness: f.metalness, opacity: f.opacity, clearcoat: f.clearcoat, clearcoatRoughness: f.clearcoatRoughness, shininess: f.shininess };
        const list = faces?.faceAppearance[base] ?? [];
        const painting = list.length && part ? this.facePainting(part.shape, p.shape, m.faceGroups, m.triangles.length / 3, list) : null;
        if (painting) lost += painting.lost;
        return {
          name: p.name,
          vertices: m.vertices,
          triangles: m.triangles,
          colour: colours[p.id] ?? colours[base] ?? DEFAULT_PART_COLOUR,
          look,
          ...(painting && painting.filaments.length ? { paint: painting.paint, faceColours: painting.filaments.map((x) => x.colour) } : {}),
        };
      });
      return { meshes, lost };
    });
  }

  /** An OBJ file and its MTL (each part's colour and finish; face colours as materials of their own). `mtlName` = the MTL's file name. */
  exportObj(partIds: string[], quality: MeshQuality, title: string, mtlName: string, colours: Record<string, string> = {}, finishes: Record<string, string> = {}, instances?: InstanceInput[], faces?: FilamentColours): { obj: string; mtl: string; triangleCount: number; lostFaces?: number; cutNotes?: string[] } {
    const { meshes, lost } = this.exportMeshes(partIds, quality, colours, finishes, instances, faces);
    const r = writeObj(meshes, title, mtlName);
    return { ...r, ...(lost ? { lostFaces: lost } : {}), ...this.notesOf(instances) };
  }

  /** A glTF binary (.glb): each part a mesh, colours and finishes as PBR materials. */
  exportGlb(partIds: string[], quality: MeshQuality, title: string, colours: Record<string, string> = {}, finishes: Record<string, string> = {}, instances?: InstanceInput[], faces?: FilamentColours): { data: ArrayBuffer; triangleCount: number; lostFaces?: number; cutNotes?: string[] } {
    const { meshes, lost } = this.exportMeshes(partIds, quality, colours, finishes, instances, faces);
    const r = writeGlb(meshes, title);
    const data = r.data.buffer.slice(r.data.byteOffset, r.data.byteOffset + r.data.byteLength) as ArrayBuffer;
    return { data, triangleCount: r.triangleCount, ...(lost ? { lostFaces: lost } : {}), ...this.notesOf(instances) };
  }

  /** The built part a chosen item is (an assembly copy's id is its part's, maybe with "@<configuration>"). */
  private basePartOf(id: string): BuiltPart | undefined {
    return this.parts.find((p) => p.id === id) ?? this.parts.find((p) => p.id === id.split("@")[0]);
  }

  /**
   * Which triangles of `shape`'s mesh are painted with a face colour of their own: the colours are found on the part's
   * own faces (`own`, in its own coordinates, as the app finds them) and carried to `shape` — the part itself, or an
   * assembly copy placed/mirrored (the same faces in the same order). A copy an assembly feature cut has other faces:
   * left in the part's own colour. Per triangle: 0 = the part's colour, k = filaments[k − 1].
   */
  private facePainting(own: Shape3D, shape: Shape3D, groups: { start: number; count: number; faceId: number }[], triangles: number, list: FaceColour[]): { paint: Uint16Array; filaments: { colour: string; spool?: string }[]; lost: number } | null {
    const bounds = boundsOf(own);
    const ownFaces = facesOf(own);
    const refs = ownFaces.map((f) => faceRefOf(f, bounds));
    ownFaces.forEach((f) => f.delete());
    const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
    const found = resolveFaceColours(list, refs, size);
    if (!found.colours.size) return { paint: new Uint16Array(triangles), filaments: [], lost: found.lost };
    const shapeFaces = facesOf(shape);
    const same = shapeFaces.length === refs.length;
    const byHash = new Map<number, number[]>();
    shapeFaces.forEach((f, i) => byHash.set(f.hashCode, [...(byHash.get(f.hashCode) ?? []), i]));
    shapeFaces.forEach((f) => f.delete());
    if (!same) return { paint: new Uint16Array(triangles), filaments: [], lost: found.lost + found.colours.size };
    const filaments: { colour: string; spool?: string }[] = [];
    const numberOf = new Map<string, number>();
    const paint = new Uint16Array(triangles);
    for (const g of groups) {
      const index = byHash.get(g.faceId)?.shift();
      const c = index === undefined ? undefined : found.colours.get(index);
      if (!c) continue;
      let k = numberOf.get(c.colour);
      if (k === undefined) {
        k = filaments.push({ colour: c.colour, ...(c.spool ? { spool: c.spool } : {}) });
        numberOf.set(c.colour, k);
      }
      for (let t = g.start / 3; t < (g.start + g.count) / 3; t++) paint[t] = k;
    }
    return { paint, filaments, lost: found.lost };
  }

  /**
   * STEP face styles: the faces of `shape` (the part itself, or an assembly copy placed/mirrored — same faces, same order)
   * that have colours of their own, found on the part's own faces (`own`). The caller frees the faces.
   */
  private colouredFaces(own: Shape3D, shape: Shape3D, list: FaceColour[]): { face: Face; colour: string }[] | undefined {
    const bounds = boundsOf(own);
    const ownFaces = facesOf(own);
    const refs = ownFaces.map((f) => faceRefOf(f, bounds));
    ownFaces.forEach((f) => f.delete());
    const size = Math.hypot(bounds[1][0] - bounds[0][0], bounds[1][1] - bounds[0][1], bounds[1][2] - bounds[0][2]);
    const found = resolveFaceColours(list, refs, size);
    if (!found.colours.size) return undefined;
    const faces = facesOf(shape);
    if (faces.length !== refs.length) {
      faces.forEach((f) => f.delete());
      return undefined;
    }
    const out: { face: Face; colour: string }[] = [];
    faces.forEach((f, i) => {
      const c = found.colours.get(i);
      if (c) out.push({ face: f, colour: c.colour });
      else f.delete();
    });
    return out;
  }

  /** 3D-print check of each chosen part, sitting on the bed with its own "down" (see src/model/printCheck.ts). */
  printCheck(parts: PrintCheckPart[], settings: PrintCheckSettings): PrintPartResult[] {
    this.ensureShown();
    const out: PrintPartResult[] = [];
    for (const req of parts) {
      const p = this.parts.find((x) => x.id === req.partId);
      if (!p) continue;
      if (p.surface) {
        // Each mark its own (empty) array: the worker hands every one over separately.
        const marks = { overhang: new Float32Array(0), bed: new Float32Array(0), thin: new Float32Array(0), small: new Float32Array(0) };
        out.push({ partId: p.id, name: p.name, surface: true, size: [0, 0, 0], overhangArea: 0, bedArea: 0, thinnest: null, thinnestAt: null, thinArea: 0, smallHoles: [], thinPins: [], marks });
        continue;
      }
      out.push(analysePrint(p.id, p.name, p.shape, { ...settings, down: req.down }, displayMeshes.get(p.shape)));
    }
    return out;
  }

  /**
   * A 3MF ready for slicing: each chosen part a separate, named, coloured
   * object, turned so its "down" faces the bed, standing on it, and laid out
   * on a bed of `bed` (X × Y mm) without overlapping. The model isn't changed.
   */
  exportPrint3mf(parts: PrintCheckPart[], bed: [number, number], gap: number, quality: MeshQuality, title: string, colours: Record<string, string> = {}, faces?: FilamentColours): PrintExportResult {
    this.ensureShown();
    const tol = MESH_TOLERANCES[quality];
    const chosen = parts.map((r) => ({ r, p: this.parts.find((x) => x.id === r.partId) })).filter((x): x is { r: PrintCheckPart; p: BuiltPart } => !!x.p && !x.p.surface);
    if (!chosen.length) throw new Error("There's no solid part to export. Surfaces can't be printed — thicken them first.");
    const turned = chosen.map(({ r, p }) => {
      const m = p.shape.mesh(tol);
      const R = bedRotation(r.down);
      const v = new Float64Array(m.vertices.length);
      for (let i = 0; i < m.vertices.length; i += 3) v.set(rotate(R, [m.vertices[i], m.vertices[i + 1], m.vertices[i + 2]]), i);
      const ext = bedExtents(v, [0, 0, -1]);
      // Faces coloured: each kept triangle's paint goes with it (a multi-colour file below); else as before.
      const list = faces?.faceAppearance[p.id];
      if (list?.length) {
        const painting = this.facePainting(p.shape, p.shape, m.faceGroups, m.triangles.length / 3, list);
        const kept = keptTriangles(m.vertices, m.triangles);
        const triangles: number[] = [];
        const paint: number[] = [];
        for (const t of kept) {
          triangles.push(m.triangles[3 * t], m.triangles[3 * t + 1], m.triangles[3 * t + 2]);
          paint.push(painting?.paint[t] ?? 0);
        }
        return { p, v, triangles, ext, painted: { paint, filaments: painting?.filaments ?? [], lost: painting?.lost ?? 0 } };
      }
      return { p, v, triangles: withoutDegenerateTriangles(m.vertices, m.triangles), ext, painted: undefined };
    });
    const layout = arrangeOnBed(turned.map((t) => ({ id: t.p.id, size: [t.ext.size[0], t.ext.size[1]] })), bed, gap);
    const meshes = turned.map((t, i) => {
      const place = layout.places[i];
      const cx = (t.ext.min[0] + t.ext.max[0]) / 2;
      const cy = (t.ext.min[1] + t.ext.max[1]) / 2;
      const z0 = t.ext.min[2];
      // Centred on its own middle, standing at height 0 (a quarter turn if that's how it fits).
      const v = new Float64Array(t.v.length);
      for (let k = 0; k < v.length; k += 3) {
        const x = t.v[k] - cx;
        const y = t.v[k + 1] - cy;
        v[k] = place.turned ? -y : x;
        v[k + 1] = place.turned ? x : y;
        v[k + 2] = t.v[k + 2] - z0;
      }
      return { name: t.p.name, vertices: v, triangles: t.triangles, colour: colours[t.p.id], move: [place.x, place.y, 0] as [number, number, number] };
    });
    const triangleCount = meshes.reduce((n, m) => n + m.triangles.length / 3, 0);
    // Some part has faces coloured: the same multi-colour file as Export's 3MF, laid out on the bed.
    if (turned.some((t) => t.painted)) {
      const painted: PaintedPart[] = meshes.map((m, i) => {
        const t = turned[i];
        const spool = faces?.partSpools?.[t.p.id];
        return { name: m.name, vertices: m.vertices, triangles: m.triangles, move: m.move, own: { colour: m.colour ?? DEFAULT_PART_COLOUR, ...(spool ? { spool } : {}) }, faceFilaments: t.painted?.filaments ?? [], paint: t.painted?.paint ?? [] };
      });
      const lost = turned.reduce((n, t) => n + (t.painted?.lost ?? 0), 0);
      const { bytes, filaments } = writeFilament3mf(painted, title);
      return { data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, triangleCount, layout, filaments, ...(lost ? { lostFaces: lost } : {}) };
    }
    const bytes = write3mf(meshes, title);
    return {
      data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
      triangleCount,
      layout,
    };
  }

  /**
   * One STEP file containing the chosen parts (all when the list is empty).
   * STEP keeps the exact shape — curves stay curves — which is what most
   * manufacturers (machining, sheet metal, injection moulding) ask for.
   */
  async exportStep(partIds: string[], colours: Record<string, string> = {}, instances?: InstanceInput[], tree?: StepTree, faces?: FilamentColours): Promise<StepResult> {
    this.ensureShown();
    const faceStyles = (own: BuiltPart | undefined, shape: Shape3D) => (own && faces?.faceAppearance[own.id]?.length ? this.colouredFaces(own.shape, shape, faces.faceAppearance[own.id]) : undefined);
    const freeFaces = (list: { face: Face }[] | undefined) => list?.forEach((f) => f.face.delete());
    const styled: { face: Face }[][] = [];
    // A whole assembly: its structure kept (sub-assemblies, each part once, every copy a placed reference to it).
    if (tree) {
      const made: Shape3D[] = [];
      const notes = new Set<string>();
      try {
        const written = this.withPlainUncut(tree, notes);
        const bytes = writeStepAssembly(written, (key) => {
          const def = written.parts[key];
          const part = def && (this.parts.find((p) => p.id === def.partId) ?? this.parts.find((p) => p.id === def.partId.split("@")[0]));
          if (!part) return null;
          // The mirror image is a part of its own: the part flipped across its own YZ plane (as the 3D view shows it).
          let shape = def.mirrored ? part.shape.clone().mirror("YZ", [0, 0, 0]) : part.shape;
          if (def.mirrored) made.push(shape);
          // A copy cut by the assembly's own features: cut where it sits, in the part's own coordinates.
          if (def.cuts?.length && !part.surface) {
            const r = this.cutCopy(part, def.cuts);
            for (const [id, text] of Object.entries(r.errors)) notes.add(`${r.names[id] ?? "An assembly feature"}: ${text}`);
            shape = def.mirrored ? r.shape.mirror("YZ", [0, 0, 0]) : r.shape;
            made.push(shape);
          }
          const styles = def.cuts?.length ? undefined : faceStyles(part, shape);
          if (styles) styled.push(styles);
          return { shape, colour: colours[def.partId] ?? colours[def.partId.split("@")[0]] ?? DEFAULT_PART_COLOUR, ...(styles ? { faces: styles.map((f) => ({ face: f.face.wrapped, colour: f.colour })) } : {}) };
        });
        return { step: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, partCount: stepPartCount(written), ...(notes.size ? { cutNotes: [...notes] } : {}) };
      } finally {
        styled.forEach(freeFaces);
        made.forEach((m) => m.delete());
      }
    }
    return this.withChosen(partIds, instances, (chosen) => {
      const parts = chosen.map((p) => {
        const styles = faceStyles(this.basePartOf(p.id), p.shape);
        if (styles) styled.push(styles);
        return { shape: p.shape, name: p.name, colour: colours[p.id] ?? DEFAULT_PART_COLOUR, ...(styles ? { faces: styles.map((f) => ({ face: f.face.wrapped, colour: f.colour })) } : {}) };
      });
      let bytes: Uint8Array;
      try {
        bytes = writeStep(parts);
      } finally {
        styled.forEach(freeFaces);
      }
      return { step: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, partCount: chosen.length, ...this.notesOf(instances) };
    });
  }

  /**
   * A STEP structure with every copy the assembly's features didn't actually
   * cut pointed back at its shared plain definition (so untouched copies stay
   * one part, and aren't called "modified").
   */
  private withPlainUncut(tree: StepTree, notes: Set<string>): StepTree {
    const gone = new Map<string, string>();
    const parts = { ...tree.parts };
    for (const [k, def] of Object.entries(tree.parts)) {
      if (!def.cuts?.length) continue;
      const part = this.parts.find((p) => p.id === def.partId) ?? this.parts.find((p) => p.id === def.partId.split("@")[0]);
      if (!part) continue;
      const r = this.cutCopy(part, def.cuts);
      for (const [id, text] of Object.entries(r.errors)) notes.add(`${r.names[id] ?? "An assembly feature"}: ${text}`);
      r.shape.delete();
      if (r.cut || part.surface) continue;
      const plain = def.plain ?? `${k}~plain`;
      parts[plain] ??= { partId: def.partId, name: def.plainName ?? def.name, ...(def.mirrored ? { mirrored: true } : {}) };
      delete parts[k];
      gone.set(k, plain);
    }
    if (!gone.size) return tree;
    const assemblies = Object.fromEntries(
      Object.entries(tree.assemblies).map(([k, a]) => [k, { ...a, components: a.components.map((c) => (c.part && gone.has(c.part) ? { ...c, part: gone.get(c.part)! } : c)) }]),
    );
    return { ...tree, parts, assemblies };
  }

  /**
   * The volume (mm³) of the solid a feature added or cut, as last built — for
   * checking a cut actually reached the part. Null when it made none.
   */
  featureToolVolume(featureId: string): number | null {
    for (const b of this.builds.values()) {
      const t = b.tools.get(featureId);
      if (!t) continue;
      try {
        return measureVolume(t.shape);
      } catch {
        return null;
      }
    }
    return null;
  }

  get partCount(): number {
    return this.parts.length;
  }

  dispose(): void {
    this.disposeParts();
    this.dropChains();
    this.threadedHoles.forEach((s) => s.delete());
    this.threadedHoles.clear();
    this.threadedResults.forEach((r) => (r.shapes.forEach(([, x]) => x.delete()), r.tool.delete()));
    this.threadedResults.clear();
    this.simplified.forEach((r) => r.shapes.forEach(([, x]) => x.delete()));
    this.simplified.clear();
    this.cutCopies.forEach((c) => c.shape.delete());
    this.cutCopies.clear();
  }

  private meshPart(p: BuiltPart): PartMesh {
    const mesh = this.meshPartShape(p);
    const flat = this.flatOf(p);
    // The exact volume, for weights in parts lists (quick next to making the mesh).
    let volume: number | null = null;
    const kept = this.lastVolume?.shape === p.shape ? this.lastVolume.volume : undefined;
    this.lastVolume = null;
    if (kept !== undefined) volume = kept;
    else if (!p.surface) {
      try {
        volume = measureVolume(p.shape);
      } catch {
        volume = null;
      }
    }
    const makers = p.faceMakers;
    const faceMakers = makers ? mesh.faceGroups.map((g) => makers.makerOf(g.faceId) ?? "") : [];
    return { ...mesh, ...(faceMakers.some((m) => m) ? { faceMakers } : {}), ...(flat ? { flat } : {}), ...(p.surface ? { surface: true } : {}), ...(p.members?.length ? { members: membersNow(p) } : {}), ...(p.frame ? { frame: p.frame } : {}), ...(volume !== null && Number.isFinite(volume) && volume > 0 ? { volume } : {}) };
  }

  /** A sheet metal part's flat pattern (null for other parts, or if it can't be unfolded). */
  private flatOf(p: BuiltPart): FlatPatternData | null {
    if (!p.sheet) return null;
    try {
      const folded = foldSheet(p.sheet);
      const flat = flatPattern(folded);
      const s = p.sheet;
      const cuts = outsideOnly(
        (p.sheetCuts ?? []).flatMap((c) => {
          if (c.bend) {
            const bend = folded.bends.find((b) => b.flangeId === c.bend);
            if (!bend) return [];
            return bendCutToFlat(bend, c.lines);
          }
          const wall = folded.walls.find((w) => w.id === c.wall);
          return wall ? c.lines.map(([a, b]): [[number, number], [number, number]] => [flatPoint(wall.flat, a), flatPoint(wall.flat, b)]) : [];
        }),
      );
      const out: FlatPatternData = { ...flat, cuts, thickness: s.thickness, radius: s.radius, k: s.k, notShown: p.featureIds.filter((id) => !p.sheetFeatures?.includes(id)) };
      // With tabs, corner reliefs or cuts the outline isn't a simple walk round the walls: take it from the part laid out flat.
      if (s.tabs?.length || s.corners?.length || folded.cornerReliefs?.length || p.sheetCuts?.length) {
        const unfolded = this.laidFlat(p, folded);
        if (unfolded) {
          try {
            out.boundary = flatBoundary(unfolded, folded.walls[0].frame);
          } finally {
            unfolded.delete();
          }
        }
      }
      return out;
    } catch {
      return null;
    }
  }

  private meshPartShape(p: BuiltPart): PartMesh {
    // An imported part nothing has changed since: reuse its mesh (copied, as the arrays are handed over to the app).
    const key = p.meshKey && p.featureIds.length === 1 ? p.meshKey : null;
    const cached = key ? importedMeshes.get(key) : undefined;
    if (cached) {
      return {
        ...cached,
        id: p.id,
        name: p.name,
        featureIds: [...p.featureIds],
        ...(p.joined?.length ? { joined: p.joined.map((j) => ({ ...j, names: [...j.names] })) } : {}),
        vertices: cached.vertices.slice(),
        normals: cached.normals.slice(),
        triangles: cached.triangles.slice(),
        lines: cached.lines.slice(),
      };
    }
    const mesh = this.cachedPartMesh(p);
    if (key) {
      importedMeshes.set(key, { ...mesh, vertices: mesh.vertices.slice(), normals: mesh.normals.slice(), triangles: mesh.triangles.slice(), lines: mesh.lines.slice() });
      while (importedMeshes.size > IMPORTED_MESH_CACHE) importedMeshes.delete(importedMeshes.keys().next().value as string);
    }
    return mesh;
  }

  /**
   * Display meshes kept between rebuilds by the exact shape (see meshCache.ts): a part that comes out the same as last
   * time isn't meshed again. `meshCacheOn` false (or anything going wrong in it) makes every mesh afresh.
   */
  meshCacheOn = true;
  private meshes = sharedMeshes;
  /** The volume kept with the mesh just given back (meshPart takes it, for that shape only). */
  private lastVolume: { shape: Shape3D; volume: number | null } | null = null;
  /** How many part meshes were given back from the cache, and made (for tests and timings). */
  get meshCacheStats(): { hits: number; misses: number; size: number } {
    return { hits: this.meshes.hits, misses: this.meshes.misses, size: this.meshes.size };
  }

  /**
   * Parts whose mesh came from the cache: their shapes haven't been meshed for the view. OpenCascade's later work on a
   * shape (cuts in the clash check, sections…) can depend on whether it holds its view mesh (its boxes are worked out
   * from it), and every part always used to hold it after a rebuild — so they're meshed for the view, exactly as a
   * rebuild would have, before any other request works on them (`ensureShown`).
   */
  private unshown = new WeakSet<Shape3D>();

  /** Mesh for the view the parts whose mesh came from the cache (see `unshown`), before working on them. */
  private ensureShown(only?: BuiltPart[]): void {
    const all = only ?? [...this.parts, ...[...this.contextBuilds.values()].flatMap((b) => b.parts)];
    for (const p of all) {
      if (!this.unshown.has(p.shape)) continue;
      this.unshown.delete(p.shape);
      try {
        p.shape.mesh(MESH_TOLERANCES.display);
      } catch {
        // (As meshing it for the view would have failed then too.)
      }
    }
  }

  private cachedPartMesh(p: BuiltPart): PartMesh {
    this.lastVolume = null;
    if (!this.meshCacheOn) return this.makePartMesh(p);
    let key: string;
    try {
      key = keyOf(p.shape) + (p.surface ? ":s" : "");
      const hit = this.meshes.take(key, p.shape);
      if (hit) {
        const { volume, ...geometry } = hit;
        const mesh: PartMesh = {
          id: p.id,
          name: p.name,
          featureIds: [...p.featureIds],
          ...(p.joined?.length ? { joined: p.joined.map((j) => ({ ...j, names: [...j.names] })) } : {}),
          ...(geometry as Pick<PartMesh, "vertices" | "normals" | "triangles" | "faceGroups" | "lines" | "edgeGroups" | "faceRefs" | "edgeRefs">),
        };
        if (this.keepDisplayMeshes) displayMeshes.set(p.shape, { vertices: mesh.vertices.slice(), triangles: mesh.triangles.slice(), faceGroups: mesh.faceGroups });
        if (volume !== undefined) this.lastVolume = { shape: p.shape, volume };
        // Not meshed here: it is before anything else works on it (see ensureShown).
        this.unshown.add(p.shape);
        return mesh;
      }
    } catch {
      // Something unexpected: no cache from now on (meshes are made as they always were).
      this.meshCacheOn = false;
      this.meshes.clear();
      return this.makePartMesh(p);
    }
    const mesh = this.makePartMesh(p);
    try {
      let volume: number | null = null;
      if (!p.surface) {
        try {
          volume = measureVolume(p.shape);
        } catch {
          volume = null;
        }
      }
      this.meshes.put(key, p.shape, mesh, volume);
      this.lastVolume = { shape: p.shape, volume };
    } catch {
      this.meshCacheOn = false;
      this.meshes.clear();
    }
    return mesh;
  }

  private makePartMesh(p: BuiltPart): PartMesh {
    const faces = p.shape.mesh(MESH_TOLERANCES.display);
    const edges = withoutSeams(p.shape, p.shape.meshEdges(MESH_TOLERANCES.display));
    // Describe each face and edge so picks can be found again after the next rebuild.
    const bounds = boundsOf(p.shape);
    const faceById = new Map<number, Face[]>();
    for (const f of facesOf(p.shape)) faceById.set(f.hashCode, [...(faceById.get(f.hashCode) ?? []), f]);
    const edgeById = new Map<number, Edge[]>();
    for (const e of edgesOf(p.shape)) edgeById.set(e.hashCode, [...(edgeById.get(e.hashCode) ?? []), e]);
    const unknownFace: FaceRef = { kind: "face", surface: "UNKNOWN", center: [0, 0, 0], normal: [0, 0, 0] };
    const unknownEdge: EdgeRef = { kind: "edge", curve: "UNKNOWN", a: [0, 0, 0], b: [0, 0, 0], mid: [0, 0, 0] };
    // Kept for the 3D-print check (the view's own mesh, so its marks lie on the faces shown, without meshing again).
    if (this.keepDisplayMeshes) displayMeshes.set(p.shape, { vertices: Float32Array.from(faces.vertices), triangles: Uint32Array.from(faces.triangles), faceGroups: faces.faceGroups });
    const faceRefs = faces.faceGroups.map((g) => {
      const f = faceById.get(g.faceId)?.shift();
      if (!f) return unknownFace;
      const ref = faceRefOf(f, bounds);
      f.delete();
      return ref;
    });
    const edgeRefs = edges.edgeGroups.map((g) => {
      const e = edgeById.get(g.edgeId)?.shift();
      if (!e) return unknownEdge;
      const ref = edgeRefOf(e, bounds);
      e.delete();
      return ref;
    });
    for (const list of [...faceById.values(), ...edgeById.values()]) list.forEach((x) => x.delete());
    return {
      id: p.id,
      name: p.name,
      featureIds: [...p.featureIds],
      ...(p.joined?.length ? { joined: p.joined.map((j) => ({ ...j, names: [...j.names] })) } : {}),
      vertices: Float32Array.from(faces.vertices),
      normals: Float32Array.from(faces.normals),
      triangles: Uint32Array.from(faces.triangles),
      faceGroups: faces.faceGroups,
      lines: Float32Array.from(edges.lines),
      edgeGroups: edges.edgeGroups,
      faceRefs,
      edgeRefs,
    };
  }

  // -------------------------------------------------------------------------
  // Curve features (Onshape's Helix, Projected, Bridging, Composite, Fit spline and Intersection curves): wires
  // made at their place in the list, drawn as lines, followed by sweeps and curve patterns (see model/curves.ts).

  /** Curve features built so far this build. */
  private curves = new Map<string, BuiltCurve>();
  /** Their lines to draw (see RebuildResult.curves). */
  private curveLines: Record<string, number[][]> = {};

  private disposeCurves(curves: Map<string, BuiltCurve> | undefined): void {
    for (const c of curves?.values() ?? []) {
      for (const w of c.wires) {
        try {
          w.delete();
        } catch {
          // already freed
        }
      }
    }
    curves?.clear();
  }

  /** A clicked point on a curve feature: an end, its middle, or (a Curve point plane) somewhere along it with its direction. */
  private curveGeom(g: GeomPick, as: "point" | "line" | "curve", position: number): { p: Vec3; dir?: Vec3 } {
    const c = this.curves.get(g.curve!);
    if (!c?.wires.length) throw new Error("The curve it uses is gone, suppressed, failed or comes later in the list. Click something else.");
    const w = c.wires[0];
    // Along it by length (as the app measures a click along the drawn line), from its start.
    const along = (share: number) => {
      const at = paramAtLength(w, Math.min(1, Math.max(0, share)));
      return { p: takeVec(w.pointAt(at)), dir: unitVec(takeVec(w.tangentAt(at))) };
    };
    if (as === "curve") return along(position);
    if (g.end === "a" || g.end === "b") {
      const end = curveEndNear(c.wires, g.p);
      return { p: end.p, dir: end.dir };
    }
    return along(0.5);
  }

  /** What buildSolid asks the engine for a sweep: its path (a curve feature or part edges) and a locked direction. */
  private pathLookup(features: Feature[], sketches: SketchMap): PathLookup {
    return Object.assign((f: Feature) => this.sweepSpine(f, features, sketches), {
      direction: (g: GeomPick) => this.findGeom(g, "line", sketches, features).dir,
    });
  }

  /**
   * A sweep's or curve pattern's path when it's a curve feature or picked part edges: one wire (the caller frees it),
   * an open one starting at the end nearest the profile. Null for a sketch path. Throws a plain message when it can't be made.
   */
  private sweepSpine(feature: Feature, all: Feature[], sketches?: SketchMap): { wire: Wire; frenet: boolean } | null {
    if (feature.type !== "sweep" && feature.type !== "curvePattern") return null;
    let wire: Wire | null = null;
    let frenet = false;
    if (feature.pathEdges?.length) {
      const edges = this.pickedEdgesOf(feature.pathEdges);
      const wires = chainEdges(edges);
      if (wires.length !== 1) {
        wires.forEach((w) => w.delete());
        throw new Error(`The picked edges make ${wires.length} separate runs. Pick edges that join end to end into one path.`);
      }
      wire = wires[0];
    } else {
      const target = all.find((f) => f.id === feature.pathRef);
      if (target?.type !== "curve") return null;
      // By id: a thin sweep, or one using other sketches' areas, asks with a copy of the feature.
      if (all.indexOf(target) > all.findIndex((f) => f.id === feature.id)) throw new Error(`${target.name} comes after this in the list. Move it above, or pick another path.`);
      const c = this.curves.get(target.id);
      if (!c?.wires.length) throw new Error(target.suppressed ? `${target.name} is suppressed, so it can't be the path.` : `${target.name} couldn't be made, so it can't be the path.`);
      if (c.wires.length > 1) throw new Error(`${target.name} is in ${c.wires.length} separate pieces. A path must be one run: join them with a Composite curve or a Bridging curve.`);
      wire = c.wires[0].clone() as Wire;
      frenet = !!c.frenet;
    }
    if (feature.type === "sweep" && feature.sketchRef && !wire.isClosed) {
      // Start from the end nearest the profile.
      // (The profile sketch as built: moved with its face or plane.)
      const sk = sketches?.get(feature.sketchRef) ?? all.find((f) => f.id === feature.sketchRef);
      const near = sk?.sketch?.plane ? profileNear(sk.sketch.plane, sk.sketch.data) : undefined;
      if (near) {
        const a = takeVec(wire.startPoint);
        const b = takeVec(wire.endPoint);
        if (dist3(b, near) < dist3(a, near) - 1e-9) {
          const r = reversedWire(wire);
          wire.delete();
          wire = r;
        }
      }
    }
    return { wire, frenet };
  }

  /** A Boundary surface's skin (throws a plain message when it can't be made); a note says which faces its smooth sides meet. */
  private boundaryShape(feature: Feature, sketches: SketchMap, all: Feature[]): Shape3D {
    const def = feature.boundary ?? { u: [], v: [] };
    const list = [...def.u, ...def.v];
    const inputs: BoundaryInput[] = [];
    const faces: Face[] = [];
    const usedFaces: string[] = [];
    try {
      for (const c of list) {
        if (c.edge) {
          const part = this.parts.find((p) => p.id === c.edge!.partId);
          if (!part) throw new Error("A part one of its edges was on no longer exists. Edit this and pick the edge again.");
          const [edge] = findPickedEdges(part.shape, [c.edge]);
          let face: Face | null = null;
          if (c.match) {
            // The faces beside the edge (a solid's edge has two): the one asked for.
            const beside: Face[] = [];
            for (const f of facesOf(part.shape)) {
              const mine = edgesOf(f);
              const has = mine.some((e) => e.isSame(edge));
              mine.forEach((e) => e.delete());
              if (has && beside.length < 2) beside.push(f);
              else f.delete();
            }
            face = (c.otherFace ? beside[1] : beside[0]) ?? beside[0] ?? null;
            beside.forEach((f) => (f === face ? faces.push(f) : f.delete()));
            if (face) {
              const mid = takeVec(edge.pointAt(0.5));
              const facing = (f: Face) => {
                try {
                  return facingWords(takeVec(f.normalAt(mid)), f.geomType);
                } catch {
                  return "beside it";
                }
              };
              const which = `${c.match === "curvature" ? "Smooth and bending with" : "Smooth with"} the face ${facing(face)} beside ${(def.u.includes(c) ? "U" : "V")} curve ${(def.u.includes(c) ? def.u.indexOf(c) : def.v.indexOf(c)) + 1}`;
              usedFaces.push(beside.length > 1 ? `${which} (tick “Use the other face” for the other one).` : `${which}.`);
            }
          }
          inputs.push({ wire: assembleWire([edge]), face, ...(c.match ? { match: c.match } : {}) });
          edge.delete();
        } else if (c.curve) {
          const target = all.find((f) => f.id === c.curve);
          if (!target || all.indexOf(target) > all.indexOf(feature)) throw new Error("One of its curves is gone or comes later in the list. Pick another.");
          const built = this.curves.get(target.id);
          if (!built?.wires.length) throw new Error(`${target.name} couldn't be made (or is suppressed), so it can't be a boundary.`);
          if (built.wires.length > 1) throw new Error(`${target.name} is in ${built.wires.length} separate pieces. Join them with a Composite curve first.`);
          inputs.push({ wire: built.wires[0].clone() as Wire });
        } else if (c.sketch) {
          const sk = sketches.get(c.sketch);
          const f = all.find((x) => x.id === c.sketch);
          if (!sk?.sketch?.plane) throw new Error(f ? `${f.name} can't be used (it's suppressed, comes later in the list, or has no plane).` : "One of its sketches has been deleted. Edit the boundary surface.");
          inputs.push({ wire: pathWire(sk.sketch.plane, sk.sketch.data) });
        }
      }
      if (inputs.length < list.length) throw new Error("One of its boundary curves couldn't be found.");
      const made = boundarySurface(inputs, def.u.length, def.v.length);
      if (usedFaces.length) this.notes[feature.id] = usedFaces.join(" ");
      return made;
    } finally {
      inputs.forEach((i) => i.wire.delete());
      faces.forEach((f) => f.delete());
    }
  }

  /**
   * Face blend: a rolling ball of `radius` between side 1 (`picks`) and side 2's faces. Untrimmed: a new surface part.
   * Trimmed (the usual): faces of one solid that meet along edges are rounded there (a fillet: the same rolling ball);
   * surface parts are cut back where the blend touches them and joined to it as one surface part; a solid's faces
   * otherwise stay as they are (a note says so) and the blend is a new surface.
   */
  private applyFaceBlend(feature: Feature, radius: number, surfaceNumber: number): { error?: string; newSurface?: boolean } {
    const blend = feature.blend ?? { side2: [] };
    const side1 = (feature.picks ?? []).filter((p) => p.ref.kind === "face");
    const side2 = blend.side2.filter((p) => p.ref.kind === "face");
    if (!side1.length) return { error: "Click the faces for side 1 of the blend." };
    if (!side2.length) return { error: "Click the faces for side 2 of the blend (choose Side 2 in the dialog first)." };
    let facesA: Face[] = [];
    let facesB: Face[] = [];
    const free = () => {
      facesA.forEach((f) => f.delete());
      facesB.forEach((f) => f.delete());
    };
    try {
      facesA = this.pickedFacesOf(side1);
      facesB = this.pickedFacesOf(side2);
    } catch (e) {
      free();
      return { error: describeError(e, "Couldn't find the picked faces.") };
    }
    const partOfA = side1.map((p) => p.partId);
    const partOfB = side2.map((p) => p.partId);
    const owners = [...new Set([...partOfA, ...partOfB])].map((id) => this.parts.find((p) => p.id === id)!);
    try {
      // Faces of one solid that meet along edges: round those edges (a fillet is exactly this rolling ball).
      if (!blend.noTrim && owners.length === 1 && !owners[0].surface) {
        const part = owners[0];
        const shared: Edge[] = [];
        for (const fa of facesA) {
          const ea = edgesOf(fa);
          for (const fb of facesB) {
            const eb = edgesOf(fb);
            for (const e of ea) if (eb.some((x) => x.isSame(e)) && !shared.some((x) => x.isSame(e))) shared.push(e.clone() as Edge);
            eb.forEach((x) => x.delete());
          }
          ea.forEach((x) => x.delete());
        }
        if (shared.length) {
          // Faces of either side that meet none of the other side's: nothing to round there.
          const touches = (f: Face) => {
            const mine = edgesOf(f);
            const any = mine.some((e) => shared.some((x) => x.isSame(e)));
            mine.forEach((e) => e.delete());
            return any;
          };
          const unused = [...facesA, ...facesB].filter((f) => !touches(f)).length;
          if (blend.flip1 || blend.flip2) {
            shared.forEach((e) => e.delete());
            return { error: "These faces meet along an edge of the part, so the blend rounds that edge from inside the corner; flipping a side doesn't apply. Untick Flip, or untick Trim to make the blend as a surface of its own." };
          }
          let rounded: Shape3D;
          try {
            rounded = part.shape.fillet((e: Edge) => (shared.some((c) => c.isSame(e)) ? radius : null)) as Shape3D;
          } catch {
            return { error: "Couldn't round where those faces meet with that radius. Try a smaller radius." };
          } finally {
            shared.forEach((e) => e.delete());
          }
          if (!isValidSolid(rounded)) {
            rounded.delete();
            return { error: "Couldn't round where those faces meet with that radius. Try a smaller radius." };
          }
          part.shape.delete();
          part.shape = rounded;
          part.featureIds.push(feature.id);
          this.notes[feature.id] = "Rounded where the two sides meet, from inside the corner — the same as a fillet of this radius.";
          if (unused)
            this.warnings[feature.id] = `${unused} of the picked faces ${unused === 1 ? "doesn't" : "don't"} meet the other side along an edge, so ${unused === 1 ? "it was" : "they were"} left out. On one solid the blend rounds where the two sides meet; untick Trim to blend faces that don't meet.`;
          return {};
        }
      }
      let made: ReturnType<typeof faceBlend>;
      try {
        made = faceBlend(facesA, facesB, radius, !!blend.flip1, !!blend.flip2);
      } catch (e) {
        return { error: describeError(e, "Couldn't make the blend.") };
      }
      const blends = made.pieces.map((p) => p.shape);
      const surfaces = owners.filter((p) => p.surface);
      const way = (side: number, n: 1 | 2) => (side > 0 ? `in front of side ${n}'s faces (the way they face)` : `behind side ${n}'s faces`);
      const sideNote = `The ball rolls ${way(made.sides[0], 1)} and ${way(made.sides[1], 2)}. Tick Flip on a side to roll it on the other side of those faces.`;
      this.notes[feature.id] = sideNote;
      if (blend.noTrim || !surfaces.length) {
        const skin = blends.length === 1 ? blends[0] : sewnLoosely(blends);
        if (blends.length > 1) blends.forEach((b) => b.delete());
        if (!blend.noTrim && owners.some((p) => !p.surface)) this.warnings[feature.id] = "Solid parts' faces are left as they are: the blend is a surface of its own. (Faces of one solid that meet along an edge are rounded instead.)";
        this.tools.set(feature.id, { shape: skin.clone(), operation: "new", partId: feature.id });
        this.parts.push({ id: feature.id, name: `Surface ${surfaceNumber}`, featureIds: [feature.id], shape: skin, surface: true });
        return { newSurface: true };
      }
      // Trim each surface back where the blend touches it, then join everything into one surface — checked: sound, one
      // piece, and each surface keeping a sensible share of itself. Otherwise the blend is made on its own, with a note.
      const joined = trimAndJoin(made.pieces, surfaces, partOfA, partOfB, radius);
      if (typeof joined === "string") {
        const skin = blends.length === 1 ? blends[0] : sewnLoosely(blends);
        if (blends.length > 1) blends.forEach((b) => b.delete());
        this.warnings[feature.id] = `The surfaces couldn't be trimmed cleanly (${joined}), so the blend is a surface of its own and they're left as they were. Untick Trim to make it so on purpose.`;
        this.tools.set(feature.id, { shape: skin.clone(), operation: "new", partId: feature.id });
        this.parts.push({ id: feature.id, name: `Surface ${surfaceNumber}`, featureIds: [feature.id], shape: skin, surface: true });
        return { newSurface: true };
      }
      blends.forEach((b) => b.delete());
      for (const p of surfaces) {
        this.parts.splice(this.parts.indexOf(p), 1);
        p.shape.delete();
      }
      if (owners.some((p) => !p.surface)) this.warnings[feature.id] = "Solid parts' faces are left as they are; only the surfaces were trimmed and joined to the blend.";
      this.tools.set(feature.id, { shape: joined.clone(), operation: "new", partId: feature.id });
      this.parts.push({ id: feature.id, name: `Surface ${surfaceNumber}`, featureIds: [...new Set([...surfaces.flatMap((p) => p.featureIds), feature.id])], shape: joined, surface: true });
      return { newSurface: true };
    } finally {
      free();
    }
  }

  /** Picked part edges found on their parts as they are now (the caller frees them). */
  private pickedEdgesOf(picks: TopoPick[]): Edge[] {
    const out: Edge[] = [];
    const byPart = new Map<string, TopoPick[]>();
    for (const p of picks) byPart.set(p.partId, [...(byPart.get(p.partId) ?? []), p]);
    try {
      for (const [partId, list] of byPart) {
        const part = this.parts.find((x) => x.id === partId);
        if (!part) throw new Error("A part it uses no longer exists (or comes later in the list). Edit it and pick again.");
        out.push(...findPickedEdges(part.shape, list));
      }
    } catch (e) {
      out.forEach((x) => x.delete());
      throw e;
    }
    return out;
  }

  /** Picked part faces found on their parts as they are now (the caller frees them). */
  private pickedFacesOf(picks: TopoPick[]): Face[] {
    const out: Face[] = [];
    try {
      for (const p of picks) {
        if (p.ref.kind !== "face") continue;
        const part = this.parts.find((x) => x.id === p.partId);
        if (!part) throw new Error("A part it uses no longer exists (or comes later in the list). Edit it and pick again.");
        out.push(findPickedFace(part.shape, p));
      }
    } catch (e) {
      out.forEach((x) => x.delete());
      throw e;
    }
    return out;
  }

  /** Build a curve feature (an error message, or null), keeping its wires for the features after it. */
  private buildCurve(feature: Feature, sketches: SketchMap, all: Feature[]): string | null {
    const def = feature.curve;
    if (!def) return "Choose what kind of curve this is.";
    const { values, errors } = resolveParams(feature);
    const bad = FEATURE_DEFS.curve.params.find((p) => errors[p.key]);
    if (bad) return `${bad.label}: ${errors[bad.key]}`;
    let made: { wires: Wire[]; frenet?: boolean };
    try {
      made = this.makeCurve(feature, def, values, sketches, all);
    } catch (e) {
      return describeError(e, `Couldn't make this ${curveKindInfo(def.kind).label.toLowerCase()}.`);
    }
    if (!made.wires.length) return "There's no curve: nothing meets there. Check what's picked.";
    this.curves.set(feature.id, made);
    this.curveLines[feature.id] = made.wires.map((w) => wirePolyline(w).map((x) => Math.round(x * 1e4) / 1e4));
    return null;
  }

  private makeCurve(feature: Feature, def: NonNullable<Feature["curve"]>, v: Record<string, number>, sketches: SketchMap, all: Feature[]): { wires: Wire[]; frenet?: boolean } {
    const point = (g: GeomPick) => this.findGeom(g, "point", sketches, all);
    switch (def.kind) {
      case "helix": {
        let origin: Vec3;
        let axis: Vec3;
        let x: Vec3;
        let r0: number;
        let rTop: number | undefined;
        let faceHeight: number | undefined;
        if (def.around === "face") {
          const pick = def.on;
          if (!pick) throw new Error("Click a round face (or a round edge) for the helix to wind round.");
          const part = this.parts.find((p) => p.id === pick.partId);
          if (!part) throw new Error("The part it winds round no longer exists. Click a round face.");
          const round = pick.ref.kind === "face" ? roundOfFace(findPickedFace(part.shape, pick)) : roundOfEdge(findPickedEdges(part.shape, [pick])[0]);
          if (!round) throw new Error("That isn't round. Click the side of a rod, hole or cone, or a round edge.");
          axis = round.axis;
          origin = round.origin;
          r0 = round.r0;
          if (round.height !== undefined) {
            faceHeight = round.height;
            rTop = round.r1;
          }
          if (def.flip) {
            if (faceHeight !== undefined) origin = add3(origin, scale3(axis, faceHeight));
            axis = scale3(axis, -1);
            if (rTop !== undefined) [r0, rTop] = [rTop, r0];
          }
          x = squareTo(axis);
        } else {
          const line = this.findGeom(def.axis ?? { p: [0, 0, 0], axis: "z" }, "line", sketches, all);
          if (!line.dir) throw new Error("Pick a line for the axis: an edge, a sketch line, a round face or edge, or X, Y or Z.");
          axis = unitVec(line.dir);
          if (def.flip) axis = scale3(axis, -1);
          if (def.start) {
            const q = point(def.start).p;
            const d = dot3(sub3(q, line.p), axis);
            origin = add3(line.p, scale3(axis, d));
            const radial = sub3(q, origin);
            r0 = Math.hypot(...radial);
            if (!(r0 > 1e-6)) throw new Error("The start point is on the axis. Pick a point away from it (it sets the radius).");
            x = scale3(radial, 1 / r0);
          } else {
            origin = line.p;
            r0 = v.diameter / 2;
            x = squareTo(axis);
          }
        }
        const sizes = helixSizes(def.helixBy, v, def.helixBy === "turnsPitch" ? undefined : faceHeight);
        if (typeof sizes === "string") throw new Error(sizes);
        const a = ((v.startAngle ?? 0) * Math.PI) / 180;
        x = add3(scale3(x, Math.cos(a)), scale3(cross3(axis, x), Math.sin(a)));
        const r1 = rTop !== undefined && faceHeight ? r0 + ((rTop - r0) * sizes.height) / faceHeight : r0 + sizes.height * Math.tan(((v.taper ?? 0) * Math.PI) / 180);
        return { wires: [helixWire({ origin, axis, x, r0, r1, height: sizes.height, turns: sizes.turns, clockwise: def.clockwise })], frenet: true };
      }
      case "fitSpline": {
        const pts = (def.points ?? []).map((g) => point(g).p);
        const problem = fitSplineProblem(pts, !!def.closed);
        if (problem) throw new Error(problem);
        const edge = interpolatedEdge(pts, !!def.closed);
        return { wires: chainEdges([edge]) };
      }
      case "bridge": {
        if (!def.from || !def.to) throw new Error("Click the two points (or edge ends) to join.");
        const a = this.bridgeEnd(def.from, def.matchFrom ?? "tangent", !!def.flipFrom, "from", sketches, all);
        const b = this.bridgeEnd(def.to, def.matchTo ?? "tangent", !!def.flipTo, "to", sketches, all);
        const pts = bridgePoints(a, b, v.bulge ?? 1);
        if (typeof pts === "string") throw new Error(pts);
        return { wires: chainEdges([bezierEdge(pts)]) };
      }
      case "composite": {
        const edges: Edge[] = feature.picks?.length ? this.pickedEdgesOf(feature.picks.filter((p) => p.ref.kind === "edge")) : [];
        for (const id of def.curves ?? []) {
          const c = this.curves.get(id);
          const name = all.find((f) => f.id === id)?.name ?? "A curve it joins";
          if (!c) {
            edges.forEach((e) => e.delete());
            throw new Error(`${name} is gone, suppressed, failed or comes later in the list. Take it out, or fix it.`);
          }
          for (const w of c.wires) edges.push(...edgesOf(w));
        }
        if (!edges.length) throw new Error("Click the edges and curves to join.");
        const wires = chainEdges(edges);
        if (wires.length > 1) {
          wires.forEach((w) => w.delete());
          throw new Error(`They don't join end to end: they make ${wires.length} separate runs. Pick edges and curves that meet at their ends.`);
        }
        return { wires };
      }
      case "intersection": {
        const faces = this.pickedFacesOf(feature.picks ?? []);
        try {
          if (def.plane) {
            if (!faces.length) throw new Error("Click the faces for the plane to cut.");
            const frame = planeFrame(def.plane);
            const all3 = compoundOf(faces);
            const [lo, hi] = boundsOf(all3);
            const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
            const sheet = planeSheet(frame.origin as Vec3, frame.u as Vec3, frame.v as Vec3, mid, Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10);
            try {
              return { wires: chainEdges(sectionEdges(all3, sheet)) };
            } finally {
              sheet.delete();
              all3.delete();
            }
          }
          if (faces.length < 2) throw new Error("Click two faces (or faces and a plane) to find where they meet.");
          const rest = compoundOf(faces.slice(1));
          try {
            return { wires: chainEdges(sectionEdges(faces[0], rest)) };
          } finally {
            rest.delete();
          }
        } finally {
          faces.forEach((f) => f.delete());
        }
      }
      case "offset": {
        const picks = feature.picks ?? [];
        const edgePicks = picks.filter((p) => p.ref.kind === "edge");
        const facePick = picks.find((p) => p.ref.kind === "face");
        if (!facePick && !edgePicks.length) throw new Error("Click a face (for its whole outline), or edges and the face to move them across.");
        const edges = edgePicks.length ? this.pickedEdgesOf(edgePicks) : [];
        let face: Face | null = null;
        try {
          if (facePick) face = this.pickedFacesOf([facePick])[0];
          else {
            // The face all the picked edges lie on (else the first face beside the first edge, with a note).
            const part = this.parts.find((x) => x.id === edgePicks[0].partId)!;
            let holdsAll: Face | null = null;
            let firstBeside: Face | null = null;
            let holders = 0;
            for (const f of facesOf(part.shape)) {
              const mine = edgesOf(f);
              const hasFirst = mine.some((e) => e.isSame(edges[0]));
              const hasAll = edgePicks.every((p) => p.partId === part.id) && edges.every((x) => mine.some((e) => e.isSame(x)));
              mine.forEach((e) => e.delete());
              if (hasAll) holders++;
              if (hasAll && !holdsAll) holdsAll = f;
              else if (hasFirst && !firstBeside) firstBeside = f;
              else f.delete();
            }
            face = holdsAll ?? firstBeside;
            if (holdsAll && firstBeside) firstBeside.delete();
            if (!face) throw new Error("Couldn't find a face beside those edges. Click the face to move them across.");
            if (!holdsAll) this.notes[feature.id] = "The edges aren't all on one face, so they're moved across the first face beside the first edge. Click a face to choose which.";
            else if (holders > 1) this.notes[feature.id] = "The edges lie on two faces; they're moved across the first. Click a face to choose which.";
          }
          return { wires: offsetOnFace(face, edges.map((e) => e.clone() as Edge), v.distance, !!def.flip) };
        } finally {
          face?.delete();
          edges.forEach((e) => e.delete());
        }
      }
      case "isocline": {
        const faces = this.pickedFacesOf((feature.picks ?? []).filter((p) => p.ref.kind === "face"));
        try {
          if (!faces.length) throw new Error("Click the faces to find the slope on.");
          const line = this.findGeom(def.axis ?? { p: [0, 0, 0], axis: "z" }, "line", sketches, all);
          if (!line.dir) throw new Error("Pick a direction: a line, a flat face or a plane, or X, Y or Z.");
          const angle = v.angle ?? 0;
          if (!(angle >= 0 && angle <= 90)) throw new Error("The slope angle must be from 0° to 90°.");
          const sine = Math.sin((angle * Math.PI) / 180) * (def.flip ? -1 : 1);
          return { wires: faces.flatMap((f) => isoclineWires(f, unitVec(line.dir!), sine)) };
        } finally {
          faces.forEach((f) => f.delete());
        }
      }
      case "trim": {
        const [id, boundId] = def.curves ?? [];
        const name = (x: string) => all.find((f) => f.id === x)?.name ?? "The curve";
        if (!id) throw new Error("Click the curve to trim.");
        const c = this.curves.get(id);
        if (!c?.wires.length) throw new Error(`${name(id)} is gone, suppressed, failed or comes later in the list. Pick another curve to trim.`);
        if (c.wires.length > 1) throw new Error(`${name(id)} is in ${c.wires.length} separate pieces. Join them with a Composite curve first.`);
        const wire = c.wires[0];
        if (boundId) {
          const b = this.curves.get(boundId);
          if (!b?.wires.length) throw new Error(`${name(boundId)} is gone, suppressed, failed or comes later in the list. Pick something else to cut back to.`);
          const bound = compoundOf(b.wires);
          try {
            return { wires: [trimWire(wire, bound, !!def.flip)] };
          } finally {
            bound.delete();
          }
        }
        if (def.plane) {
          const frame = planeFrame(def.plane);
          const [lo, hi] = boundsOf(wire as unknown as Shape3D);
          const mid: Vec3 = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2];
          const sheet = planeSheet(frame.origin as Vec3, frame.u as Vec3, frame.v as Vec3, mid, 2 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10);
          try {
            return { wires: [trimWire(wire, sheet, !!def.flip)] };
          } finally {
            sheet.delete();
          }
        }
        const faces = this.pickedFacesOf((feature.picks ?? []).filter((p) => p.ref.kind === "face"));
        if (!faces.length) throw new Error("Click what to cut the curve back to: a face, a plane or another curve.");
        const bound = compoundOf(faces);
        try {
          return { wires: [trimWire(wire, bound, !!def.flip)] };
        } finally {
          bound.delete();
          faces.forEach((f) => f.delete());
        }
      }
      case "projected": {
        // Each sketch's runs as wires, pushed out both ways far enough to cross everything (twice the size of the
        // sketches and faces together, from anywhere among them).
        const runsOf = (id: string | undefined, what: string): { wires: Wire[]; n: Vec3 } => {
          const sk = id ? sketches.get(id) : undefined;
          if (!sk?.sketch?.plane) throw new Error(`Choose the ${what} sketch (one above this in the list).`);
          const frame = planeFrame(sk.sketch.plane);
          const { chains } = findChains(sk.sketch.data);
          if (!chains.length) throw new Error(`${sk.name} has no lines or curves to project.`);
          return { wires: chains.map((c) => segmentsWire(c.segments, frame, 0)), n: frame.n as Vec3 };
        };
        const reachOf = (shapes: { boundingBox: { bounds: unknown; delete(): void } }[]): number => {
          const lo: Vec3 = [Infinity, Infinity, Infinity];
          const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
          for (const sh of shapes) {
            const box = sh.boundingBox;
            const [a, b] = box.bounds as Bounds;
            box.delete();
            for (let k = 0; k < 3; k++) {
              lo[k] = Math.min(lo[k], a[k]);
              hi[k] = Math.max(hi[k], b[k]);
            }
          }
          return 2 * Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) + 10;
        };
        const sheetsOf = (runs: { wires: Wire[]; n: Vec3 }, reach: number) => {
          const each = runs.wires.map((w) => sheetAlong(w, runs.n, reach));
          try {
            return compoundOf(each);
          } finally {
            each.forEach((x) => x.delete());
          }
        };
        const first = runsOf(feature.sketchRef, "first");
        try {
          if (def.project === "sketches") {
            const second = runsOf(def.sketch2, "second");
            try {
              if (Math.abs(dot3(first.n, second.n)) > 1 - 1e-9) throw new Error("The two sketches are on parallel planes, so their curves never cross when pushed out. Draw them on planes at an angle (e.g. Top and Front).");
              const reach = reachOf([...first.wires, ...second.wires]);
              const a = sheetsOf(first, reach);
              const b = sheetsOf(second, reach);
              try {
                return { wires: chainEdges(sectionEdges(a, b)) };
              } finally {
                a.delete();
                b.delete();
              }
            } finally {
              second.wires.forEach((w) => w.delete());
            }
          }
          const faces = this.pickedFacesOf(feature.picks ?? []);
          if (!faces.length) throw new Error("Click the faces to project the sketch onto.");
          const target = compoundOf(faces);
          const sheets = sheetsOf(first, reachOf([...first.wires, ...faces]));
          try {
            return { wires: chainEdges(sectionEdges(sheets, target)) };
          } finally {
            sheets.delete();
            target.delete();
            faces.forEach((f) => f.delete());
          }
        } finally {
          first.wires.forEach((w) => w.delete());
        }
      }
    }
    return { wires: [] };
  }

  /** One end of a bridging curve: the point, and the direction and bend it should match there. */
  private bridgeEnd(g: GeomPick, match: BridgeEnd["match"], flip: boolean, role: "from" | "to", sketches: SketchMap, all: Feature[]): BridgeEnd {
    const found = this.findGeom(g, "point", sketches, all);
    const p = found.p;
    let t: Vec3 | undefined;
    let k: Vec3 | undefined;
    // An edge's end or a curve's end: carry on from it (from), or arrive running into it (to).
    let oneD: Edge | Wire | null = null;
    let freeIt = false;
    if (g.curve && (g.end === "a" || g.end === "b")) {
      const wires = this.curves.get(g.curve)?.wires;
      oneD = wires?.length ? curveEndNear(wires, p).wire : null;
    } else if (g.pick?.ref.kind === "edge" && (g.end === "a" || g.end === "b")) {
      const part = this.parts.find((x) => x.id === g.pick!.partId);
      if (part) {
        oneD = findPickedEdges(part.shape, [g.pick])[0];
        freeIt = true;
      }
    }
    try {
      if (oneD) {
        const s0 = takeVec(oneD.startPoint);
        const s1 = takeVec(oneD.endPoint);
        const atStart = dist3(s0, p) <= dist3(s1, p);
        const fr = endFrame(oneD, atStart ? 0 : 1);
        // Out of the curve at its start is against its direction; at its end, along it. Arriving is the reverse.
        const out = atStart ? scale3(fr.t, -1) : fr.t;
        t = role === "from" ? out : scale3(out, -1);
        k = fr.k;
      } else if (g.connector && found.dir) {
        t = found.dir;
      }
    } finally {
      if (freeIt) oneD?.delete();
    }
    if (t && flip) t = scale3(t, -1);
    return { p, ...(t ? { t } : {}), ...(k ? { k } : {}), match };
  }

  private disposeBuild(b: StudioBuild): void {
    for (const p of b.parts) {
      try {
        p.shape.delete();
      } catch {
        // already freed
      }
    }
    for (const t of b.tools.values()) {
      try {
        t.shape.delete();
      } catch {
        // already freed
      }
    }
    b.parts = [];
    b.tools.clear();
    this.disposeSnaps(b.snaps);
    this.disposeCurves(b.curves);
    b.curves = new Map();
  }

  private disposeParts(): void {
    for (const b of this.builds.values()) this.disposeBuild(b);
    for (const b of this.parked.values()) this.disposeBuild(b);
    this.parked.clear();
    for (const c of this.contextBuilds.values()) c.parts.forEach((p) => p.shape.delete());
    this.contextBuilds.clear();
    this.builds.clear();
    this.parts = [];
    this.tools = new Map();
  }
}

/** How many solids a shape holds. */
function solidCount(shape: Shape3D): number {
  const solids = solidsOf(shape);
  solids.forEach((x) => x.delete());
  return solids.length;
}

/** A feature being watched to see whether it changes any part (see noChangeNote). */
interface ChangeWatch {
  id: string;
  operation: Feature["operation"];
  /** A Hole (its own words). */
  hole?: boolean;
  parts: { id: string; shape: Shape3D; volume: number; faces: number }[];
  count: number;
}

/**
 * Solid Extrudes, Revolves, Sweeps and Lofts that add to, cut or intersect parts are checked afterwards: one that
 * changes nothing gets a warning. Not a pattern's or mirror's source (a seed cut off the part is on purpose).
 */
function watchesChange(feature: Feature, features: Feature[]): boolean {
  // A Hole whose points all miss the part (moved off it by an earlier change) drills nothing: said as for a cut.
  if (feature.type === "hole") return !features.some((f) => (f.pattern?.sources ?? f.mirror?.sources ?? []).includes(feature.id));
  if (feature.type !== "extrude" && feature.type !== "revolve" && feature.type !== "sweep" && feature.type !== "loft") return false;
  if (feature.operation !== "add" && feature.operation !== "remove" && feature.operation !== "intersect") return false;
  if (feature.surface) return false;
  return !features.some((f) => (f.pattern?.sources ?? f.mirror?.sources ?? []).includes(feature.id));
}

/** The warning for a Hole that drilled no part. */
export const HOLE_MISSES = "This doesn't drill anything — its points miss the part. Check where the sketch's points are and the direction (Flip).";

/** The warning for a feature that changed no part. */
export function noChangeMessage(operation: Feature["operation"]): string {
  if (operation === "add") return "This doesn't change anything — everything it adds is inside the part already. Check the direction (Flip), the depth and where the sketch is.";
  if (operation === "intersect") return "This doesn't change anything — the parts it reaches are wholly inside it. Check the direction (Flip), the depth and where the sketch is.";
  return "This doesn't change anything — it removes no material. Check the direction (Flip), the depth and where the sketch is.";
}

/** Whole parts (or placed copies) measured: each one's size, and between two the gap (0 if touching) and any overlap. */
function wholeMeasure(chosen: { name: string; shape: Shape3D }[]): Measurement {
  const items: MeasuredItem[] = chosen.map((p) => {
    const b = boundsOf(p.shape);
    const centre: Vec3 = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2, (b[0][2] + b[1][2]) / 2];
    let volume: number | undefined;
    try {
      volume = Math.abs(measureVolume(p.shape));
    } catch {
      // leave it out
    }
    return { label: p.name, centre, ...(volume !== undefined ? { volume } : {}) };
  });
  const result: Measurement = { items };
  if (chosen.length === 2) {
    try {
      result.distance = measureDistanceBetween(chosen[0].shape, chosen[1].shape);
    } catch {
      // leave it out
    }
    if (result.distance !== undefined && result.distance < 1e-6) {
      try {
        const common = chosen[0].shape.intersect(chosen[1].shape) as Shape3D;
        try {
          result.overlap = Math.max(0, Math.abs(measureVolume(common)));
        } finally {
          common.delete();
        }
      } catch {
        // leave it out
      }
    }
    const [a, b] = items.map((i) => i.centre!);
    result.centreDistance = centreGap(a, b);
  }
  return result;
}

/** A face, edge or corner of a part's own coordinates moved as an assembly copy is placed (as placeInstances places the part). The given shape is used up. */
function placedCopy<T extends Edge | Face | Vertex>(shape: T, i: InstanceInput): T {
  let out = shape;
  if (i.mirrored) out = out.mirror("YZ", [0, 0, 0]) as T;
  const [x, y, z, w] = i.rotation;
  const s = Math.sqrt(Math.max(0, 1 - w * w));
  const angle = (2 * Math.acos(Math.max(-1, Math.min(1, w))) * 180) / Math.PI;
  if (s > 1e-9 && Math.abs(angle) > 1e-9) out = out.rotate(angle, [0, 0, 0], [x / s, y / s, z / s]) as T;
  if (Math.abs(i.position[0]) + Math.abs(i.position[1]) + Math.abs(i.position[2]) > 0) out = out.translate(i.position) as T;
  return out;
}
