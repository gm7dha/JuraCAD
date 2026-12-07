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
  /**
   * On a cone (missing = a cylinder): its half-angle (radians), its tip and how far up the slant from the tip the
   * anchor (s, t) = (0, 0) is. `axis` then points away from the tip, `radius` is the radius at the anchor, and t runs
   * up the slant (see `wrapConePlacement`).
   */
  cone?: { angle: number; apex: Vec3; slant: number };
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

/** The 3D point at (s, t), `w` mm further from the axis than the surface (on a cone: `w` mm out, square to it). */
export function wrappedPoint(pl: WrapPlacement, s: number, t: number, w = 0): Vec3 {
  if (pl.cone) {
    const { angle, apex, slant } = pl.cone;
    const [rho, psi] = developed(slant, s, t);
    const th = psi / Math.sin(angle);
    const ring = add3(scale3(pl.radial, Math.cos(th)), scale3(pl.round, Math.sin(th)));
    const along = add3(scale3(pl.axis, Math.cos(angle)), scale3(ring, Math.sin(angle)));
    const normal = add3(scale3(ring, Math.cos(angle)), scale3(pl.axis, -Math.sin(angle)));
    return add3(apex, scale3(along, rho), scale3(normal, w));
  }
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
  const round = picks.find((p) => p.ref.kind === "face" && (p.ref.surface === "CYLINDRE" || p.ref.surface === "CONE"));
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

// ---------------------------------------------------------------------------
// Cones (Onshape wraps onto cones too). A cone unrolls exactly onto a flat sector: a point a slant distance ρ from
// the tip, turned θ round the axis, lies at (ρ, ψ = θ·sin α) in the flat — an isometry, so lengths and areas drawn in
// the sketch are kept on the cone. The unrolled (s, t) are flat coordinates with the tip at (0, −slant): s round at the
// anchor (square to the slant there), t up the slant away from the tip. So ρ = |(s, slant + t)|, ψ = atan2(s, slant + t).

/** A round face's cone: its tip, its axis pointing away from the tip (the way it widens) and its half-angle (radians). */
export interface WrapCone {
  apex: Vec3;
  axis: Vec3;
  angle: number;
}

/** Unrolled (s, t) → [ρ, ψ]: slant distance from the tip and angle in the flat (from the anchor's slant line). */
export function developed(slant: number, s: number, t: number): [number, number] {
  const y = slant + t;
  return [Math.hypot(s, y), Math.atan2(s, y)];
}

/** Unrolled (s, t) → the cone surface's own (u, v) = (turn round the axis, slant distance past the anchor). */
export function coneUV(angle: number, slant: number, s: number, t: number): Pt {
  const [rho, psi] = developed(slant, s, t);
  return [psi / Math.sin(angle), rho - slant];
}

/**
 * Where a flat frame's shapes go on a cone: as on a cylinder (`wrapPlacement`), with the cone's slant line in place of the
 * axis. The anchor is on the cone level with the foot of the frame's origin on the axis (a frame along the axis: shapes
 * drawn over the cone land about where they're drawn); if that's at or past the tip, level with the face's `middle`.
 * Move round (`o.x`) turns the shapes about the tip in the flat — round the cone at the same height, x mm at the anchor's ring.
 */
export function wrapConePlacement(frame: FlatFrame, cone: WrapCone, convex: boolean, middle: Vec3, fallback: Vec3, o: WrapOffsets): WrapPlacement {
  const k = unit3(cone.axis) ?? [0, 0, 1];
  const ca = Math.cos(cone.angle);
  const sa = Math.sin(cone.angle);
  const rel = sub3(frame.origin, cone.apex);
  let along = dot3(rel, k);
  const off = sub3(rel, scale3(k, along));
  const mid = dot3(sub3(middle, cone.apex), k);
  const tooNear = (h: number) => h * Math.tan(cone.angle) < 1e-3 * Math.max(1, mid * Math.tan(cone.angle));
  if (tooNear(along)) along = mid;
  const base = add3(cone.apex, scale3(k, along));
  const flat = (d: Vec3) => unit3(sub3(d, scale3(k, dot3(d, k))));
  const tiny = 1e-6 * Math.max(1, along * Math.tan(cone.angle));
  const parallel = Math.abs(dot3(frame.n, k)) < 1e-6;
  const side = parallel ? dot3(off, frame.n) : 0;
  const radial = (parallel ? (Math.abs(side) > tiny ? scale3(frame.n, Math.sign(side)) : null) : Math.hypot(...off) > tiny ? unit3(off) : null) ?? flat(fallback) ?? flat([0, -1, 0]) ?? flat([1, 0, 0])!;
  // The anchor in the frame's own coordinates: the point of the axis it's level with (a frame along the axis), else the origin.
  const atBase = sub3(base, frame.origin);
  const foot: [number, number] = parallel ? [dot3(atBase, frame.u), dot3(atBase, frame.v)] : [0, 0];
  const normal = sub3(scale3(radial, ca), scale3(k, sa));
  const out = convex ? normal : scale3(normal, -1);
  const up = add3(scale3(k, ca), scale3(radial, sa));
  const round = cross3(up, out);
  const a = dot3(frame.u, round);
  const b = dot3(frame.u, up);
  const c = dot3(frame.v, round);
  const d = dot3(frame.v, up);
  const behind = dot3(frame.n, out) < 0;
  const y = behind ? b + c : b - c;
  const x = behind ? d - a : a + d;
  const fit = Math.hypot(x, y) > 1e-6 ? Math.atan2(y, x) : 0;
  const th = fit + (o.angle * Math.PI) / 180;
  const cs = Math.cos(th);
  const sn = Math.sin(th);
  const m = o.flip ? -1 : 1;
  const placed: Affine = [m * cs, m * sn, -sn, cs, -(m * cs * foot[0] - sn * foot[1]), o.y - (m * sn * foot[0] + cs * foot[1])];
  const slant = along / ca;
  // Move round: turned about the tip in the flat (so the shapes go round the cone at the same height), by x mm at the anchor's ring.
  // (A whole sector's turn, 2π·sin α in the flat, is once round: only what's left over counts, kept within half a turn.)
  const sector = 2 * Math.PI * sa;
  const turn = o.x / slant - sector * Math.round(o.x / slant / sector);
  const c1 = Math.cos(turn);
  const s1 = Math.sin(turn);
  const affine = composeAffine([c1, -s1, s1, c1, s1 * slant, (c1 - 1) * slant], placed);
  return { base, axis: k, radial, round, radius: slant * sa, convex, affine, cone: { angle: cone.angle, apex: cone.apex, slant } };
}

/** `outer` after `inner`. */
function composeAffine(outer: Affine, inner: Affine): Affine {
  const [a, b, c, d, e, f] = outer;
  const [p, q, r, t, u, v] = inner;
  return [a * p + c * q, b * p + d * q, a * r + c * t, b * r + d * t, a * u + c * v + e, b * u + d * v + f];
}

/** A piece's derivative (d/du) at `u`. */
export function pieceDerivative(p: BezierPiece, u: number): Pt {
  const n = p.poles.length - 1;
  const w = p.weights ?? p.poles.map(() => 1);
  // Homogeneous poles; the point is N/W, so (N/W)' = (N' − (N/W)·W') / W.
  const h = p.poles.map((q, i) => [q[0] * w[i], q[1] * w[i], w[i]]);
  const at = (pts: number[][], x: number): number[] => {
    let cur = pts;
    while (cur.length > 1) {
      const next: number[][] = [];
      for (let i = 0; i + 1 < cur.length; i++) next.push(cur[i].map((v, j) => v * (1 - x) + cur[i + 1][j] * x));
      cur = next;
    }
    return cur[0];
  };
  const value = at(h, u);
  const diff = h.slice(1).map((q, i) => q.map((v, j) => n * (v - h[i][j])));
  const dv = n === 0 ? [0, 0, 0] : at(diff, u);
  const px = value[0] / value[2];
  const py = value[1] / value[2];
  return [(dv[0] - px * dv[2]) / value[2], (dv[1] - py * dv[2]) / value[2]];
}

/** A cubic B-spline in the cone's (u, v): poles, knots and their multiplicities (degree 3). */
export interface ConeCurve {
  poles: Pt[];
  knots: number[];
  mults: number[];
}

/** How closely the cone's curves follow the exact unrolled shape (mm on the surface). */
export const CONE_FIT = 1e-5;

/**
 * A piece unrolled onto the cone: in the cone's (u, v) a straight line of the flat is a curve, so it's fitted with
 * cubic pieces (Hermite: exact points and slopes at their ends), halved until every one is within `tol` mm of the
 * exact place, measured on the surface (round the cone at the radius there, and up the slant).
 */
export function conePieces(p: BezierPiece, angle: number, slant: number, tol = CONE_FIT): ConeCurve {
  const sa = Math.sin(angle);
  const map = (q: Pt): Pt => coneUV(angle, slant, q[0], q[1]);
  // (s, t) slope → (u, v) slope.
  const slope = (q: Pt, d: Pt): Pt => {
    const y = slant + q[1];
    const r2 = q[0] * q[0] + y * y;
    const r = Math.sqrt(r2);
    return [(y * d[0] - q[0] * d[1]) / r2 / sa, (q[0] * d[0] + y * d[1]) / r];
  };
  const spans: Pt[][] = [];
  const breaks: number[] = [0];
  const fit = (a: number, b: number, depth: number) => {
    const qa = pieceAt(p, a);
    const qb = pieceAt(p, b);
    const pa = map(qa);
    const pb = map(qb);
    const da = slope(qa, pieceDerivative(p, a));
    const db = slope(qb, pieceDerivative(p, b));
    const h = (b - a) / 3;
    const c: Pt[] = [pa, [pa[0] + da[0] * h, pa[1] + da[1] * h], [pb[0] - db[0] * h, pb[1] - db[1] * h], pb];
    if (depth < 24) {
      for (const f of [0.125, 0.25, 0.5, 0.75, 0.875]) {
        const exact = map(pieceAt(p, a + (b - a) * f));
        const g = 1 - f;
        const got: Pt = [0, 1].map((j) => g * g * g * c[0][j] + 3 * g * g * f * c[1][j] + 3 * g * f * f * c[2][j] + f * f * f * c[3][j]) as Pt;
        const rho = exact[1] + slant;
        if (Math.hypot((got[0] - exact[0]) * rho * sa, got[1] - exact[1]) > tol) {
          fit(a, (a + b) / 2, depth + 1);
          fit((a + b) / 2, b, depth + 1);
          return;
        }
      }
    }
    spans.push(c);
    breaks.push(b);
  };
  fit(0, 1, 0);
  const poles: Pt[] = [spans[0][0]];
  for (const c of spans) poles.push(c[1], c[2], c[3]);
  // Knots at the pieces' own parameters, so slopes match across them (the curve is smooth, as the shape is).
  const knots = breaks;
  const mults = knots.map((_, i) => (i === 0 || i === spans.length ? 4 : 3));
  return { poles, knots, mults };
}

/** Plain-English problems with a wrap onto a cone (null = fine): past the tip, more than once round, too deep. */
export function wrapConeProblem(regions: WrapRegion[], cone: { angle: number; slant: number }, o: { depth?: number; makes: "emboss" | "deboss" | "imprint" | "surface"; convex: boolean }): string | null {
  if (!regions.length) return "There are no closed shapes to wrap.";
  const tip: Pt = [0, -cone.slant];
  const loops = regions.flatMap((r) => [r.outer, ...r.holes]).map((l) => loopPoints(l, 48));
  const all = loops.flat();
  const developedAll = all.map((q) => developed(cone.slant, q[0], q[1]));
  const nearest = Math.min(...developedAll.map((d) => d[0]));
  const inside = regions.some((r) => windingAround(loopPoints(r.outer, 48), tip) && !r.holes.some((h) => windingAround(loopPoints(h, 48), tip)));
  if (inside || nearest < 1e-3 * cone.slant) return "The shapes reach past the tip of the cone. Move them up the cone, or make them smaller.";
  const psis = developedAll.map((d) => d[1]);
  const span = Math.max(...psis) - Math.min(...psis);
  if (span >= 2 * Math.PI * Math.sin(cone.angle) - 1e-9) return "The shapes are too wide to wrap: they'd go more than once round the cone. Make them narrower, or move them further from its tip.";
  // Raised into a cone-shaped hole, or engraved into a cone, the material runs out where the cone's side meets its middle.
  const towardAxis = (o.makes === "emboss" && !o.convex) || (o.makes === "deboss" && o.convex);
  const most = nearest * Math.tan(cone.angle);
  if (towardAxis && o.depth !== undefined && o.depth >= most - 1e-9) {
    return `The ${o.makes === "deboss" ? "depth" : "height"} (${round1(o.depth)} mm) reaches the middle of the cone where the shapes come nearest its tip (at most ${round1(most)} mm there). Make it less, or move the shapes up the cone.`;
  }
  return null;
}

/** Whether a closed polygon goes round a point (non-zero winding). */
function windingAround(poly: Pt[], q: Pt): boolean {
  let w = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const cross = (b[0] - a[0]) * (q[1] - a[1]) - (q[0] - a[0]) * (b[1] - a[1]);
    if (a[1] <= q[1]) {
      if (b[1] > q[1] && cross > 0) w++;
    } else if (b[1] <= q[1] && cross < 0) w--;
  }
  return w !== 0;
}

/**
 * ∬ dA / ρ over a polygon in the unrolled (s, t) (anticlockwise = plus), ρ = distance from the cone's tip at
 * (0, −slant) — exactly, edge by edge (= ∮ (X dY − Y dX) / ρ). Needed for the exact volume on a cone.
 */
export function developedInverseRho(poly: Pt[], slant: number): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const P: Pt = [poly[i][0], poly[i][1] + slant];
    const Q: Pt = [poly[(i + 1) % poly.length][0], poly[(i + 1) % poly.length][1] + slant];
    const d: Pt = [Q[0] - P[0], Q[1] - P[1]];
    const len = Math.hypot(d[0], d[1]);
    const c = P[0] * d[1] - P[1] * d[0];
    if (len < 1e-15 || Math.abs(c) < 1e-15) continue;
    const b = P[0] * d[0] + P[1] * d[1];
    sum += (c / len) * (Math.asinh((len * len + b) / Math.abs(c)) - Math.asinh(b / Math.abs(c)));
  }
  return sum;
}

/**
 * The exact volume of a shape of unrolled area `area` wrapped onto a cone of half-angle `angle` and made `depth` thick
 * square to it. Moved a distance w out from a cone, an area grows by (1 + κw), κ = cot α / ρ (its one bend), so
 * outward (away from the axis) V = h·A + h²/2·cot α·∬dA/ρ, inward h·A − h²/2·cot α·∬dA/ρ (`inverseRho`).
 */
export function coneWrapVolume(area: number, inverseRho: number, angle: number, depth: number, outward: boolean): number {
  const bend = ((depth * depth) / 2) * (inverseRho / Math.tan(angle));
  return depth * area + (outward ? bend : -bend);
}
