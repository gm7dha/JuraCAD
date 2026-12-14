/**
 * Bézier curves with the real OpenCascade engine: a closed shape with a Bézier side extruded to the exact volume
 * (the area between the curve and its chord × the depth), a quadratic exactly, a cubic exactly, a 5th-degree one
 * within a millionth.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { analyzeMesh } from "../src/geometry/meshCheck";
import { GeometryEngine } from "../src/kernel/engine";
import type { Feature } from "../src/model/types";
import { bezierPoint } from "../src/sketch/bezier";
import { addLine } from "../src/sketch/ops";
import { addBezier } from "../src/sketch/tools";
import { emptySketch, type SketchData, type SketchSpline } from "../src/sketch/types";
import { loadOpenCascade, sketchFeature, extrudeFeature, relativeError } from "./support/engineHelpers";

beforeAll(loadOpenCascade);
let engine: GeometryEngine;
afterEach(() => engine?.dispose());

type P2 = [number, number];

function volumeOf(data: SketchData, depth = 5): number {
  engine = new GeometryEngine();
  const sk = sketchFeature({ kind: "default", name: "Top" }, data);
  const r = engine.rebuild([sk, extrudeFeature(sk.id, depth) as Feature]);
  expect(r.featureErrors).toEqual({});
  expect(r.parts).toHaveLength(1);
  expect(analyzeMesh(r.parts[0].vertices, r.parts[0].triangles).watertight).toBe(true);
  return engine.massProperties([])[0].volume;
}

/** A Bézier from the control points, closed by a straight line back from its end to its start. */
function closedShape(ctrl: P2[]): SketchData {
  const r = addBezier(emptySketch(), ctrl.map(([x, y]) => ({ x, y })));
  expect(r.error).toBeUndefined();
  const b = r.sketch.curves.find((c) => c.id === r.bezierId) as SketchSpline;
  const n = b.points.length - 1;
  return addLine(r.sketch, { x: ctrl[n][0], y: ctrl[n][1], snap: { kind: "point", id: b.points[n] } }, { x: ctrl[0][0], y: ctrl[0][1], snap: { kind: "point", id: b.points[0] } }).sketch;
}

/** The area between a Bézier and its chord, exactly for polynomials up to the degree used (Gauss–Legendre on x·y′ − y·x′). */
function exactArea(ctrl: P2[]): number {
  // Simpson with many steps is exact to ~1e-12 relative here.
  const n = 20000;
  const d = (t: number): P2 => {
    const h = 1e-6;
    const a = bezierPoint(ctrl, t - h), b = bezierPoint(ctrl, t + h);
    return [(b[0] - a[0]) / (2 * h), (b[1] - a[1]) / (2 * h)];
  };
  let sum = 0;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const p = bezierPoint(ctrl, t);
    const v = d(Math.min(1 - 1e-6, Math.max(1e-6, t)));
    const f = p[0] * v[1] - p[1] * v[0];
    sum += f * (i === 0 || i === n ? 1 : i % 2 ? 4 : 2);
  }
  const curve = (sum / (3 * n)) / 2;
  const last = ctrl[ctrl.length - 1];
  const chord = (last[0] * ctrl[0][1] - ctrl[0][0] * last[1]) / 2;
  return Math.abs(curve + chord);
}

describe("a Bézier side extrudes exactly", () => {
  it("a cubic arch over a 30 mm chord: 540 mm² × 5", () => {
    const ctrl: P2[] = [[0, 0], [0, 30], [30, 30], [30, 0]];
    expect(relativeError(volumeOf(closedShape(ctrl)), 540 * 5)).toBeLessThan(1e-6);
  });

  it("a quadratic (a parabola): two thirds of base × height", () => {
    const ctrl: P2[] = [[0, 0], [10, 20], [20, 0]];
    // Peak height 10 (half the middle control point's): 2/3 · 20 · 10.
    expect(relativeError(volumeOf(closedShape(ctrl), 4), ((2 / 3) * 20 * 10) * 4)).toBeLessThan(1e-6);
  });

  it("a 5th-degree curve: within a millionth", () => {
    const ctrl: P2[] = [[0, 0], [5, 30], [15, 40], [30, 35], [45, 25], [50, 0]];
    expect(relativeError(volumeOf(closedShape(ctrl)), exactArea(ctrl) * 5)).toBeLessThan(1e-6);
  });
});
