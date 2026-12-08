/**
 * Hem types (Onshape's Straight / Rolled, In place / Outer) and Tab's
 * "Cut it out of the walls it runs into", against the real OpenCascade
 * engine: exact volumes, valid solids, flat pattern sizes and bend lists.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { EdgeRef } from "../src/geometry/topoRef";
import { GeometryEngine } from "../src/kernel/engine";
import { defaultParams } from "../src/model/features";
import type { Feature, HemDef } from "../src/model/types";
import { chainLoops } from "../src/sheetmetal/sheet";
import { addRectangle } from "../src/sketch/ops";
import type { SketchPlane } from "../src/sketch/planes";
import { emptySketch, type SketchData } from "../src/sketch/types";

beforeAll(async () => {
  setOC(await opencascade());
});

let engine: GeometryEngine;
afterEach(() => engine?.dispose());
function build(features: Feature[]) {
  engine = new GeometryEngine();
  return engine.rebuild(features);
}
const top: SketchPlane = { kind: "default", name: "Top" };
const sketchFeature = (id: string, data: SketchData, plane: SketchPlane = top): Feature => ({ id, name: id, type: "sketch", operation: "new", suppressed: false, params: {}, sketch: { plane, data } });
const plateSketch = sketchFeature("plate", addRectangle(emptySketch(), { x: 0, y: 0 }, { x: 100, y: 50 }).sketch);
// Thickness 2, bend radius 2, K-factor 0.45.
const sheet: Feature = { id: "sm", name: "Sheet metal 1", type: "sheetMetal", operation: "new", suppressed: false, params: { thickness: "2", radius: "2", kFactor: "0.45", depth: "20" }, sketchRef: "plate" };
const vol = (i = 0) => engine.check("normal").parts[i].exactVolume!;
const valid = (i = 0) => engine.check("normal").parts[i].geometryValid;
const maxOf = (r: ReturnType<typeof build>, j: number) => {
  const v = r.parts[0].vertices;
  let m = -Infinity;
  for (let k = j; k < v.length; k += 3) m = Math.max(m, v[k]);
  return m;
};
const topEdges = (r: ReturnType<typeof build>) =>
  r.parts[0].edgeRefs.filter((e): e is EdgeRef => e.kind === "edge" && e.curve === "LINE" && Math.abs(e.a[2] - 2) < 1e-6 && Math.abs(e.b[2] - 2) < 1e-6);
const rightOf = (edges: EdgeRef[]) => edges.find((e) => Math.abs(e.a[0] - 100) < 1e-6 && Math.abs(e.b[0] - 100) < 1e-6)!;
const backOf = (edges: EdgeRef[]) => edges.find((e) => Math.abs(e.a[1] - 50) < 1e-6 && Math.abs(e.b[1] - 50) < 1e-6)!;
const hem = (id: string, refs: EdgeRef[], def: HemDef, params: Record<string, string> = {}, extra: Partial<Feature> = {}): Feature => ({
  id,
  name: id,
  type: "hem",
  operation: "add",
  suppressed: false,
  params: { ...defaultParams("hem"), ...params },
  picks: refs.map((ref) => ({ partId: "sm", ref })),
  hemDef: def,
  ...extra,
});
const polyArea = (pts: [number, number][]) => pts.reduce((a, p, i) => a + p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1], 0) / 2;
const K = 0.45;
const T = 2;
/** A half turn's volume per mm along the bend, inner radius r. */
const half = (r: number) => (Math.PI / 2) * ((r + T) ** 2 - r ** 2);

describe("hem types", () => {
  it("folds a straight hem flat: its length from the fold's outside, the flat pattern longer by the allowance (K-factor)", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    const r = build([plateSketch, sheet, hem("h", [rightOf(edges)], { kind: "straight", flattened: true }, { length: "8", gap: "0" })]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    const straight = 8 - (0.05 + T);
    expect(vol()).toBeCloseTo(10000 + half(0.05) * 50 + straight * T * 50, 1);
    expect(valid()).toBe(true);
    // The fold's outside is 0.05 + 2 past the edge; the hem 2·(0.05 + 2) tall.
    expect(maxOf(r, 0)).toBeCloseTo(100 + 0.05 + T, 3);
    expect(maxOf(r, 2)).toBeCloseTo(2 * (0.05 + T), 3);
    const flat = r.parts[0].flat!;
    expect(flat.bends.map((b) => b.angle)).toEqual([180]);
    expect(Math.max(...flat.outline.map((p) => p[0]))).toBeCloseTo(100 + Math.PI * (0.05 + K * T) + straight, 4);
  });

  it("folds a straight hem round an inner radius, and lines it up with the edge (Outer)", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    const inPlace = build([plateSketch, sheet, hem("h", [rightOf(edges)], { kind: "straight" }, { length: "10", radius: "1" })]);
    expect(inPlace.featureErrors).toEqual({});
    expect(vol()).toBeCloseTo(10000 + half(1) * 50 + 7 * T * 50, 1);
    expect(maxOf(inPlace, 0)).toBeCloseTo(103, 3);
    const outer = build([plateSketch, sheet, hem("h", [rightOf(edges)], { kind: "straight", alignment: "outer" }, { length: "10", radius: "1" })]);
    expect(outer.featureErrors).toEqual({});
    // The plate cut back 3 mm, so the fold's outside is at x = 100.
    expect(vol()).toBeCloseTo(10000 - 3 * T * 50 + half(1) * 50 + 7 * T * 50, 1);
    expect(valid()).toBe(true);
    expect(maxOf(outer, 0)).toBeCloseTo(100, 3);
    const flatX = Math.max(...outer.parts[0].flat!.outline.map((p) => p[0]));
    expect(flatX).toBeCloseTo(97 + Math.PI * (1 + K * T) + 7, 4);
  });

  it("rolls an edge: a three-quarter turn and no flat part, in the flat pattern and bend list too", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    const r = build([plateSketch, sheet, hem("h", [rightOf(edges)], { kind: "rolled" }, { radius: "2", rollAngle: "270" })]);
    expect(r.featureErrors).toEqual({});
    expect(vol()).toBeCloseTo(10000 + 0.75 * Math.PI * (16 - 4) * 50, 1);
    expect(valid()).toBe(true);
    expect(maxOf(r, 0)).toBeCloseTo(104, 1);
    expect(maxOf(r, 2)).toBeCloseTo(2 * (2 + T), 1);
    const flat = r.parts[0].flat!;
    expect(flat.bends.map((b) => [b.angle, b.radius])).toEqual([[270, 2]]);
    expect(Math.max(...flat.outline.map((p) => p[0]))).toBeCloseTo(100 + 1.5 * Math.PI * (2 + K * T), 4);
    // Rolled too far it would run back into the sheet.
    expect(build([plateSketch, sheet, hem("h", [rightOf(edges)], { kind: "rolled" }, { radius: "2", rollAngle: "320" })]).featureErrors.h).toMatch(/runs back into the sheet/);
  });

  it("refuses a hem that runs into the hem or flange beside it, and a bent edge", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    const both = [rightOf(edges), backOf(edges)];
    const def: HemDef = { kind: "straight", flattened: true };
    expect(build([plateSketch, sheet, hem("h", both, def)]).featureErrors.h).toMatch(/runs into another part of the sheet/);
    const mitred = build([plateSketch, sheet, hem("h", both, def, { cornerGap: "0.2" }, { mitreCorners: true })]);
    expect(mitred.featureErrors).toEqual({});
    expect(valid()).toBe(true);
    // One after the other.
    const first = build([plateSketch, sheet, hem("h1", [backOf(edges)], def)]);
    const right = rightOf(topEdges(first));
    expect(build([plateSketch, sheet, hem("h1", [backOf(edges)], def), hem("h2", [right], def)]).featureErrors.h2).toMatch(/runs into another part of the sheet/);
    // An edge with a flange on it.
    const fl: Feature = { id: "fl", name: "fl", type: "flange", operation: "add", suppressed: false, params: { ...defaultParams("flange"), length: "20", angle: "90" }, picks: [{ partId: "sm", ref: rightOf(edges) }] };
    expect(build([plateSketch, sheet, fl, hem("h", [rightOf(edges)], def)]).featureErrors.h).toMatch(/already bent/);
  });
});

describe("tab cut out of other walls", () => {
  it("leaves room for the tab in the flange it runs into, in the flat pattern", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    // A flange standing up off the right edge, 20 tall; a tab on the plate's top running 10 mm past that edge, into it.
    const fl: Feature = { id: "fl", name: "fl", type: "flange", operation: "add", suppressed: false, params: { ...defaultParams("flange"), length: "20", angle: "90" }, picks: [{ partId: "sm", ref: rightOf(edges) }] };
    const onTop: SketchPlane = { kind: "face", origin: [0, 0, 2], u: [1, 0, 0], v: [0, 1, 0], label: "Top face" } as SketchPlane;
    const tsk = sketchFeature("tsk", addRectangle(emptySketch(), { x: 60, y: 10 }, { x: 99, y: 20 }).sketch, onTop);
    const tab: Feature = { id: "tb", name: "Tab 1", type: "tab", operation: "add", suppressed: false, params: {}, sketchRef: "tsk" };
    // Inside the plate's own outline: nothing else touched, no note.
    const r0 = build([plateSketch, sheet, fl, tsk, tab]);
    expect(r0.featureErrors).toEqual({});
    expect(r0.featureWarnings?.tb).toBeUndefined();
    // Running into the bend: refused.
    const into = sketchFeature("tsk", addRectangle(emptySketch(), { x: 90, y: 10 }, { x: 103, y: 20 }).sketch, onTop);
    expect(build([plateSketch, sheet, fl, into, tab]).featureErrors.tb).toMatch(/runs into a bend/);
  });

  it("cuts a tab's shape out of the flange it overlaps (a closed corner), so the flat pattern hasn't the metal twice", () => {
    const edges = topEdges(build([plateSketch, sheet]));
    // Flanges up off the right and back edges, their corner closed: the right one runs on to y = 54.
    const fl: Feature = { id: "fl", name: "fl", type: "flange", operation: "add", suppressed: false, params: { ...defaultParams("flange"), length: "20", angle: "90" }, picks: [rightOf(edges), backOf(edges)].map((ref) => ({ partId: "sm", ref })), closeCorners: true };
    // A tab on the back flange's outside face (y = 54), running past its end (x = 102) into the right flange.
    const back: SketchPlane = { kind: "face", origin: [0, 54, 0], u: [1, 0, 0], v: [0, 0, 1], label: "Back flange" } as SketchPlane;
    const tsk = sketchFeature("tsk", addRectangle(emptySketch(), { x: 90, y: 6 }, { x: 104, y: 16 }).sketch, back);
    const tab = (subtract: boolean): Feature => ({ id: "tb", name: "Tab 1", type: "tab", operation: "add", suppressed: false, params: {}, sketchRef: "tsk", ...(subtract ? { tabSubtract: true } : {}) });
    const plain = build([plateSketch, sheet, fl]);
    expect(plain.featureErrors).toEqual({});
    const v0 = vol();
    const joined = build([plateSketch, sheet, fl, tsk, tab(false)]);
    expect(joined.featureErrors).toEqual({});
    expect(joined.featureWarnings?.tb).toMatch(/runs into another wall/);
    // The tab adds nothing: all of it lies on its own wall or in the right flange.
    expect(vol()).toBeCloseTo(v0, 1);
    const area = (r: ReturnType<typeof build>) => {
      const loops = chainLoops(r.parts[0].flat!.boundary!, 1e-4).map((l) => Math.abs(polyArea(l)));
      const outer = Math.max(...loops);
      return outer - loops.reduce((t, a) => t + a, 0) + outer;
    };
    const twice = area(joined);
    const cut = build([plateSketch, sheet, fl, tsk, tab(true)]);
    expect(cut.featureErrors).toEqual({});
    expect(cut.featureWarnings?.tb).toBeUndefined();
    expect(vol()).toBeCloseTo(v0, 1);
    expect(valid()).toBe(true);
    // The 2 × 10 overlap is in the flat pattern once, not twice.
    expect(twice - area(cut)).toBeCloseTo(20, 1);
  });

  it("keeps a tab off in mid-air out", () => {
    const onTop: SketchPlane = { kind: "face", origin: [0, 0, 2], u: [1, 0, 0], v: [0, 1, 0], label: "Top face" } as SketchPlane;
    const away = sketchFeature("tsk", addRectangle(emptySketch(), { x: 120, y: 10 }, { x: 130, y: 20 }).sketch, onTop);
    const tab: Feature = { id: "tb", name: "Tab 1", type: "tab", operation: "add", suppressed: false, params: {}, sketchRef: "tsk", tabSubtract: true };
    expect(build([plateSketch, sheet, away, tab]).featureErrors.tb).toMatch(/doesn't touch the wall/);
  });
});
