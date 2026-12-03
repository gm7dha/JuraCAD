/**
 * Wrap (Onshape's, exact): shapes rolled onto a round face with lengths kept round it. Real OpenCascade;
 * volumes checked against the exact sums (src/model/wrap.ts `wrapVolume`).
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { Feature } from "../src/model/types";
import { wrapVolume } from "../src/model/wrap";
import { addCircle, addRectangle } from "../src/sketch/ops";
import { DEFAULT_TEXT, addText } from "../src/sketch/sketchText";
import { findRegions } from "../src/sketch/regions";
import { emptySketch, type SketchData } from "../src/sketch/types";
import { feature, loadOpenCascade, sketchFeature } from "./support/engineHelpers";

beforeAll(loadOpenCascade);

let engine: GeometryEngine;
afterEach(() => engine?.dispose());

function build(features: Feature[]) {
  engine?.dispose();
  engine = new GeometryEngine();
  return engine.rebuild(features);
}
const volumeOf = (id: string) => engine.massProperties([id])[0].volume;

/** A 20 × 10 rectangle (x −10…10, up 10…20) with a Ø6 hole, drawn on Front: its area is 200 − 9π. */
function plateSketch(): SketchData {
  let d = addRectangle(emptySketch(), { x: -10, y: 10 }, { x: 10, y: 20 }).sketch;
  d = addCircle(d, { x: 0, y: 15 }, 3).sketch;
  return d;
}
const AREA = 200 - 9 * Math.PI;

describe("Wrap (exact)", () => {
  const rod = feature("cylinder", { diameter: 40, height: 30, x: 0, y: 0, z: 0 });
  const sk = sketchFeature({ kind: "default", name: "Front" }, plateSketch());
  const side = () => build([rod]).parts[0].faceRefs.find((f) => f.kind === "face" && f.surface === "CYLINDRE")!;
  const cylVolume = Math.PI * 400 * 30;

  it("raises, engraves, marks and makes a surface, exactly", () => {
    const ref = side();
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: sk.id, picks: [{ partId: rod.id, ref }], wrap: {} };
    const r = build([rod, sk, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    expect(volumeOf(rod.id) - cylVolume).toBeCloseTo(wrapVolume(AREA, 20, 1, true), 4);
    // On the front (−Y), the middle of the plate 15 up: it stands 1 mm proud.
    const b = engine.massProperties([rod.id])[0];
    expect(b.box[0][1]).toBeCloseTo(-21, 4);

    const cut = build([rod, sk, { ...wrap, operation: "remove" }]);
    expect(cut.featureErrors).toEqual({});
    expect(cylVolume - volumeOf(rod.id)).toBeCloseTo(wrapVolume(AREA, 20, 1, false), 4);

    const mark = build([rod, sk, { ...wrap, wrap: { mode: "imprint" } }]);
    expect(mark.featureErrors).toEqual({});
    expect(mark.parts[0].faceRefs.length).toBeGreaterThan(3);
    expect(volumeOf(rod.id)).toBeCloseTo(cylVolume, 4);

    const skin = build([rod, sk, { ...wrap, wrap: { mode: "surface" } }]);
    expect(skin.featureErrors).toEqual({});
    expect(skin.parts).toHaveLength(2);
    const surf = skin.parts.find((p) => p.surface)!;
    // Lengths are kept round the face, so the skin's area is the sketch's.
    expect(engine.massProperties([surf.id])[0].area).toBeCloseTo(AREA, 3);
  }, 120_000);

  it("follows the round face when the rod grows", () => {
    const ref = side();
    const wrap: Feature = { ...feature("wrap", { depth: 2 }, "add"), sketchRef: sk.id, picks: [{ partId: rod.id, ref }], wrap: {} };
    const big = { ...rod, params: { ...rod.params, diameter: "60" } };
    const r = build([big, sk, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(volumeOf(rod.id) - Math.PI * 900 * 30).toBeCloseTo(wrapVolume(AREA, 30, 2, true), 4);
  }, 120_000);

  it("wraps words (letters with holes)", () => {
    const ref = side();
    const words = addText(emptySketch(), { x: -15, y: 10 }, { ...DEFAULT_TEXT, value: "HOB", size: 10 }).sketch;
    const ws = sketchFeature({ kind: "default", name: "Front" }, words);
    const area = findRegions(words).regions.reduce((a, g) => a + g.outer.area - g.holes.reduce((h, x) => h + x.area, 0), 0);
    expect(area).toBeGreaterThan(20);
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: ws.id, picks: [{ partId: rod.id, ref }], wrap: {} };
    const r = build([rod, ws, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    // (The sketch's areas are measured on polygons, so allow a little.)
    expect((volumeOf(rod.id) - cylVolume) / wrapVolume(area, 20, 1, true)).toBeCloseTo(1, 2);
    expect(engine.check("normal").parts[0].geometryValid).toBe(true);
  }, 120_000);

  it("wraps a part's flat face", () => {
    const ref = side();
    const plate = feature("box", { width: 10, depth: 6, height: 2, x: 100, y: 0, z: 10 });
    const first = build([rod, plate]);
    const top = first.parts.find((p) => p.id === plate.id)!.faceRefs.find((f) => f.kind === "face" && f.surface === "PLANE" && f.normal[2] > 0.99)!;
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), picks: [{ partId: rod.id, ref }], wrap: { faces: [{ partId: plate.id, ref: top }] } };
    const r = build([rod, plate, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(volumeOf(rod.id) - cylVolume).toBeCloseTo(wrapVolume(60, 20, 1, true), 4);
  }, 120_000);

  it("wraps the inside of a hole", () => {
    const tube = feature("cylinder", { diameter: 60, height: 30, x: 0, y: 0, z: 0 });
    const bore = feature("cylinder", { diameter: 40, height: 30, x: 0, y: 0, z: 0 }, "remove");
    const first = build([tube, bore]);
    const round = first.parts[0].faceRefs.find((f) => f.kind === "face" && f.surface === "CYLINDRE")!;
    const before = volumeOf(tube.id);
    // The pipe's inside and outside look alike: told apart by where they were clicked.
    const wrapAt = (at: [number, number, number]) => {
      const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: sk.id, picks: [{ partId: tube.id, ref: round, at }], wrap: {} };
      const r = build([tube, bore, sk, wrap]);
      expect(r.featureErrors).toEqual({});
      return volumeOf(tube.id) - before;
    };
    // The bore's wall: raised in towards the axis; the outside: raised out.
    expect(wrapAt([0, -20, 15])).toBeCloseTo(wrapVolume(AREA, 20, 1, false), 4);
    expect(wrapAt([0, -30, 15])).toBeCloseTo(wrapVolume(AREA, 30, 1, true), 4);
  }, 120_000);

  it("goes across the round face's seam, raised, engraved and marked", () => {
    const ref = side();
    // The rod's seam is at +X: a quarter of the way round from the front.
    const x = (Math.PI * 20) / 2;
    for (const op of ["add", "remove"] as const) {
      const wrap: Feature = { ...feature("wrap", { depth: 1, x }, op), sketchRef: sk.id, picks: [{ partId: rod.id, ref }], wrap: {} };
      const r = build([rod, sk, wrap]);
      expect(r.featureErrors).toEqual({});
      expect(Math.abs(volumeOf(rod.id) - cylVolume)).toBeCloseTo(wrapVolume(AREA, 20, 1, op === "add"), 4);
      expect(engine.check("normal").parts[0].geometryValid).toBe(true);
    }
    const mark: Feature = { ...feature("wrap", { x }, "add"), sketchRef: sk.id, picks: [{ partId: rod.id, ref }], wrap: { mode: "imprint" } };
    const r = build([rod, sk, mark]);
    expect(r.featureErrors).toEqual({});
    expect(volumeOf(rod.id)).toBeCloseTo(cylVolume, 4);
  }, 120_000);

  it("on half a rod: lands on the face's middle, and refuses shapes that miss the face", () => {
    const cut = feature("box", { width: 100, depth: 50, height: 40, x: -50, y: -50, z: -5 }, "remove");
    const ref = build([rod, cut]).parts[0].faceRefs.find((f) => f.kind === "face" && f.surface === "CYLINDRE")!;
    const half = cylVolume / 2;
    const plain = sketchFeature({ kind: "default", name: "Front" }, addRectangle(emptySketch(), { x: -10, y: 10 }, { x: 10, y: 20 }).sketch);
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: plain.id, picks: [{ partId: rod.id, ref }], wrap: {} };
    // The sketch's origin is on the axis: the shapes go on the face's middle (+Y), the half that's left.
    expect(build([rod, cut, plain, wrap]).featureErrors).toEqual({});
    expect(volumeOf(rod.id) - half).toBeCloseTo(wrapVolume(200, 20, 1, true), 4);
    // Moved round onto where the other half was: raised, they'd float off the part; engraved, they'd cut nothing.
    const off = { ...wrap, params: { ...wrap.params, x: "60" } };
    expect(build([rod, cut, plain, off]).featureErrors[wrap.id]).toMatch(/float/);
    expect(build([rod, cut, plain, { ...off, operation: "remove" as const }]).featureErrors[wrap.id]).toMatch(/don't reach/);
  }, 120_000);

  it("refuses shapes wider than the way round, and too deep", () => {
    const ref = side();
    const wide = sketchFeature({ kind: "default", name: "Front" }, addRectangle(emptySketch(), { x: -65, y: 10 }, { x: 65, y: 14 }).sketch);
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: wide.id, picks: [{ partId: rod.id, ref }], wrap: {} };
    expect(build([rod, wide, wrap]).featureErrors[wrap.id]).toMatch(/too wide/);
    const deep: Feature = { ...wrap, sketchRef: sk.id, operation: "remove", params: { ...wrap.params, depth: "25" } };
    expect(build([rod, sk, deep]).featureErrors[wrap.id]).toMatch(/middle/);
    const flat = build([rod]).parts[0].faceRefs.find((f) => f.kind === "face" && f.surface === "PLANE")!;
    expect(build([rod, sk, { ...wrap, sketchRef: sk.id, picks: [{ partId: rod.id, ref: flat }] }]).featureErrors[wrap.id]).toMatch(/round/);
  }, 120_000);
});
