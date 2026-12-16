import type { AreaPick } from "../sketch/areas";
import type { FastenerKind } from "./fasteners";
import type { TopoPick } from "../geometry/topoRef";
import type { VertexPick, VertexRef } from "../geometry/vertexRef";
import type { Variable } from "./variables";
import type { NamedView } from "./namedViews";
import type { DisplayState } from "./displayStates";
import type { Configuration } from "./configurations";
import type { HoleFit, HoleKind } from "./holes";
import type { FitName, PrintFits } from "./printSettings";
import type { DraftDef } from "./draftDef";
import type { SketchPlane } from "../sketch/planes";
import type { SketchData } from "../sketch/types";
import type { Placement } from "../assembly/math";
import type { SketchLineRef } from "./patternRefs";
import type { FinishId } from "./finishes";
import type { LibraryInsert } from "../library/types";
import type { MeasuredDef } from "./measuredVariable";

/** The kinds of feature JuraCAD can build. */
export type FeatureType = "box" | "cylinder" | "sphere" | "sketch" | "extrude" | "revolve" | "fillet" | "chamfer" | "shell" | "mirror" | "linearPattern" | "circularPattern" | "curvePattern" | "hole" | "transform" | "import" | "sweep" | "loft" | "text" | "plane" | "boolean" | "split" | "thicken" | "rib" | "draft" | "moveFace" | "replaceFace" | "deleteFace" | "thread" | "deletePart" | "fastener" | "coil" | "sheetMetal" | "flange" | "hem" | "tab" | "fullRound" | "derived" | "wrap" | "fill" | "enclose" | "offsetSurface" | "extendSurface" | "ruled" | "cornerBreak" | "bend" | "jog" | "simplify" | "mateConnector" | "composite" | "modifyFillet" | "frame" | "trimFrame" | "gusset" | "curve" | "boundary" | "faceBlend" | "variable";

/**
 * A construction plane: a set distance from a plane or flat face ("offset"),
 * tilted about one of its directions ("angle"), or halfway between two
 * parallel faces ("midplane").
 */
export interface PlaneOptions {
  mode: "offset" | "angle" | "midplane" | PlaneMoreMode;
  ref: SketchPlane;
  /** Midplane: the second face. */
  ref2?: SketchPlane;
  /** Angle: tilt about the reference's across (u) or up (v) direction. */
  axis: "u" | "v";
  /**
   * Onshape's other plane types (missing for offset / angle / midplane): the points it goes through — one for
   * "point", "pointNormal" and "curvePoint", three for "threePoint", three or more for "fit".
   */
  points?: GeomPick[];
  /** Point normal: what it's square to. Line angle: the line it turns about. Curve point: the edge (`points[0]` is on it). */
  line?: GeomPick;
  /** Curve point: how far along the edge, 0…1 (missing = halfway). */
  position?: number;
  /** Turned over (its normal the other way). */
  flip?: boolean;
}

/**
 * Onshape's other Plane types: through a point parallel to `ref` ("point"), through a point square to a line
 * ("pointNormal"), through a line turned by an angle ("lineAngle"), through three points ("threePoint"), square
 * to an edge at a place along it ("curvePoint") and the best fit through points ("fit").
 */
export type PlaneMoreMode = "point" | "pointNormal" | "lineAngle" | "threePoint" | "curvePoint" | "fit";

/**
 * A point, line or direction clicked for a Plane feature (or a Part Studio mate connector), kept as numbers as last
 * found (`p`, `dir`) and followed when the model changes through what it's on: a part's edge or face (`pick`), a
 * sketch's point or line, a mate connector, or one of the X/Y/Z axes.
 */
export interface GeomPick {
  /** The point (on a line: a point on it). */
  p: [number, number, number];
  /** Along a line or edge, or a flat face's normal / a round face's axis. Missing for a plain point. */
  dir?: [number, number, number];
  /** A part's edge or face it's on. With an edge, `end` says which point: an end ("a"/"b", a corner) or the middle. */
  pick?: TopoPick;
  end?: "a" | "b" | "mid";
  /** A point of a sketch (`point`: its id, or "origin"). */
  sketchPoint?: { sketch: string; point: string };
  /** A line of a sketch. */
  sketchLine?: SketchLineRef;
  /** A mate connector feature (its origin, or its Z axis for a line). */
  connector?: string;
  /** The X, Y or Z axis through the origin. */
  axis?: "x" | "y" | "z";
  /** A curve feature (Helix, Fit spline…): with `end` "a"/"b" one of its ends, else a point or place along it. */
  curve?: string;
  /** A corner (vertex) of a part, found again each rebuild (see geometry/vertexRef.ts). */
  vertex?: VertexPick;
}

/**
 * Sweep's further choices, as Onshape's Sweep (see model/sweepOptions.ts). All missing = as before: the profile turns
 * with the path, twisted by the "twist" box (degrees).
 */
export interface SweepOptions {
  /** Profile control "Keep profile orientation": the profile faces the same way all along (no twist). */
  lockOrientation?: boolean;
  /** Profile control "Lock profile direction": the profile keeps the same angle to this direction (a line, edge, axis, flat face or mate connector). */
  lockDirection?: GeomPick;
  /** How the twist is given: missing = an angle (the "twist" box), "turns" (the "turns" box), "pitch" (the "pitch" box: mm per turn). */
  twistBy?: "turns" | "pitch";
  /** The twist turns the other way. */
  opposite?: boolean;
  /** Changes size along the path: the "scale" box is the size at the path's end compared with the profile's. */
  scaled?: boolean;
  /** A flat face of a part as the profile, instead of a sketch's shapes. */
  face?: TopoPick;
  /** Profile control "Lock profile faces": the profile keeps the same angle to these faces of a part (the path must be their edges). */
  lockFaces?: TopoPick[];
  /** What a click in the view chooses while the dialog is open (not saved). */
  picking?: "face" | "direction" | "lockFaces";
}

/**
 * A loft's further choices, as Onshape's Loft. `profiles` is the sections in order when any isn't a whole sketch (a
 * picked area of a sketch, a flat face of a part, a point as the first or last); `sections` then still lists the
 * sketches among them, so code that only reads `sections` sees every sketch used. Missing = each of `sections`.
 */
export interface LoftDef {
  profiles?: LoftProfile[];
  /** How the loft leaves its first section and arrives at its last (missing = free). */
  start?: LoftEnd;
  end?: LoftEnd;
  /** A curve the sections' outlines touch, which the loft follows (scaling the shapes to keep touching it). */
  guide?: LoftCurve;
  /** A curve the loft runs along between its sections. */
  path?: LoftCurve;
  /** Line up the corners as set by each section's `turn` (Onshape's Match connections), instead of automatically. */
  matchCorners?: boolean;
  /** Back round to the first section (a closed ring of sections). */
  periodic?: boolean;
  /** More guide curves besides `guide` (Onshape takes several): the outlines between the shapes are bent to pass through every one. */
  moreGuides?: LoftCurve[];
  /** Onshape's Connections: each set is a point on each shape (a sketch point or a part's corner) that join along the loft. */
  connections?: LoftConnection[];
  /**
   * What a click in the 3D view chooses while the dialog is open (missing = a face, as a section; "start"/"end" a corner as
   * the first/last section; "newSectionEdges"/"sectionEdges" part edges for a new / the last edges section; "startDir"/"endDir"
   * the direction of a "direction" end).
   */
  picking?: "profile" | "start" | "end" | "guide" | "path" | "newSectionEdges" | "sectionEdges" | "startDir" | "endDir" | `moreGuide:${number}` | `connection:${number}`;
}

/** One of a loft's Connections: a point on each shape it joins (each found on the shape it lies on, so order doesn't matter). */
export interface LoftConnection {
  points: GeomPick[];
}

/** One section of a loft: a sketch (or one picked area of it), a flat face of a part, or a point. */
export type LoftProfile =
  | { sketch: string; areas?: AreaPick[]; turn?: number }
  | { face: TopoPick; turn?: number }
  | { point: GeomPick }
  /** Part edges joined end to end (open ones only for a surface loft). */
  | { edges: TopoPick[] };

/** How a loft meets an end: square to the section, a rounded tip (a point), or carrying on from a face's neighbours. */
export interface LoftEnd {
  /**
   * normal: square to the shape; tangent: a point's rounded tip; matchTangent/matchCurvature: carrying on from a face's
   * neighbours; profileTangent: flaring out (or in) along the shape's own plane; direction: leaving along `towards`.
   */
  kind: "normal" | "tangent" | "matchTangent" | "matchCurvature" | "profileTangent" | "direction";
  /** "direction": the line, edge, face (its normal), axis or mate connector (its Z) it leaves along. */
  towards?: GeomPick;
  /** How far the condition reaches (Onshape's magnitude; missing = 1). */
  magnitude?: number;
}

/** A guide or path: one run of curves in a sketch, or edges of parts. */
export type LoftCurve =
  | { sketch: string }
  | {
      edges: TopoPick[];
      /** A guide's continuity (Onshape's): "matchTangent" = the loft leaves the guide carrying on the face beside these edges. Missing = it only passes through. */
      continuity?: "matchTangent";
      /** Match the edges' other face (a solid's edge has two; missing = the one the loft doesn't sit on, else the first). */
      otherFace?: boolean;
    }
  | { curve: string };

/** Where a Part Studio mate connector sits and which part it belongs to (Onshape's Mate connector feature). */
export interface MateConnectorDef {
  /** On a part's face or edge (at `spot`, as assembly connectors), a sketch point, or a plane (at its origin). */
  at: GeomPick & { spot?: ConnectorSpot; point?: [number, number, number] };
  /** On a plane: which one (Top/Front/Right or a Plane feature). */
  plane?: SketchPlane;
  /** The part it belongs to ("owner part"): offered when that part is mated in an assembly. Missing = the part it's on. */
  owner?: string;
  /** Z turned over (about its X). */
  flipZ?: boolean;
  /** Where it was last found, before the moves and turns typed (kept up to date as the model changes). */
  base: TransformFrame;
}

/**
 * Move / copy's way of moving (Onshape's Transform types). "free" (also when
 * missing, as in older designs): turn about X, Y and Z, then move along them —
 * typed, or by dragging the triad.
 */
export type TransformMode = "free" | "xyz" | "distance" | "line" | "rotate" | "mates" | "scale";

/** A frame kept by Move / copy: where it is, and its X and Z directions (Y = Z × X). */
export interface TransformFrame {
  origin: [number, number, number];
  x: [number, number, number];
  z: [number, number, number];
}

/** Move / copy (Transform): which part, how it moves, and what was clicked for it. */
export interface TransformDef {
  partId?: string;
  /** Older designs' single turning axis (read into rx/ry/rz when opened). */
  axis: Axis;
  about: "origin" | "centre";
  copy: boolean;
  /** Missing = "free" (the original way, exactly as before). */
  mode?: TransformMode;
  /**
   * "Move triad": where the triad was put (a face, an edge, a corner or a plane) and how it's turned, kept as it was
   * when clicked. Moves and turns go along and about its directions, through its origin. Missing = at the part's
   * centre (or the origin), along X, Y and Z — as before.
   */
  triad?: TransformFrame;
  /** Translate by distance / Rotate: the triad's X, Y or Z (missing = X for a distance, Z for a turn), or a clicked edge or face (kept as clicked). */
  along?: { axis: Axis } | { dir: [number, number, number]; through: [number, number, number] };
  /** Translate by line: the clicked edge's ends (the move is from a to b). */
  line?: { a: [number, number, number]; b: [number, number, number] };
  /** Transform by mate connectors: the spot on the part, and where it goes. */
  from?: TransformFrame;
  to?: TransformFrame;
  /** Transform by mate connectors: a Part Studio mate connector feature (its id) instead of `from` / `to` (followed as the model changes). */
  fromConnector?: string;
  toConnector?: string;
  /** The other way (distance, line, turn), or (mate connectors) turned over. */
  flip?: boolean;
  /** What a click in the 3D view chooses (missing = the part). */
  picking?: "part" | "triad" | "along" | "line" | "from" | "to";
}

/**
 * Join parts into one ("union"), cut some parts with others ("subtract"), or
 * keep only where parts overlap ("intersect"), like Onshape's Boolean.
 */
export interface BooleanOptions {
  op: "union" | "subtract" | "intersect";
  /** The parts joined or intersected, or (subtract) the parts that are cut. */
  targets: string[];
  /** Subtract: the parts that do the cutting. */
  tools: string[];
  /** Subtract: keep the cutting parts too (otherwise they're used up). */
  keepTools: boolean;
  /** Which list a click in the 3D view adds to (subtract). */
  picking?: "targets" | "tools";
}

/** Split a part in two along a plane (or keep just one side). */
export interface SplitOptions {
  partId?: string;
  plane: SketchPlane;
  /** Split with a surface part (picked by clicking it) instead of the plane. */
  toolPartId?: string;
  /** Keep both pieces as separate parts, or only the piece on the plane's front (normal) or back side. */
  keep: "both" | "front" | "back";
  /** What a click in the 3D view picks ("faces"/"edges": Split face's faces to split, or the edges to split them along). */
  picking?: "part" | "plane" | "faces" | "edges";
  /**
   * Onshape's Split type "Face": divide faces of a part (`Feature.picks`, kind face) instead of cutting the part,
   * along `plane`, the curves of the feature's `sketchRef` (pushed along the sketch's normal) or edges lying on
   * them (`Feature.picks`, kind edge) — `tool`, missing = the plane. The part keeps its shape and gets more faces.
   * Missing = Split part, as before (then `tool` is ignored).
   */
  mode?: "face";
  tool?: "plane" | "sketch" | "edges";
}

export interface HoleOptions {
  sketchRef?: string;
  kind: HoleKind;
  /** Screw size such as "M4", or "Custom". */
  standard: string;
  fit: HoleFit;
  /**
   * How deep: a set depth, right through (one way; `bothWays` for both), or
   * through the first wall the drill meets ("upToNext").
   */
  end: "blind" | "throughAll" | "upToNext";
  /** Drill out of the face instead of into it. */
  flip: boolean;
  /** Tapped holes: cut a real helical thread into the wall (for 3D printing) instead of just the tap-drill hole. */
  modelThread?: boolean;
  /** Through all: drill both ways from the sketch (for a sketch on a plane inside the part). Off: one way, as Onshape. */
  bothWays?: boolean;
  /**
   * Only while the Hole dialog is open: a printed fit chosen before the design has the fit_* variables.
   * On Accept the variables are added and the size becomes "<nominal> + fit_<fit>" (one undo step); never saved.
   */
  printedFit?: { fit: FitName; nominal: string; fits: PrintFits };
}

/** A STEP or STL file brought in from another program, kept inside the design. */
export interface ImportedFile {
  fileName: string;
  format: "step" | "stl";
  /** STEP: the file's text. STL: the file's bytes in base64. */
  data: string;
  /** STL files have no units: what one unit in the file means. STEP files say for themselves. */
  units: "mm" | "in";
  /** STL files too detailed to be a solid are reduced when imported: how many triangles the file had (missing = as it was). */
  reducedFrom?: number;
  /** A 3MF or OBJ file, read as triangles and kept as a binary STL (`format` "stl"; missing = the file was an STL itself). */
  from?: "3mf" | "obj";
  /**
   * A 3MF's own unit, as millimetres per unit, when it isn't millimetres: its numbers are already in millimetres in
   * `data`; File units are taken relative to this (missing = millimetres, as for OBJ).
   */
  unitMm?: number;
}

/** Import's "File units" (Onshape's): what one unit in the file is taken to be, instead of what the file says. */
export type ImportUnit = "mm" | "cm" | "m" | "in" | "ft";

/** A world axis, for patterns. */
export type Axis = "x" | "y" | "z";

/**
 * Move face (Onshape's): "offset" moves each picked face out (or in, with a minus distance) along its own normal —
 * curved faces too (a hole's wall offset −0.2 makes the hole 0.4 bigger across); "translate" moves flat faces along a
 * direction by the distance; "rotate" turns flat faces about an axis by the angle. The direction / axis is `along`
 * (picked in the 3D view and followed as the part changes: a straight edge or a flat face's normal for Translate; a
 * straight edge, a round edge or a round face's axis for Rotate), else `axis` (X/Y/Z through the origin; missing = Z).
 */
export interface MoveFaceDef {
  mode: "offset" | "translate" | "rotate";
  axis?: Axis;
  along?: TopoPick;
  /** The other way along the direction (Translate), or the other way round (Rotate). */
  flip?: boolean;
  /** While the dialog is open: a click in the 3D view picks the direction / axis instead of faces. Not saved. */
  picking?: "along";
}

/**
 * How an extrude runs: one way from the sketch (optionally flipped), equally
 * both ways, right through, or up to something — a face (flat or curved), the
 * next face it meets, a corner (vertex) or a part.
 */
export type ExtrudeEnd = "blind" | "symmetric" | "throughAll" | "upToFace" | "upToNext" | "upToVertex" | "upToPart";

/**
 * How a feature's solid combines with what's already there (like Onshape's
 * New / Add / Remove):
 *  - new:    becomes a new part
 *  - add:    merges into the most recent part
 *  - remove: is cut away from the most recent part
 */
/** What a feature does with its solid: a new part, added to the latest part, cut from it, or kept only where they overlap. */
export type Operation = "new" | "add" | "remove" | "intersect";

/** Variable fillet: one radius at one place on a picked edge. */
export interface FilletRadiusPoint {
  /** The picked edge it's on: that pick's part and its `ref.mid` (so the point goes when the pick does). */
  part: string;
  edge: [number, number, number];
  /** Where along the edge: a share of its length, from the end the pick calls `a` (0) to its `b` (1). */
  at: number;
  /** The radius there: a number or an expression, like the other boxes. */
  radius: string;
}

/** Variable fillet's settings. */
export interface VariableFillet {
  points: FilletRadiusPoint[];
  /** Straight between the points (Onshape's "Smooth transition" off). */
  straight?: true;
}

/**
 * A hem's type (Onshape's Hem). "straight": folded right back, flat against the
 * sheet (`flattened`, the `gap` param apart) or round an inner `radius`, its
 * `length` measured from the outside of the fold to its end. "rolled": the edge
 * rolled round an inner `radius` by the `rollAngle` param (more than 180°), with
 * no flat part. `alignment` "outer": the wall is cut back so the fold's outside
 * lines up with where the edge was (the sheet keeps its size); "inPlace"
 * (missing): the fold starts at the edge.
 */
export interface HemDef {
  kind: "straight" | "rolled";
  flattened?: boolean;
  alignment?: "inPlace" | "outer";
}

export interface Feature {
  /** Permanent ID, never reused. */
  id: string;
  /** Name shown in the feature list, e.g. "Box 1". */
  name: string;
  type: FeatureType;
  operation: Operation;
  /** When true the feature is skipped during rebuild (greyed out in the list). */
  suppressed: boolean;
  /** The folder it's shown in, in the feature list (just for tidiness; doesn't change the model). */
  folder?: string;
  /**
   * Sketches and Plane features: shown in the 3D view (true) or hidden (false),
   * set with the eye in the feature list. Missing = automatic, as in Onshape: a
   * plane is shown, and a sketch is shown until a feature uses it (see visibility.ts).
   */
  visible?: boolean;
  /** Parameter values as typed, e.g. { width: "20", height: "10 + 5" }. */
  params: Record<string, string>;
  /** Sketch features: where the sketch is and what's drawn. A null plane means "not chosen yet". */
  sketch?: { plane: SketchPlane | null; data: SketchData };
  /** Extrude, revolve and sweep (its profile): the sketch feature to use. */
  sketchRef?: string;
  /**
   * Extrude, revolve and sweep: the areas of the sketch to use, each remembered
   * by a point inside it (sketch mm) and its size (mm²; older picks have just
   * the point), matched again on rebuild (see `matchArea`). Missing or empty:
   * every closed shape.
   */
  areas?: AreaPick[];
  /**
   * Extrude, revolve, sweep and hole: Onshape-style parts. With New, each
   * separate piece is its own part; with Add, each piece joins every part it
   * touches (merged into the oldest), or is a new part if it touches none;
   * with Remove (and holes), it cuts every solid part it reaches. Set on
   * features made since this was added; missing (older files) keeps the old
   * rules (one part; Add and Remove work on the latest part), so old designs
   * rebuild exactly as before.
   */
  apart?: boolean;
  /**
   * Extrude, revolve and sweep made since v0.29: Intersect keeps, in every
   * solid part the feature reaches, only the overlap (as Remove cuts every part
   * it reaches). Missing (older files): Intersect works on the latest part only.
   */
  intersectAll?: boolean;
  /**
   * Onshape's "Merge scope" (src/model/mergeScope.ts): the parts (ids) an Add
   * may join, or a Remove / Intersect / Hole may cut — the rest are left
   * alone (a piece touching none of them is a new part). Followed through
   * merges. Patterns and mirrors of features: the parts their copies change.
   * Missing = "Merge with all" (the usual rules, exactly as before).
   */
  mergeScope?: string[];
  /** The dialog's merge-scope box is taking clicks (never saved; not sent to the engine). */
  mergeScopePicking?: boolean;
  /** Fillet/Chamfer: clicking edges on the part as it was before the feature (never saved; see edgePicking.ts). */
  edgesPicking?: boolean;
  /** Engine only, while `edgesPicking`: built and checked, but the parts left as they were. */
  edgesCheck?: boolean;
  /**
   * Extrude, revolve and sweep (solids): areas from other sketches as well as
   * `sketchRef`'s (as Onshape lets one feature use regions of several
   * sketches). Each is made from its own sketch with the same settings: an
   * extrude the same depth, a revolve round the axis chosen in `sketchRef`
   * (which must lie in that sketch's plane), a sweep along the same path.
   * Missing: just `sketchRef`.
   */
  moreAreas?: { sketch: string; areas: AreaPick[] }[];
  /** Sweep and Curve pattern: the sketch whose lines and arcs make the path, or a curve feature (Helix, Fit spline…). */
  pathRef?: string;
  /** Sweep and Curve pattern: part edges picked as the path instead (joined end to end), as Onshape lets you. */
  pathEdges?: TopoPick[];
  /** Curve features (Onshape's Helix, Projected, Bridging, Composite, Fit spline and Intersection curves): what kind and what they're made from. */
  curve?: CurveDef;
  /**
   * Sweep: how the profile is carried. `lockOrientation` keeps it facing the
   * same way all along, like Onshape's "Keep profile orientation" (then any
   * twist is ignored). Missing: it turns to follow the path, as before.
   * (The twist itself is the "twist" box, in degrees.)
   */
  sweepControl?: SweepOptions;
  /** Loft: the sketches to pass through, in order. */
  sections?: string[];
  /**
   * Loft: straight sides from each shape to the next (OpenCascade's ruled loft), instead of one smooth surface through
   * them all — so stacked outlines make sharp steps and exact 45° slopes (the Gridfinity profiles). Missing = smooth.
   */
  loftRuled?: boolean;
  /** Loft: Onshape's further choices (sections of other kinds, end conditions, a guide or path…). Missing = a plain loft through `sections`. */
  loft?: LoftDef;
  /** Text: what it says, where it goes, and how. */
  text?: {
    value: string;
    plane: SketchPlane | null;
    bold: boolean;
    flip: boolean;
    /** Round (cylinder) face the text wraps around, instead of a plane. */
    face?: TopoPick;
  };
  /** Extrude features: one way or symmetric, and whether to flip. */
  extrude?: {
    end: ExtrudeEnd;
    flip: boolean;
    /**
     * Up to face: the face to stop at (flat or curved). Up to vertex: an edge,
     * whose end `upToEnd` ("a" or "b", as in the edge's ref) is the corner.
     * Up to part: any face of the part.
     */
    upTo?: TopoPick;
    upToEnd?: "a" | "b";
    /** Up to vertex: a corner clicked as itself (newer than `upTo` + `upToEnd`, which still work); wins over them. */
    upToCorner?: VertexPick;
    /** One way (blind): also extrude the other way from the sketch, by the second depth (`depth2`). */
    second?: boolean;
    /**
     * Flat faces of parts extruded instead of a sketch's areas (Onshape's faces in Extrude's profile box): each face's
     * outline and holes, along the first face's outward normal (into the part for Remove/Intersect; `flip` reverses).
     * Missing = the sketch, as before. Found again each rebuild as other face picks are.
     */
    faces?: TopoPick[];
  };
  /** Revolve features: the line to spin around ("vertical"/"horizontal" sketch axes, or a sketch line id) and which way. */
  revolve?: {
    axis: string;
    flip: boolean;
    /** Spin both ways from the sketch, half the angle each way. */
    symmetric?: boolean;
    /** Two directions (Onshape's): also spin the other way from the sketch, by the second angle (`angle2`). Not with `symmetric`. */
    second?: boolean;
  };
  /**
   * Chamfer: an equal bevel (missing), two different distances, or a distance
   * and an angle. The first distance runs along the face that was clicked (or,
   * for an edge, the face beside it that faces most upwards); `flipSide` swaps.
   */
  chamferType?: "twoDistances" | "distanceAngle";
  /** Hole features: where (the points and circle centres of a sketch) and what kind. */
  hole?: HoleOptions;
  /** Plane features: where the plane is. */
  planeDef?: PlaneOptions;
  /** Mate connector features: where it sits and which part owns it. */
  connector?: MateConnectorDef;
  /** Boolean features: which parts, and what to do with them. */
  /** Delete part: the parts it removes from the Part Studio. */
  deleteParts?: string[];
  /** Simplify part: the parts it tidies into real faces. */
  simplifyParts?: string[];
  /**
   * Import and Simplify part: tidy triangles (and faces split into pieces) into real flat and round faces,
   * matching within this tolerance. Missing on an Import = brought in as it is (as before).
   */
  simplify?: import("./simplify").SimplifyLevel;
  /** Fastener: which standard part, and whether its thread is modelled. */
  /** Extrude, Revolve, Sweep, Loft: make a thin surface (a skin with no inside) instead of a solid. */
  surface?: boolean;
  /**
   * Extrude, Revolve, Sweep (solids): Onshape's "Thin" — a wall along the sketch's lines and curves (open or
   * closed) instead of filling its closed shapes; `thickness` (and `thickness2`, the other side) in params.
   * `midPlane`: centred on the curves (the whole thickness, half each side). `flip`: swap the sides. Missing = solid.
   */
  thin?: { midPlane?: boolean; flip?: boolean };
  /** Derived: a part from another Part Studio (its id there), brought into this one. */
  derived?: { studioId: string; partId: string };
  fastener?: { kind: FastenerKind; size: string; threaded: boolean };
  booleanDef?: BooleanOptions;
  /** Split: which part, and the plane that cuts it in two. */
  splitDef?: SplitOptions;
  /** Thicken, Rib and Draft: which way. */
  flipSide?: boolean;
  /**
   * Modify fillet (Onshape's): the rounded faces picked (`picks`) are taken off, putting the sharp edge back
   * (`remove`), or given the new `radius` (missing `remove`). `noPropagate`: only the picked faces, not the
   * rounded faces of the same radius running on from them (Onshape's "Propagate", on unless this is set).
   */
  modifyFillet?: { remove?: boolean; noPropagate?: boolean };
  /**
   * Wrap (Onshape's): the shapes rolled exactly onto the round face (src/model/wrap.ts, src/kernel/wrap.ts). Missing = the
   * first Wrap (shapes laid on flat patches, centred on the face's middle), built exactly as before.
   */
  wrap?: WrapDef;
  /** Move face (Onshape's Offset / Translate / Rotate types). Missing = the original Move face (flat faces pushed out along their normals). */
  moveFace?: MoveFaceDef;
  /** Fillet and Chamfer: round (bevel) every edge of the parts the picks are on, whatever was picked on them (Onshape's picking a whole part). */
  allEdges?: boolean;
  /**
   * Fillet, Onshape's "Variable": radii set at points on the picked edges (`points`; see src/model/variableFillet.ts),
   * the fillet changing smoothly between them (or in straight steps, `straight`). Edges without points keep the main
   * radius; so do the ends of a run of edges with no point there. Missing = the ordinary fillet.
   */
  variableFillet?: VariableFillet;
  /** A measured variable (feature "variable"; see src/model/measuredVariable.ts): its name, what it measures and what was picked. */
  measured?: MeasuredDef;
  /** Delete face: leave the hole open instead of healing it (a solid part becomes a surface). */
  leaveOpen?: boolean;
  /** Corner break: round the corners off (missing) or cut them off straight. */
  breakStyle?: "chamfer";
  /** Fill: meet the faces beside the edges smoothly (tangent to them) instead of at an angle. */
  continuity?: "tangent";
  /** Boundary surface: its curves each way (missing on every other feature). */
  boundary?: BoundaryDef;
  /** Face blend: side 2's faces and its other choices (side 1 is `picks`). */
  blend?: FaceBlendDef;
  /** Thicken: half the thickness each side of the face or surface (then which way doesn't matter). */
  bothSides?: boolean;
  /** Shell: hollow the part closed inside, keeping every face (no opening), whatever faces are picked. (Shell's `flipSide` puts the walls outside the part.) */
  hollow?: boolean;
  /** Flange: close the corners where these flanges meet other full-length right-angle flanges. */
  closeCorners?: boolean;
  /** Flange and Hem: mitre the corners where these meet flanges or hems on the next edges (trimmed along the corner's diagonal, `cornerGap` apart). */
  mitreCorners?: boolean;
  /** Extend surface: how far — up to a face (a flat face counts as its whole plane) or a solid part, instead of by a distance; `target` is a face picked on it. */
  extendTo?: { mode: "face" | "part"; target?: TopoPick };
  /**
   * Sheet metal: turn a part into sheet metal (Onshape's Convert) instead of
   * making one from a sketch — `picks` are its flat faces (the walls; the
   * first is the one that stays put in the flat pattern) and the edges where
   * two of them meet to leave open (rips). `flipSide` puts the metal outside
   * the faces instead of inside the part.
   */
  sheetConvert?: boolean;
  /**
   * Never saved: set only on the copy of an open "From a part" dialog's
   * feature that the engine builds, so the part is checked (errors and notes
   * shown) but left as it was, to keep clicking its faces (see convertPreview).
   */
  sheetConvertCheck?: boolean;
  /** Bend and Jog: keep the other side of the line still (normally the smaller piece moves). */
  keepOtherSide?: boolean;
  /** Flange: the shape of the bend relief notches (missing = rectangle) and the relief cut where flanges meet at a corner. */
  reliefShape?: "rectangle" | "round" | "tear";
  cornerRelief?: "round" | "square";
  /** Flange: where it goes — bent off the edge (missing), or its outside or inside face flush with the edge (the sheet keeps its size). */
  flangePosition?: "outside" | "inside";
  /** Hem (Onshape's): its type and how it lines up with the edge. Missing = the first Hem (straight, its length the folded-over part's own, bent off the edge). */
  hemDef?: HemDef;
  /** Tab: cut the tab's shape out of other walls it runs into (Onshape's Subtract from walls). Missing = joined on as it is. */
  tabSubtract?: boolean;
  /**
   * Replace face: the flat face or plane the picked faces are moved onto
   * (null until one is picked), and what a click in the 3D view picks.
   */
  replaceDef?: { target: SketchPlane | null; picking?: "faces" | "target" };
  /** Draft: the neutral plane (the faces pivot where they meet it; the part pulls out along its normal). Ruled surface: the strips run along this plane's normal. */
  neutral?: SketchPlane;
  /** Draft's further choices (Onshape's: tangent propagation, every side face, Parting line); missing = the first Draft exactly. */
  draftDef?: DraftDef;
  /** Transform: move and/or turn a part (or a copy of it). */
  transform?: TransformDef;
  /**
   * Linear and circular patterns: the features to repeat, and along or around
   * which axis (a circular pattern's axis passes through its cx, cy, cz).
   * Linear: `axis2`/`flip2` are the second direction of a grid (with `count2`
   * rows, `spacing2` apart).
   */
  pattern?: {
    sources: string[];
    axis: Axis;
    flip: boolean;
    follow?: boolean;
    axis2?: Axis;
    flip2?: boolean;
    /**
     * Picked in the 3D view instead of `axis`: a linear pattern's direction
     * (a straight edge, or a flat face's normal); a circular pattern's axis
     * (a round face or edge, or a straight edge). Followed as the part changes.
     */
    along?: TopoPick;
    /** Linear grid: the second direction picked in the 3D view instead of `axis2`. */
    along2?: TopoPick;
    /** A sketch line instead of `axis`/`along`: a linear pattern goes along it (as drawn), a circular one round it. */
    line?: SketchLineRef;
    /** Linear grid: the rows go along this sketch line. */
    line2?: SketchLineRef;
    /** Nothing chosen yet for the direction or axis (a new circular pattern, or cleared): it asks for one. */
    unset?: boolean;
    /** Copies left out, by number (the original is 1; in a grid, row by row). */
    skip?: number[];
    /** While editing a grid: a click in the 3D view sets the rows' direction (`along2`) instead of `along`; "items": it picks the parts or faces to repeat. Not saved. */
    picking?: "along2" | "items";
    /**
     * Onshape's Pattern type: whole parts ("part": each copy a new part) or faces
     * of one part ("face": the boss or pocket they bound repeated on it, picked in
     * `Feature.picks`). Missing = features (`sources`), as before.
     */
    of?: "part" | "face";
    /** Part pattern: the parts to repeat. */
    parts?: string[];
  };
  /**
   * Mirror: the features to mirror, and the plane to mirror them across. Or,
   * with `part`, a whole part mirrored: as a new part, or joined onto the
   * original (`join`) — model half, mirror the rest.
   */
  mirror?: {
    sources: string[];
    /** The plane (for a clicked face or line: where it was when picked — the engine finds it again). */
    plane: SketchPlane;
    /** A flat face of a part clicked as the plane: followed as the part changes. */
    planePick?: TopoPick;
    /** A sketch line: mirrors across the plane through it, square to its sketch. */
    line?: SketchLineRef;
    /** No plane chosen yet (a new mirror, or cleared): it asks for one. */
    unset?: boolean;
    part?: string;
    join?: boolean;
    /** Face mirror (Onshape's Mirror type "Face"): the faces in `Feature.picks` (a boss or pocket) mirrored onto their part. Missing = features or (with `part`) a part. */
    of?: "face";
    /** While editing a face mirror: clicks on the part pick the faces (not the plane). Not saved. */
    picking?: "faces";
  };
  /** Composite part (Onshape's): the parts grouped into one, which acts as one part (selected, coloured, exported, put in assemblies) while they stay separate solids inside. */
  compositeParts?: string[];
  /** Import: the file, stored in the design. */
  import?: ImportedFile;
  /** Import: the file's numbers read as these units instead of as the file says (missing = as in the file; see model/importScale.ts). */
  importUnits?: ImportUnit;
  /** Frame (Onshape's): profiles along sketch lines and arcs, one part per member (see model/frame.ts). */
  frame?: import("./frameTypes").FrameDef;
  /** Trim frame: frame members cut back to a plane, face or part. */
  trimFrame?: import("./frameTypes").TrimFrameDef;
  /** Gusset: a plate in the corner between two frame members. */
  gusset?: import("./frameTypes").GussetDef;
  /** Fillet and chamfer: the edges (or faces, meaning all their edges) to round or bevel. Shell: the faces to remove. */
  picks?: TopoPick[];
}

/**
 * The app's old name for JuraCADDocument (the app used to be called PartSmith),
 * kept so work started before the rename still compiles. Use JuraCADDocument.
 * @deprecated
 */
export type PartSmithDocument = JuraCADDocument;

/** The whole design, as saved in a .juracad file. */
export interface JuraCADDocument {
  /**
   * Saved-file format id. It stays "partsmith" (the app's old name) so files
   * saved now still open in older versions, and older files keep opening.
   */
  format: "partsmith";
  version: 1;
  name: string;
  features: Feature[];
  /** Named sizes usable in any box (optional: older saves have none). */
  variables?: Variable[];
  /** Units shown and typed: inches, or (missing) millimetres. The model itself is always in millimetres. */
  units?: "in";
  /** Colour of each part ("#rrggbb"), by the id of the feature that made it. Parts without one are grey. */
  appearance?: Record<string, string>;
  /** Part id → finish (matte, glossy, metal, clear…; see finishes.ts); missing = the usual matte look. Only changes how parts look on screen and in pictures (and see-through colours in exports). */
  finishes?: Record<string, FinishId>;
  /** Part id → faces with a colour of their own (see faceColours.ts: found again each rebuild); missing = none. */
  faceAppearance?: import("./faceColours").FaceAppearance;
  /** Part id → the Bambu Lab spool code its colour was picked from (bambuColours.ts); missing = none. */
  partSpools?: Record<string, string>;
  /** Part id → material key (see materials.ts); missing = PLA. */
  materials?: Record<string, string>;
  /**
   * Id of the Part Studio in the first tab (whose features are `features`);
   * "main" when not set. Set only once the tabs have been moved or the first
   * deleted, so every Part Studio keeps its id (see model/studios.ts).
   */
  studioId?: string;
  /** Name of the first Part Studio (whose features are `features`); "Part Studio 1" when not set. */
  studioName?: string;
  /** Of the Origin and the Top/Front/Right planes, the ones hidden in the first Part Studio (missing = all shown). */
  hiddenDatums?: DatumName[];
  /** More Part Studios (optional: older saves have just the one). */
  partStudios?: PartStudio[];
  /** Names given to parts, by part id (parts without one are "Part 1", "Part 2"…). */
  partNames?: Record<string, string>;
  /** Part number, description and your own properties, by part id — shown in assembly parts lists. */
  partProperties?: Record<string, PartProperties>;
  /** Assembly tabs (optional: older saves have none). */
  assemblies?: Assembly[];
  /** Drawing tabs (optional: older saves have none). */
  drawings?: Drawing[];
  /** Versions of the design (variable values and suppressed features); at least two when present. */
  configurations?: Configuration[];
  /** The configuration on show (its id). */
  activeConfiguration?: string;
  /** Saved versions of the whole design (Versions panel; oldest first). Optional: older saves have none. */
  versions?: DesignVersion[];
  /** Designs inserted from the Design library (so their sizes can be changed again). Optional: older saves have none. */
  libraryInserts?: LibraryInsert[];
  /** Cameras saved under a name, per Part Studio or assembly (see namedViews.ts). Optional: older saves have none. */
  namedViews?: NamedView[];
  /** What's on show saved under a name, per Part Studio or assembly (see displayStates.ts). Optional: older saves have none. */
  displayStates?: DisplayState[];
  /** Assemblies' parts shown in Part Studios for reference (Edit in context; src/assembly/inContext.ts). Optional: older saves have none. */
  contexts?: EditContext[];
}

/**
 * Edit in context (Onshape's): a part's Part Studio opened from an assembly, with
 * the assembly's other parts shown around it, faint, to sketch on, snap to and
 * Use edges from. Their places are a snapshot (relative to the part being
 * edited); "Update context" takes it again. Their shapes are the parts as built now.
 */
export interface EditContext {
  id: string;
  /** e.g. "Assembly 1 (Plate <1>)". */
  name: string;
  /** The Part Studio it's shown in. */
  studioId: string;
  assemblyId: string;
  /** The copy being edited: its key in the assembly. */
  instance: string;
  /** The other parts, placed relative to the copy being edited. */
  parts: ContextPart[];
  /** Hidden for now (still usable by sketches already linked to it). */
  hidden?: boolean;
}

export interface ContextPart {
  /** Its key in the assembly. */
  key: string;
  partId: string;
  /** The Part Studio its part is in. */
  studioId: string;
  name: string;
  placement: Placement;
  mirrored?: boolean;
}

/**
 * A saved version: a snapshot of the whole design (everything above except
 * `versions`) taken when the user clicked "Save version", or automatically
 * (before restoring another). The snapshot is kept packed — see versions.ts.
 */
export interface DesignVersion {
  id: string;
  name: string;
  /** What the user wrote about it (optional). */
  note?: string;
  /** When it was saved (ISO date and time). */
  createdAt: string;
  /** Made by JuraCAD rather than by the user (e.g. "Before restoring V2"). */
  auto?: boolean;
  /** The design: "gz:" + gzip-compressed JSON in base64, or "json:" + the JSON itself (browsers without compression). */
  packed: string;
}

/** Which way a drawing view looks at the part. */
/** "section" is a view of the part cut through along a line drawn on another view (see Drawing.sections). */
export type ViewKind = "front" | "top" | "right" | "left" | "back" | "bottom" | "iso" | "section" | "detail" | "flat";

/** One view on a drawing sheet. */
export interface DrawingView {
  id: string;
  kind: ViewKind;
  /** Section views: which section (its id in Drawing.sections). */
  section?: string;
  /** Detail views: which detail (its id in Drawing.details). */
  detail?: string;
  /** Centre of the view on the sheet (mm from the bottom-left corner); missing = placed automatically. */
  at?: [number, number];
  /** This view's own scale (2 = 2:1), noted under it; missing = the sheet's scale. */
  scale?: number;
  /**
   * A view of another part or assembly than the sheet's (as Onshape lets each
   * view show its own): what it draws. Missing = the sheet's part. Its key is
   * "<kind>@<its id>", and the views projected from it (`parent`) follow it.
   */
  source?: NonNullable<Drawing["source"]>;
  /** A view projected from a view of another part (one with `source`): that view's id. It shows the same part. */
  parent?: string;
  /** Crop view (Onshape's): only what's inside this rectangle or outline is drawn, kept as fractions of the view's bounds (see drawing/crop.ts); missing = the whole view. */
  crop?: ViewCrop;
}

/**
 * A view's crop: a rectangle (two opposite corners) or a closed outline of
 * clicked points (`smooth` = a smooth curve through them), each point as
 * fractions across the view's bounds (its whole drawn extent, x0…x1 and
 * y0…y1, before any crop), so it stays on the same place of the part.
 */
export type ViewCrop = { a: [number, number]; b: [number, number] } | { points: [number, number][]; smooth?: true };

/** An extra entry in a drawing's title block (its own label and value). */
export interface TitleField {
  label: string;
  value: string;
}

/**
 * The view a section, detail, broken-out cut or shortening is drawn on: a
 * view of the sheet's part by its kind ("front"), or a view of another part by
 * its key ("front@<id of the view with that part>").
 */
export type ViewHost = ViewKind | `${ViewKind}@${string}`;

/** ISO paper sizes, and the US (ANSI) sizes: A = 11 × 8.5 in (Letter), B = 17 × 11 in, and so on. */
export type SheetSize = "A4" | "A3" | "A2" | "A1" | "A0" | "ANSI A" | "ANSI B" | "ANSI C" | "ANSI D" | "ANSI E";

/** A drawing tab: views of a part on a sheet, with a title block. */
export interface Drawing {
  id: string;
  name: string;
  /** The part drawn (its id), or an assembly (its id). */
  source: { kind: "part" | "assembly"; id: string } | null;
  sheet: SheetSize;
  /**
   * How the views are arranged: "third" = third-angle (US/ANSI: the top view
   * above the front, the right view to its right); missing = first-angle
   * (ISO, UK and Europe: the top view below, the right view to the left).
   */
  projection?: "third";
  /** Drawing scale (2 = 2:1, 0.5 = 1:2); missing = chosen to fit. */
  scale?: number;
  hiddenLines: boolean;
  views: DrawingView[];
  /** Title block entries. */
  title: { title?: string; drawnBy?: string; material?: string; notes?: string; partNumber?: string; company?: string };
  /** Dimensions (optional: older saves have none). */
  dimensions?: Dimension[];
  /** Detail views (each also has an entry in `views`). */
  details?: DetailView[];
  /** Text notes placed anywhere on the sheet. */
  notes?: DrawingNote[];
  /** Section cuts drawn on the views (optional: older saves have none). */
  sections?: SectionCut[];
  /** Broken-out cuts on views (optional: older saves have none). */
  breakouts?: BreakOut[];
  /** Shortened views: bands taken out of long views (optional: older saves have none). */
  shortened?: Shortening[];
  /** False hides centre marks and centre lines (missing = shown). */
  centreLines?: boolean;
  /** False hides the thread symbols on tapped holes (missing = shown). */
  threadSymbols?: boolean;
  /** Revision history, oldest first (shown in a table above the title block). */
  revisions?: DrawingRevision[];
  /** Tag the holes on one view and list their positions and sizes in a table. */
  holeTable?: boolean;
  /** False hides the numbered balloons on assembly drawings (missing = shown). */
  balloons?: boolean;
  /** Assembly drawings: show the parts spread apart (the assembly's exploded view). */
  exploded?: boolean;
  /** Assembly drawings: add each part's weight to the parts list (missing = not shown). */
  bomWeights?: boolean;
  /** Decimal places for dimensions (0–4, kept even when they're zeros); missing = as many as needed, up to 2 in mm or 3 in inches. */
  places?: number;
  /** Dimensions also give the size in the other unit, in brackets: "40 [1.575]". */
  dualUnits?: boolean;
  /** Where dimensions' arrows go unless a dimension says otherwise (see Dimension.arrows); missing = automatic (inside when there's room). */
  dimArrows?: "inside" | "outside";
  /**
   * How Fit to sheet makes room for the dimensions (decided when Auto dimension
   * runs or Fit to sheet is chosen): extra room beside the 3D column (paper mm)
   * and/or one scale smaller. Missing = neither.
   */
  fit?: { gap?: number; down?: true };
  /** False hides tangent edges (where a fillet or curved face meets a flat one smoothly); missing = shown. */
  tangentEdges?: boolean;
  /** Where the hole table's top-left corner was dragged to (sheet mm); missing = above the title block. */
  holeTableAt?: [number, number];
  /** Bend table (Onshape's): the flat pattern view's bends listed in a table (direction, angle, radius, K-factor, allowance); missing = none. */
  bendTable?: true;
  /** Where the bend table's top-left corner was dragged to (sheet mm); missing = above the title block. */
  bendTableAt?: [number, number];
  /**
   * Sheets 2, 3… of the drawing (sheet 1 is the drawing's own views,
   * dimensions and so on, so older files open unchanged). Each has its own
   * paper size, scale, views and annotations, and may draw a different part
   * or assembly with its own title and part number; the rest of the title
   * block and the settings are shared.
   */
  pages?: DrawingPage[];
  /** Drawing standard: "ansi" (US: text always reads across, third-angle by default); missing = ISO. */
  standard?: "ansi";
  /** Dimensions use a comma for the decimal point ("12,5"), as much of Europe does; missing = a point. */
  decimalComma?: true;
  /** The user's own title block entries (finish, checked by…), shown in a row above it; missing = none. */
  fields?: TitleField[];
  /** Inspection balloons: each dimension numbered in a small balloon, for a checking report; missing = none. */
  inspection?: true;
}

/** The parts of a drawing that belong to one sheet (see Drawing.pages and PAGE_FIELDS in drawing/pages.ts). */
export type PageField = "sheet" | "scale" | "fit" | "views" | "dimensions" | "notes" | "sections" | "details" | "breakouts" | "shortened" | "holeTable" | "holeTableAt" | "bendTable" | "bendTableAt";
/** Sheet 2, 3… of a drawing. */
export type DrawingPage = { id: string } & Pick<Drawing, "sheet" | "views"> &
  Partial<Pick<Drawing, Exclude<PageField, "sheet" | "views">>> & {
    /**
     * What this sheet draws, when it isn't the drawing's own part or assembly
     * (sheet 1's); missing = the same as sheet 1. Null = nothing chosen yet.
     */
    source?: Drawing["source"];
    /**
     * This sheet's own title and part number in its title block; missing =
     * sheet 1's (or, on a sheet with its own `source`, none: the title then
     * shows that part's name). The other title block entries are shared.
     */
    partTitle?: PartTitle;
  };
/** The title block entries each sheet has for itself. */
export type PartTitle = Pick<Drawing["title"], "title" | "partNumber">;

/**
 * A section: a cutting line drawn across one of the flat views (front, top…).
 * The part is cut along it, straight through, and the cut is shown as its own
 * view ("SECTION A-A"). The line's ends are kept as fractions across the
 * view it's drawn on, so the cut stays in the same place on the part when it
 * changes size.
 */
/**
 * A shortened (broken) view: a band taken out of the middle of a long view so
 * it fits, along its width (x) or height (y). Dimensions still show real sizes.
 */
export interface Shortening {
  id: string;
  host: ViewHost;
  axis: "x" | "y";
  /** The band's two edges, as fractions of the host view's width (x) or height (y). */
  from: number;
  to: number;
}

/**
 * A broken-out view: a rectangle on a view where the part is cut away down to
 * a depth, to show what's inside (the cut face is hatched).
 */
export interface BreakOut {
  id: string;
  host: ViewHost;
  /** Opposite corners as fractions of the host view's width and height. */
  a: [number, number];
  b: [number, number];
  /** How deep to cut, from the front of the part as the view sees it (mm). */
  depth: number;
}

/** A detail view: a circle on a view, shown again bigger. */
export interface DetailView {
  id: string;
  /** "B", "C"… (shared with section letters). */
  letter: string;
  host: ViewHost;
  /** The circle's centre as fractions of the host view's width and height, and its radius (model mm). */
  centre: [number, number];
  radius: number;
  /** How many times bigger than the view it's taken from (that view's own scale, or the sheet's). */
  zoom: number;
}

export interface SectionCut {
  id: string;
  /** "A", "B"… */
  letter: string;
  /** The view the cutting line is drawn on. */
  host: ViewHost;
  /** The line's ends, as fractions of the host view's width and height. */
  a: [number, number];
  b: [number, number];
  /** Look the other way (keep the other side of the cut). */
  flip?: boolean;
  /**
   * An auxiliary view instead: the whole part seen square-on to the line
   * (for showing a sloping face at its true size), not cut. Shown as "VIEW A".
   */
  aux?: boolean;
}

/**
 * A dimension on a drawing view. Points are in the view's own flat
 * coordinates (model mm), each also remembered as a fraction across the
 * view, so they can be found again when the part changes size.
 */
export interface Dimension {
  id: string;
  /** The view it's on: its key (see viewKey) — its kind, "section:<id>", "detail:<id>", or "<kind>@<id>" for a view of another part. */
  view: string;
  /** "ordinate": just the distance from datum `a` to point `b`, along `axis`, at the end of a leader. */
  /** "chamfer": a callout like "1 × 45°" on a slanted edge a–b; "arcLength": the length round an arc (centre a, radius r, b a point on it). */
  type: "horizontal" | "vertical" | "aligned" | "diameter" | "radius" | "ordinate" | "angle" | "chamfer" | "arcLength";
  a: DimPoint;
  /** Second point (lengths). */
  b?: DimPoint;
  /** Circle radius (diameters and radii). */
  r?: number;
  /** How far the dimension line sits from what it measures (paper mm; may be negative). For circles: leader length. */
  offset: number;
  /** Circles: direction of the leader (degrees). */
  angle?: number;
  /**
   * Lengths: how far the number has been slid along the dimension line from the middle (paper mm).
   * Ordinates: how far the number has been moved sideways off the leader's line (paper mm, + = right
   * of an upright leader, up from a level one); the leader then jogs across to it.
   */
  textAlong?: number;
  /**
   * Lengths: when the number has been slid past an extension line, the dimension line carries on
   * under the whole of it as measured (a stacked fit or limits too). Missing = the older rough
   * estimate of its width, so drawings dragged before still look exactly as they did.
   * Diameters and radii: the shoulder under the number is as long as the number as measured
   * (set when the number is dragged); missing = the older estimate.
   */
  fitText?: true;
  /**
   * Angles: measure the outside (reflex) angle — 360° less the angle the arms
   * make — with its arc the long way round. Missing = the angle between the arms.
   */
  reflex?: true;
  /**
   * Angles and arc lengths: how far the number is from the corner (or the
   * arc's centre), in paper mm, when it's been dragged nearer than the arc can
   * go (the arc then stays at its smallest and a short leader joins the number
   * to it). Missing = just outside the arc.
   */
  textR?: number;
  /**
   * Angles and arc lengths: where the number has been slid round the arc, in degrees from the arc's
   * middle (+ = anticlockwise on the sheet). Beyond the arc's ends the arc carries on out to it.
   * Missing = in the middle.
   */
  textAngle?: number;
  /** Lengths: how far the number has been lifted off the dimension line (paper mm, + = above as read; joined by a leader). */
  textAcross?: number;
  /**
   * Diameters and radii: where the number has been dragged to, from the
   * circle's centre — in the view's own millimetres (model mm, like the points),
   * so it stays the same distance out from the circle when the view's scale
   * changes. It's the point under the middle of its text (DimDrawing.label).
   * The leader then runs from the circle out (or in) to it. Missing = at the
   * end of the leader set by `angle` and `offset`. Chamfers: the same, from
   * the middle of the slanted edge (the leader runs from there).
   */
  textAt?: [number, number];
  /** Tolerance: how much bigger (plus) or smaller (minus) it may be, mm. Equal → "±". */
  tolerance?: { plus: number; minus: number };
  /** Text before and after the number, e.g. "4× " or " TYP". */
  prefix?: string;
  suffix?: string;
  /** Ordinate dimensions: measured across ("h") or up-and-down ("v"). */
  axis?: "h" | "v";
  /** Diameters: a hole callout — the hole's full description (count, depth, counterbore…) instead of just its size. */
  callout?: boolean;
  /** Angles: the second edge's ends (the first edge is a–b). */
  c?: DimPoint;
  d?: DimPoint;
  /** Angles: which way along each edge the measured angle opens (1 = towards its second end, -1 = away). */
  rays?: [number, number];
  /** Decimal places to show (0–4, kept even when they're zeros); missing = the drawing's setting. */
  places?: number;
  /** Its inspection balloon's number (Drawing.inspection), given once and kept, unique across the drawing's sheets. */
  check?: number;
  /** A box round the number: "basic" (a theoretically exact size, for GD&T) or "inspection" (a rounded box: check this one). */
  frame?: "basic" | "inspection";
  /**
   * A limits-and-fits tolerance (ISO 286): a hole or shaft class like "H7" or
   * "g6", or a fit "H7/g6" (shown stacked). `limits` also shows the largest
   * and smallest sizes it allows. Replaces `tolerance`.
   */
  limitsFit?: { class: string; limits?: true };
  /** Chamfers: the distance is measured along the edge across ("h") or up and down ("v"); missing = whichever gives the smaller angle. */
  along?: "h" | "v";
  /**
   * Lengths, diameters and radii: where the arrows go — "inside" (between the
   * extension lines, or inside the circle, pointing out) or "outside" (beyond
   * them pointing in, on a short leader). Missing = the drawing's setting.
   */
  arrows?: "inside" | "outside";
}

/** A note on a drawing sheet: its top-left corner (sheet mm, y up) and its lines of text. */
export interface DrawingNote {
  id: string;
  at: [number, number];
  text: string;
  /** A drawing symbol (datum, feature control frame, surface finish) instead of plain text. */
  symbol?: DrawingSymbol;
  /** Where its leader line points (sheet mm). */
  leader?: [number, number];
  /** A table (from a CSV file) instead of text: rows of cells, the first row its heading. */
  table?: string[][];
  /** A Cut list table of frame members instead of text, filled in afresh each time (`studio`: which Part Studio's; missing = the sheet's part's). See drawing/cutListTable.ts. */
  cutList?: { studio?: string };
  /** A shape sketched on the sheet instead of text (its points are measured from `at`). See drawing/sheetSketch.ts. */
  sketch?: SheetSketch;
  /** A picture (a logo…) instead of text; `at` is its top-left corner. See drawing/sheetImage.ts. */
  image?: SheetImage;
}

/**
 * A shape drawn on a drawing sheet (Onshape's drawing sketch), sheet mm
 * measured from its note's `at`: a line (pts: its ends), a rectangle (two
 * opposite corners), a circle (`r` round `at`), a 3-point arc (start, a point
 * on it, end), a polyline (its points; `closed`), or a hatched region (`loops`:
 * its outline then any holes).
 */
export interface SheetSketch {
  kind: "line" | "rect" | "circle" | "arc" | "polyline" | "hatch";
  pts: [number, number][];
  r?: number;
  closed?: boolean;
  /** Hatch: its outline and holes, and the hatching's spacing (mm) and angle (degrees; missing = 2.5 and 45). */
  loops?: [number, number][][];
  spacing?: number;
  angle?: number;
  /** Line weight on paper (mm; missing = 0.35). */
  weight?: number;
  dashed?: boolean;
}

/** A picture on a drawing sheet: a PNG or JPEG data URL, its size on paper (mm) and its pixel size. */
export interface SheetImage {
  src: string;
  w: number;
  h: number;
  px: [number, number];
}

/** Geometric tolerance characteristics (GD&T). */
export type GdtCharacteristic =
  | "straightness"
  | "flatness"
  | "circularity"
  | "cylindricity"
  | "profileLine"
  | "profileSurface"
  | "perpendicularity"
  | "parallelism"
  | "angularity"
  | "position"
  | "concentricity"
  | "symmetry"
  | "runout"
  | "totalRunout";

export type DrawingSymbol =
  /** A datum feature symbol: a letter in a box, on a triangle touching the surface. */
  | { kind: "datum"; letter: string }
  /** A feature control frame: the characteristic, its tolerance (Ø for a round zone) and the datums it's measured from. */
  | { kind: "fcf"; characteristic: GdtCharacteristic; tolerance: string; diameter?: boolean; datums: string[] }
  /** A surface finish mark: the roughness (Ra, µm), and whether it's machined (the bar across). */
  | { kind: "finish"; ra: string; machined?: boolean };

export interface DimPoint {
  at: [number, number];
  /** Where it is as a fraction of the view's width and height. */
  rel: [number, number];
}

/** One change to a drawing: its letter (or number), what changed, and when. */
export interface DrawingRevision {
  id: string;
  rev: string;
  description: string;
  date: string;
  /** Who made the change, and who approved it (shown in the table when any revision has them). */
  by?: string;
  approved?: string;
}

/** A Part Studio tab after the first: its own list of features, making its own parts. */
export interface PartStudio {
  id: string;
  name: string;
  features: Feature[];
  /** Of the Origin and the Top/Front/Right planes, the ones hidden in this Part Studio (missing = all shown). */
  hiddenDatums?: DatumName[];
}

/** The default planes, as in Onshape. Top = XY, Front = XZ, Right = YZ. */
export type PlaneName = "Top" | "Front" | "Right";
/** Default geometry listed at the top of the feature list. */
export type DatumName = "Origin" | PlaneName;

/** One copy of a part placed in an assembly. */
export interface Instance {
  id: string;
  /** The Part Studio part it shows (the id of the feature that made the part); "" for a sub-assembly. */
  partId: string;
  /**
   * A sub-assembly (as in Onshape): this instance shows another assembly of the
   * document (its id), all its parts moving together as one piece, placed where
   * that assembly's own mates put them. Missing = an ordinary part.
   */
  subAssembly?: string;
  /** e.g. "Part 1 <2>". */
  name: string;
  placement: Placement;
  /** Fixed instances stay where they are; others move to satisfy mates. */
  fixed: boolean;
  /** A copy made by a pattern: which pattern, the instance it copies, and which copy it is (1 = next to the original). */
  copyOf?: { pattern: string; seed: string; index: number };
  /** Show the part in this configuration (its id) instead of the one on show in the Part Studio. */
  configuration?: string;
  /** A copy made by Replicate: which replicate, and which of its copies (1, 2…). */
  replicaOf?: { replicate: string; index: number };
  /**
   * Shown as the part's mirror image (a copy made by a Mirror): the part is flipped across its own YZ plane, then placed.
   * On a sub-assembly, the whole sub-assembly is flipped (every part in it is then the opposite hand).
   */
  mirrored?: boolean;
  /**
   * A sub-assembly whose parts can move (Onshape's "Make flexible"): its own parts
   * and mates are solved together with this assembly's, so mating one of its parts
   * here can move that part inside it (a hinge opens). Its fixed parts stay put
   * relative to the sub-assembly. Missing = rigid, one solid piece. Ignored on
   * mirrored copies.
   */
  flexible?: boolean;
  /**
   * Switched off for now (Onshape's Suppress): hidden, and left out of the parts
   * list, exports, clash checks and the mate solver; mates on it do nothing.
   */
  suppressed?: boolean;
}

/**
 * Replicate (as in Onshape): a part mated into one hole, copied into every
 * other matching hole of the part it's mated to — each copy with its own mate.
 */
export interface Replicate {
  id: string;
  name: string;
  /** The original instance and the mate holding it in its hole. */
  seed: string;
  mate: string;
}

/**
 * Copies of some instances, repeated in a line or round an axis (Onshape's
 * linear and circular patterns in an assembly). The copies are ordinary
 * instances (`copyOf` says where they came from) that follow their original.
 */
export interface AssemblyPattern {
  id: string;
  name: string;
  /** Mirror: one copy of each, mirrored across the plane square to `axis` through `centre`. */
  kind: "linear" | "circular" | "mirror";
  /** The instances repeated. */
  seeds: string[];
  /** How many in each row, including the original. */
  count: number;
  /** Linear: the gap from one copy to the next (mm); circular: the angle they're spread over (360 = evenly all the way round). Typed values. */
  amount: string;
  /** The direction (linear) or the axis turned about (circular). */
  axis: "x" | "y" | "z";
  /** Go the other way. */
  flip?: boolean;
  /** Circular: a point the axis passes through (mm). */
  centre?: [number, number, number];
  /**
   * Mirror: across this flat face (on any part, also one inside a sub-assembly)
   * instead of the plane square to `axis` — it follows the face as its part moves.
   */
  plane?: MateConnector;
  /**
   * Mirror: copies of symmetric parts show the same part, turned to fill the
   * mirror image (Onshape's "mirror as instance"), rather than its mirror image,
   * so the parts list counts them as one part.
   */
  samePart?: boolean;
  /**
   * Mirror: the plane is a mate connector you place yourself — on `plane`'s face
   * or edge (any kind, or one of the origin's planes), moved along and tilted about
   * the connector's own axes (typed amounts: mm and degrees). The mirror is across
   * the connector's XY plane. Missing = across `plane`'s flat face itself.
   */
  placed?: PlacedConnector;
}

/** A mate connector moved from where it sits on its face or edge: along its own X, Y and Z (mm), then tilted about its X and Y (degrees). Typed amounts. */
export interface PlacedConnector {
  dx?: string;
  dy?: string;
  dz?: string;
  rx?: string;
  ry?: string;
}

/** Kinds of mate (Onshape names in brackets where they differ): Fasten, Hinge (revolute), Slider, Cylindrical, Planar, Ball. */
export type MateType = "fastened" | "revolute" | "slider" | "cylindrical" | "planar" | "ball" | "pinSlot" | "parallel" | "width" | "tangent";

/** One end of a mate: a face or edge on an instance, remembered by what it looks like. */
export interface MateConnector {
  instanceId: string;
  /**
   * When the instance is a sub-assembly: the instances inside it, one per level,
   * down to the part the face or edge is on (missing for an ordinary part).
   */
  path?: string[];
  /** The face or edge (its partId is the Part Studio part). */
  pick: TopoPick;
  /** Width mates: the second flat face; the connector sits halfway between the two. */
  pick2?: TopoPick;
  /**
   * Width mates on a sub-assembly: the way down to the second face's part, when
   * it's another part of the same copy than the first face's (a slot made by
   * two plates). Missing = the same part as `pick`.
   */
  path2?: string[];
  /**
   * Where on the face or edge the connector sits, when not its usual spot (a
   * face's centre, an edge's middle or a circle's centre): an edge's start or
   * end corner, halfway along a curved edge, or where it was clicked (`point`).
   * Only the connector's position changes, never its directions.
   */
  spot?: ConnectorSpot;
  /** Where the face or edge was clicked, in the part's own coordinates (mm). */
  point?: [number, number, number];
  /**
   * One of the part's own mate connectors (a Mate connector feature in its Part Studio, by id): the frame is that
   * connector's, as built (`pick` is then a stand-in at its origin). Missing = the face or edge picked.
   */
  connector?: string;
  /**
   * A corner (vertex) of the part, in the part's own coordinates, found again on the part as built (Onshape's
   * vertex connector: there, lined up with the part's X, Y and Z). `pick` is then a stand-in at it. Missing = the face or edge picked.
   */
  vertex?: VertexRef;
}

/** What a parts list says about a part besides its name (as in Onshape's part properties). */
export interface PartProperties {
  /** e.g. "BR-001". */
  number?: string;
  description?: string;
  /** Your own properties, e.g. Supplier: "Screwfix", in the order they were added. */
  custom?: { name: string; value: string }[];
}

export type ConnectorSpot = "start" | "end" | "middle" | "clicked";

export interface Mate {
  id: string;
  name: string;
  type: MateType;
  a: MateConnector;
  b: MateConnector;
  /** Point the two connectors the same way instead of face to face. */
  flip: boolean;
  /** Amounts as typed (angle, distance, gap…), like feature sizes. */
  values: Record<string, string>;
  /** How far each movement may go (typed like the amounts; blank = no limit). */
  limits?: Record<string, { min?: string; max?: string }>;
  suppressed?: boolean;
  /** Made by Replicate (its id) for one of its copies. */
  replicateOf?: string;
}

/** A saved arrangement of an assembly: each mate's amounts as they were. */
export interface NamedPosition {
  id: string;
  name: string;
  values: Record<string, Record<string, string>>;
}

/** One mate's movement driving another's (gears, rack and pinion, screws). */
export interface MateRelation {
  id: string;
  name: string;
  kind: "gear" | "rack" | "screw" | "linear";
  /** The mate that turns (a hinge). */
  driver: string;
  /** The mate it moves. */
  driven: string;
  /** Gear ratio, pinion radius (mm) or travel per turn (mm), as typed. */
  ratio: string;
  reverse?: boolean;
}

/** An assembly tab: parts placed together. */
export interface Assembly {
  id: string;
  name: string;
  instances: Instance[];
  /** How the parts are joined (optional: older saves have none). */
  mates?: Mate[];
  /** Saved positions: each mate's amounts, to go back to (Onshape's named positions). */
  positions?: NamedPosition[];
  /** Mates driving other mates (gears, rack and pinion, screws). */
  relations?: MateRelation[];
  /** Exploded view: how far the parts are spread apart (1 = their distance from the middle again; 0 = only the steps below); missing = together. */
  explode?: number;
  /** Exploded view steps: chosen parts moved a set distance in a direction, one step after another (optional: older saves have none). */
  explodeSteps?: ExplodeStep[];
  /** Patterns of instances (optional: older saves have none). */
  patterns?: AssemblyPattern[];
  /** Parts copied into matching holes (optional: older saves have none). */
  replicates?: Replicate[];
  /** Parts locked together so they move as one (optional: older saves have none). */
  groups?: AssemblyGroup[];
  /** Pairs of parts marked as meant to fit together a set amount (the fit check; optional: older saves have none). */
  fits?: IntendedFit[];
  /**
   * Assembly features (Onshape's): sketches here, and cuts and holes made through
   * the chosen parts in this assembly only (src/assembly/assemblyFeatures.ts). Their
   * Part Studio parts don't change. Optional: older saves have none.
   */
  features?: Feature[];
  /** Which parts each assembly feature cuts, by feature id (part keys); missing = every top-level part it reaches. */
  featureParts?: Record<string, string[]>;
  /**
   * Assembly Fillets/Chamfers whose picked edges only the assembly's own cuts made (a drilled hole's rim): fillet id →
   * those cuts' ids, so deleting the cut takes the fillet with it. Missing = none.
   */
  featureNeeds?: Record<string, string[]>;
}

/**
 * Two parts meant to fit together (src/assembly/fits.ts): a press fit (one is
 * a little bigger than where it goes, so they overlap and it grips) or a
 * clearance fit (a small gap, so it slides or turns). `min`…`max` is the amount
 * wanted, mm: on the diameter for a pin in a hole, otherwise straight across.
 */
export interface IntendedFit {
  id: string;
  /** The two parts' keys in the assembly: an instance id, or "copy/inner/part" for a part inside a sub-assembly. */
  a: string;
  b: string;
  /** "printed": a press fit for printing — a small gap in the design (printed holes come out small), judged as a gap. */
  kind: "press" | "clearance" | "printed";
  min: number;
  max: number;
}

/** One step of an exploded view: some parts moved along X, Y or Z by a distance. */
export interface ExplodeStep {
  id: string;
  /** The parts moved (instance ids; a sub-assembly moves as one piece). */
  instances: string[];
  /**
   * Parts inside sub-assemblies moved on their own (optional: older saves have
   * none): each one's sub-assembly (a top-level instance) and the instances
   * inside it, one per level, down to the part — like MateConnector.path.
   */
  parts?: { instanceId: string; path: string[] }[];
  axis: "x" | "y" | "z";
  /** Go the other way (−X…). */
  flip?: boolean;
  /** How far, as typed (mm, maths or variables). */
  distance: string;
}

/** Parts locked together where they were when grouped (Onshape's Group mate). */
export interface AssemblyGroup {
  id: string;
  name: string;
  /** The parts (instance ids); the first is the one the others are kept relative to. */
  members: string[];
  /** Where each other member sits relative to the first. */
  offsets: Record<string, import("../assembly/math").Placement>;
}

/** How finely curved surfaces are turned into triangles. */
export type MeshQuality = "coarse" | "normal" | "fine";

export const MESH_TOLERANCES: Record<MeshQuality | "display", { tolerance: number; angularTolerance: number }> = {
  display: { tolerance: 0.05, angularTolerance: 0.25 },
  coarse: { tolerance: 0.1, angularTolerance: 0.5 },
  normal: { tolerance: 0.02, angularTolerance: 0.2 },
  fine: { tolerance: 0.005, angularTolerance: 0.1 },
};

/** Onshape's curve features: each makes a curve (not a part) — a line in the view that sweeps and patterns can follow. */
export type CurveKind = "helix" | "projected" | "bridge" | "composite" | "fitSpline" | "intersection" | "offset" | "isocline" | "trim";

/**
 * A curve feature's settings (sizes are in the feature's params). Followed as the model changes: part faces and edges
 * by TopoPick (`on`, Feature.picks), points by GeomPick.
 */
export interface CurveDef {
  kind: CurveKind;
  /** Helix: round an axis ("axis": `axis` and an optional `start` point, else the diameter box), or a round face or edge (`on`). */
  around?: "axis" | "face";
  axis?: GeomPick;
  start?: GeomPick;
  /** Helix: a round (cylinder or cone) face, or a round edge, to wind round. Fill spline / bridge use GeomPicks instead. */
  on?: TopoPick;
  /** Helix: which two of height, turns and pitch are typed (missing = height and turns). */
  helixBy?: "heightTurns" | "heightPitch" | "turnsPitch";
  /** Helix: turns clockwise as it rises (seen from above). Missing = anticlockwise (a right-hand thread). */
  clockwise?: boolean;
  /**
   * Helix: rise the other way along its axis (round a face: start from its other end). Offset curve: move out of the
   * face instead of into it. Isocline: the slope the other way (facing away from the direction). Trim curve: keep the
   * end part instead of the start part.
   */
  flip?: boolean;
  /** Projected curve: onto picked faces (`Feature.picks`, missing = this) or where two sketches' curves meet ("sketches"; the second is `sketch2`). */
  project?: "faces" | "sketches";
  sketch2?: string;
  /** Bridging curve: the two points it joins (edge ends, curve ends, corners, sketch points). */
  from?: GeomPick;
  to?: GeomPick;
  /** Bridging curve: how smoothly it meets at each end (missing = tangent). */
  matchFrom?: BridgeMatch;
  matchTo?: BridgeMatch;
  /** Bridging curve: set off the other way at an end. */
  flipFrom?: boolean;
  flipTo?: boolean;
  /**
   * Composite curve: other curve features joined in (part edges are in `Feature.picks`). Trim curve: [the curve to trim,
   * the curve it's cut back to (optional; else `plane`, else the face in `Feature.picks`)].
   */
  curves?: string[];
  /** Fit spline: the points it goes through, in order. */
  points?: GeomPick[];
  /** Fit spline: back round to the first point. */
  closed?: boolean;
  /**
   * Intersection curve: a plane the picked faces are cut by (missing = the first picked face against the others).
   * Trim curve: a plane to cut the curve back to. Isocline: the direction is `axis` (missing = Z); its faces are `Feature.picks`.
   * Offset curve: `Feature.picks` = edges to move across a face (and that face; a face alone = its outline).
   */
  plane?: SketchPlane;
  /** While editing: what a click picks (bridging "from"/"to", helix "axis"/"start"). Not saved. */
  picking?: "from" | "to" | "axis" | "start" | "plane" | "curve" | "bound";
}

/** How a bridging curve meets what it joins: just touching, in the same direction, or bending the same too. */
export type BridgeMatch = "position" | "tangent" | "curvature";

/** One boundary curve of a Boundary surface: a part's edge, a curve feature or a sketch's curves (one run). */
export interface BoundaryCurve {
  edge?: TopoPick;
  curve?: string;
  sketch?: string;
  /** A part edge's side meets the face beside it smoothly ("tangent") or bending the same ("curvature"). Missing = just through it. */
  match?: "tangent" | "curvature";
  /** A solid's edge has a face either side: match the other one (missing = the first found; a note names it). */
  otherFace?: boolean;
}

/** Boundary surface (Onshape's): curves in two directions round one patch (up to two each way). */
export interface BoundaryDef {
  u: BoundaryCurve[];
  v: BoundaryCurve[];
  /** While editing: which direction a click adds to. Not saved. */
  picking?: "u" | "v";
}

/** Face blend (Onshape's): a rolling-ball blend between side 1 (`Feature.picks`) and side 2's faces. */
export interface FaceBlendDef {
  side2: TopoPick[];
  /** Roll the ball on the other side of side 1's / side 2's faces (from the side found automatically). */
  flip1?: boolean;
  flip2?: boolean;
  /** Leave the faces as they are: the blend is a surface of its own (missing = trim the faces back and join them to it). */
  noTrim?: boolean;
  /** While editing: which side a click adds to. Not saved. */
  picking?: "side1" | "side2";
}

/**
 * Wrap (Onshape's): a sketch's areas (`sketchRef` + `areas`) — or flat faces (`faces`) — rolled onto the round face in
 * `picks`, lengths kept round the surface. Raised / engraved by the feature's `operation` (add / remove) and `depth`;
 * `mode` "imprint" splits the face along the outlines instead, "surface" makes them a new surface. `flip` turns the
 * shapes over (mirrored round the surface).
 */
export interface WrapDef {
  mode?: "imprint" | "surface";
  faces?: TopoPick[];
  flip?: boolean;
}
