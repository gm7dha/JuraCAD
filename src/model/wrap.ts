/**
 * Wrap (Onshape's): flat shapes — a sketch's closed areas (text too) or a part's flat faces — rolled onto a
 * round face so that lengths along the sketch become lengths round the surface. Pure maths and helpers; the
 * OpenCascade side is src/kernel/wrap.ts.
 *
 * The surface is "unrolled" into (s, t): s = distance round the surface (at its radius R), t = distance along
 * the axis. A point (s, t) lies at angle s / R round the axis from the anchor's radial direction. The shapes
 * are moved into (s, t) by one flat move (`WrapPlacement.affine`): a sketch on a plane parallel to the axis has
 * s = 0 where the axis lies in it (shapes drawn over the rod land where they're drawn, on the side the plane is on;
 * a plane through the axis lands on the face's middle, or the front); any other sketch's origin lands where the surface
 * is nearest to it. The sketch is laid against the surface the way it
 * faces it (its across and up projected onto the surface there, as if the sketch were rolled round it), so
 * words read the right way seen from outside the material. The Move round / Move along / Turn boxes move and
 * turn the shapes from there; `flip` turns them over (mirrored round the surface).
 */
import type { Feature, WrapDef } from "./types";
import type { TopoPick } from "../geometry/topoRef";
import type { Pt, Segment } from "../sketch/regions";

export type Vec3 = [number, number, number];
/** [a, b, c, d, e, f]: (x, y) → (a·x + c·y + e, b·x + d·y + f). */
export type Affine = [number, number, number, number, number, number];

const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub3 = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const scale3 = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const add3 = (...vs: Vec3[]): Vec3 => vs.reduce((s, v) => [s[0] + v[0], s[1] + v[1], s[2] + v[2]], [0, 0, 0] as Vec3);
const cross3 = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit3 = (a: Vec3): Vec3 | null => {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-12 ? scale3(a, 1 / l) : null;
};

/** A round face's cylinder: a point on its axis, the axis (unit) and the radius. */
export interface WrapCylinder {
  origin: Vec3;
  axis: Vec3;
  radius: number;
}

/** A flat frame (a sketch plane's, or a flat face's): origin, across (u), up (v) and out (n). */
export interface FlatFrame {
  origin: Vec3;
  u: Vec3;
  v: Vec3;
  n: Vec3;
}

/** Where the unrolled shapes go on the cylinder. */
export interface WrapPlacement {
  /** The point on the axis where t = 0. */
  base: Vec3;
  /** The axis direction (t grows along it). */
  axis: Vec3;
  /** Straight out from the axis where s = 0. */
  radial: Vec3;
  /** The way s grows round the surface at s = 0 (axis × out of the material). */
  round: Vec3;
  radius: number;
  /** The outside of a rod or boss (true) or the inside of a hole (false). */
  convex: boolean;
  /** Sketch (x, y) → (s, t). */
  affine: Affine;
}

export interface WrapOffsets {
  /** Move round the surface (mm), along it (mm), and turn (degrees). */
  x: number;
  y: number;
  angle: number;
  /** Turn the shapes over (mirrored round the surface). */
  flip?: boolean;
}

/**
 * Where a flat frame's shapes go on a cylinder (see the file's notes). `fallback` is the way out from the axis
 * to use when the frame's origin lies on the axis (the face's middle, or the front).
 */
export function wrapPlacement(frame: FlatFrame, cyl: WrapCylinder, convex: boolean, fallback: Vec3, o: WrapOffsets): WrapPlacement {
  const k = unit3(cyl.axis) ?? [0, 0, 1];
  const rel = sub3(frame.origin, cyl.origin);
  const along = dot3(rel, k);
  const base = add3(cyl.origin, scale3(k, along));
  const off = sub3(rel, scale3(k, along));
  const flat = (d: Vec3) => unit3(sub3(d, scale3(k, dot3(d, k))));
  const tiny = 1e-6 * Math.max(1, cyl.radius);
  // A frame lying along the axis (a sketch on a plane parallel to it): s = 0 where the axis lies in the sketch, so shapes
  // drawn over the rod land where they're drawn; out from the axis towards the plane (through the axis: the fallback).
  const parallel = Math.abs(dot3(frame.n, k)) < 1e-6;
  const side = parallel ? dot3(off, frame.n) : 0;
  const radial = (parallel ? (Math.abs(side) > tiny ? (scale3(frame.n, Math.sign(side)).map((x) => x + 0) as Vec3) : null) : Math.hypot(...off) > tiny ? unit3(off) : null) ?? flat(fallback) ?? flat([0, -1, 0]) ?? flat([1, 0, 0])!;
  // Where the axis lies in the frame's own coordinates (the foot of its origin on the axis), for a parallel frame.
  const foot: [number, number] = parallel ? [-dot3(off, frame.u), -dot3(off, frame.v)] : [0, 0];
  const out = convex ? radial : scale3(radial, -1);
  const round = cross3(k, out);
  // How the sketch's across (u) and up (v) lie against the surface there: the nearest turn (no mirroring).
  const a = dot3(frame.u, round);
  const b = dot3(frame.u, k);
  const c = dot3(frame.v, round);
  const d = dot3(frame.v, k);
  // Sketch seen from behind (its front facing into the material): read as seen from the other side.
  const behind = dot3(frame.n, out) < 0;
  const y = behind ? b + c : b - c;
  const x = behind ? d - a : a + d;
  const fit = Math.hypot(x, y) > 1e-6 ? Math.atan2(y, x) : 0;
  const th = fit + (o.angle * Math.PI) / 180;
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  const m = o.flip ? -1 : 1;
  // (x, y) → from the axis' foot → mirror (if flipped) → turn → move.
  const affine: Affine = [m * cs, m * sn, -sn, cs, o.x - (m * cs * foot[0] - sn * foot[1]), o.y - (m * sn * foot[0] + cs * foot[1])];
  return { base, axis: k, radial, round, radius: cyl.radius, convex, affine };
}

export const applyAffine = (m: Affine, p: Pt): Pt => [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];

/** The 3D point at (s, t), `w` mm further from the axis than the surface. */
export function wrappedPoint(pl: WrapPlacement, s: number, t: number, w = 0): Vec3 {
  const phi = s / pl.radius;
  const r = pl.radius + w;
  return add3(pl.base, scale3(pl.axis, t), scale3(pl.radial, r * Math.cos(phi)), scale3(pl.round, r * Math.sin(phi)));
}

/** A (rational) Bézier piece: degree = poles − 1; `weights` missing = plain. */
export interface BezierPiece {
  poles: Pt[];
  weights?: number[];
}

/** The point at parameter `u` (0…1) of a piece. */
export function pieceAt(p: BezierPiece, u: number): Pt {
  const w = p.weights ?? p.poles.map(() => 1);
  let pts = p.poles.map((q, i) => [q[0] * w[i], q[1] * w[i], w[i]]);
  while (pts.length > 1) {
    const next: number[][] = [];
    for (let i = 0; i + 1 < pts.length; i++) next.push(pts[i].map((v, j) => v * (1 - u) + pts[i + 1][j] * u));
    pts = next;
  }
  return [pts[0][0] / pts[0][2], pts[0][1] / pts[0][2]];
}

const startOf = (p: BezierPiece): Pt => p.poles[0];
const endOf = (p: BezierPiece): Pt => p.poles[p.poles.length - 1];
const reversePiece = (p: BezierPiece): BezierPiece => ({ poles: [...p.poles].reverse(), ...(p.weights ? { weights: [...p.weights].reverse() } : {}) });
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Quarter-turn-or-less arcs of the unit circle from angle a0, turning `turn` (signed), as rational quadratics. */
function unitArcs(a0: number, turn: number): BezierPiece[] {
  const n = Math.max(1, Math.ceil(Math.abs(turn) / (Math.PI / 2) - 1e-9));
  const step = turn / n;
  const w = Math.cos(step / 2);
  const out: BezierPiece[] = [];
  for (let i = 0; i < n; i++) {
    const a = a0 + i * step;
    const b = a + step;
    const m = (a + b) / 2;
    out.push({ poles: [[Math.cos(a), Math.sin(a)], [Math.cos(m) / w, Math.sin(m) / w], [Math.cos(b), Math.sin(b)]], weights: [1, w, 1] });
  }
  return out;
}

/** Each pole moved by an affine map (exact for rational Béziers too: their weights stay). */
const mapPiece = (p: BezierPiece, m: Affine): BezierPiece => ({ ...p, poles: p.poles.map((q) => applyAffine(m, q)) });

/** A circle or ellipse's unit-circle map: centre c, half-lengths rx, ry along axes turned by `angle`. */
const ellipseMap = (c: Pt, rx: number, ry: number, angle: number): Affine => {
  const ca = Math.cos(angle);
  const sa = Math.sin(angle);
  return [rx * ca, rx * sa, -ry * sa, ry * ca, c[0], c[1]];
};

function circleThrough(a: Pt, b: Pt, c: Pt): { centre: Pt; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  if (Math.abs(d) < 1e-12) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const centre: Pt = [(a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d, (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d];
  return { centre, r: dist(centre, a) };
}

/**
 * A sketch outline piece as exact Bézier pieces (lines degree 1, arcs, circles and ellipses as rational
 * quadratics, spline pieces as cubics), walked from its start.
 */
export function segmentPieces(seg: Segment): BezierPiece[] {
  switch (seg.kind) {
    case "line":
      return [{ poles: [seg.from, seg.to] }];
    case "bezier":
      return [{ poles: [seg.from, seg.c1, seg.c2, seg.to] }];
    case "arc": {
      const c = circleThrough(seg.from, seg.mid, seg.to);
      if (!c) return [{ poles: [seg.from, seg.to] }];
      const ang = (p: Pt) => Math.atan2(p[1] - c.centre[1], p[0] - c.centre[0]);
      const a0 = ang(seg.from);
      const ccw = (seg.mid[0] - seg.from[0]) * (seg.to[1] - seg.mid[1]) - (seg.mid[1] - seg.from[1]) * (seg.to[0] - seg.mid[0]) > 0;
      const TWO_PI = 2 * Math.PI;
      let turn = dist(seg.from, seg.to) < 1e-9 ? TWO_PI : ((ang(seg.to) - a0) % TWO_PI + TWO_PI) % TWO_PI;
      if (!ccw) turn = turn - TWO_PI;
      const pieces = unitArcs(a0, turn).map((p) => mapPiece(p, [c.r, 0, 0, c.r, c.centre[0], c.centre[1]]));
      // The exact ends, so neighbours meet.
      pieces[0].poles[0] = seg.from;
      pieces[pieces.length - 1].poles[2] = seg.to;
      return pieces;
    }
    case "circle":
      return unitArcs(0, 2 * Math.PI).map((p) => mapPiece(p, [seg.radius, 0, 0, seg.radius, seg.center[0], seg.center[1]]));
    case "ellipse":
      return unitArcs(0, 2 * Math.PI).map((p) => mapPiece(p, ellipseMap(seg.center, seg.rx, seg.ry, seg.angle)));
    case "ellipseArc": {
      const m = ellipseMap(seg.center, seg.rx, seg.ry, seg.angle);
      const at = (t: number) => applyAffine(m, [Math.cos(t), Math.sin(t)]);
      const forward = dist(at(seg.t0), seg.from) <= dist(at(seg.t1), seg.from);
      const pieces = unitArcs(seg.t0, seg.t1 - seg.t0).map((p) => mapPiece(p, m));
      const walked = forward ? pieces : pieces.reverse().map(reversePiece);
      walked[0].poles[0] = seg.from;
      walked[walked.length - 1].poles[walked[walked.length - 1].poles.length - 1] = seg.to;
      return walked;
    }
  }
}

/** Points round a loop of pieces (for areas and widths). */
export function loopPoints(loop: BezierPiece[], per = 16): Pt[] {
  const out: Pt[] = [];
  for (const p of loop) {
    const n = p.poles.length === 2 ? 1 : per;
    for (let i = 0; i < n; i++) out.push(pieceAt(p, i / n));
  }
  return out;
}

export function signedArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i];
    const q = poly[(i + 1) % poly.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/**
 * One closed outline as Bézier pieces, moved by `m`, put in order end to end (each piece turned round where it
 * runs the other way), and walked anticlockwise (`anticlockwise`) or clockwise.
 */
export function wrapLoop(segments: Segment[], m: Affine, anticlockwise: boolean): BezierPiece[] {
  const all = segments.flatMap(segmentPieces).map((p) => mapPiece(p, m));
  if (!all.length) return [];
  const size = Math.max(1, ...all.flatMap((p) => p.poles.map((q) => Math.max(Math.abs(q[0]), Math.abs(q[1])))));
  const left = all.slice(1);
  const out = [all[0]];
  // The first piece may run either way: turn it round if its start, not its end, meets another piece.
  if (left.length) {
    const near = (q: Pt) => Math.min(...left.map((p) => Math.min(dist(q, startOf(p)), dist(q, endOf(p)))));
    if (near(startOf(all[0])) < near(endOf(all[0])) - 1e-9 * size) out[0] = reversePiece(all[0]);
  }
  while (left.length) {
    const end = endOf(out[out.length - 1]);
    let best = 0;
    let bestD = Infinity;
    let flip = false;
    left.forEach((p, i) => {
      const ds = dist(end, startOf(p));
      const de = dist(end, endOf(p));
      if (ds < bestD) [best, bestD, flip] = [i, ds, false];
      if (de < bestD) [best, bestD, flip] = [i, de, true];
    });
    const [p] = left.splice(best, 1);
    out.push(flip ? reversePiece(p) : p);
  }
  const ccw = signedArea(loopPoints(out)) > 0;
  return ccw === anticlockwise ? out : out.reverse().map(reversePiece);
}

/** A region (outline + holes) laid out in (s, t): the outline anticlockwise, holes clockwise. */
export interface WrapRegion {
  outer: BezierPiece[];
  holes: BezierPiece[][];
}

export function wrapRegions(regions: { outer: Segment[]; holes: Segment[][] }[], m: Affine): WrapRegion[] {
  return regions.map((r) => ({ outer: wrapLoop(r.outer, m, true), holes: r.holes.map((h) => wrapLoop(h, m, false)) })).filter((r) => r.outer.length > 0);
}

/** How far round the surface (mm, in s) the shapes reach from one side to the other. */
export function wrapWidth(regions: WrapRegion[]): number {
  const s = regions.flatMap((r) => loopPoints(r.outer, 32).map((p) => p[0]));
  return s.length ? Math.max(...s) - Math.min(...s) : 0;
}

/** Pieces in the round surface's own (u, v) = (s / R, t) coordinates. */
export const toSurface = (p: BezierPiece, radius: number): BezierPiece => ({ ...p, poles: p.poles.map(([s, t]) => [s / radius, t]) });

/** Plain-English problems with a wrap before it's built (null = fine). */
export function wrapProblem(regions: WrapRegion[], radius: number, o: { depth?: number; makes: "emboss" | "deboss" | "imprint" | "surface"; convex: boolean }): string | null {
  if (!regions.length) return "There are no closed shapes to wrap.";
  if (wrapWidth(regions) >= 2 * Math.PI * radius - 1e-6) {
    return `The shapes are too wide to wrap: they reach ${round1(wrapWidth(regions))} mm round, but the face is only ${round1(2 * Math.PI * radius)} mm round. Make them narrower, or turn them.`;
  }
  // Raised into a hole, or engraved into a rod, the material runs out at the axis.
  const towardAxis = (o.makes === "emboss" && !o.convex) || (o.makes === "deboss" && o.convex);
  if (towardAxis && o.depth !== undefined && o.depth >= radius - 1e-9) {
    return `The ${o.makes === "deboss" ? "depth" : "height"} (${round1(o.depth)} mm) reaches the middle of the round face (its radius is ${round1(radius)} mm). Make it less.`;
  }
  return null;
}
const round1 = (x: number) => Math.round(x * 10) / 10;

/**
 * The exact volume of a shape of flat area `area` (mm², in s, t) wrapped round radius `radius` and made `depth`
 * thick: outward (away from the axis) = ((R + h)² − R²) / 2R × area, inward = (R² − (R − h)²) / 2R × area.
 */
export function wrapVolume(area: number, radius: number, depth: number, outward: boolean): number {
  const r2 = outward ? radius + depth : radius - depth;
  return (Math.abs(r2 * r2 - radius * radius) / (2 * radius)) * area;
}

/** What a wrap makes. Missing `wrap` (the first Wrap, flat patches): raised or engraved by its operation. */
export function wrapMakes(f: Pick<Feature, "operation"> & { wrap?: WrapDef }): "emboss" | "deboss" | "imprint" | "surface" {
  if (f.wrap?.mode === "imprint" || f.wrap?.mode === "surface") return f.wrap.mode;
  return f.operation === "remove" ? "deboss" : "emboss";
}

/** A click on a flat face while wrapping faces: picked, or let go if it already was. */
export function toggleWrapFace(def: WrapDef, pick: TopoPick, same: (a: TopoPick, b: TopoPick) => boolean): WrapDef {
  const faces = def.faces ?? [];
  const has = faces.some((f) => same(f, pick));
  return { ...def, faces: has ? faces.filter((f) => !same(f, pick)) : [...faces, pick] };
}

/** A new Wrap started with faces selected: a round one is the face to wrap onto, flat ones (if any) what's wrapped. */
export function startingWrapPicks(picks: TopoPick[]): { picks: TopoPick[]; wrap: WrapDef } {
  const round = picks.find((p) => p.ref.kind === "face" && p.ref.surface === "CYLINDRE");
  const flat = picks.filter((p) => p.ref.kind === "face" && p.ref.surface === "PLANE");
  return { picks: round ? [round] : [], wrap: flat.length ? { faces: flat } : {} };
}

/** Read a saved wrap's options (anything odd left out). */
export function parseWrapDef(raw: unknown, parsePick: (p: unknown) => TopoPick | null): WrapDef | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  const def: WrapDef = {};
  if (r.mode === "imprint" || r.mode === "surface") def.mode = r.mode;
  if (Array.isArray(r.faces)) {
    const faces = r.faces.map(parsePick).filter((p): p is TopoPick => p !== null);
    if (faces.length) def.faces = faces;
  }
  if (r.flip === true) def.flip = true;
  return def;
}
