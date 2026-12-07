/**
 * Everyday Part Studio modelling on the real OpenCascade engine: things a hobbyist does all the time that once failed.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { SketchData } from "../src/sketch/types";
import { extrudeFeature, feature, loadOpenCascade, sketchFeature } from "./support/engineHelpers";

beforeAll(loadOpenCascade);

let engine: GeometryEngine;
afterEach(() => engine?.dispose());
const build = (fs: Parameters<GeometryEngine["rebuild"]>[0]) => {
  engine?.dispose();
  engine = new GeometryEngine();
  return engine.rebuild(fs);
};

/** A 60 × 40 rectangle as the app saved it once: its "horizontal" lines a hair (~2e-10 mm) off level. */
const hairOff = (): SketchData => ({
  points: [
    { id: "a", x: -30, y: -20.000000000413934 },
    { id: "c", x: 30, y: 20.000000000236916 },
    { id: "b", x: 30, y: -20.000000000236927 },
    { id: "d", x: -30, y: 20.000000000413923 },
  ],
  curves: [
    { id: "ab", type: "line", p1: "a", p2: "b", construction: false },
    { id: "bc", type: "line", p1: "b", p2: "c", construction: false },
    { id: "cd", type: "line", p1: "c", p2: "d", construction: false },
    { id: "da", type: "line", p1: "d", p2: "a", construction: false },
  ],
  constraints: [
    { id: "h1", type: "horizontal", refs: ["ab"] },
    { id: "v1", type: "vertical", refs: ["bc"] },
    { id: "h2", type: "horizontal", refs: ["cd"] },
    { id: "v2", type: "vertical", refs: ["da"] },
    { id: "w", type: "length", refs: ["ab"], value: "60" },
    { id: "h", type: "length", refs: ["bc"], value: "40" },
  ],
});

describe("everyday modelling", () => {
  it("rounds the upright edges of a box drawn as a rectangle", () => {
    const sk = sketchFeature({ kind: "default", name: "Top" }, hairOff());
    const ex = extrudeFeature(sk.id, 10);
    const first = build([sk, ex]);
    const part = first.parts[0];
    const picks = part.edgeRefs!.filter((r) => r.kind === "edge" && Math.abs(r.a[2] - r.b[2]) > 5).map((ref) => ({ partId: part.id, ref }));
    expect(picks.length).toBe(4);
    const fillet = { ...feature("fillet", { radius: 5 }, "add"), picks };
    const r = build([sk, ex, fillet]);
    expect(r.featureErrors[fillet.id]).toBeUndefined();
    // 60 × 40 × 10 less four corners of (1 − π/4) × 5² × 10.
    expect(r.parts[0].volume!).toBeCloseTo(24000 - 4 * (1 - Math.PI / 4) * 25 * 10, 3);
  });
});

describe("patterns of cuts", () => {
  const plateAndHole = () => {
    const sk = sketchFeature({ kind: "default", name: "Top" }, hairOff());
    const ex = extrudeFeature(sk.id, 10);
    // A Ø4 cut through at x = 15, made as a cylinder removed (Remove cuts every part it reaches).
    const cut = { ...feature("cylinder", { diameter: 4, height: 30, x: 15, y: 0, z: -10 }, "remove"), apart: true };
    return { sk, ex, cut };
  };
  it("says which copies reach no part (off the edge), and still makes the rest", () => {
    const { sk, ex, cut } = plateAndHole();
    const pattern = { ...feature("linearPattern", { count: 3, spacing: 10 }), pattern: { sources: [cut.id], axis: "x" as const, flip: false } };
    const r = build([sk, ex, cut, pattern]);
    expect(r.featureErrors[pattern.id]).toBeUndefined();
    // Copy 2 at x = 25 cuts; copy 3 at x = 35 is off the 60 mm plate.
    expect(r.parts[0].volume!).toBeCloseTo(24000 - 2 * Math.PI * 4 * 10, 1);
    expect(r.featureWarnings?.[pattern.id]).toMatch(/^Copy 3 doesn't reach any part, so it cuts nothing/);
  });
  it("says so when no copy reaches", () => {
    const { sk, ex, cut } = plateAndHole();
    const pattern = { ...feature("linearPattern", { count: 3, spacing: 40 }), pattern: { sources: [cut.id], axis: "x" as const, flip: false } };
    const r = build([sk, ex, cut, pattern]);
    expect(r.featureWarnings?.[pattern.id]).toMatch(/^None of the copies reach any part, so they cut nothing/);
  });
  it("says nothing when every copy cuts", () => {
    const { sk, ex, cut } = plateAndHole();
    const pattern = { ...feature("linearPattern", { count: 3, spacing: 10 }), pattern: { sources: [cut.id], axis: "x" as const, flip: true } };
    const r = build([sk, ex, cut, pattern]);
    expect(r.featureWarnings?.[pattern.id]).toBeUndefined();
    expect(r.parts[0].volume!).toBeCloseTo(24000 - 3 * Math.PI * 4 * 10, 1);
  });
});

describe("delete face", () => {
  it("says plainly why a box's side can't go (no stray debugging words)", () => {
    const sk = sketchFeature({ kind: "default", name: "Top" }, hairOff());
    const ex = extrudeFeature(sk.id, 10);
    const first = build([sk, ex]);
    const part = first.parts[0];
    const side = part.faceRefs!.find((r) => r.kind === "face" && r.normal[0] > 0.99)!;
    const del = { ...feature("deleteFace", {}, "add"), picks: [{ partId: part.id, ref: side }] };
    const r = build([sk, ex, del]);
    expect(r.featureErrors[del.id]).toMatch(/^Only holes and bosses/);
    expect(r.featureErrors[del.id]).not.toMatch(/\(at /);
  });
});
