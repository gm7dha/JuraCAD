import type { RefEdge, SketchLinkInfo } from "../sketch/links";
import type { SketchPlane } from "../sketch/planes";
import type { MeshAnalysis, ThicknessEstimate } from "../geometry/meshCheck";
import type { EdgeRef, FaceRef, TopoPick } from "../geometry/topoRef";
import type { Measurement } from "../geometry/measureMath";
import type { Feature, MeshQuality, ViewKind } from "../model/types";
import type { BreakOutRequest, SectionRequest } from "../drawing/sections";
import type { BedLayout, PrintPartResult } from "../model/printCheck";

/** A copy of a part placed in an assembly, for exports and clash checks. */
export interface InstanceInput {
  id: string;
  partId: string;
  name: string;
  position: [number, number, number];
  /** Quaternion x, y, z, w. */
  rotation: [number, number, number, number];
  /** The part's mirror image (flipped across its own YZ plane before it's placed). */
  mirrored?: boolean;
  /**
   * Assembly features cutting this copy (src/assembly/assemblyFeatures.ts), level by level: the sketches and the
   * Extrude / Revolve (remove) and Hole features. Missing = none.
   */
  cuts?: CutStage[];
}

/**
 * One assembly level's features cutting a copy (see InstanceInput.cuts): the assembly's own, or those of a
 * sub-assembly it's inside — each in that level's coordinates, with where the copy sits there (its solved place;
 * an exploded view moves the cut copy on) and whether it's the part's mirror image there.
 */
export interface CutStage {
  features: Feature[];
  at: { position: [number, number, number]; rotation: [number, number, number, number] };
  mirrored?: boolean;
}

/** A drawing view's lines, in the view's own flat coordinates (mm; x right, y up on the paper). */
export interface ViewProjection {
  /** The view's kind, or "section:<id>" for a section view. */
  kind: string;
  /** Visible lines, each a flat list of points x0, y0, x1, y1… */
  visible: number[][];
  /** Lines hidden behind the part (drawn dashed). */
  hidden: number[][];
  /** Tangent edges (where a round meets a flat face smoothly): copies of those lines in `visible`, which are no corners to dimension. */
  tangent?: number[][];
  /** Circles and arcs, for dimensions. */
  circles: { cx: number; cy: number; r: number; hidden: boolean; full: boolean }[];
  /** Corner and end points, for dimensions to snap to. */
  points: number[];
  /** minX, minY, maxX, maxY — null when there's nothing to draw. */
  bounds: [number, number, number, number] | null;
  /** Centre lines of round faces seen from the side: x0, y0, x1, y1 each. */
  axes?: number[][];
  /** Detail views: drawn this many times bigger than the sheet's scale. */
  zoom?: number;
  /** Section views: the faces made by the cut, as triangles (x, y × 3 each). */
  cutFaces?: number[];
  /** Holes seen end-on (centre of the opening), for hole callouts. */
  holes?: ViewHole[];
  /** Threads on rods and in holes, drawn the standard way: thin lines (dashed when inside the part). */
  threadMarks?: { line: number[]; hidden: boolean }[];
  /** Holes seen from the side: where each starts and ends on the view, and its diameter (for thread symbols). */
  sideHoles?: { a: [number, number]; b: [number, number]; d: number }[];
  /** How far the part reaches front to back as the view sees it (mm), for broken-out cuts' depths. */
  depth?: number;
  /** Broken-out cuts on this view: each one's outline (x0, y0, x1, y1…, closed). */
  breakLines?: number[][];
  /** Flat pattern views: the bends, each a line across the pattern (x0, y0, x1, y1), its angle (degrees), inside radius, and whether it bends up. */
  bends?: { line: [number, number, number, number]; angle: number; radius: number; up: boolean; k?: number; allowance?: number }[];
  /** Flat pattern views on a sheet with a bend table: false = no list of the bends under the view's name (the table has them). Drawing only. */
  bendList?: false;
  /** Detail views: anything drawn on the view is kept inside this circle (centre x, y and radius, view mm). */
  clipCircle?: [number, number, number];
  /** Shortened views: bands taken out of the middle (added by the drawing, not the engine). */
  shorten?: { axis: 0 | 1; from: number; to: number }[];
}

/** A hole as seen on a view: where its opening is and its sizes (mm; angle in degrees). */
export interface ViewHole {
  cx: number;
  cy: number;
  d: number;
  through: boolean;
  depth: number;
  cbore?: { diameter: number; depth: number };
  csk?: { diameter: number; angle: number };
}

/** One Part Studio's features, for a rebuild. */
export interface StudioInput {
  id: string;
  features: Feature[];
  /** A Part Studio built again in another configuration: its variables, and what's added to its parts' ids ("@<configuration>"). */
  variables?: Record<string, number>;
  partSuffix?: string;
  /** Names for its parts instead of the design's (an old version being compared: its own names). */
  partNames?: Record<string, string>;
  /**
   * Edit in context (src/assembly/inContext.ts): other parts of an assembly shown in this Part Studio for reference,
   * placed relative to the part being edited. Sketches can sit on their faces and use their edges (by their ids here).
   * Missing = none.
   */
  contexts?: ContextInput[];
  /**
   * Shown rolled back while one of its features is edited (Onshape's "Final" off, src/model/finalPreview.ts):
   * the engine keeps its whole build aside meanwhile (for other studios, later features' problems, and closing).
   */
  preview?: boolean;
}

/** One context's parts, for the engine. */
export interface ContextInput {
  id: string;
  parts: {
    /** Its id in this Part Studio ("ctx:<context>:<key>"). */
    id: string;
    /** The part it shows, and the Part Studio that's in (built first). */
    partId: string;
    studioId: string;
    placement: { position: [number, number, number]; rotation: [number, number, number, number] };
    mirrored?: boolean;
  }[];
}

/** Display mesh for one part, ready to hand to three.js. */
export interface PartMesh {
  id: string;
  name: string;
  /** The Part Studio it belongs to. */
  studioId?: string;
  /** Built in another configuration (for assemblies): that configuration's id. */
  configuration?: string;
  /** IDs of the features that built or changed this part. */
  featureIds: string[];
  /** The feature that made each face (same order as faceGroups; "" = not known). Missing = none known. */
  faceMakers?: string[];
  /** Parts a feature merged into this one (an Add touching several parts), by the feature's id: their names. */
  joined?: { feature: string; names: string[] }[];
  vertices: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
  /** One entry per B-rep face: triangle-index range [start, start + count). */
  faceGroups: { start: number; count: number; faceId: number }[];
  /** Edge polylines as line segments (pairs of points). */
  lines: Float32Array;
  /** One entry per B-rep edge: vertex range in `lines`. */
  edgeGroups: { start: number; count: number; edgeId: number }[];
  /** What each face looks like (same order as faceGroups), so picks can be remembered across rebuilds. */
  faceRefs: FaceRef[];
  /** What each edge looks like (same order as edgeGroups). */
  edgeRefs: EdgeRef[];
  /** Sheet metal parts: the flat pattern (for laser cutting). */
  flat?: FlatPatternData;
  /** A surface: a thin skin with no inside (thicken or enclose it to make a solid). */
  surface?: boolean;
  /** Exact volume of a solid part (mm³), from the solid model rather than the display mesh — for weights. */
  volume?: number;
  /** A frame member: its profile, cut length and end cuts (for the cut list). */
  frame?: import("../model/frameTypes").FrameMemberInfo;
  /** A composite part: the parts grouped in it (separate solids inside it), shown under it in the Parts list. */
  members?: { id: string; name: string }[];
  /** Part Studio mate connectors this part owns (feature id, name, frame in the Part Studio), offered when it's mated in an assembly. */
  connectors?: PartConnector[];
}

/** A mate connector feature owned by a part (see PartMesh.connectors). */
export interface PartConnector {
  id: string;
  name: string;
  origin: [number, number, number];
  x: [number, number, number];
  z: [number, number, number];
}

/**
 * Where a Plane feature or mate connector is as built (see RebuildResult.followed): its plane — for a connector its
 * XY plane (u = X, v = Y, n = Z). The design keeps what was clicked; this is where that is now.
 */
export interface FollowedFrame {
  origin: [number, number, number];
  u: [number, number, number];
  v: [number, number, number];
  n: [number, number, number];
}

/** A sheet metal part laid out flat (mm): the outline to cut, holes, and where it bends. */
export interface FlatPatternData {
  outline: [number, number][];
  holes: [number, number][][];
  bendLines: [[number, number], [number, number]][];
  /** `allowance`: the strip's width in the flat (mm), angle × (radius + K-factor × thickness); missing on older results. */
  bends: { line: [[number, number], [number, number]]; angle: number; radius: number; up: boolean; allowance?: number }[];
  /** Cuts made in the part after it was a sheet (holes, notches…), as line pieces. */
  cuts?: [[number, number], [number, number]][];
  /** When present (sheets with tabs), every line to cut — outline, holes and cuts — instead of `outline`, `holes` and `cuts`. */
  boundary?: [[number, number], [number, number]][];
  thickness: number;
  radius: number;
  k: number;
  /** Features that changed the part after it was made from sheet (cuts and the like): not in the flat pattern. */
  notShown: string[];
}

export interface RebuildResult {
  parts: PartMesh[];
  /** Edit in context: the context parts of the Part Studios rebuilt (ids "ctx:…", `studioId` the studio they're shown in). Missing = none. */
  contextParts?: PartMesh[];
  /** The Part Studios whose context parts are all in `contextParts` (placed again, or now none); the others' are as before. */
  contextRebuilt?: string[];
  /** Feature ID → plain-English reason it failed. */
  featureErrors: Record<string, string>;
  /** Feature ID → something to tell about a feature that was built (e.g. an extra sketch it left out). Not a failure. */
  featureWarnings?: Record<string, string>;
  /** Feature ID → plain information about a feature that was built (what Simplify did, say). */
  featureNotes?: Record<string, string>;
  /** Move / copy features → the point they turn about, before the move (the part's centre, or the origin): where the 3D view draws the triad. */
  transformCentres?: Record<string, [number, number, number]>;
  /** Frames: the path pieces they follow from part edges and curve features, as built (for the dialog's corners). Missing = none. */
  framePaths?: Record<string, import("../model/frame").PathSeg[]>;
  /** Milliseconds the rebuild took in the worker. */
  durationMs: number;
  /** Part Studios that were rebuilt (`parts` holds only theirs); the others are as before. */
  rebuilt?: string[];
  /** Every Part Studio, in order. */
  studioOrder?: string[];
  /** Sketches on part faces or using part edges (by feature id): the face's edges, and where linked edges are now. */
  sketchLinks?: Record<string, SketchLinkInfo>;
  /**
   * Plane features that follow the model (the newer types, and any plane on one) and mate connectors, in every Part
   * Studio (configuration on show), whether rebuilt now or before: where each is as built. Shown and used instead of
   * what the design's numbers alone give (see framesOf's `built`); the design itself is never changed by a rebuild.
   */
  followed?: Record<string, FollowedFrame>;
  /** Curve features (Helix, Fit spline…) in every Part Studio (configuration on show): each as lines to draw (flat x, y, z…). */
  curves?: Record<string, number[][]>;
  /** Measured variables (by feature id) in every Part Studio (configuration on show): the value each came to. Missing = none. */
  measuredValues?: Record<string, import("../model/measuredVariable").MeasuredValue>;
}

export interface PartCheck {
  partId: string;
  name: string;
  /** OpenCascade's own geometry check (null if it couldn't run). */
  geometryValid: boolean | null;
  /** Exact volume from the solid model, mm³. */
  exactVolume: number | null;
  mesh: MeshAnalysis;
  /** Thinnest wall found (approximate), or null if it couldn't be measured. */
  thinnest: ThicknessEstimate | null;
  /** A surface (a skin with no inside), not a solid. */
  surface?: boolean;
  /** A composite part: how many parts it groups (its separate pieces are meant). */
  members?: number;
}

export interface CheckResult {
  parts: PartCheck[];
  /** Pairs of separate parts that occupy the same space. */
  overlaps?: { a: string; b: string; volume: number }[];
}

/**
 * How two placed parts in an assembly meet, as measured for the clash check
 * (src/kernel/clash.ts). Only pairs that overlap, or come within the
 * tolerance of each other, are measured.
 */
export interface ContactMeasure {
  a: string;
  b: string;
  /** a / b is a surface (a skin with no inside). When only one is, it's a. */
  surfaceA?: boolean;
  surfaceB?: boolean;
  /** Two solids: the volume they share (mm³) and that shared piece's surface area (mm²). */
  volume?: number;
  /** Two solids: the smallest side of the tightest (turned-to-fit) box round the shared piece (mm). */
  boxMin?: number;
  /** Two solids: the shared piece's area; a surface and a solid: how much of the surface is inside (mm²). */
  area?: number;
  /** A surface and a solid: how far inside the solid the surface goes (mm, about). */
  depth?: number;
  /** Two surfaces: the length of the lines they cross along (mm). */
  crossLength?: number;
  /** Parts that don't overlap: the gap between them (mm), within the tolerance (or the fit check's range). */
  gap?: number;
  /** The two parts' keys in the assembly (InstanceInput.id of a and b), so marked fits can find the pair. */
  ids?: [string, string];
  /**
   * The fit check only: a pin in a hole (round faces on one axis, side by side).
   * `radial` = the hole's radius less the pin's: the gap all round (negative when
   * the pin is bigger — an overlap that deep); `diameter` = the pin's (mm).
   */
  ring?: { radial: number; diameter: number };
  /** The fit check only: a pin beside a hole of about its size, parallel to it but `off` mm to one side (not lined up). */
  offAxis?: { radial: number; diameter: number; off: number };
}

export interface ExportResult {
  /** An assembly's features that couldn't be made or couldn't cut, in plain words (see InstanceInput.cuts). */
  cutNotes?: string[];
  /** Binary STL file contents. */
  stl: ArrayBuffer;
  triangleCount: number;
}

/**
 * An assembly for a STEP file with its structure kept (as Onshape exports
 * one): each part once, as a shared definition; each assembly (the one
 * exported, and every sub-assembly it uses) as a product whose components
 * point at parts or other assemblies, each with its own name and place.
 */
export interface StepTree {
  /** The key of the assembly exported (in `assemblies`). */
  root: string;
  /** Assemblies by key (an assembly's id): their names and what's in them. */
  assemblies: Record<string, { name: string; components: StepComponent[] }>;
  /** Part definitions by key: the built part (its mesh id), its name, whether it's the mirror image, and (a copy cut by the assembly's own features) its cuts (see InstanceInput.cuts) — when they take nothing away, the engine writes the shared plain definition `plain` (named `plainName`) instead. */
  parts: Record<string, { partId: string; name: string; mirrored?: boolean; cuts?: CutStage[]; plain?: string; plainName?: string }>;
}

/** One instance in a STEP assembly: its name, where it sits in its assembly, and the part or sub-assembly it shows (a key). */
export interface StepComponent {
  name: string;
  position: [number, number, number];
  /** Quaternion x, y, z, w. */
  rotation: [number, number, number, number];
  part?: string;
  assembly?: string;
}

export interface StepResult {
  /** An assembly's features that couldn't be made or couldn't cut, in plain words (see InstanceInput.cuts). */
  cutNotes?: string[];
  /** STEP file contents (exact shapes, millimetres). */
  step: ArrayBuffer;
  partCount: number;
}

/** For a multi-colour 3MF: faces with colours of their own (by part id) and the Bambu spools parts' colours were picked from. */
export interface FilamentColours {
  faceAppearance: import("../model/faceColours").FaceAppearance;
  partSpools?: Record<string, string>;
}

/** OBJ export: the .obj text and its .mtl (colours/finishes as materials). */
export interface ObjResult {
  obj: string;
  mtl: string;
  triangleCount: number;
  lostFaces?: number;
  cutNotes?: string[];
}

/** glTF binary export (.glb contents). */
export interface GlbResult {
  data: ArrayBuffer;
  triangleCount: number;
  lostFaces?: number;
  cutNotes?: string[];
}

export interface ThreeMfResult {
  /** An assembly's features that couldn't be made or couldn't cut, in plain words (see InstanceInput.cuts). */
  cutNotes?: string[];
  /** A multi-colour file (faces coloured): its filaments in number order. Missing = a plain file, as before. */
  filaments?: import("../geometry/filament3mf").Filament[];
  /** Face colours that couldn't be found on their parts (left in the part's own colour). */
  lostFaces?: number;
  /** .3mf file contents. */
  data: ArrayBuffer;
  triangleCount: number;
}

export type { Measurement } from "../geometry/measureMath";
import type { LaserOutline, LaserSource } from "../laser/sources";

/** A part to check or export for 3D printing, and which way is down onto the bed (model coordinates). */
export interface PrintCheckPart {
  partId: string;
  down: [number, number, number];
}

/** The limits a 3D-print check uses (mm and degrees). */
export interface PrintCheckSettings {
  overhangAngle: number;
  minWall: number;
  minHole: number;
  minPin: number;
}

export interface PrintExportResult extends ThreeMfResult {
  /** Where each part went on the bed. */
  layout: BedLayout;
}

/** Fillet / Chamfer features in the way of a Delete face (`blockers`), or that made the picked face (`makers`). */
export interface DeleteFaceBlockers {
  blockers: string[];
  makers: string[];
}

export type KernelRequest =
  | { type: "rebuild"; studios: StudioInput[]; variables: Record<string, number>; partNames?: Record<string, string> }
  | { type: "check"; quality: MeshQuality; partIds?: string[] }
  | { type: "exportStl"; partIds: string[]; quality: MeshQuality; instances?: InstanceInput[] }
  | { type: "exportStep"; partIds: string[]; colours?: Record<string, string>; instances?: InstanceInput[]; tree?: StepTree; faces?: FilamentColours }
  | { type: "clashes"; instances: InstanceInput[]; tolerance?: number; withGaps?: boolean; fitRange?: number; fitPairs?: [string, string][] }
  | { type: "assemblyCuts"; instances: InstanceInput[] }
  | { type: "project"; partIds: string[]; instances?: InstanceInput[]; views: ViewKind[]; hidden: boolean; sections?: SectionRequest[]; breakouts?: BreakOutRequest[]; tangent?: boolean }
  | { type: "measure"; picks: (TopoPick | import("../geometry/vertexRef").VertexPick)[]; instances?: InstanceInput[]; copies?: string[] }
  | { type: "measureParts"; partIds: string[]; instances?: InstanceInput[] }
  | { type: "massProperties"; partIds: string[]; instances?: InstanceInput[] }
  | { type: "unfold"; partId: string }
  | { type: "laserOutlines"; sources: LaserSource[] }
  | { type: "intersect"; partId: string; plane: SketchPlane; face?: FaceRef }
  | { type: "useEdge"; partId: string; ref: EdgeRef; plane: SketchPlane }
  | { type: "deleteFaceBlockers"; features: Feature[]; featureId: string; variables: Record<string, number> }
  | { type: "sketchCandidates"; studioId: string; sketchId: string; known?: number }
  | { type: "export3mf"; partIds: string[]; quality: MeshQuality; title: string; colours?: Record<string, string>; instances?: InstanceInput[]; faces?: FilamentColours }
  | { type: "exportObj"; partIds: string[]; quality: MeshQuality; title: string; mtlName: string; colours?: Record<string, string>; finishes?: Record<string, string>; instances?: InstanceInput[]; faces?: FilamentColours }
  | { type: "exportGlb"; partIds: string[]; quality: MeshQuality; title: string; colours?: Record<string, string>; finishes?: Record<string, string>; instances?: InstanceInput[]; faces?: FilamentColours }
  | { type: "printCheck"; parts: PrintCheckPart[]; settings: PrintCheckSettings }
  | { type: "exportPrint3mf"; parts: PrintCheckPart[]; bed: [number, number]; gap: number; quality: MeshQuality; title: string; colours?: Record<string, string>; faces?: FilamentColours };

export type KernelResponseBody =
  | { type: "rebuild"; result: RebuildResult }
  | { type: "check"; result: CheckResult }
  | { type: "exportStl"; result: ExportResult }
  | { type: "exportStep"; result: StepResult }
  | { type: "measure"; result: Measurement }
  | { type: "massProperties"; result: import("../model/massProps").PartMassProps[] }
  | { type: "unfold"; result: PartMesh | null }
  | { type: "laserOutlines"; result: LaserOutline[] }
  | { type: "intersect"; result: { edges: EdgeRef[] } | { error: string } }
  | { type: "useEdge"; result: { edge: RefEdge } | { error: string } }
  | { type: "deleteFaceBlockers"; result: DeleteFaceBlockers }
  | { type: "sketchCandidates"; result: { version: number; list?: RefEdge[] } | null }
  | { type: "export3mf"; result: ThreeMfResult }
  | { type: "exportObj"; result: ObjResult }
  | { type: "exportGlb"; result: GlbResult }
  | { type: "printCheck"; result: PrintPartResult[] }
  | { type: "exportPrint3mf"; result: PrintExportResult }
  | { type: "clashes"; result: ContactMeasure[] }
  | { type: "assemblyCuts"; result: AssemblyCutsResult }
  | { type: "project"; result: ViewProjection[] };

/** An assembly's copies as its own features cut them (see GeometryEngine.assemblyCuts). */
export interface AssemblyCutsResult {
  /** Each cut copy's mesh (id = its key in the assembly), in its part's own coordinates. */
  meshes: PartMesh[];
  /** The copies that lost material. */
  cut: string[];
  /** Which copies each assembly feature took material from (by feature id). */
  reached: Record<string, string[]>;
  /** Assembly features that couldn't be made, by id: why. */
  errors: Record<string, string>;
}

/** Messages sent from the main thread to the worker. */
export type ToWorker = { id: number; request: KernelRequest };

/** Sent to the worker first, when the app is asked to keep nothing between rebuilds (client.ts `rebuildCacheOff`). */
export const NO_REBUILD_CACHE = { noRebuildCache: true } as const;

/** Messages sent from the worker back to the main thread. */
export type FromWorker =
  | { kind: "ready" }
  | { kind: "fatal"; error: string }
  | { kind: "response"; id: number; ok: true; body: KernelResponseBody }
  | { kind: "response"; id: number; ok: false; error: string };
