/**
 * Bézier curves (Onshape's sketch "Bezier curve"): the user clicks control
 * points P0…Pn and the curve, of degree n, starts at P0 and ends at Pn,
 * pulled towards the points between. It's kept as a spline whose `points`
 * are the control points (`bezier: true`), so the solver treats them as
 * ordinary sketch points, and everything that draws or builds a spline gets
 * its cubic pieces: exactly one piece up to degree 3 (a quadratic is raised
 * to a cubic, exactly), and for higher degrees enough cubic pieces
 * (`piecesFor`) matching the curve's position and direction at every join to
 * keep within BEZIER_TOLERANCE of it.
 *
 * Pure: maths on point pairs, plus the control polygon's construction lines.
 */
import type { SketchCurve, SketchLine, SketchSpline } from "./types";

type P2 = [number, number];

/** Fewest cubic pieces that stand in for a Bézier of degree 4 or more (more when it bends a lot: see `piecesFor`). */
export const BEZIER_PIECES = 16;
/** Most cubic pieces for one Bézier. */
const MOST_PIECES = 256;
/** How far (mm) the cubic pieces may stray from the true curve. */
export const BEZIER_TOLERANCE = 2e-7;
/** Most control points a Bézier may have (degree 15, as far as anyone sensibly goes). */
export const MOST_BEZIER_POINTS = 16;

const lerp = (p: P2, q: P2, t: number): P2 => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];

/** A point on the Bézier at t (de Casteljau; t outside 0…1 carries the curve on). */
export function bezierPoint(ctrl: P2[], t: number): P2 {
  let row = ctrl.slice();
  while (row.length > 1) row = row.slice(1).map((q, i) => lerp(row[i], q, t));
  return row[0] ?? [0, 0];
}

/** The control points of a Bézier's derivative (degree one less). */
export function derivativeControls(ctrl: P2[]): P2[] {
  const n = ctrl.length - 1;
  return ctrl.slice(1).map((q, i): P2 => [n * (q[0] - ctrl[i][0]), n * (q[1] - ctrl[i][1])]);
}

/** Position, first and second derivatives at t. */
export function bezierEval(ctrl: P2[], t: number): { p: P2; d1: P2; d2: P2 } {
  const c1 = derivativeControls(ctrl);
  const c2 = c1.length >= 2 ? derivativeControls(c1) : [];
  return { p: bezierPoint(ctrl, t), d1: c1.length ? bezierPoint(c1, t) : [0, 0], d2: c2.length ? bezierPoint(c2, t) : [0, 0] };
}

/**
 * The part of the Bézier between t0 and t1 as a Bézier of its own (same
 * degree), by blossoming — exact, and past 0…1 too (the curve carried on).
 */
export function bezierControlsBetween(ctrl: P2[], t0: number, t1: number): P2[] {
  const n = ctrl.length - 1;
  // Blossom f(u1…un) with k of the arguments t1 and the rest t0.
  const blossom = (k: number): P2 => {
    let row = ctrl.slice();
    for (let level = 0; level < n; level++) {
      const t = level < k ? t1 : t0;
      row = row.slice(1).map((q, i) => lerp(row[i], q, t));
    }
    return row[0];
  };
  return Array.from({ length: n + 1 }, (_, k) => blossom(k));
}

/**
 * The Bézier as cubic pieces (start, two handles, end). Degree ≤ 3: one exact
 * piece. Higher: BEZIER_PIECES pieces, each the cubic matching the curve's
 * ends and directions there (Hermite), so the joins are smooth.
 */
/**
 * How many Hermite cubic pieces keep within BEZIER_TOLERANCE: a cubic matching a curve's ends and directions
 * over a span h strays at most h⁴/384 · |4th derivative|, and the 4th derivative of a Bézier of degree n is at
 * most n(n−1)(n−2)(n−3) × its control points' largest 4th difference.
 */
export function piecesFor(ctrl: P2[]): number {
  const n = ctrl.length - 1;
  if (n < 4) return 1;
  let biggest = 0;
  for (let i = 0; i + 4 <= n; i++) {
    const d = [0, 1].map((k) => ctrl[i][k] - 4 * ctrl[i + 1][k] + 6 * ctrl[i + 2][k] - 4 * ctrl[i + 3][k] + ctrl[i + 4][k]);
    biggest = Math.max(biggest, Math.hypot(d[0], d[1]));
  }
  const m4 = n * (n - 1) * (n - 2) * (n - 3) * biggest;
  const need = Math.ceil(Math.pow(m4 / (384 * BEZIER_TOLERANCE), 0.25));
  return Math.max(BEZIER_PIECES, Math.min(MOST_PIECES, need));
}

export function bezierCubics(ctrl: P2[], pieces = piecesFor(ctrl)): [P2, P2, P2, P2][] {
  const n = ctrl.length - 1;
  if (n < 1) return [];
  if (n === 1) {
    const [a, b] = ctrl;
    return [[a, lerp(a, b, 1 / 3), lerp(a, b, 2 / 3), b]];
  }
  if (n === 2) {
    const [a, m, b] = ctrl;
    // Raised to degree 3 exactly.
    return [[a, lerp(a, m, 2 / 3), lerp(b, m, 2 / 3), b]];
  }
  if (n === 3) return [[ctrl[0], ctrl[1], ctrl[2], ctrl[3]]];
  const d = derivativeControls(ctrl);
  const out: [P2, P2, P2, P2][] = [];
  for (let i = 0; i < pieces; i++) {
    const t0 = i / pieces;
    const t1 = (i + 1) / pieces;
    const h = (t1 - t0) / 3;
    const a = i === 0 ? ctrl[0] : bezierPoint(ctrl, t0);
    const b = i === pieces - 1 ? ctrl[n] : bezierPoint(ctrl, t1);
    const da = bezierPoint(d, t0);
    const db = bezierPoint(d, t1);
    out.push([a, [a[0] + da[0] * h, a[1] + da[1] * h], [b[0] - db[0] * h, b[1] - db[1] * h], b]);
  }
  return out;
}

// ---------------------------------------------------------------------------
// The control polygon: construction lines between consecutive control points


const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);

/** The construction lines in `curves` joining consecutive control points of a Bézier (its control polygon). */
export function controlPolygonOf(curves: SketchCurve[], bez: SketchSpline): SketchLine[] {
  if (!bez.bezier) return [];
  const pairs = new Set(bez.points.slice(1).map((id, i) => pairKey(bez.points[i], id)));
  return curves.filter((c): c is SketchLine => c.type === "line" && c.construction && pairs.has(pairKey(c.p1, c.p2)));
}

/**
 * The control polygon for Béziers `pieces` that take the place of `original`
 * (after Trim or Split): the original's polygon lines go, each piece gets
 * its own — an old line kept where it still joins two consecutive control points.
 */
export function polygonsAfterCut(curves: SketchCurve[], original: SketchSpline, pieces: SketchCurve[], newId: () => string): SketchCurve[] {
  const old = controlPolygonOf(curves, original);
  if (!old.length) return curves;
  const byPair = new Map(old.map((l) => [pairKey(l.p1, l.p2), l]));
  const goneIds = new Set(old.map((l) => l.id));
  const fresh: SketchLine[] = [];
  for (const p of pieces) {
    if (p.type !== "spline" || !p.bezier) continue;
    p.points.slice(1).forEach((id, i) => {
      const kept = byPair.get(pairKey(p.points[i], id));
      if (kept) {
        goneIds.delete(kept.id);
        byPair.delete(pairKey(p.points[i], id));
      } else fresh.push({ id: newId(), type: "line", p1: p.points[i], p2: id, construction: true });
    });
  }
  return [...curves.filter((c) => !goneIds.has(c.id)), ...fresh];
}
