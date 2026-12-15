import { shownFaceColours } from "../model/faceColours";
import { toggleExtrudeFace, withoutExtrudeFaces } from "../model/faceExtrude";
import { toggleTarget, type MeasureTarget } from "../model/measuredVariable";
import { partsAfterSketch } from "../model/finalPreview";
import { edgesOfFace } from "../model/faceEdges";
import { cornerThen, edgeThen, meshSize, NOT_THERE_YET } from "../sketch/rolledBack";
import { useSketchView } from "../app/sketchViewState";
import { hiddenConstruction } from "../sketch/sketchView";
import { openSketchMenu } from "../app/sketchMenuActions";
import { bedSize } from "../model/printBed";
import { blendClick, boundaryClick } from "../model/surfaceClicks";
import { useEffect, useMemo, useRef, useState } from "react";

import { findMesh, meshIdOf } from "../assembly/configured";
import { indexOfRef, sameRef, type TopoPick } from "../geometry/topoRef";
import { cornersOf, indexOfVertex } from "../geometry/vertexRef";
import { isPatternFeature, isPickFeature } from "../model/features";
import { madeByDraft, newId } from "../model/document";
import { BACK_TO_PICKING, madeByOpenFeature, picksEdges, shellClickProblem } from "../model/edgePicking";
import { planeVisible, sketchVisible, usedSketches } from "../model/visibility";
import { activeAssembly, activeDrawing, activeFeatures, activeHiddenDatums, activeStudioId, cornerPickFor, pickFor, studioParts, useLengthUnit, useStore, type PlaneName, type SelectionItem } from "../model/store";
import { ghostParts } from "../app/versionActions";
import { compose, IDENTITY, placementMatrix, rotate, samePlacement, type Placement } from "../assembly/math";
import { isOrigin } from "../assembly/origin";
import { clickedSpot, cornerOnCopy, findPick, framePlacement, ownConnectorPick, vertexConnectorPick } from "../assembly/connectors";
import { explodeAssembly, useAssemblyLeaves, useSolvedAssembly, withDraftMate } from "../app/assemblySolve";
import { stepPartOffsets } from "../assembly/explode";
import { instanceAt, leafKey, leavesOf, topOfKey, type Leaf } from "../assembly/subassembly";
import type { MateConnector } from "../model/types";
import type { Assembly } from "../model/types";
import type { PartMesh } from "../kernel/protocol";
import { getKernel } from "../kernel/connect";
import type { Feature } from "../model/types";
import { SketchController } from "../sketch/controller";
import { intersectWith } from "../app/sketchIntersect";
import { bringInCurvedEdge } from "../app/sketchUseCurve";
import { cutMeshFor, useAssemblyCuts, useAsmFeatures, useShownContextParts } from "../app/assemblyFeatureState";
import { asmMeasureClick, asmPicksNow, asmSelectionAfterClick, livePicks, useAsmPicks } from "../app/asmMeasureState";
import { asmCutPick } from "../app/AssemblyFeaturesUI";
import { isContextPartId } from "../assembly/inContext";
import { planeFrame, planeOnFace, type PlaneFrame, type SketchPlane } from "../sketch/planes";
import { framesOf, planeAsSketchPlane, planeFeatureFrame } from "../sketch/planeFeature";
import { resolveParams } from "../model/features";
import { copyEdge } from "../sketch/tools";
import { takeWholeFace } from "../app/sketchUseFace";
import { projectEdge, linkCorner, linkEdge, type SketchLinkInfo } from "../sketch/links";
import { analyzeSketch, solveSketch, type SketchAnalysis } from "../sketch/solver";
import type { SketchData } from "../sketch/types";
import { setSketchTheme } from "./SketchLayer";
import { draftEffect, partsOfFeature } from "../model/partLinks";
import { SceneManager, setPlaneLabelTheme, type ConnectorMark, type PickAreas, type PickAreaSet, type PickTarget, type ScreenRay } from "./SceneManager";
import { geomPick, studioConnectorMarks } from "./geomPick";
import { connectorWanted, cornerWanted } from "../model/geomClicks";
import { isMorePlaneMode } from "../sketch/planeTypes";
import { areaClickChange, areaClickMode, areaOutlines, areaShades, areasTaken, clickableAreaSketches, followedSketch, selectArea, selectedAreaShades, selectedCount } from "../sketch/areaClicks";
import { sketchAreas } from "../sketch/areas";
import { planDrag, type DragPlan } from "../assembly/drag";
import { forPreview, isMated, mateKeys, previewDraft, snapMate } from "../assembly/mateView";
import { useMateView } from "../app/mateViewState";
import { connectorFrameFor, frameLookup, nextMateName, solveWithParts } from "../assembly/mates";
import { sectionPlane } from "./section";
import { builtEdgeKey, laterPathMessage, togglePathEdge, togglePathLine } from "../model/frame";
import { moveFaceAxisProblem, withMoveFaceAxis } from "../model/moveFace";
import { toggleWrapFace } from "../model/wrap";
import { linePlane, pickableSketchLines, referenceShape, setMirrorReference, setPatternDirection, sketchLine3D, type DirectionChoice, type PickableLine } from "../model/patternRefs";
import { guardViewportZoom } from "./zoomGuard";
import { NO_FILTER } from "./selectionFilter";
import { choiceLabels, orderChoices, type OtherChoice, type OtherHit } from "./selectOther";
import { setSelectOther } from "./selectOtherState";
import { editFeatureAt, useHoveredFeature } from "./featureFaces";
import { facesMadeBy } from "../model/featureSearch";
import { finishesByKey, type FinishId } from "../model/finishes";
import { manipCancel, manipDragging, manipEdit, manipEnd, manipMove, manipStart, manipulatorsNow, remember as rememberManipPress } from "./manipulatorGlue";
import type { Manipulator } from "../model/manipulators";
import { partsArrived, transformDraft, transformPick, triadCancel, triadEnd, triadFor, triadMove, triadStart } from "./transformTriad";

/** Shared empty colour list (a selector must not make a new object each time). */
const NO_COLOURS: Record<string, string> = {};
const NO_FINISHES: Record<string, FinishId> = {};
const NO_PLACEMENTS: Record<string, number[]> = {};
const NO_SHIFT: Record<string, [number, number, number]> = {};
const NO_MANIPS: Manipulator[] = [];

/**
 * Each instance shown as a copy of its part's mesh (moved into place with setPlacements); suppressed ones aren't shown.
 * A sub-assembly shows a copy of each part inside it, named by its path ("top/inner/part").
 */
function instanceMeshes(parts: PartMesh[], leaves: Leaf[], cut: Record<string, PartMesh> = {}): PartMesh[] {
  const out: PartMesh[] = [];
  for (const l of leaves) {
    const part = findMesh(parts, meshIdOf(l.instance));
    // A copy cut by the assembly's own features shows its cut shape (in the part's own coordinates, placed as usual).
    const shown = part && cut[l.key];
    if (shown) out.push({ ...part, ...shown, id: l.key, name: l.name, featureIds: [] });
    else if (part) out.push({ ...part, id: l.key, name: l.name, featureIds: [] });
  }
  return out;
}

/** Hidden instances as the 3D view's meshes: a hidden sub-assembly hides every part inside it. */
function hiddenMeshes(hidden: string[], leaves: Leaf[]): string[] {
  if (!hidden.length) return hidden;
  return leaves.filter((l) => hidden.some((h) => l.key === h || l.key.startsWith(`${h}/`))).map((l) => l.key);
}

/** The faces or edges picked for a mate, as shown now. */
function connectorItems(parts: PartMesh[], assembly: Assembly, assemblies: readonly Assembly[], connectors: (MateConnector | undefined)[]): SelectionItem[] {
  const items: SelectionItem[] = [];
  for (const c of connectors) {
    // (A part's own mate connector is drawn as its marker, not a face.)
    if (!c || c.connector) continue;
    // A corner: its dot.
    if (c.vertex) {
      const key = leafKey(c.instanceId, c.path);
      const instance = instanceAt(assembly, assemblies, key)?.part;
      const part = instance && findMesh(parts, meshIdOf(instance));
      // (Lit on the copy as shown: a copy cut by the assembly's features has its own corners.)
      const shown = cutMeshFor(key);
      const p = part ? cornerOnCopy(part, shown, c.vertex) : null;
      const index = p ? indexOfVertex(cornersOf(shown ?? part!), { kind: "vertex", p }) : -1;
      if (index >= 0) items.push({ partId: key, kind: "vertex", index });
      continue;
    }
    // On a part inside a sub-assembly, the path leads to it (a Width mate's second face may be on another part of the copy).
    const sides: [TopoPick, string[] | undefined][] = c.pick2 ? [[c.pick, c.path], [c.pick2, c.path2 ?? c.path]] : [[c.pick, c.path]];
    for (const [pick, path] of sides) {
      const key = leafKey(c.instanceId, path);
      const instance = instanceAt(assembly, assemblies, key)?.part;
      const part = instance && findMesh(parts, meshIdOf(instance));
      const index = part ? findPick(part, pick) : -1;
      if (instance && index >= 0) items.push({ partId: key, kind: pick.ref.kind, index });
    }
  }
  return items;
}

/** Selected instances, as every face of each (so the whole part lights up; a sub-assembly, all its parts). */
function instanceSelection(display: PartMesh[], ids: string[], picks: SelectionItem[] = []): SelectionItem[] {
  const items: SelectionItem[] = [];
  // (In an exploded view a part inside a sub-assembly can be selected on its own: its "top/inner/part" key.)
  // A copy with faces, edges or corners clicked on it (for Measure) shows just those, as Onshape does.
  for (const p of display) {
    if (!(ids.includes(topOfKey(p.id)) || ids.includes(p.id))) continue;
    const own = picks.filter((x) => x.partId === p.id);
    if (own.length) items.push(...own);
    else p.faceGroups.forEach((_, index) => items.push({ partId: p.id, kind: "face", index }));
  }
  return items;
}

/** A click in an assembly selects whole instances (or, while making a mate, a face or edge for it). */
/** The face or edge clicked, as a mate connector on its instance (null when it isn't a face or edge of a part). */
function connectorAt(target: PickTarget | null): MateConnector | null {
  const s = useStore.getState();
  if (target?.kind !== "part") return null;
  const asm = activeAssembly(s);
  // A part inside a sub-assembly: the connector is on the sub-assembly, with the path to the part.
  const found = asm ? instanceAt(asm, s.history.present.assemblies ?? [], target.item.partId) : null;
  const instance = found?.part;
  const part = instance && findMesh(s.parts, meshIdOf(instance));
  if (!found || !instance || !part) return null;
  // (A copy cut by the assembly's features is shown cut: the click names its faces and edges.)
  const shown = cutMeshFor(target.item.partId) ?? part;
  // A corner: a connector there, lined up with the part's own X, Y and Z (Onshape's vertex connector).
  if (target.item.kind === "vertex") {
    const corner = cornersOf(shown)[target.item.index];
    return corner ? { instanceId: found.top.id, ...(found.path.length ? { path: found.path } : {}), ...vertexConnectorPick(instance.partId, corner) } : null;
  }
  const ref = target.item.kind === "edge" ? shown.edgeRefs?.[target.item.index] : shown.faceRefs?.[target.item.index];
  if (!ref || (ref.kind === "edge" ? ref.curve : ref.surface) === "UNKNOWN") return null;
  // Picks name the part itself, whichever configuration it's shown in. Where it was clicked is kept
  // (in the part's own coordinates), and a click near an edge's end puts the connector on that corner.
  const point = target.local?.map((v) => Math.round(v * 1e6) / 1e6) as [number, number, number] | undefined;
  const spot = point ? clickedSpot(part, { partId: part.id, ref }, point) : undefined;
  return { instanceId: found.top.id, ...(found.path.length ? { path: found.path } : {}), pick: { partId: instance.partId, ref }, ...(spot ? { spot } : {}), ...(point ? { point } : {}) };
}

/** A part's own mate connector clicked in an assembly (its mark's key: "<copy key>|<connector id>"), as a mate end. */
function ownConnectorAt(key: string): MateConnector | null {
  const s = useStore.getState();
  const asm = activeAssembly(s);
  const cut = key.lastIndexOf("|");
  const found = asm ? instanceAt(asm, s.history.present.assemblies ?? [], key.slice(0, cut)) : null;
  const instance = found?.part;
  const part = instance && findMesh(s.parts, meshIdOf(instance));
  const c = part?.connectors?.find((x) => x.id === key.slice(cut + 1));
  if (!found || !instance || !c) return null;
  return { instanceId: found.top.id, ...(found.path.length ? { path: found.path } : {}), ...ownConnectorPick(instance.partId, c) };
}

/**
 * The pointer over the view: while the mate dialog has its first connector and waits for the second, the face or edge
 * under the pointer is shown as if clicked (Onshape's live preview: the part moved there, see-through).
 */
function hoverInView(target: PickTarget | null) {
  const s = useStore.getState();
  const view = useMateView.getState();
  const d = s.mateDraft?.mate;
  if (!d?.a || d.b || d.type === "width" || !activeAssembly(s)) {
    if (view.hoverConnector) view.setHoverConnector(null);
    return;
  }
  const c = target?.kind === "connector" ? ownConnectorAt(target.key) : connectorAt(target);
  view.setHoverConnector(c ? forPreview(c) : null);
}

function handleAssemblyPick(target: PickTarget | null, additive: boolean) {
  // The Hole / Cut dialog open: clicks say where it goes.
  if (asmCutPick(target)) return;
  const s = useStore.getState();
  if (s.mateDraft && target?.kind === "connector") {
    const c = ownConnectorAt(target.key);
    if (c) s.pickMateConnector(c);
    return;
  }
  if (s.mateDraft) {
    const c = connectorAt(target);
    if (c) s.pickMateConnector(c);
    return;
  }
  // A Mirror waiting for the face to mirror across.
  if (s.mirrorFacePick && s.editingPattern) {
    const c = connectorAt(target);
    if (c) s.pickMirrorFace(c);
    return;
  }
  // A click in the view lets a picked mate go (as Onshape's selection does).
  useMateView.getState().pickMate(null);
  // A click on a part inside a sub-assembly selects the whole sub-assembly — except in an exploded view,
  // where it selects just that part, so an exploded view step can move it on its own.
  const exploded = activeAssembly(s)?.explode !== undefined;
  const id = target?.kind === "part" ? (exploded ? target.item.partId : topOfKey(target.item.partId)) : null;
  // The face, edge or corner clicked is kept for Measure. A click on another one of a copy already selected keeps
  // the copy selected (so two faces of one copy can be measured); the same one again selects / lets go as before.
  const again = asmMeasureClick(target, additive);
  if (!id) {
    if (!additive) s.setAsmSelection([]);
    return;
  }
  const next = asmSelectionAfterClick(s.asmSelection, id, additive, again, asmPicksNow());
  if (next !== s.asmSelection) s.setAsmSelection(next);
}

/** Lets keyboard shortcuts and toolbar buttons reach the 3D view. */
export const viewportApi: { current: SceneManager | null; sketch: SketchController | null } = { current: null, sketch: null };

// Analysing a sketch takes a few milliseconds; remember results per sketch version.
const analysisCache = new WeakMap<SketchData, { analysis: SketchAnalysis; failing: Set<string> }>();
export function sketchStatus(data: SketchData) {
  let r = analysisCache.get(data);
  if (!r) {
    const solved = solveSketch(data, { maxIterations: 0 });
    r = { analysis: analyzeSketch(data), failing: new Set(solved.failing) };
    analysisCache.set(data, r);
  }
  return r;
}

/** The built parts, and the parts shown in context (Edit in context) — what a click in a sketch can name. */
function withContextParts(parts: PartMesh[]): PartMesh[] {
  const more = useAsmFeatures.getState().contextParts;
  return more.length ? [...parts, ...more] : parts;
}

/** Sketch plane for a picked face, or null if it isn't flat. */
export function planeForFace(item: SelectionItem): SketchPlane | null {
  const s = useStore.getState();
  const flat = viewportApi.current?.flatFace(item);
  if (!flat) return null;
  // (A part shown in context, Edit in context, can be sketched on too.)
  const all = withContextParts(s.parts);
  const part = all.find((p) => p.id === item.partId);
  // Remember the face, so its edges can be used in the sketch and the sketch moves with it.
  const pick = pickFor(all, item);
  return planeOnFace(flat.normal, flat.point, `Face of ${part?.name ?? "part"}`, pick?.ref.kind === "face" ? pick : undefined);
}

/** A Plane feature clicked in the 3D view, as somewhere to sketch (or put text, or base a plane on). */
function customPlaneAt(id: string): SketchPlane | null {
  const features = activeFeatures(useStore.getState());
  const f = features.find((x) => x.id === id);
  const frame = framesOf(features, undefined, useStore.getState().builtFrames).get(id);
  return f && frame ? planeAsSketchPlane(f, frame) : null;
}

/** Look straight at a Plane feature. False if it can't be placed. */
export function viewNormalToPlaneFeature(id: string): boolean {
  const plane = customPlaneAt(id);
  if (!plane) return false;
  viewportApi.current?.viewNormalToSketch(plane);
  return true;
}

const NO_IDS: string[] = [];
const NO_HIDDEN: ReadonlySet<string> = new Set();
const NO_LINES: PickableLine[] = [];
const FACE_TOOLS = new Set(["thicken", "draft", "moveFace", "replaceFace", "deleteFace", "modifyFillet", "thread", "fullRound", "wrap", "enclose", "offsetSurface"]);

/** Apply a click in the viewport to the selection, like Onshape. */
/**
 * Editing an early sketch: a part later features changed is drawn see-through with its finished shape, but the sketch
 * follows it as it was at the sketch's point. True when the clicked edge(s) or corner weren't there yet then (the
 * engine wouldn't find them again), so Use refuses them rather than making links that are lost at once.
 */
function notThereYet(s: ReturnType<typeof useStore.getState>, partId: string, check: { edges: number[] } | { corner: [number, number, number] }): boolean {
  const id = s.editing?.draft.id;
  const later = partsAfterSketch(activeFeatures(s), s.parts, s.editing);
  const part = s.parts.find((p) => p.id === partId);
  if (!id || !later?.seeThrough.includes(partId) || !part) return false;
  const faceEdges = s.sketchLinks?.[id]?.edges ?? [];
  const candidates = s.sketchCandidates?.id === id ? s.sketchCandidates.list : null;
  const size = meshSize(part.vertices);
  if ("corner" in check) return cornerThen(partId, check.corner, size, faceEdges, candidates) === false;
  return check.edges.some((k) => {
    const ref = part.edgeRefs[k];
    return !!ref && edgeThen(partId, ref, size, faceEdges, candidates) === false;
  });
}

function handlePick(target: PickTarget | null, additive: boolean) {
  const s = useStore.getState();
  if (activeAssembly(s)) return handleAssemblyPick(target, additive);
  // The merge-scope box taking clicks (Onshape's Merge scope): a part clicked is put in, or taken out again.
  // First, so a Loft's, Sweep's or Mirror's own clicks (in geomPick) don't take it while this box is the active one.
  if (s.editing?.draft.mergeScopePicking) {
    if (target?.kind === "part" && !isContextPartId(target.item.partId)) s.toggleDraftPart(target.item.partId);
    return;
  }
  // Onshape's other Plane types, a Mate connector being placed, or a mate connector clicked.
  if (geomPick(viewportApi.current, target)) return;
  // A measured variable: what it measures (faces, edges, corners and planes), clicked again to leave it out.
  if (s.editing?.draft.type === "variable" && s.editing.draft.measured) {
    const m = s.editing.draft.measured;
    let t: MeasureTarget | null = null;
    if (target?.kind === "plane") t = { plane: target.plane };
    else if (target?.kind === "customPlane" && target.id !== s.editing.draft.id) t = { plane: target.id };
    else if (target?.kind === "part" && !isContextPartId(target.item.partId)) t = target.item.kind === "vertex" ? cornerPickFor(s.parts, target.item) : pickFor(s.parts, target.item);
    if (!t) return;
    const r = toggleTarget(m, t);
    if (r.error) s.showToast(r.error, "info");
    else s.setDraftField({ measured: r.def });
    return;
  }
  // A new Hole: a flat face clicked puts a hole where it was clicked (a point in a sketch on that face, made for it).
  if (s.editing?.mode === "create" && s.editing.draft.type === "hole" && target?.kind === "part" && target.item.kind === "face" && target.point && !isContextPartId(target.item.partId)) {
    const plane = planeForFace(target.item);
    if (!plane) s.showToast("Click a flat face to put a hole on it.", "info");
    else s.placeHoleAt(plane, target.point);
    return;
  }
  // An area of the sketch an Extrude, Revolve or Sweep uses: pick it, or leave it out again (as the 2D map does).
  // Another sketch's area: that sketch becomes the feature's sketch. With nothing open: select it for the next feature.
  if (target?.kind === "sketchArea") {
    const d = s.editing?.draft;
    const features = activeFeatures(s);
    const sketch = features.find((f) => f.id === target.sketch);
    const data = followedSketch(sketch, s.sketchLinks)?.data;
    if (!sketch || !data) return;
    if (!s.editing) {
      // An area lying on a part's face: clicking it once selects the area; clicking it again (while it's the only
      // thing selected) selects the face instead, so faces under a sketch on show can still be picked.
      const sel = s.areaSelection;
      const only = selectedCount(sel) === 1 && selectedAreaShades(sel, sketch.id, data)[target.index] === "picked";
      if (target.under && only && !additive) {
        s.setSelection([target.under.item]);
        return;
      }
      s.setAreaSelection(selectArea(s.areaSelection, sketch.id, data, target.index));
      return;
    }
    if (!d || areaClickMode(d) === "off") return;
    const { patch, message } = areaClickChange(d, sketch, data, target.index);
    // (An Extrude of part faces: an area clicked goes back to extruding the sketch.)
    s.setDraftField(d.type === "extrude" && d.extrude?.faces ? { ...patch, extrude: withoutExtrudeFaces(d) } : patch);
    if (message) s.showToast(message, "info");
    return;
  }
  // Parts shown in context (Edit in context) are for sketches: they can't be picked for features.
  if (target?.kind === "part" && isContextPartId(target.item.partId) && !s.sketch) {
    s.showToast("That part is from the assembly, shown for reference: open a sketch to sketch on it or use its edges.", "info");
    return;
  }
  // Parts shown flat are just for looking at: their faces and edges aren't the real ones.
  if (s.showFlat && target?.kind === "part" && s.parts.find((p) => p.id === target.item.partId)?.flat) {
    s.showToast("This part is shown flat. Turn Unfold off (in the toolbar) to pick its faces and edges.");
    return;
  }
  // A Plane feature: use it wherever a plane is wanted, otherwise select it in the list.
  if (target?.kind === "customPlane") {
    const plane = customPlaneAt(target.id);
    const d = s.editing?.draft;
    if (!plane) return;
    if (s.sketch && d?.sketch && !d.sketch.plane) s.setSketchPlane(plane);
    else if (d?.type === "text" && d.text) s.setDraftField({ text: { ...d.text, plane } });
    else if (d?.type === "mirror") s.setDraftMirrorPlane(plane);
    else if (d?.type === "plane" && d.planeDef && d.id !== target.id) s.setDraftField({ planeDef: { ...d.planeDef, ref: plane } });
    else if (d?.type === "split" && d.splitDef?.mode === "face") s.setDraftField({ splitDef: { ...d.splitDef, plane, tool: undefined, picking: "faces" }, sketchRef: undefined, picks: (d.picks ?? []).filter((p) => p.ref.kind === "face") });
    else if (d?.type === "split" && d.splitDef) s.setDraftField({ splitDef: { ...d.splitDef, plane, toolPartId: undefined } });
    else if (d?.type === "draft" || d?.type === "ruled") s.setDraftField({ neutral: plane });
    else if (d?.type === "replaceFace") s.setDraftField({ replaceDef: { target: plane, picking: "faces" } });
    else if (d?.type === "transform" && d.transform?.picking && d.transform.picking !== "part") transformPick(viewportApi.current, target);
    else if (!s.editing) s.selectFeature(target.id);
    return;
  }
  // Choosing where a new sketch goes.
  if (s.sketch && s.editing?.draft.sketch && !s.editing.draft.sketch.plane) {
    if (target?.kind === "plane") s.setSketchPlane({ kind: "default", name: target.plane });
    else if (target?.kind === "part" && target.item.kind === "face") {
      const plane = planeForFace(target.item);
      if (plane) s.setSketchPlane(plane);
      else s.setSketchMessage("That face is curved. Pick a flat face or one of the planes.", "error");
    }
    return;
  }
  // Intersect: where the sketch's plane cuts the clicked face (or its whole part).
  if (s.sketch?.tool === "intersect" && s.editing?.draft.sketch?.plane) {
    if (target?.kind !== "part") return;
    const pick = target.item.kind === "face" ? pickFor(s.parts, target.item) : null;
    void intersectWith(target.item.partId, pick?.ref.kind === "face" ? pick.ref : null);
    return;
  }
  // Copying part edges into the open sketch ("Use").
  if (s.sketch?.tool === "useEdge" && s.editing?.draft.sketch?.plane) {
    if (target?.kind !== "part") return;
    if (target.item.kind === "vertex") {
      // A corner: a fixed point there that follows it.
      const corner = cornerPickFor(withContextParts(s.parts), target.item);
      if (!corner) return;
      if (notThereYet(s, corner.partId, { corner: corner.ref.p })) return s.setSketchMessage(NOT_THERE_YET, "error");
      const r = linkCorner(s.editing.draft.sketch.data, planeFrame(s.editing.draft.sketch.plane), corner);
      if (r.error) s.setSketchMessage(r.error, "error");
      else {
        s.updateSketch(r.sketch, { selection: [r.pointId] });
        s.setSketchMessage(null);
      }
      return;
    }
    if (target.item.kind !== "edge") {
      // A face: its whole outline (and its holes) at once.
      const face = withContextParts(s.parts).find((p) => p.id === target.item.partId);
      if (face && notThereYet(s, face.id, { edges: edgesOfFace(face, target.item.index) })) return s.setSketchMessage(NOT_THERE_YET, "error");
      if (face) void takeWholeFace(face, target.item.index);
      return;
    }
    const ref = withContextParts(s.parts).find((p) => p.id === target.item.partId)?.edgeRefs?.[target.item.index];
    if (!ref) return;
    if (notThereYet(s, target.item.partId, { edges: [target.item.index] })) return s.setSketchMessage(NOT_THERE_YET, "error");
    // Straight and round edges are copied in linked to the part (they follow it when it changes).
    const data = s.editing.draft.sketch.data;
    const seen = ref.curve === "UNKNOWN" ? null : projectEdge(planeFrame(s.editing.draft.sketch.plane), { partId: target.item.partId, ref });
    // Curved edges (splines, ellipses, circles at a slant) come in as splines or ellipses: the engine knows their exact shape.
    if (ref.curve !== "UNKNOWN" && ref.curve !== "LINE" && (!seen || seen.kind === "curve")) {
      void bringInCurvedEdge(target.item.partId, ref);
      return;
    }
    const r = seen && seen.kind !== "curve" ? (({ curveId, ...rest }) => ({ ...rest, curveIds: [curveId] }))(linkEdge(data, seen, false)) : copyEdge(data, planeFrame(s.editing.draft.sketch.plane), ref);
    if (r.error) s.setSketchMessage(r.error, "error");
    else {
      s.updateSketch(r.sketch, { selection: r.curveIds });
      s.setSketchMessage(null);
    }
    return;
  }
  // Choosing what an extrude goes up to: a face, a corner (near the end of an edge) or a part.
  const ex = s.editing?.draft.type === "extrude" ? s.editing.draft.extrude : undefined;
  if (ex && (ex.end === "upToFace" || ex.end === "upToVertex" || ex.end === "upToPart")) {
    if (target?.kind !== "part") return;
    if (target.item.kind === "vertex") {
      // A corner clicked as itself (Up to vertex only; corners can't be picked otherwise here).
      if (ex.end !== "upToVertex" || target.item.partId === s.editing!.draft.id) return;
      const corner = cornerPickFor(s.parts, target.item);
      if (!corner) return;
      const { upTo: _u, upToEnd: _e, ...rest } = ex;
      s.setDraftField({ extrude: { ...rest, upToCorner: corner } });
      return;
    }
    if (ex.end === "upToFace" && target.item.kind !== "face") return s.showToast("Click a face (not an edge) to extrude up to.");
    if (ex.end === "upToVertex" && target.item.kind !== "edge") return s.showToast("Click a corner (or near the end of an edge): that is where the extrude stops.");
    if (target.item.partId === s.editing!.draft.id) return;
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    if (ex.end === "upToVertex" && pick.ref.kind === "edge") {
      // The end of the edge nearest where it was clicked.
      const at = target.point ?? pick.ref.mid;
      const gap = (p: [number, number, number]) => Math.hypot(p[0] - at[0], p[1] - at[1], p[2] - at[2]);
      const { upToCorner: _c, ...rest } = ex;
      s.setDraftField({ extrude: { ...rest, upTo: pick, upToEnd: gap(pick.ref.a) <= gap(pick.ref.b) ? "a" : "b" } });
    } else {
      const { upToCorner: _c, ...rest } = ex;
      s.setDraftField({ extrude: { ...rest, upTo: target.point ? { ...pick, at: target.point } : pick } });
    }
    return;
  }
  // Extrude: a flat face of a part clicked is extruded itself (Onshape's), or left out again.
  if (ex && !s.editing!.draft.surface) {
    if (target?.kind !== "part" || target.item.kind === "vertex") return;
    const d = s.editing!.draft;
    if (target.item.kind !== "face") return s.showToast("Click a flat face to extrude it (or an area of a sketch).", "info");
    if (madeByDraft(target.item.partId, d.id) || s.parts.find((p) => p.id === target.item.partId)?.faceMakers?.[target.item.index] === d.id)
      return s.showToast("That's part of what this extrude makes. Take a face out with the × in the dialog's list.", "info");
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    const next = toggleExtrudeFace(d, pick);
    if (typeof next === "string") return s.showToast(next, "info");
    s.setDraftField(next);
    return;
  }
  // Move / copy: the part to move, or where the triad, a direction, a line or a mate connector goes.
  if (transformDraft()) {
    transformPick(viewportApi.current, target);
    return;
  }
  // Choosing where text goes.
  if (s.editing?.draft.type === "text" && s.editing.draft.text) {
    const t = s.editing.draft.text;
    const { face: _old, ...flat } = t;
    if (target?.kind === "plane") s.setDraftField({ text: { ...flat, plane: { kind: "default", name: target.plane } } });
    else if (target?.kind === "part" && target.item.kind === "face") {
      const plane = planeForFace(target.item);
      const pick = plane ? null : pickFor(s.parts, target.item);
      if (plane) s.setDraftField({ text: { ...flat, plane } });
      else if (pick?.ref.kind === "face" && pick.ref.surface === "CYLINDRE") s.setDraftField({ text: { ...flat, plane: null, face: pick } });
      else s.showToast("Text can go on a flat face, a round (cylinder) face, or one of the planes.");
    }
    return;
  }
  // Split face: faces to divide; then a plane or flat face to divide them along, or the edges.
  if (s.editing?.draft.type === "split" && s.editing.draft.splitDef?.mode === "face") {
    const d = s.editing.draft;
    const sp = d.splitDef!;
    const faceOnly = (d.picks ?? []).filter((p) => p.ref.kind === "face");
    if (target?.kind === "plane") {
      s.setDraftField({ splitDef: { ...sp, plane: { kind: "default", name: target.plane }, tool: undefined, picking: "faces" }, sketchRef: undefined, picks: faceOnly });
      return;
    }
    if (target?.kind !== "part") return;
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    if (sp.picking === "edges") {
      if (pick.ref.kind !== "edge") s.showToast("Click edges to split along (or click “Faces to split” to pick faces).");
      else s.toggleDraftPick(pick);
      return;
    }
    if (sp.picking === "plane" && target.item.kind === "face") {
      const plane = planeForFace(target.item);
      if (plane) s.setDraftField({ splitDef: { ...sp, plane, tool: undefined, picking: "faces" }, sketchRef: undefined, picks: faceOnly });
      else s.showToast("That face is curved. Split along a flat face, a plane, a sketch or edges.");
      return;
    }
    if (pick.ref.kind !== "face") {
      s.showToast("Click a face to split.");
      return;
    }
    s.toggleDraftPick(pick);
    return;
  }
  // Split: the part, then the plane (a default plane, a Plane feature, or a flat face).
  if (s.editing?.draft.type === "split" && s.editing.draft.splitDef) {
    const sp = s.editing.draft.splitDef;
    if (target?.kind === "plane") s.setDraftField({ splitDef: { ...sp, plane: { kind: "default", name: target.plane }, toolPartId: undefined } });
    else if (target?.kind === "part") {
      if (sp.picking !== "plane" || !sp.partId) s.setDraftField({ splitDef: { ...sp, partId: target.item.partId, picking: "plane" } });
      else if (target.item.kind === "face") {
        // A surface part splits with its whole (curved) self; anything else must be a flat face.
        const onPart = s.parts.find((p) => p.id === target.item.partId);
        if (onPart?.surface && onPart.id !== sp.partId) {
          s.setDraftField({ splitDef: { ...sp, toolPartId: onPart.id } });
          return;
        }
        const plane = planeForFace(target.item);
        if (plane) s.setDraftField({ splitDef: { ...sp, plane, toolPartId: undefined } });
        else s.showToast("That face is curved. Split along a flat face, a plane, or a surface.");
      }
    }
    return;
  }
  // Draft: a click on a plane sets the neutral plane.
  if ((s.editing?.draft.type === "draft" || s.editing?.draft.type === "ruled") && target?.kind === "plane") {
    s.setDraftField({ neutral: { kind: "default", name: target.plane } });
    return;
  }
  // Replace face: a plane, or (after "Move them onto") a flat face, is what the faces move onto.
  if (s.editing?.draft.type === "replaceFace") {
    const rd = s.editing.draft.replaceDef ?? { target: null };
    if (target?.kind === "plane") {
      s.setDraftField({ replaceDef: { target: { kind: "default", name: target.plane }, picking: "faces" } });
      return;
    }
    if (rd.picking === "target" && target?.kind === "part" && target.item.kind === "face") {
      const plane = planeForFace(target.item);
      if (plane) s.setDraftField({ replaceDef: { target: plane, picking: "faces" } });
      else s.showToast("That face is curved. Pick a flat face or one of the planes.");
      return;
    }
  }
  // Boundary surface: part edges go to the U or V curves; Face blend: faces to side 1 or 2.
  if (s.editing?.draft.type === "boundary" && s.editing.draft.boundary) {
    if (target?.kind !== "part") return;
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    const next = boundaryClick(s.editing.draft.boundary, { kind: "edge", pick });
    if (typeof next === "string") s.showToast(next);
    else s.setDraftField({ boundary: next });
    return;
  }
  if (s.editing?.draft.type === "faceBlend") {
    if (target?.kind !== "part") return;
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    const next = blendClick(s.editing.draft, pick);
    if (typeof next === "string") s.showToast(next);
    else s.setDraftField(next);
    return;
  }
  // Fill: the edges round an opening; Extend surface: the edges to push out.
  if (s.editing?.draft.type === "fill" || s.editing?.draft.type === "extendSurface" || s.editing?.draft.type === "ruled") {
    if (target?.kind !== "part") return;
    // Extend up to a face or part: a face clicked (on another part) is where it stops.
    const et = s.editing.draft.type === "extendSurface" ? s.editing.draft.extendTo : undefined;
    if (et && target.item.kind === "face") {
      const pick = pickFor(s.parts, target.item);
      if (pick) s.setDraftField({ extendTo: { ...et, target: pick } });
      return;
    }
    if (target.item.kind !== "edge") {
      s.showToast(s.editing.draft.type === "fill" ? "Click the edges round the opening (not a face)." : s.editing.draft.type === "ruled" ? "Click the edges to sweep strips from (not a face)." : "Click the edges of the surface to extend (not a face).");
      return;
    }
    const pick = pickFor(s.parts, target.item);
    if (pick) s.toggleDraftPick(pick);
    return;
  }
  // Sheet metal from a part: faces are its walls, edges between them rips.
  if (s.editing?.draft.type === "sheetMetal" && s.editing.draft.sheetConvert) {
    if (target?.kind !== "part") return;
    const pick = pickFor(s.parts, target.item);
    if (pick?.ref.kind === "edge" && pick.ref.curve !== "LINE") {
      s.showToast("Rips go along straight edges where two walls meet.");
      return;
    }
    if (pick?.ref.kind === "face" && pick.ref.surface !== "PLANE") {
      s.showToast("Walls must be flat faces.");
      return;
    }
    if (pick) s.toggleDraftPick(pick);
    return;
  }
  // Corner break: the short edges through the sheet at its corners.
  if (s.editing?.draft.type === "cornerBreak") {
    if (target?.kind !== "part") return;
    if (target.item.kind !== "edge") {
      s.showToast("Click the short edge through the sheet at a corner (not a face).");
      return;
    }
    const pick = pickFor(s.parts, target.item);
    if (pick) s.toggleDraftPick(pick);
    return;
  }
  // Flange: straight edges of a sheet metal part.
  if (s.editing?.draft.type === "flange" || s.editing?.draft.type === "hem") {
    if (target?.kind !== "part") return;
    if (target.item.kind !== "edge") {
      s.showToast(s.editing.draft.type === "hem" ? "Click an edge of the sheet (not a face) to fold it over." : "Click an edge of the sheet (not a face) to bend a flange off it.");
      return;
    }
    const pick = pickFor(s.parts, target.item);
    if (pick?.ref.kind === "edge" && pick.ref.curve !== "LINE") {
      s.showToast(s.editing.draft.type === "hem" ? "Hems fold straight edges." : "Flanges bend off straight edges.");
      return;
    }
    if (pick) s.toggleDraftPick(pick);
    return;
  }
  // Move face (Translate / Rotate), after "Direction" / "Axis" was clicked: an edge or face is the direction or axis.
  if (s.editing?.draft.type === "moveFace" && s.editing.draft.moveFace?.picking === "along") {
    const mv = s.editing.draft.moveFace;
    if (target?.kind === "part") {
      const pick = pickFor(s.parts, target.item);
      const problem = pick ? moveFaceAxisProblem(mv.mode, pick) : null;
      if (problem) return s.showToast(problem);
      if (pick) s.setDraftField({ moveFace: withMoveFaceAxis(mv, pick) });
    }
    return;
  }
  // Thicken, Draft, Move face, Replace face, Delete face: faces.
  const faceFeature = s.editing?.draft.type;
  if (faceFeature === "thicken" || faceFeature === "draft" || faceFeature === "moveFace" || faceFeature === "replaceFace" || faceFeature === "deleteFace" || faceFeature === "modifyFillet" || faceFeature === "fullRound" || faceFeature === "thread" || faceFeature === "wrap" || faceFeature === "enclose" || faceFeature === "offsetSurface") {
    if (target?.kind !== "part") return;
    if (target.item.kind !== "face") {
      s.showToast("Click a face rather than an edge.");
      return;
    }
    // (Its own result — an offset copy, a thickened solid — isn't what it starts from: picking it would point the feature at itself.)
    if (madeByDraft(target.item.partId, s.editing!.draft.id)) return s.showToast("That's what this feature makes. Click a face of the part or surface it starts from.");
    const pick = pickFor(s.parts, target.item);
    // Wrap (exact): a round face is the one to wrap onto; flat faces are what's wrapped (when wrapping faces).
    const wd = s.editing!.draft.wrap;
    // (Faces the wrap itself made — raised letters' tops and sides, engraved floors — are its preview, not the part.)
    if (faceFeature === "wrap" && wd && target.item.kind === "face" && s.parts.find((p) => p.id === target.item.partId)?.faceMakers?.[target.item.index] === s.editing!.draft.id)
      return s.showToast("That's part of what this wrap makes. Click the round face itself (or the flat faces to wrap) where the shapes aren't.");
    if (pick && faceFeature === "wrap" && wd && pick.ref.kind === "face" && pick.ref.surface !== "CYLINDRE" && pick.ref.surface !== "CONE") {
      if (pick.ref.surface !== "PLANE") return s.showToast("Wrap goes onto a round face — the side of a rod, boss, cone or hole.");
      if (!wd.faces) return s.showToast("Click a round face to wrap onto. (To wrap flat faces, choose Flat faces in the dialog.)");
      return s.setDraftField({ wrap: toggleWrapFace(wd, pick, (a, b) => a.partId === b.partId && sameRef(a.ref, b.ref)) });
    }
    // Wrap goes round one face, Offset surface works on one surface: a new click replaces the last.
    if (pick && (faceFeature === "wrap" || faceFeature === "offsetSurface")) s.setDraftField({ picks: [pick] });
    else if (pick) s.toggleDraftPick(pick);
    return;
  }
  // Frames: a sketch line clicked is left out of the path (or put back); Trim frame and Gusset pick members, a plane or a part.
  // Part edges and curve features clicked are followed too (or left out again).
  if (s.editing?.draft.type === "frame" && s.editing.draft.frame) {
    const fr = s.editing.draft.frame;
    const own = s.editing.draft.id;
    if (target?.kind === "sketchLine") s.setDraftField({ frame: togglePathLine(fr, activeFeatures(s), target.id, target.line) });
    else if (target?.kind === "part" && target.item.kind === "edge") {
      if (target.item.partId.split(/[~@]/)[0] === own) return s.showToast("That's one of this frame's own lengths. Click an edge of another part.");
      const later = laterPathMessage(activeFeatures(s), own, target.item.partId.split(/[~@]/)[0]);
      if (later) return s.showToast(later);
      const pick = pickFor(s.parts, target.item);
      if (pick) s.setDraftField({ frame: togglePathEdge(fr, pick, (a, b) => a.partId === b.partId && sameRef(a.ref, b.ref), builtEdgeKey(fr.edges, s.framePaths[own], pick)) });
    }
    return;
  }
  if (s.editing?.draft.type === "trimFrame" && s.editing.draft.trimFrame) {
    const t = s.editing.draft.trimFrame;
    const picking = t.picking ?? "members";
    if (picking === "members") {
      if (target?.kind !== "part") return;
      const id = target.item.partId;
      if (id === t.to) return s.showToast("That's the part they're trimmed to. Click the members to trim.");
      s.setDraftField({ trimFrame: { ...t, parts: t.parts.includes(id) ? t.parts.filter((x) => x !== id) : [...t.parts, id] } });
    } else if (picking === "target") {
      if (target?.kind === "plane") s.setDraftField({ trimFrame: { ...t, plane: { kind: "default", name: target.plane }, to: undefined } });
      else if (target?.kind === "part" && target.item.kind === "face") {
        const plane = planeForFace(target.item);
        if (plane) s.setDraftField({ trimFrame: { ...t, plane, to: undefined } });
        else s.showToast("That face is curved. Click a flat face or a plane — or choose “To a part”.");
      }
    } else if (target?.kind === "part") {
      if (t.parts.includes(target.item.partId)) return s.showToast("That member is being trimmed. Click another part to trim it to.");
      s.setDraftField({ trimFrame: { ...t, to: target.item.partId, plane: undefined } });
    }
    return;
  }
  if (s.editing?.draft.type === "gusset" && s.editing.draft.gusset) {
    if (target?.kind !== "part") return;
    const g = s.editing.draft.gusset;
    const id = target.item.partId;
    const parts = g.parts.includes(id) ? g.parts.filter((x) => x !== id) : [...g.parts, id].slice(-2);
    s.setDraftField({ gusset: { ...g, parts } });
    return;
  }
  // Picking parts to simplify (click again to leave one out).
  if (s.editing?.draft.type === "simplify") {
    if (target?.kind === "part") {
      const list = s.editing.draft.simplifyParts ?? [];
      const id = target.item.partId;
      s.setDraftField({ simplifyParts: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] });
    }
    return;
  }
  // Picking parts to delete (click again to keep one).
  if (s.editing?.draft.type === "deletePart") {
    if (target?.kind === "part") {
      const list = s.editing.draft.deleteParts ?? [];
      const id = target.item.partId;
      s.setDraftField({ deleteParts: list.includes(id) ? list.filter((x) => x !== id) : [...list, id] });
    }
    return;
  }
  // Picking parts for a Composite part (click again to leave one out).
  if (s.editing?.draft.type === "composite") {
    if (target?.kind === "part") s.toggleDraftPart(target.item.partId);
    return;
  }
  // Picking parts for a Boolean.
  if (s.editing?.draft.type === "boolean") {
    if (target?.kind === "part") s.toggleBooleanPart(target.item.partId);
    return;
  }
  // Choosing what a Plane feature is based on (for "halfway", the first face then the second).
  if (s.editing?.draft.type === "plane" && s.editing.draft.planeDef) {
    const pd = s.editing.draft.planeDef;
    let picked: SketchPlane | null = null;
    if (target?.kind === "plane") picked = { kind: "default", name: target.plane };
    else if (target?.kind === "part" && target.item.kind === "face") {
      picked = planeForFace(target.item);
      if (!picked) s.showToast("That face is curved. Pick a flat face or one of the planes.");
    }
    if (!picked) return;
    if (pd.mode === "midplane" && pd.ref.kind === "face" && !pd.ref.planeRef && !pd.ref2) s.setDraftField({ planeDef: { ...pd, ref2: picked } });
    else s.setDraftField({ planeDef: { ...pd, ref: picked, ...(pd.mode === "midplane" ? { ref2: undefined } : {}) } });
    return;
  }
  // Choosing the plane to mirror across: a default plane, a flat face (followed as the part changes) or a sketch line.
  if (s.editing?.draft.type === "mirror" && s.editing.draft.mirror) {
    const m = s.editing.draft.mirror;
    const setMirror = (mirror: typeof m) => s.setDraftField({ mirror });
    // A face mirror picking its faces: a click on the part picks (or drops) a face.
    if (m.of === "face" && m.picking === "faces" && target?.kind === "part") {
      if (target.item.kind !== "face") return s.showToast("Click the faces of the boss or pocket to mirror (not an edge).");
      if (madeByDraft(target.item.partId, s.editing.draft.id)) return s.showToast("That's a copy this mirror makes. Click the faces on the part as it was before it.");
      const pick = pickFor(s.parts, target.item);
      if (pick) s.toggleDraftPick(pick);
      return;
    }
    if (target?.kind === "plane") s.setDraftMirrorPlane({ kind: "default", name: target.plane });
    else if (target?.kind === "sketchLine") {
      const line = { sketch: target.id, line: target.line };
      const found = sketchLine3D(activeFeatures(s), line);
      if (typeof found === "string") s.showToast(found);
      else setMirror(setMirrorReference(m, { kind: "line", line, plane: linePlane(found) }));
    } else if (target?.kind === "part" && target.item.kind === "face") {
      const plane = planeForFace(target.item);
      const found = pickFor(s.parts, target.item);
      // Where it was clicked tells apart faces that look the same.
      const pick = found && target.point ? { ...found, at: target.point } : found;
      if (plane && pick) setMirror(setMirrorReference(m, { kind: "face", plane, pick }));
      else s.showToast("That face is curved. To mirror across, click a flat face, a plane or a sketch line.");
    } else if (target?.kind === "part") s.showToast("To mirror across, click a flat face, a plane or a sketch line (not a part's edge).");
    return;
  }
  // Patterns pick their features in the list; in the 3D view, a click sets the direction (an edge, a flat
  // face or a sketch line) of a linear pattern, or the axis (a round face or edge, a straight edge or a sketch line) of a circular one.
  if (s.editing && isPatternFeature(s.editing.draft.type)) {
    const d = s.editing.draft;
    // Part and face patterns: while the parts / faces box is the one picking, a click picks them.
    if (d.pattern?.of && d.pattern.picking === "items") {
      if (target?.kind !== "part") return;
      if (d.pattern.of === "part") return s.toggleDraftPart(target.item.partId);
      if (target.item.kind !== "face") return s.showToast("Click the faces of the boss, pocket or hole to repeat (not an edge).");
      if (madeByDraft(target.item.partId, d.id)) return s.showToast("That's a copy this pattern makes. Click the faces on the part as it was before it.");
      const pick = pickFor(s.parts, target.item);
      if (pick) s.toggleDraftPick(pick);
      return;
    }
    if ((d.type !== "linearPattern" && d.type !== "circularPattern") || !d.pattern) return;
    const second = d.type === "linearPattern" && d.pattern.picking === "along2";
    const { picking: _p, ...pattern } = d.pattern;
    const choose = (choice: DirectionChoice) => s.setDraftField({ pattern: setPatternDirection(pattern, choice, second) });
    if (target?.kind === "sketchLine") return choose({ kind: "line", line: { sketch: target.id, line: target.line } });
    if (target?.kind !== "part") return;
    const pick = pickFor(s.parts, target.item);
    if (!pick) return;
    const ref = pick.ref;
    if (d.type === "linearPattern") {
      const ok = ref.kind === "edge" ? ref.curve === "LINE" : ref.surface === "PLANE";
      if (!ok) return s.showToast("Click a straight edge or a sketch line (the copies go along it), or a flat face (they go straight out of it).");
    } else {
      const ok = ref.kind === "edge" ? ref.curve === "LINE" || ref.curve === "CIRCLE" : ref.surface === "CYLINDRE";
      if (!ok) return s.showToast("For the axis, click a round face (a hole or boss), a round or straight edge, or a sketch line.");
    }
    // Where it was clicked tells apart round faces that share a centre (a bore in the middle of a disc).
    choose({ kind: "pick", pick: target.point ? { ...pick, at: target.point } : pick });
    return;
  }
  // Picking edges and faces for a fillet, chamfer or shell.
  if (s.editing && isPickFeature(s.editing.draft.type)) {
    // Showing a Fillet/Chamfer's result: a click on what it made (a round face, an edge round one) — or where a
    // rounded-away edge was, which now misses the part — goes back to showing the part as it was, so the edge
    // itself can be clicked (Onshape picks on the original edges).
    const d = s.editing.draft;
    const showingResult = picksEdges(d) && !d.edgesPicking && (d.picks ?? []).length > 0;
    if (showingResult && target?.kind !== "part") {
      s.setDraftField({ edgesPicking: true });
      s.showToast(BACK_TO_PICKING, "info");
      return;
    }
    if (target?.kind !== "part") return;
    if (s.editing.draft.type === "shell" && target.item.kind !== "face") {
      s.showToast("Shell removes faces — click a face (such as the top) rather than an edge.");
      return;
    }
    if (s.editing.draft.type === "shell") {
      const part = s.parts.find((p) => p.id === target.item.partId);
      const problem = part ? shellClickProblem(part, target.item, d.id) : null;
      if (problem) {
        s.showToast(problem, "info");
        return;
      }
    }
    if (showingResult) {
      const part = s.parts.find((p) => p.id === target.item.partId);
      if (part && madeByOpenFeature(part, target.item, d.id)) {
        s.setDraftField({ edgesPicking: true });
        s.showToast(BACK_TO_PICKING, "info");
        return;
      }
    }
    const pick = pickFor(s.parts, target.item);
    // A variable fillet's click point says where along an edge to put a radius.
    if (pick) s.toggleDraftPick(s.editing.draft.variableFillet && target.point ? { ...pick, at: target.point } : pick);
    return;
  }
  const { selection: current, setSelection, selectPlane, selectedPlane } = s;
  if (!target) {
    if (!additive) {
      setSelection([]);
      selectPlane(null);
    }
    return;
  }
  if (target.kind === "sketchLine" || target.kind === "connector" || target.kind === "curve") return;
  if (target.kind === "plane") {
    // Clicking the selected plane again deselects it.
    selectPlane(selectedPlane === target.plane ? null : target.plane);
    return;
  }
  // The selection filter asks for parts: a click picks the whole part (as a click in the Parts list does).
  if (target.whole) {
    const id = target.item.partId;
    const picked = s.selectedParts;
    s.setSelection([]);
    s.setSelectedParts(additive ? (picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]) : picked.length === 1 && picked[0] === id ? [] : [id]);
    return;
  }
  const item = target.item;
  const same = (x: SelectionItem) => x.partId === item.partId && x.kind === item.kind && x.index === item.index;
  if (additive) {
    setSelection(current.some(same) ? current.filter((x) => !same(x)) : [...current, item]);
  } else {
    setSelection(current.length === 1 && same(current[0]) ? [] : [item]);
  }
}

/** The drag in progress in an assembly. */
let activeDrag: DragPlan | null = null;

function dragStart(target: PickTarget & { kind: "part" }, ray: ScreenRay, shift: boolean): boolean {
  const s = useStore.getState();
  const asm = activeAssembly(s);
  if (!asm || s.mateDraft || !target.point) return false;
  // An old version open to look at can't be moved about (said at once, rather than snapping back afterwards).
  if (s.refuseReadOnly()) return false;
  const assemblies = s.history.present.assemblies;
  const solved = solveWithParts(asm, s.parts, { assemblies });
  // Connectors on each part as its instance shows it (mirrored, or in another configuration, or inside a sub-assembly).
  // A part inside a sub-assembly drags the whole sub-assembly.
  const id = topOfKey(target.item.partId);
  const r = planDrag(asm, solved, frameLookup(asm, s.parts, assemblies), id, target.point, ray.dir, shift);
  if ("refuse" in r) {
    if (r.refuse) s.showToast(r.refuse);
    return false;
  }
  activeDrag = r.plan;
  s.setAsmSelection([id]);
  // Snap mode: dragged by a face of a part no mate holds yet, it's fastened where it's let go on another part's face.
  snapGrab = null;
  lastRay = ray;
  if (useMateView.getState().snap) {
    // (Pressed by an edge or corner: the face of that part under the pointer.)
    // (The drag starts a few pixels on from the press: look along the view through where it was pressed.)
    const p = target.point!;
    const back: ScreenRay = { origin: [p[0] - ray.dir[0] * 1e4, p[1] - ray.dir[1] * 1e4, p[2] - ray.dir[2] * 1e4], dir: ray.dir };
    const face = target.item.kind === "face" ? target : viewportApi.current?.faceAlong(back, (key) => key !== target.item.partId) ?? null;
    const grab = connectorAt(face);
    if (grab && isMated(asm, grab.instanceId)) s.showToast("Snap fastens only parts that aren't mated yet — this one moves as its mates let it.", "info");
    else if (grab && grab.point) snapGrab = grab;
    if (viewportApi.current) viewportApi.current.lastDragDebug += snapGrab ? ", snap grab" : ", no snap grab";
  }
  return true;
}

/** Snap mode: the face a part is being dragged by (null = an ordinary drag), and where the pointer last was. */
let snapGrab: MateConnector | null = null;
let lastRay: ScreenRay | null = null;

function dragMove(ray: ScreenRay) {
  lastRay = ray;
  const change = activeDrag?.update(ray);
  if (change) useStore.getState().setDragPreview(change);
}

function dragEnd() {
  activeDrag = null;
  const grab = snapGrab;
  snapGrab = null;
  if (grab && lastRay && snapDrop(grab, lastRay)) return;
  useStore.getState().commitDrag();
}

/** Snap mode's drop: a Fasten between the face under the pointer (looking past the dragged part) and the face dragged by. */
function snapDrop(grab: MateConnector, ray: ScreenRay): boolean {
  const s = useStore.getState();
  const asm = activeAssembly(s);
  const hit = viewportApi.current?.faceAlong(ray, (key) => topOfKey(key) === grab.instanceId) ?? null;
  const target = connectorAt(hit);
  if (viewportApi.current) viewportApi.current.lastDragDebug += `, dropped on ${hit ? hit.item.partId : "nothing"}`;
  if (!asm || !target || target.instanceId === grab.instanceId) return false;
  const assemblies = s.history.present.assemblies;
  const solved = solveWithParts(asm, s.parts, { assemblies });
  const mate = snapMate(asm, s.parts, target, grab, solved.placements, { id: newId("m"), name: nextMateName(asm, "fastened") }, assemblies);
  if (!mate) return false;
  s.setDragPreview(null);
  s.addMate(mate);
  s.showToast(`${mate.name} made — the part is fastened where you let it go. Double-click the mate to change it.`, "info");
  return true;
}

/** A drag taken back (a second finger landed on the screen): nothing moves. */
function dragCancel() {
  activeDrag = null;
  snapGrab = null;
  useStore.getState().setDragPreview(null);
}

/** A selection box in the Part Studio: select the parts it chose (Shift/Ctrl adds to the selection). */
function boxSelect(partIds: string[], additive: boolean) {
  const s = useStore.getState();
  s.setSelectedParts(additive ? [...new Set([...s.selectedParts, ...partIds])] : partIds);
}

/** A selection box while the filter asks for faces/edges only: select those (Shift/Ctrl adds to the selection). */
function boxSelectItems(items: SelectionItem[], additive: boolean) {
  const s = useStore.getState();
  const key = (x: SelectionItem) => `${x.partId}|${x.kind}|${x.index}`;
  if (!additive) return s.setSelection(items);
  const have = new Set(s.selection.map(key));
  s.setSelection([...s.selection, ...items.filter((x) => !have.has(key(x)))]);
}

/** What a row of the Select other list picks, as a click would. */
export function choiceTarget(c: OtherChoice): PickTarget {
  if (c.kind === "part") return { kind: "part", item: { partId: c.partId, kind: c.via.kind, index: c.via.index }, point: c.via.point, local: c.via.local, whole: true };
  if (c.kind === "face" || c.kind === "edge" || c.kind === "vertex") return { kind: "part", item: { partId: c.partId, kind: c.kind, index: c.index }, point: c.point, local: c.local };
  if (c.kind === "plane") return { kind: "plane", plane: c.plane as PlaneName };
  if (c.kind === "customPlane") return { kind: "customPlane", id: c.id };
  if (c.kind === "sketchArea") return { kind: "sketchArea", sketch: c.sketch, index: c.index };
  if (c.kind === "connector") return { kind: "connector", key: c.key };
  if (c.kind === "sketchLine") return { kind: "sketchLine", id: c.sketch, line: c.line };
  return { kind: "curve", id: c.id, point: c.point };
}

/** Select other: the list of everything under the pointer (what the filter allows), named for people. */
function openSelectOther(hits: OtherHit[], at: { x: number; y: number }) {
  const s = useStore.getState();
  if (activeAssembly(s) || s.sketch) return;
  const choices = orderChoices(hits, s.selectFilter, !s.editing);
  // (Nothing to choose from — a right-click on empty space: the menu still opens, with Fit, planes and views.)
  if (!choices.length && hits.length) return;
  const parts = s.parts;
  const features = activeFeatures(s);
  const names = {
    part: (id: string) => parts.find((p) => p.id === id)?.name ?? "a part",
    feature: (id: string) => features.find((f) => f.id === id)?.name ?? "a sketch",
    connector: (key: string) => features.find((f) => f.id === key)?.name ?? "Mate connector",
    shape: (kind: "face" | "edge", partId: string, index: number) => {
      const p = parts.find((x) => x.id === partId);
      const ref = kind === "face" ? p?.faceRefs?.[index] : p?.edgeRefs?.[index];
      return ref ? (ref.kind === "face" ? ref.surface : ref.curve) : undefined;
    },
    facing: (partId: string, index: number) => parts.find((x) => x.id === partId)?.faceRefs?.[index]?.normal,
  };
  setSelectOther({ at, choices, labels: choiceLabels(choices, names) });
}

/** Light up (or stop lighting up) what a Select other row would pick. */
export function previewChoice(c: OtherChoice | null) {
  viewportApi.current?.previewPick(c ? choiceTarget(c) : null);
}

/** A Select other row chosen: picked exactly as a click on it would be. */
export function pickChoice(c: OtherChoice, additive: boolean) {
  viewportApi.current?.previewPick(null);
  handlePick(choiceTarget(c), additive);
}

/** Where a fillet's picks are on the parts as shown now (for highlighting). */
function itemsForPicks(parts: PartMesh[], picks: TopoPick[]): SelectionItem[] {
  const items: SelectionItem[] = [];
  for (const pick of picks) {
    const part = parts.find((p) => p.id === pick.partId);
    if (!part) continue;
    const list = pick.ref.kind === "edge" ? part.edgeRefs : part.faceRefs;
    const index = indexOfRef(list ?? [], pick.ref);
    if (index >= 0) items.push({ partId: part.id, kind: pick.ref.kind, index });
  }
  return items;
}

/**
 * Sketches to show faintly: finished ones that no extrude has used yet, or that are highlighted.
 * While a mirror or pattern is open (`referenceFor`, its id), every sketch before it is shown, so its lines can be clicked.
 */
function visibleSketches(features: Feature[], editingId: string | null, selectedId: string | null, links: Record<string, SketchLinkInfo>, referenceFor: string | null = null, hoverId: string | null = null) {
  // Shown: as its eye says (used sketches hide by themselves), plus the one picked in the list, and — while a mirror or
  // pattern is open — the sketches before it, so their lines can be clicked.
  const used = usedSketches(features);
  const at = referenceFor ? features.findIndex((f) => f.id === referenceFor) : -1;
  const earlier = referenceFor ? new Set((at >= 0 ? features.slice(0, at) : features).map((f) => f.id)) : null;
  return features
    .filter((f) => f.type === "sketch" && !f.suppressed && f.sketch?.plane && f.id !== editingId && (sketchVisible(f, used) || f.id === selectedId || f.id === hoverId || !!earlier?.has(f.id)))
    // A sketch that follows its part is shown where the part is now.
    .map((f) => links[f.id]?.sketch ?? { plane: f.sketch!.plane!, data: f.sketch!.data });
}

export function Viewport() {
  const containerRef = useRef<HTMLDivElement>(null);
  const parts = useStore((s) => s.parts);
  /** The parts of the Part Studio on show. */
  const shownParts = useStore(studioParts);
  const selection = useStore((s) => s.selection);
  // Whatever the open feature has picked (edges and faces) is shown highlighted.
  const draftPicks = useStore((s) => s.editing?.draft.picks ?? null);
  const upTo = useStore((s) => (s.editing?.draft.extrude?.upTo && s.editing.draft.extrude.end.startsWith("upTo") ? s.editing.draft.extrude.upTo : null));
  // A mirror's clicked face, or a pattern's clicked direction (the rows' one while that's being picked) — shown
  // together with faces picked for a face pattern or face mirror.
  const reference = useStore(
    (s) => s.editing?.draft.mirror?.planePick ?? (s.editing?.draft.pattern?.picking === "along2" ? s.editing.draft.pattern.along2 : s.editing?.draft.pattern?.along) ?? null,
  );
  // A Face blend's side 2 and a Boundary surface's part edges are lit too.
  const blendSide2 = useStore((s) => s.editing?.draft.blend?.side2 ?? null);
  const boundaryDef = useStore((s) => s.editing?.draft.boundary ?? null);
  const pickList = useMemo(() => {
    const boundaryEdges = boundaryDef ? [...boundaryDef.u, ...boundaryDef.v].flatMap((c) => (c.edge ? [c.edge] : [])) : [];
    const list = [...(draftPicks ?? []), ...(draftPicks ? [] : upTo ? [upTo] : []), ...(reference ? [reference] : []), ...(blendSide2 ?? []), ...boundaryEdges];
    return draftPicks || list.length ? list : null;
  }, [draftPicks, upTo, reference, blendSide2, boundaryDef]);
  const hiddenParts = useStore((s) => s.hiddenParts);
  const selectedPlane = useStore((s) => s.selectedPlane);
  const listHoverPlane = useStore((s) => s.listHoverPlane);
  const hiddenDatums = useStore(activeHiddenDatums);
  const features = useStore(activeFeatures);
  const selectedFeatureId = useStore((s) => s.selectedFeatureId);
  const draft = useStore((s) => (s.editing?.draft.type === "sketch" ? s.editing.draft : null));
  const sketchSelection = useStore((s) => s.sketch?.selection);
  const plane = draft?.sketch?.plane ?? null;
  const sketchData = draft?.sketch?.data ?? null;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let manager: SceneManager;
    try {
      manager = new SceneManager(container, {
        onPick: handlePick,
        onDragStart: dragStart,
        onDragMove: dragMove,
        onDragEnd: dragEnd,
        onDragCancel: dragCancel,
        onBoxSelect: boxSelect,
        onBoxSelectItems: boxSelectItems,
        onSelectOther: openSelectOther,
        onSketchMenu: openSketchMenu,
        sketchMenuOnHold: () => useStore.getState().sketch?.tool === "select" && !viewportApi.sketch?.busy(),
        onSelectOtherCancel: () => {
          viewportApi.current?.previewPick(null);
          setSelectOther(null);
        },
        onTriadStart: (handle, ray, shift, size) => (handle.kind === "manip" ? manipStart(viewportApi.current, handle, ray) : triadStart(viewportApi.current, handle, ray, shift, size)),
        onTriadMove: (ray, shift) => (manipDragging() ? manipMove(viewportApi.current, ray, shift) : triadMove(viewportApi.current, ray, shift)),
        onTriadEnd: () => (manipDragging() ? manipEnd(viewportApi.current) : triadEnd(viewportApi.current)),
        onTriadCancel: () => (manipDragging() ? manipCancel(viewportApi.current) : triadCancel(viewportApi.current)),
        onDoubleClick: editFeatureAt,
        onManipDoubleClick: (id) => manipEdit(viewportApi.current, id),
        onManipPress: rememberManipPress,
        onHover: hoverInView,
      });
    } catch (e) {
      useStore.getState().showToast(
        "Your browser couldn't start 3D graphics (WebGL). Try Chrome or Edge, and check hardware acceleration is on.",
        "error",
      );
      console.error(e);
      return;
    }
    viewportApi.current = manager;
    // Pinch or Ctrl + wheel over the view (or the sketch's labels on it) zooms the view, never the whole page.
    const unguard = guardViewportZoom(container.parentElement ?? container, manager.canvas, () => manager.wheelZoomSpeed);
    // Show whatever is already built (e.g. after a hot reload).
    const s = useStore.getState();
    manager.setHidden(s.hiddenParts);
    manager.setParts(studioParts(s));
    manager.setPartColours(s.history.present.appearance ?? {});
    manager.setPartFinishes(s.history.present.finishes ?? {});
    manager.setNiceLighting(s.niceLighting);
    manager.setSelection(s.selection);
    manager.setDatums({ selected: s.selectedPlane, listHover: s.listHoverPlane, hidden: activeHiddenDatums(s) });
    // The view is drawn on demand: any change in the design or the app's state draws it again (generous on purpose).
    const unwatch = useStore.subscribe(() => manager.requestRender());
    return () => {
      unwatch();
      unguard();
      viewportApi.current = null;
      manager.dispose();
    };
  }, []);

  const assembly = useStore(activeAssembly);
  const asmSelection = useStore((s) => s.asmSelection);
  const asmPicks = useAsmPicks();
  const hiddenInstances = useStore((s) => s.hiddenInstances);
  // In an assembly the meshes only change when parts are rebuilt or instances added/removed, not when they move.
  const leaves = useAssemblyLeaves();
  const allAssemblies = useStore((s) => s.history.present.assemblies);
  const instanceKey = assembly ? assembly.id + "|" + leaves.map((l) => `${l.key}:${meshIdOf(l.instance)}`).join(",") : null;
  const hadNothing = useRef(true);
  // A feature dialog opened in an empty Part Studio (the first Box, the first Extrude): its preview is fitted at its
  // first size, so once it's accepted the view is fitted again to the part as made.
  const editingOpen = useStore((s) => s.editing !== null);
  const fitWhenMade = useRef(false);
  useEffect(() => {
    if (editingOpen) fitWhenMade.current = !assembly && hadNothing.current;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingOpen]);
  // Sheet metal shown flat: each sheet part's unfolded mesh, fetched when asked for or when the parts are rebuilt.
  const showFlat = useStore((s) => s.showFlat);
  const [flatMeshes, setFlatMeshes] = useState<{ for: PartMesh[]; meshes: Record<string, PartMesh> } | null>(null);
  useEffect(() => {
    if (!showFlat || assembly) return;
    const sheets = shownParts.filter((p) => p.flat);
    if (!sheets.length) return;
    let live = true;
    const kernel = getKernel();
    kernel
      .whenIdle()
      .then(() => Promise.all(sheets.map((p) => kernel.unfold(p.id).catch(() => null))))
      .then((list) => {
        if (!live) return;
        const meshes: Record<string, PartMesh> = {};
        list.forEach((m, i) => {
          if (m) meshes[sheets[i].id] = m;
        });
        setFlatMeshes({ for: shownParts, meshes });
      });
    return () => {
      live = false;
    };
  }, [showFlat, shownParts, assembly]);
  // Assembly features cut the copies they reach; Edit in context shows the assembly's other parts faint.
  const { meshes: cutMeshes } = useAssemblyCuts();
  const contextShown = useShownContextParts();
  const display = useMemo(() => {
    if (assembly) return instanceMeshes(parts, leaves, cutMeshes);
    const own = !showFlat || !flatMeshes || flatMeshes.for !== shownParts ? shownParts : shownParts.map((p) => flatMeshes.meshes[p.id] ?? p);
    return contextShown.length ? [...own, ...contextShown] : own;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [parts, shownParts, instanceKey, showFlat, flatMeshes, cutMeshes, contextShown]);
  const { solved } = useSolvedAssembly();
  const mateDraft = useStore((s) => s.mateDraft?.mate ?? null);
  // An open Mirror across a face: that face lights up.
  const mirrorFace = useStore((s) => (s.editingPattern ? activeAssembly(s)?.patterns?.find((p) => p.id === s.editingPattern)?.plane ?? null : null));
  // Exploded view: shown spread apart, except while a mate is being made.
  const explodePreview = useStore((s) => s.explodePreview);
  // Null when not exploded (0 = exploded view steps only).
  const explode = mateDraft ? null : (explodePreview ?? assembly?.explode ?? null);
  const placements = useMemo(() => {
    if (!assembly) return NO_PLACEMENTS;
    const solvedPlaces = Object.fromEntries(assembly.instances.map((i) => [i.id, solved?.placements[i.id] ?? i.placement]));
    const shown = explodeAssembly(assembly, parts, solvedPlaces, explode, allAssemblies);
    // Exploded view steps can also move a part inside a sub-assembly on its own.
    const inner = explode === null ? NO_SHIFT : stepPartOffsets(assembly.explodeSteps ?? []);
    // Parts inside flexible sub-assemblies: where this solve (with any mate being edited or dragged) puts them.
    const shownLeaves = solved?.inner ? leavesOf(assembly, parts, allAssemblies ?? [], solved.inner) : leaves;
    return Object.fromEntries(
      shownLeaves.map((l) => {
        // Parts inside a sub-assembly ride along with it.
        const at = shown[l.top] ?? IDENTITY;
        const m = placementMatrix(l.path.length ? compose(at, l.relative) : at);
        const d = l.path.length ? inner[l.key] : undefined;
        if (d) for (const k of [0, 1, 2]) m[12 + k] += d[k];
        // Mirrored copies: the part flipped across its own YZ plane first.
        if (l.instance.mirrored) for (const k of [0, 1, 2]) m[k] = -m[k];
        return [l.key, m];
      }),
    );
  }, [assembly, solved, parts, explode, leaves, allAssemblies]);

  useEffect(() => viewportApi.current?.setDragEnabled(!!assembly && !mateDraft && explode === null), [assembly, mateDraft, explode]);
  const editingAnything = useStore((s) => !!s.editing);
  // Tools that only take faces: clicking near an edge picks the face it's on.
  const facesOnly = useStore((s) => {
    const d = s.editing?.draft;
    // A face pattern or face mirror picking its faces takes only faces too.
    // (Move face picking its direction / axis takes edges too.)
    if (d?.type === "moveFace" && d.moveFace?.picking === "along") return false;
    return FACE_TOOLS.has(d?.type ?? "") || (d?.splitDef?.mode === "face" && d.splitDef.picking !== "edges") || (d?.pattern?.of === "face" && d.pattern.picking === "items") || (d?.mirror?.of === "face" && d.mirror.picking === "faces");
  });
  useEffect(() => viewportApi.current?.setFacesOnly(facesOnly), [facesOnly]);
  useEffect(() => viewportApi.current?.setBoxSelectEnabled(!assembly && !editingAnything), [assembly, editingAnything]);
  // The selection filter (Part Studios only); whole parts only while nothing is open.
  const selectFilter = useStore((s) => s.selectFilter);
  useEffect(() => viewportApi.current?.setSelectFilter(assembly ? NO_FILTER : selectFilter, !editingAnything), [assembly, selectFilter, editingAnything]);

  // Arrows showing the mate connectors picked so far.
  useEffect(() => {
    const manager = viewportApi.current;
    if (!manager) return;
    if (!assembly || !mateDraft) {
      manager.setMarkers([]);
      return;
    }
    const markers: { origin: [number, number, number]; x: [number, number, number]; z: [number, number, number] }[] = [];
    for (const c of [mateDraft.a, mateDraft.b]) {
      if (!c) continue;
      const instance = assembly.instances.find((i) => i.id === c.instanceId);
      const f = connectorFrameFor(assembly, parts, c, allAssemblies);
      // The origin's connectors sit at the origin itself.
      if ((!instance && !isOrigin(c)) || !f) continue;
      const where: Placement = instance ? solved?.placements[instance.id] ?? instance.placement : IDENTITY;
      const world = compose(where, framePlacement(f));
      markers.push({ origin: world.position, x: rotate(world.rotation, [1, 0, 0]), z: rotate(world.rotation, [0, 0, 1]) });
    }
    manager.setMarkers(markers);
  }, [assembly, mateDraft, parts, solved, allAssemblies]);

  // Editing an existing sketch: what later features made is hidden (or see-through), as if rolled back to it.
  const sketchEditId = useStore((s) => (s.editing?.mode === "edit" && s.editing.draft.type === "sketch" ? s.editing.draft.id : null));
  const sketchFeatures = useStore(activeFeatures);
  const afterSketch = useMemo(
    () => (assembly || !sketchEditId ? null : partsAfterSketch(sketchFeatures, parts, { mode: "edit", draft: { id: sketchEditId, type: "sketch" } })),
    [assembly, sketchFeatures, parts, sketchEditId],
  );
  useEffect(
    () => viewportApi.current?.setHidden(assembly ? hiddenMeshes(hiddenInstances, leaves) : afterSketch ? [...hiddenParts, ...afterSketch.hidden] : hiddenParts),
    [hiddenParts, hiddenInstances, assembly, leaves, afterSketch],
  );
  // Comparing versions: the older one's parts, see-through over the design (Part Studios only).
  const compare = useStore((s) => s.versionCompare);
  const ghostStudio = useStore(activeStudioId);
  const ghosts = useMemo(() => (assembly ? [] : ghostParts(parts, compare, ghostStudio)), [parts, compare, ghostStudio, assembly]);
  // The mate dialog's live preview (Onshape's): with the first connector picked, the parts the face under the pointer
  // would move are drawn see-through where the mate would put them (the parts themselves stay put, so clicks still pick them).
  const hoverConnector = useMateView((s) => s.hoverConnector);
  const creatingMate = useStore((s) => s.mateDraft?.mode === "create");
  const solverCuts = useAsmFeatures((s) => s.solverCuts?.cuts);
  const preview = useMemo(() => {
    const draft = assembly ? previewDraft(mateDraft, hoverConnector, creatingMate) : null;
    if (!assembly || !draft || !solved) return null;
    const result = solveWithParts(withDraftMate(assembly, draft), parts, { hold: [draft.id], assemblies: allAssemblies, ...(solverCuts ? { cutMeshes: solverCuts } : {}) });
    if (result.mateErrors[draft.id]) return null;
    const moved = new Set(assembly.instances.filter((i) => result.placements[i.id] && solved.placements[i.id] && !samePlacement(result.placements[i.id], solved.placements[i.id], 1e-4)).map((i) => i.id));
    const meshes: PartMesh[] = [];
    const matrices: number[][] = [];
    for (const l of leaves) {
      if (!moved.has(l.top)) continue;
      const mesh = display.find((p) => p.id === l.key);
      if (!mesh) continue;
      const at = result.placements[l.top];
      const m = placementMatrix(l.path.length ? compose(at, l.relative) : at);
      if (l.instance.mirrored) for (const k of [0, 1, 2]) m[k] = -m[k];
      meshes.push(mesh);
      matrices.push(m);
    }
    return meshes.length ? { meshes, matrices } : null;
  }, [assembly, mateDraft, hoverConnector, creatingMate, solved, parts, allAssemblies, solverCuts, leaves, display]);
  useEffect(() => (preview ? viewportApi.current?.setGhosts(preview.meshes, preview.matrices) : viewportApi.current?.setGhosts(ghosts)), [ghosts, preview]);
  const transparentParts = useStore((s) => s.transparentParts);
  const transparentInstances = useStore((s) => s.transparentInstances);
  useEffect(
    () =>
      viewportApi.current?.setTransparent(
        assembly ? (transparentInstances.length ? hiddenMeshes(transparentInstances, leaves) : NO_IDS) : contextShown.length || afterSketch ? [...transparentParts, ...contextShown.map((p) => p.id), ...(afterSketch?.seeThrough ?? [])] : transparentParts,
      ),
    [transparentParts, assembly, contextShown, afterSketch, transparentInstances, leaves],
  );
  // Plane features (and the one being made), drawn as squares you can click to sketch on.
  const planeDraft = useStore((s) => (s.editing?.draft.type === "plane" ? s.editing.draft : null));
  const listFeatures = useStore(activeFeatures);
  const pickedFeatureForPlanes = useStore((s) => s.selectedFeatureId);
  const builtFrames = useStore((s) => s.builtFrames);
  useEffect(() => {
    const manager = viewportApi.current;
    if (!manager) return;
    if (assembly) {
      manager.setCustomPlanes([]);
      return;
    }
    const frames = framesOf(listFeatures, undefined, builtFrames);
    const list = listFeatures
      // Hidden planes aren't drawn, so can't be clicked (one being edited is, below).
      .filter((f) => f.type === "plane" && frames.has(f.id) && f.id !== planeDraft?.id && planeVisible(f))
      .map((f) => ({ id: f.id, ...frames.get(f.id)!, label: f.name, highlight: f.id === pickedFeatureForPlanes }));
    if (planeDraft?.planeDef) {
      const { values, errors } = resolveParams(planeDraft);
      // (Where the engine built it, when it follows the model; else from what's been clicked.)
      const frame = Object.keys(errors).length ? null : builtFrames[planeDraft.id] ?? planeFeatureFrame(planeDraft.planeDef, values);
      if (frame && typeof frame !== "string") list.push({ id: planeDraft.id, ...frame, label: planeDraft.name, highlight: true });
    }
    manager.setCustomPlanes(list.map((p) => ({ id: p.id, origin: p.origin, u: p.u, v: p.v, label: p.label, highlight: p.highlight })));
  }, [listFeatures, planeDraft, assembly, pickedFeatureForPlanes, builtFrames]);
  // Mate connectors: the Part Studio's own (shown with the eye), or — while a mate is made in an assembly — every part's own.
  const connectorDraft = useStore((s) => (s.editing?.draft.type === "mateConnector" ? s.editing.draft : null));
  const connectorMarks = useMemo<ConnectorMark[]>(() => {
    if (!assembly) return studioConnectorMarks(listFeatures, parts, connectorDraft, pickedFeatureForPlanes, builtFrames);
    if (!mateDraft) return [];
    const out: ConnectorMark[] = [];
    const at = (m: number[], v: [number, number, number], w: number): [number, number, number] => [0, 1, 2].map((k) => m[k] * v[0] + m[4 + k] * v[1] + m[8 + k] * v[2] + w * m[12 + k]) as [number, number, number];
    for (const l of leaves) {
      const part = findMesh(parts, meshIdOf(l.instance));
      const m = placements[l.key];
      if (!part?.connectors?.length || !m) continue;
      for (const c of part.connectors) out.push({ key: `${l.key}|${c.id}`, origin: at(m, c.origin, 1), x: at(m, c.x, 0), z: at(m, c.z, 0) });
    }
    return out;
  }, [assembly, mateDraft, listFeatures, parts, connectorDraft, pickedFeatureForPlanes, leaves, placements, builtFrames]);
  useEffect(() => viewportApi.current?.setConnectorMarks(connectorMarks), [connectorMarks]);
  // Curve features (Helix, Fit spline…): drawn as lines (shown with the eye), lit when selected or used by what's open.
  const builtCurves = useStore((s) => s.builtCurves);
  const openDraft = useStore((s) => s.editing?.draft ?? null);
  useEffect(() => {
    const manager = viewportApi.current;
    if (!manager) return;
    if (assembly) {
      manager.setCurves([]);
      return;
    }
    const lit = new Set<string>([pickedFeatureForPlanes ?? "", openDraft?.id ?? "", openDraft?.pathRef ?? "", ...(openDraft?.curve?.curves ?? [])]);
    manager.setCurves(
      listFeatures
        .filter((f) => f.type === "curve" && !f.suppressed && builtCurves[f.id] && (planeVisible(f) || lit.has(f.id)))
        .map((f) => ({ id: f.id, lines: builtCurves[f.id], lit: lit.has(f.id) })),
    );
  }, [assembly, listFeatures, builtCurves, pickedFeatureForPlanes, openDraft]);
  const wantsConnector = useStore((s) => connectorWanted(s, !!activeAssembly(s)));
  useEffect(() => viewportApi.current?.setConnectorPicking(wantsConnector), [wantsConnector]);
  // (Not while an assembly's Hole / Cut / Fillet takes faces or edges.)
  const asmCutOpen = useAsmFeatures((a) => !!a.draft);
  const wantsCorners = useStore((s) => cornerWanted(s, !!activeAssembly(s))) && !(assembly && asmCutOpen);
  useEffect(() => viewportApi.current?.setCornerPicking(wantsCorners), [wantsCorners]);
  const selectedParts = useStore((s) => s.selectedParts);
  const pickedFeature = useStore((s) => s.selectedFeatureId);
  const studioFeatures = useStore(activeFeatures);
  // Picked parts, or the parts a picked feature made (or a Boolean being set up uses), light up.
  const booleanDef = useStore((s) => (s.editing?.draft.type === "boolean" ? s.editing.draft.booleanDef ?? null : null));
  const deleting = useStore((s) =>
    s.editing?.draft.type === "deletePart"
      ? s.editing.draft.deleteParts ?? NO_IDS
      : s.editing?.draft.type === "simplify"
        ? s.editing.draft.simplifyParts ?? NO_IDS
        : s.editing?.draft.type === "composite"
          ? s.editing.draft.compositeParts ?? NO_IDS
          : s.editing?.draft.pattern?.of === "part"
            ? s.editing.draft.pattern.parts ?? NO_IDS
            : null,
  );
  // An Extrude, Revolve, Sweep or Hole open: the parts it joins or cuts (from its preview) light up.
  const effectDraft = useStore((s) => {
    const d = s.editing?.draft;
    return d && ["extrude", "revolve", "sweep", "hole"].includes(d.type) && d.operation !== "new" && !d.surface ? d : null;
  });
  const affected = useMemo(() => (effectDraft ? draftEffect(parts, effectDraft).changed : NO_IDS), [effectDraft?.id, effectDraft?.operation, parts]);
  useEffect(() => {
    const lit = assembly
      ? []
      : deleting
        ? deleting
        : booleanDef
        ? [...booleanDef.targets, ...booleanDef.tools]
        : affected.length
          ? affected
        : selectedParts.length
          ? selectedParts
          : pickedFeature
            ? partsOfFeature(parts, pickedFeature, studioFeatures)
            : [];
    viewportApi.current?.setSelectedParts(lit);
  }, [selectedParts, assembly, pickedFeature, parts, studioFeatures, booleanDef, deleting, affected]);
  // A feature's row under the pointer in the list: the faces it made light up (else its parts).
  const hoveredFeature = useHoveredFeature();
  const hoveredMate = useMateView((s) => s.hoverMate);
  const pickedMate = useMateView((s) => s.pickedMate);
  const editingAny = useStore((s) => s.editing !== null);
  useEffect(() => {
    const api = viewportApi.current;
    if (!api) return;
    // In an assembly: a mate's row or icon under the pointer (else the mate picked) lights up the parts it joins.
    if (assembly) {
      const m = (assembly.mates ?? []).find((x) => x.id === (hoveredMate ?? pickedMate));
      return api.setListHover(m && mateKeys(m).length ? new Map(mateKeys(m).map((k) => [k, null])) : null);
    }
    if (!hoveredFeature || editingAny) return api.setListHover(null);
    const faces = facesMadeBy(shownParts, hoveredFeature);
    const lit = new Map<string, number[] | null>();
    if (faces) for (const [id, list] of faces) lit.set(id, list);
    else for (const id of partsOfFeature(shownParts, hoveredFeature, studioFeatures)) lit.set(id, null);
    api.setListHover(lit.size ? lit : null);
  }, [hoveredFeature, assembly, editingAny, shownParts, studioFeatures, hoveredMate, pickedMate]);
  const section = useStore((s) => s.section);
  const appearance = useStore((s) => s.history.present.appearance ?? NO_COLOURS);
  const colours = useMemo(() => {
    if (!assembly) return appearance;
    const out: Record<string, string> = {};
    for (const l of leaves) if (appearance[l.instance.partId]) out[l.key] = appearance[l.instance.partId];
    return out;
  }, [appearance, assembly, leaves]);
  useEffect(() => viewportApi.current?.setPartColours(colours), [colours]);
  const partFinishes = useStore((s) => s.history.present.finishes ?? NO_FINISHES);
  const finishes = useMemo(() => {
    // In an assembly, each copy looks like its part.
    return assembly ? finishesByKey(partFinishes, leaves.map((l) => ({ key: l.key, partId: l.instance.partId }))) : partFinishes;
  }, [partFinishes, assembly, leaves]);
  useEffect(() => viewportApi.current?.setPartFinishes(finishes), [finishes]);
  const niceLighting = useStore((s) => s.niceLighting);
  useEffect(() => viewportApi.current?.setNiceLighting(niceLighting), [niceLighting]);
  useEffect(() => viewportApi.current?.setSection(section ? sectionPlane(section) : null), [section]);
  const printBed = useStore((s) => s.printBed);
  useEffect(() => viewportApi.current?.setPrintBed(printBed ? bedSize(printBed.printer, printBed.custom) : null), [printBed]);
  useEffect(() => {
    // A triad drag's part shown moved ahead of its rebuild: the rebuilt one is here now.
    partsArrived(viewportApi.current, parts);
    // Placements first, so the parts arrive already in position.
    viewportApi.current?.setPlacements(placements);
    viewportApi.current?.setParts(display);
    // The first part in an empty Part Studio: zoom to show it.
    if (hadNothing.current && display.length > 0 && !assembly && !useStore.getState().editing) viewportApi.current?.fit();
    else if (fitWhenMade.current && display.length > 0 && !assembly && !useStore.getState().editing) {
      fitWhenMade.current = false;
      viewportApi.current?.fit();
    }
    hadNothing.current = display.length === 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [display]);
  // Faces with colours of their own, found on the meshes as shown (an assembly's copies look like their parts).
  const faceAppearance = useStore((s) => s.history.present.faceAppearance);
  useEffect(() => {
    const byKey = assembly ? new Map(leaves.map((l) => [l.key, l.instance.partId])) : null;
    viewportApi.current?.setFaceColours(shownFaceColours(display, faceAppearance, byKey ? (id) => byKey.get(id) : undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [display, faceAppearance]);
  useEffect(() => viewportApi.current?.setPlacements(placements), [placements]);
  useEffect(
    () =>
      viewportApi.current?.setSelection(
        assembly
          ? mateDraft
            ? connectorItems(parts, assembly, allAssemblies ?? [], [mateDraft.a, mateDraft.b])
            : mirrorFace
              ? connectorItems(parts, assembly, allAssemblies ?? [], [mirrorFace])
              : instanceSelection(display, asmSelection, livePicks(asmPicks, asmSelection))
          : pickList
            ? itemsForPicks(parts, pickList)
            : selection,
      ),
    [selection, pickList, parts, assembly, display, asmSelection, mateDraft, allAssemblies, mirrorFace, asmPicks],
  );
  useEffect(
    () => viewportApi.current?.setDatums({ selected: selectedPlane, listHover: listHoverPlane, hidden: hiddenDatums }),
    [selectedPlane, listHoverPlane, hiddenDatums],
  );

  const usingEdges = useStore((s) => s.sketch?.tool === "useEdge" || s.sketch?.tool === "intersect");
  useEffect(() => viewportApi.current?.setSketchPicksParts(usingEdges), [usingEdges]);

  // Sketch tools are active while a sketch with a plane is open.
  const sketching = !!draft && !!plane;
  useEffect(() => {
    const manager = viewportApi.current;
    if (!sketching || !manager) return;
    // Go back to how the model was being looked at when the sketch closes.
    const before = manager.saveView();
    const controller = new SketchController();
    viewportApi.sketch = controller;
    manager.setSketchController(controller);
    const off = controller.onChange((t) => manager.setSketchTransient(t));
    return () => {
      off();
      manager.setSketchController(null);
      manager.setSketchTransient(null);
      viewportApi.sketch = null;
      manager.restoreView(before);
    };
  }, [sketching]);

  // Look straight at the sketch when it opens or its plane is chosen.
  const planeKey = plane ? JSON.stringify(plane) : null;
  useEffect(() => {
    if (plane) viewportApi.current?.viewNormalToSketch(plane);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.id, planeKey]);

  const inAssembly = assembly !== null;
  // Move / copy open: its triad (arrows, squares, rings, ball) on the part, following the boxes (and a drag) live.
  const moveDraft = useStore((s) => (s.editing?.draft.type === "transform" && s.editing.draft.transform ? s.editing.draft : null));
  const moveCentre = useStore((s) => (s.editing ? s.transformCentres[s.editing.draft.id] : undefined));
  const moveLive = useStore((s) => s.transformLive);
  const triad = useMemo(
    () => (inAssembly || !moveDraft ? null : triadFor(moveDraft as Parameters<typeof triadFor>[0], moveCentre, moveLive)),
    [moveDraft, moveCentre, moveLive, inAssembly],
  );
  useEffect(() => viewportApi.current?.setTriad(triad), [triad]);
  // A feature dialog's manipulators (an Extrude's depth arrow, a Fillet's radius…), following the draft live.
  const manipDraft = useStore((s) => s.editing?.draft ?? null);
  const manipLinks = useStore((s) => s.sketchLinks);
  const manipParts = useStore((s) => s.parts);
  const manipUnit = useLengthUnit();
  const manips = useMemo(
    () => (inAssembly || !manipDraft ? NO_MANIPS : manipulatorsNow()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [manipDraft, manipLinks, manipParts, manipUnit, inAssembly],
  );
  useEffect(() => viewportApi.current?.setManipulators(manips), [manips]);
  // Closing the dialog: nothing stays shown moved.
  useEffect(() => {
    if (!moveDraft) viewportApi.current?.clearPreviewMoves();
  }, [moveDraft]);
  const theme = useStore((s) => s.theme);
  useEffect(() => {
    setSketchTheme(theme === "dark");
    setPlaneLabelTheme(theme === "dark");
  }, [theme]);
  // A mirror or pattern open: its sketch lines can be clicked, and the plane or axis it uses is drawn.
  const refDraft = useStore((s) => {
    const d = s.editing?.draft;
    return d && (d.type === "mirror" || d.type === "linearPattern" || d.type === "circularPattern") ? d : null;
  });
  // A newer Plane type open: sketch lines can be clicked too (as its line, or a point on one).
  const lineDraftId = useStore((s) => (s.editing?.draft.type === "frame" || (s.editing?.draft.type === "sweep" && s.editing.draft.sweepControl?.picking === "direction") ? s.editing.draft.id : s.editing?.draft.type === "plane" && s.editing.draft.planeDef && isMorePlaneMode(s.editing.draft.planeDef.mode) && s.editing.draft.planeDef.mode !== "curvePoint" ? s.editing.draft.id : null));
  const pickLines = useMemo(() => (refDraft && !inAssembly ? pickableSketchLines(features, refDraft.id) : lineDraftId && !inAssembly ? pickableSketchLines(features, lineDraftId) : NO_LINES), [refDraft, lineDraftId, features, inAssembly]);
  useEffect(() => viewportApi.current?.setPickLines(pickLines), [pickLines]);
  useEffect(() => {
    const shape = refDraft && !inAssembly ? referenceShape(refDraft, features, resolveParams(refDraft).values) : null;
    viewportApi.current?.setReference(shape);
  }, [refDraft, features, inAssembly]);
  const sketchLinks = useStore((s) => s.sketchLinks);
  // An Extrude, Revolve or Sweep open: the areas of its sketch, and (fainter) of every earlier sketch, are drawn on
  // their planes and can be clicked; other sketches that are hidden only show under the pointer. With nothing open,
  // the areas of the sketches on show can be clicked to select them for the next feature (as in Onshape).
  const areaDraft = useStore((s) => (s.editing && areaClickMode(s.editing.draft) !== "off" ? s.editing.draft : null));
  const areaMode = areaClickMode(areaDraft);
  const idle = useStore((s) => !s.editing && !s.sketch && !s.mateDraft && !activeDrawing(s) && !s.showFlat);
  const areaSelection = useStore((s) => s.areaSelection);
  const rollbackTo = useStore((s) => s.rollbackTo);
  // Only what decides which sketches are offered (not every keystroke in the dialog).
  const draftId = areaDraft?.id;
  const draftSketch = areaDraft?.sketchRef;
  const draftPath = areaDraft?.pathRef;
  const used = useMemo(() => usedSketches(features), [features]);
  const areaSketches = useMemo(() => {
    if (inAssembly) return [];
    if (draftId) return clickableAreaSketches(features, { id: draftId, sketchRef: draftSketch, pathRef: draftPath }, rollbackTo);
    if (!idle) return [];
    return clickableAreaSketches(features, { id: "" }, rollbackTo).filter((f) => sketchVisible(f, used));
  }, [inAssembly, draftId, draftSketch, draftPath, idle, features, rollbackTo, used]);
  // Each sketch as the engine uses it (a sketch on a part's face is where the face is now), keyed on its plane's values
  // and data so a rebuild handing over equal new objects redraws nothing. What other features use is worked out here too.
  const followedAreas = useMemo(
    () =>
      areaSketches.flatMap((f) => {
        const followed = followedSketch(f, sketchLinks);
        if (!followed?.plane) return [];
        const map = sketchAreas(followed.data);
        const taken = draftId ? areasTaken(features, f.id, followed.data, draftId) : undefined;
        return map.areas.length ? [{ feature: f, data: followed.data, map, taken, frameKey: JSON.stringify(planeFrame(followed.plane)) }] : [];
      }),
    [areaSketches, sketchLinks, features, draftId],
  );
  const frames = useRef(new Map<string, PlaneFrame>());
  const draftAreas = areaDraft?.areas;
  const draftMore = areaDraft?.moreAreas;
  const pickAreas = useMemo((): PickAreas | null => {
    if (!followedAreas.length) return null;
    const sets: PickAreaSet[] = followedAreas.map(({ feature, data, map, taken, frameKey }) => {
      let frame = frames.current.get(frameKey);
      if (!frame) frames.current.set(frameKey, (frame = JSON.parse(frameKey) as PlaneFrame));
      // Areas it takes from this sketch as one of several (an extrude using more than one sketch).
      const more = draftMore?.find((m) => m.sketch === feature.id);
      const own = draftId ? feature.id === draftSketch || !!more : true;
      const shades = !draftId
        ? selectedAreaShades(areaSelection, feature.id, data)
        : feature.id === draftSketch
          ? areaShades(data, draftAreas, taken)
          : more
            ? areaShades(data, more.areas, taken)
            : areaShades(data, [], taken).map((x) => (x === "used" ? "none" : x));
      return {
        sketch: feature.id,
        frame,
        outlines: areaOutlines(map),
        shades,
        areaAt: (p) => map.areaAt(p),
        ...(own ? {} : { faint: true }),
        // Another sketch that's hidden: only under the pointer, so it isn't drawn over the parts.
        ...(!own && !sketchVisible(feature, used) ? { hoverOnly: true } : {}),
      };
    });
    return { sets, mode: draftId && areaMode !== "off" ? areaMode : "nearest" };
  }, [followedAreas, draftId, draftSketch, draftAreas, draftMore, areaMode, areaSelection, used]);
  useEffect(() => viewportApi.current?.setPickAreas(pickAreas), [pickAreas]);
  // A hidden sketch's row under the pointer: shown while hovered (only then does the sketch scene change).
  const hoveredRow = useHoveredFeature();
  const hoveredSketch = useMemo(() => {
    const f = hoveredRow ? features.find((x) => x.id === hoveredRow) : undefined;
    return f && f.type === "sketch" && !f.suppressed && f.id !== selectedFeatureId && !sketchVisible(f, used) ? f.id : null;
  }, [hoveredRow, features, selectedFeatureId, used]);
  const others = useMemo(
    () => (inAssembly ? [] : visibleSketches(features, draft?.id ?? null, selectedFeatureId, sketchLinks, refDraft?.id ?? null, hoveredSketch)),
    [features, draft?.id, selectedFeatureId, inAssembly, refDraft?.id, sketchLinks, hoveredSketch],
  );
  const refEdges = draft ? sketchLinks[draft.id]?.edges : undefined;
  const sketchView = useSketchView();
  // Shift+P: construction geometry (and its own points) neither drawn nor picked.
  const hiddenIds = useMemo(
    () => (sketchData && sketchView.hideConstruction ? hiddenConstruction(sketchData, sketchSelection ?? []) : NO_HIDDEN),
    [sketchData, sketchSelection, sketchView.hideConstruction],
  );
  useEffect(() => viewportApi.sketch?.setHidden(hiddenIds), [hiddenIds, sketching]);
  // A badge or dimension under the pointer lights up what it ties (just the open sketch redrawn: hovering stays cheap).
  useEffect(() => viewportApi.current?.setSketchLit(sketchView.lit), [sketchView.lit]);
  useEffect(() => {
    const manager = viewportApi.current;
    if (!manager) return;
    if (!plane || !sketchData) {
      manager.setSketchScene(others, null);
      return;
    }
    const { analysis, failing } = sketchStatus(sketchData);
    manager.setSketchScene(others, {
      plane,
      data: sketchData,
      analysis,
      failing,
      selection: new Set(sketchSelection ?? []),
      refs: refEdges,
      hidden: hiddenIds,
      hideDimensions: !sketchView.dimensions,
    });
    // The theme changes the sketch colours, so redraw when it changes.
  }, [others, plane, sketchData, sketchSelection, theme, refEdges, hiddenIds, sketchView.dimensions]);

  return (
    <>
      <div ref={containerRef} className="viewport" data-testid="viewport" />
      <button
        type="button"
        className="iso-button"
        onClick={() => viewportApi.current?.setView("iso")}
        title="Isometric view (Shift+7)"
      >
        Isometric
      </button>
    </>
  );
}
