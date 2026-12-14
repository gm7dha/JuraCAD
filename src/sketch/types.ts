import type { EdgeRef, FaceRef, TopoPick } from "../geometry/topoRef";
import type { VertexRef } from "../geometry/vertexRef";

/**
 * Sketch data. Everything is stored in the sketch's own 2D coordinates (u, v)
 * in millimetres; `planes.ts` maps them into 3D.
 *
 * Points carry their current (solved) positions, so the geometry engine can
 * build solids without re-running the solver.
 */

/** ID of the fixed sketch origin point (0, 0). It is never stored in `points`. */
export const ORIGIN_ID = "origin";

/**
 * A line, circle or arc can follow a part's edge (Onshape's "Use", or an edge
 * of the face the sketch is on used as a reference): the edge it came from, found
 * again on every rebuild so the copy moves when the part changes.
 */
export type PartLink = TopoPick & {
  /**
   * Intersect: the curve isn't one of the part's edges but where the sketch's
   * plane cuts through the part (or, with `face`, through just that face of
   * it). On rebuild it's found again among those cut lines.
   */
  cut?: { face?: FaceRef };
  /**
   * The edge needn't lie flat in the sketch's plane: it's seen square-on to
   * the sketch (projected onto it), from wherever it is on the part.
   */
  project?: true;
};

/**
 * Another sketch's line, circle or arc (or point), by that sketch's feature id
 * and the item's id in it. It's seen square-on to this sketch (projected), and
 * only sketches earlier in the feature list can be used.
 */
export interface SketchItemLink {
  sketch: string;
  item: string;
}

/** What a line, circle or arc brought in as a reference follows: a part's edge, or another sketch's curve. */
export type CurveLink = PartLink | SketchItemLink;

export const isPartLink = (l: CurveLink): l is PartLink => "partId" in l;

/**
 * What a point brought in as a reference follows (it's held where that is
 * now, seen square-on to the sketch): another sketch's point (or, with `end:
 * "mid"`, the middle of its line), or an end, the middle or the centre of a
 * part's edge (a corner of the part is an end of its edges). With `end:
 * "pierce"` (Onshape's Pierce) it's where that edge, or the other sketch's
 * curve, passes through this sketch's plane (the place nearest the point,
 * when it passes through more than once).
 */
export type PointLink =
  | (SketchItemLink & { end?: "mid" | "pierce" })
  | { partId: string; ref: EdgeRef; end: "a" | "b" | "centre" | "mid" | "pierce" }
  /** A corner (vertex) of the part, clicked with Use: found again on the part each rebuild (geometry/vertexRef.ts). */
  | { partId: string; ref: VertexRef; end: "corner" };

export interface SketchPoint {
  id: string;
  x: number;
  y: number;
  /** A point the user placed on its own (not just a line or arc end). */
  standalone?: boolean;
  /** A reference point following another sketch or a part (see PointLink). Missing in older files. */
  link?: PointLink;
}

export interface SketchLine {
  id: string;
  type: "line";
  p1: string;
  p2: string;
  construction: boolean;
  /** Follows this part edge (see CurveLink). */
  link?: CurveLink;
}

export interface SketchCircle {
  id: string;
  type: "circle";
  center: string;
  radius: number;
  construction: boolean;
  /** Follows this part edge (see CurveLink). */
  link?: CurveLink;
}

/** Arc running anticlockwise from `start` to `end` around `center`. */
export interface SketchArc {
  id: string;
  type: "arc";
  center: string;
  start: string;
  end: string;
  construction: boolean;
  /** Follows this part edge (see CurveLink). */
  link?: CurveLink;
}

/**
 * A smooth curve through its points, in order (closed: joined back to the first).
 * With `conic` it's a conic instead: from its first point to its last, pulled
 * towards the middle one (the corner) by that amount (0.5 = a parabola).
 */
export interface SketchSpline {
  id: string;
  type: "spline";
  points: string[];
  closed: boolean;
  construction: boolean;
  conic?: number;
  /**
   * Handles the user has dragged: for a point's id, the curve's direction and
   * speed there (a tangent vector, mm). Points not listed curve smoothly on
   * their own.
   */
  tangents?: Record<string, [number, number]>;
  /**
   * Where the curve arrives at a point at a different speed or direction than
   * it leaves (left by Split and Trim, so the pieces keep the exact shape):
   * the arriving tangent for that point's id. Others arrive as they leave.
   */
  tangentsIn?: Record<string, [number, number]>;
  /**
   * An offset copy of a spline or ellipse: for each of its points, where
   * along the original it sits (the original's own measure). The offset
   * dimension holds each point that far from the original there, and the
   * handles are worked out again whenever the original changes.
   */
  offsetParams?: number[];
  /** Follows this part edge ("Use" on a curved edge; see CurveLink). Its points are fixed, its handles set from the edge. */
  link?: CurveLink;
  /**
   * A Bézier curve (Onshape's "Bezier curve"): its points are its control
   * points, the curve running from the first to the last, pulled towards
   * those between (degree = points − 1). Never closed, no handles.
   */
  bezier?: boolean;
}

/**
 * An ellipse: its centre and the ends of its two axes (kept square to each
 * other). With `start` and `end` it's only part of one (an elliptical arc, as
 * Trim and Split leave), running anticlockwise from start to end; both are
 * held on the ellipse.
 */
export interface SketchEllipse {
  id: string;
  type: "ellipse";
  center: string;
  major: string;
  minor: string;
  construction: boolean;
  start?: string;
  end?: string;
  /** Follows this part edge ("Use" on an elliptical edge; see CurveLink). */
  link?: CurveLink;
}

export type SketchCurve = SketchLine | SketchCircle | SketchArc | SketchSpline | SketchEllipse;

/** Geometric relationships (no value). */
export type RelationType =
  | "coincident"
  | "horizontal"
  | "vertical"
  | "parallel"
  | "perpendicular"
  | "equal"
  | "tangent"
  | "concentric"
  | "midpoint"
  | "symmetric"
  | "pointOnLine"
  | "pointOnCircle"
  /** A point held on a spline or ellipse: refs [point, curve]. */
  | "pointOnCurve"
  | "fix"
  /**
   * A circular pattern's copy of a point: refs [copy, original, centre]; extra [degrees].
   * The copy stays the original turned that far round the centre, so the
   * pattern follows when either moves.
   */
  | "patternCopy"
  /**
   * A linear pattern's copy of a point: refs [copy, original] or [copy, original, line];
   * extra [distance, degrees]. The copy stays the original moved that far — along the
   * line when there is one (negative: the other way), else at that angle from X.
   */
  | "patternMove"
  /**
   * A line at right angles to a curve where they meet (Onshape's Normal):
   * refs [line, curve]; extra [end] — 0 when the line's first end is the one at the curve, 1 its second.
   * For a circle or arc, the line (carried on) goes through the centre.
   */
  | "normal"
  /**
   * Curvature continuous (G2) where a spline ends on a line, arc or spline:
   * refs [spline, other, joint point]. They meet smoothly and bend the same amount there.
   */
  | "curvature";

/** Dimensions (have a value the user types). */
export type DimensionType =
  | "distance"
  | "length"
  | "horizontalDistance"
  | "verticalDistance"
  | "radius"
  | "diameter"
  | "angle"
  | "pointLineDistance"
  /** How far an offset copy is from what it was copied from. refs: pairs of [copy, original] curves (lines, arcs, circles). */
  | "offset"
  /** How long an arc is, measured round it. refs: [arc]. */
  | "arcLength"
  /** How far round an arc goes, in degrees. refs: [arc]. */
  | "arcAngle"
  /**
   * The gap between two circles or arcs, or one and a line, measured to their
   * edges rather than their centres. refs: [circle or arc, circle, arc or line];
   * extra: [-1 nearest edges / +1 furthest edges, 1 when one circle is inside the other].
   */
  | "rimDistance";

export type ConstraintType = RelationType | DimensionType;

export interface SketchConstraint {
  id: string;
  type: ConstraintType;
  /** IDs of the points / curves involved, in a type-specific order (see solver.ts). */
  refs: string[];
  /** Dimensions only: the value as typed, e.g. "20" or "10 + 5" (mm, or degrees for angles). */
  value?: string;
  /**
   * Extra numbers some constraints need, captured when they're created:
   *  - fix: [x, y] position to hold
   *  - horizontal/verticalDistance: [sign] so the dimension keeps its direction
   *  - angle: [sign] which way round the angle is measured
   *  - tangent (circle–circle): [1] internal, [0] external
   * Symmetric: refs are [point, point, mirror line].
   */
  extra?: number[];
  /** Dimensions only: where the label sits, relative to the measured geometry (sketch mm). */
  labelOffset?: { x: number; y: number };
  /**
   * Dimensions only: a reference ("driven") dimension. It shows the size as it
   * is, in brackets, and never changes the sketch; its value follows the geometry.
   */
  driven?: boolean;
  /**
   * pointLineDistance: measured as a diameter about a centreline (Onshape's revolve-profile dimension) — the value is
   * twice the point's distance from the line. offset: a Slot on a curve's width — the copies sit half the value either
   * side (the solver halves it). Missing = the plain distance.
   */
  doubled?: boolean;
  /**
   * patternMove / patternCopy made by a pattern that can be changed later (Onshape's editable sketch pattern): which
   * pattern (`SketchData.patterns`) and which copy. The copy is moved `value` × n / of (mm along, or degrees round) —
   * `value` is the pattern's spacing (or, round a centre, its whole angle) as typed, so it can use variables.
   * Missing = the older fixed copies (moved `extra[0]`).
   */
  pattern?: PatternStep;
}

/** Which copy of an editable pattern a constraint places (see SketchConstraint.pattern). */
export interface PatternStep {
  id: string;
  /** How many steps along (negative: the other way along its line). */
  n: number;
  /** Round a centre: the angle is shared out over this many steps. Missing = 1. */
  of?: number;
  /** A copy made by the second direction of a grid (its original is the copy in the first row). */
  second?: true;
}

/**
 * A sketch pattern as made, so it can be changed afterwards (its count, spacing, angle, second direction). The
 * sizes live on its constraints (their `value`); this keeps what the copies are of and how many there are.
 */
export interface SketchPatternDef {
  id: string;
  kind: "linear" | "circular";
  /** The lines, arcs and circles repeated (the originals). */
  sources: string[];
  /** How many in all, the originals included. */
  count: number;
  /** Round a centre: the point it goes round. */
  centre?: string;
  /** Round a centre: all the way round (the angle shared by count, not count − 1). */
  full?: boolean;
  /** In a row along a line of the sketch (the other way along it with `reverse`). */
  line?: string;
  reverse?: boolean;
  /** As made (used only if every copy has been deleted since): spacing or angle as typed, and the direction. */
  value: string;
  angle: number;
  /** A grid: the second direction (`count` in all along it). */
  second?: { count: number; value: string; angle: number };
}

/**
 * Text in a sketch (Onshape's sketch Text): its letters' outlines are closed
 * shapes to extrude, cut or emboss. It hangs from `anchor`, a point of the
 * sketch, so it can be dimensioned and constrained like any point.
 */
export interface SketchText {
  id: string;
  /** The point the text is placed by. */
  anchor: string;
  value: string;
  /** Letter size (the font's full height), mm. */
  size: number;
  /** Turned this far anticlockwise about the anchor (degrees). */
  angle: number;
  font: "regular" | "bold";
  /** Where the anchor is: the start of the first line's baseline (the default), or the middle of the text. */
  anchorAt?: "start" | "centre";
  /**
   * Drawn back to front (flipped left to right about its point), as on a rubber stamp, so it reads the right way
   * once printed. Missing = as written.
   */
  mirror?: boolean;
  construction: boolean;
}

/** A picture laid on the sketch plane to trace over (shown only while sketching; never part of a shape). */
export interface SketchImage {
  id: string;
  /** The picture, as a data: URL. */
  src: string;
  /** Its bottom-left corner (sketch mm), and its size on the sketch (mm). */
  x: number;
  y: number;
  width: number;
  height: number;
  /** 0 (invisible) to 1 (solid). */
  opacity: number;
  name?: string;
}

export interface SketchData {
  points: SketchPoint[];
  curves: SketchCurve[];
  constraints: SketchConstraint[];
  /** Text (missing in older files and sketches without any). */
  texts?: SketchText[];
  /** Pictures to trace over (missing in older files and sketches without any). */
  images?: SketchImage[];
  /** Patterns that can still be changed (missing in older files and sketches without any). */
  patterns?: SketchPatternDef[];
}

export const emptySketch = (): SketchData => ({ points: [], curves: [], constraints: [] });

export const DIMENSION_TYPES: ReadonlySet<ConstraintType> = new Set<ConstraintType>([
  "distance",
  "length",
  "horizontalDistance",
  "verticalDistance",
  "radius",
  "diameter",
  "angle",
  "pointLineDistance",
  "offset",
  "arcLength",
  "arcAngle",
  "rimDistance",
]);

/** Dimensions measured in degrees (the rest are lengths). */
export const isAngleDimension = (c: Pick<SketchConstraint, "type">) => c.type === "angle" || c.type === "arcAngle";

export const isDimension = (c: SketchConstraint) => DIMENSION_TYPES.has(c.type);
