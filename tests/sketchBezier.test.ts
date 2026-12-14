/**
 * Bézier curves (Onshape's sketch "Bezier curve"): the maths, the tool's result (a spline of control points + its
 * control polygon as construction lines), the solver moving control points, closed shapes, Trim/Split/Extend,
 * the laser outline and reading files.
 */
import { describe, expect, it } from "vitest";
import { BEZIER_PIECES, bezierControlsBetween, bezierCubics, bezierEval, bezierPoint, controlPolygonOf } from "../src/sketch/bezier";
import { curveParam, nearestParam } from "../src/sketch/curves";
import { addLine, pointPos, sketchId } from "../src/sketch/ops";
import { findRegions } from "../src/sketch/regions";
import { solveSketch } from "../src/sketch/solver";
import { bezierAt } from "../src/sketch/spline";
import { addBezier, addSpline, extendAt, splitAt, trimAt } from "../src/sketch/tools";
import { emptySketch, type SketchData, type SketchLine, type SketchSpline } from "../src/sketch/types";
import { parseSketchData } from "../src/sketch/validate";
import { sketchPiece } from "../src/laser/sources";

type P2 = [number, number];
const at = (x: number, y: number) => ({ x, y });

/** The area between a Bézier and its chord (Green's theorem on the exact curve, many samples). */
function areaWithChord(ctrl: P2[]): number {
  const n = 20000;
  let a = 0;
  let prev = ctrl[0];
  for (let i = 1; i <= n; i++) {
    const q = bezierPoint(ctrl, i / n);
    a += prev[0] * q[1] - q[0] * prev[1];
    prev = q;
  }
  const last = ctrl[ctrl.length - 1];
  a += last[0] * ctrl[0][1] - ctrl[0][0] * last[1];
  return Math.abs(a) / 2;
}

const bezierOf = (s: SketchData, id: string) => s.curves.find((c) => c.id === id) as SketchSpline;
const poly = (s: SketchData) => s.curves.filter((c): c is SketchLine => c.type === "line" && c.construction);

describe("Bézier maths", () => {
  it("a quadratic is raised to a cubic exactly, a cubic is itself", () => {
    const q: P2[] = [[0, 0], [10, 20], [20, 0]];
    const [piece] = bezierCubics(q);
    for (let t = 0; t <= 1; t += 0.05) {
      const a = bezierAt(piece, t);
      const b = bezierPoint(q, t);
      expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-12);
    }
    const c: P2[] = [[0, 0], [0, 30], [30, 30], [30, 0]];
    expect(bezierCubics(c)).toEqual([c]);
  });

  it("higher degrees are smooth cubic pieces within a fraction of a micron", () => {
    const c: P2[] = [[0, 0], [5, 40], [20, -30], [35, 50], [50, 0], [60, 20]];
    const pieces = bezierCubics(c);
    expect(pieces.length).toBeGreaterThanOrEqual(BEZIER_PIECES);
    expect(pieces[0][0]).toEqual(c[0]);
    expect(pieces[pieces.length - 1][3]).toEqual(c[5]);
    let worst = 0;
    pieces.forEach((p, i) => {
      for (let k = 0; k <= 20; k++) {
        const t = (i + k / 20) / pieces.length;
        const a = bezierAt(p, k / 20);
        const b = bezierPoint(c, t);
        worst = Math.max(worst, Math.hypot(a[0] - b[0], a[1] - b[1]));
      }
    });
    expect(worst).toBeLessThan(1e-6);
  });

  it("a part of a Bézier is a Bézier of the same degree on the same curve (and carried on past its end)", () => {
    const c: P2[] = [[0, 0], [5, 40], [20, -30], [35, 50], [50, 0]];
    for (const [t0, t1] of [[0.2, 0.7], [0, 1.3]]) {
      const part = bezierControlsBetween(c, t0, t1);
      for (let k = 0; k <= 10; k++) {
        const a = bezierPoint(part, k / 10);
        const b = bezierPoint(c, t0 + ((t1 - t0) * k) / 10);
        expect(Math.hypot(a[0] - b[0], a[1] - b[1])).toBeLessThan(1e-9);
      }
    }
    // Derivatives: a quadratic's d1 at 0 = 2 (P1 − P0), d2 = 2 (P2 − 2P1 + P0).
    const e = bezierEval([[0, 0], [10, 20], [20, 0]], 0);
    expect(e.d1).toEqual([20, 40]);
    expect(e.d2).toEqual([0, -80]);
  });
});

describe("the Bézier curve tool", () => {
  it("makes a curve of the control points and its control polygon as construction lines", () => {
    const r = addBezier(emptySketch(), [at(0, 0), at(0, 30), at(30, 30), at(30, 0)]);
    expect(r.error).toBeUndefined();
    const b = bezierOf(r.sketch, r.bezierId);
    expect(b).toMatchObject({ type: "spline", bezier: true, closed: false });
    expect(b.points).toHaveLength(4);
    expect(poly(r.sketch)).toHaveLength(3);
    expect(controlPolygonOf(r.sketch.curves, b)).toHaveLength(3);
    // The curve passes through its first and last points only.
    const path = curveParam(r.sketch, b);
    expect(path.at(0)).toEqual([0, 0]);
    expect(path.at(1)).toEqual([30, 0]);
    expect(path.at(0.5)).toEqual([15, 22.5]);
  });

  it("needs at least three control points, each its own", () => {
    expect(addBezier(emptySketch(), [at(0, 0), at(10, 0)]).error).toMatch(/three/);
    const one = addBezier(emptySketch(), [at(0, 0), at(5, 5)]).sketch;
    expect(one.curves).toHaveLength(0);
  });

  it("its control points are ordinary points: the solver moves them and the curve follows", () => {
    let s = addBezier(emptySketch(), [at(0, 0), at(0, 30), at(30, 30), at(30, 0)]).sketch;
    const b = s.curves.find((c) => c.type === "spline") as SketchSpline;
    const [, p1, p2] = b.points;
    // The top of the control polygon dimensioned to 50 mm long, kept level.
    const top = poly(s).find((l) => (l.p1 === p1 && l.p2 === p2) || (l.p1 === p2 && l.p2 === p1))!;
    s = {
      ...s,
      constraints: [
        ...s.constraints,
        { id: sketchId("c"), type: "fix", refs: [b.points[0]], extra: [0, 0] },
        { id: sketchId("c"), type: "fix", refs: [p1], extra: [0, 30] },
        { id: sketchId("c"), type: "horizontal", refs: [top.id] },
        { id: sketchId("c"), type: "length", refs: [top.id], value: "50" },
      ],
    };
    const solved = solveSketch(s);
    expect(solved.ok).toBe(true);
    expect(pointPos(solved.sketch, p2)[0]).toBeCloseTo(50, 6);
    expect(pointPos(solved.sketch, p2)[1]).toBeCloseTo(30, 6);
    // A point held on the curve lands on the exact Bézier.
    const q = { id: sketchId("p"), x: 20, y: 30 };
    const held = solveSketch({ ...solved.sketch, points: [...solved.sketch.points, q], constraints: [...solved.sketch.constraints, { id: sketchId("c"), type: "pointOnCurve", refs: [q.id, b.id] }] });
    expect(held.ok).toBe(true);
    const path = curveParam(held.sketch, b);
    const p = pointPos(held.sketch, q.id);
    const on = path.at(nearestParam(path, p));
    expect(Math.hypot(on[0] - p[0], on[1] - p[1])).toBeLessThan(1e-6);
  });

  it("closes into a shape with a line: the area between curve and chord", () => {
    const ctrl: P2[] = [[0, 0], [0, 30], [30, 30], [30, 0]];
    const r = addBezier(emptySketch(), ctrl.map(([x, y]) => at(x, y)));
    const b = bezierOf(r.sketch, r.bezierId);
    const s = addLine(r.sketch, { x: 30, y: 0, snap: { kind: "point", id: b.points[3] } }, { x: 0, y: 0, snap: { kind: "point", id: b.points[0] } }).sketch;
    const regions = findRegions(s).regions;
    expect(regions).toHaveLength(1);
    expect(regions[0].outer.segments.map((g) => g.kind).sort()).toEqual(["bezier", "line"]);
    // A cubic's area with its chord: 0.6 × the polygon's here (3/5 · 30 · 30 = 540).
    expect(areaWithChord(ctrl)).toBeCloseTo(540, 4);
    expect(Math.abs(regions[0].outer.area - 540)).toBeLessThan(1);
    // The laser outline: one closed loop, the curve as an exact Bézier piece.
    const piece = sketchPiece("bez", s);
    const loops = piece.paths.filter((p) => p.closed);
    expect(loops).toHaveLength(1);
    expect(loops[0].segments.some((g) => g.kind === "bezier")).toBe(true);
  });

  it("Split leaves two Béziers on the same curve, each with its own control polygon", () => {
    const ctrl: P2[] = [[0, 0], [0, 30], [30, 30], [30, 0]];
    const r = addBezier(emptySketch(), ctrl.map(([x, y]) => at(x, y)));
    const split = splitAt(r.sketch, r.bezierId, at(15, 22.5));
    expect(split.error).toBeUndefined();
    const pieces = split.sketch.curves.filter((c): c is SketchSpline => c.type === "spline");
    expect(pieces).toHaveLength(2);
    expect(pieces.every((p) => p.bezier && p.points.length === 4)).toBe(true);
    for (const p of pieces) {
      const path = curveParam(split.sketch, p);
      for (let k = 0; k <= 10; k++) {
        const q = path.at(k / 10);
        // On the original curve: nearest point of the original within a micron.
        let best = Infinity;
        for (let i = 0; i <= 4000; i++) {
          const o = bezierPoint(ctrl, i / 4000);
          best = Math.min(best, Math.hypot(o[0] - q[0], o[1] - q[1]));
        }
        expect(best).toBeLessThan(0.02);
      }
      expect(controlPolygonOf(split.sketch.curves, p)).toHaveLength(3);
    }
    // The old polygon's middle line went; its two end lines are kept by the pieces.
    expect(poly(split.sketch)).toHaveLength(6);
    // Every point is used by something (the old inner control points are gone).
    const used = new Set(split.sketch.curves.flatMap((c) => (c.type === "line" ? [c.p1, c.p2] : c.type === "spline" ? c.points : [])));
    expect(split.sketch.points.every((p) => used.has(p.id))).toBe(true);
  });

  it("Trim cuts it where a line crosses it (not where its own control polygon does)", () => {
    const r = addBezier(emptySketch(), [at(0, 0), at(0, 30), at(30, 30), at(30, 0)]);
    // A line across at x = 20.
    const s = addLine(r.sketch, at(20, -5), at(20, 40)).sketch;
    const t = trimAt(s, r.bezierId, at(28, 10));
    expect(t.error).toBeUndefined();
    const left = t.sketch.curves.filter((c): c is SketchSpline => c.type === "spline");
    expect(left).toHaveLength(1);
    expect(left[0].bezier).toBe(true);
    const path = curveParam(t.sketch, left[0]);
    expect(path.at(1)[0]).toBeCloseTo(20, 6);
    expect(controlPolygonOf(t.sketch.curves, left[0])).toHaveLength(3);
  });

  it("Extend carries the same curve on to a line ahead (its control points move, its shape stays)", () => {
    const r = addBezier(emptySketch(), [at(0, 0), at(10, 20), at(20, 0)]);
    const s = addLine(r.sketch, at(-10, -5), at(40, -5)).sketch;
    const e = extendAt(s, r.bezierId, at(19, 1));
    expect(e.error).toBeUndefined();
    const b = bezierOf(e.sketch, r.bezierId);
    const end = pointPos(e.sketch, b.points[2]);
    expect(end[1]).toBeCloseTo(-5, 6);
    // y = 2x − x²/10 carried on: y = −5 at x = 10 + √150.
    expect(end[0]).toBeCloseTo(10 + Math.sqrt(150), 5);
    expect(pointPos(e.sketch, b.points[0])).toEqual([0, 0]);
    // The middle of the old curve (10, 10) is still on it.
    const path = curveParam(e.sketch, b);
    const q = path.at(nearestParam(path, [10, 10]));
    expect(Math.hypot(q[0] - 10, q[1] - 10)).toBeLessThan(1e-6);
  });

  it("is read back from a file as it was; an ordinary spline is read unchanged", () => {
    const r = addBezier(emptySketch(), [at(0, 0), at(10, 20), at(20, 0)]);
    const back = parseSketchData(JSON.parse(JSON.stringify(r.sketch)))!;
    expect(bezierOf(back, r.bezierId)).toEqual(bezierOf(r.sketch, r.bezierId));
    const sp = addSpline(emptySketch(), [at(0, 0), at(10, 20), at(20, 0)], false);
    const again = parseSketchData(JSON.parse(JSON.stringify(sp.sketch)))!;
    expect(again.curves[0]).toEqual(sp.sketch.curves[0]);
    expect("bezier" in again.curves[0]).toBe(false);
  });
});
