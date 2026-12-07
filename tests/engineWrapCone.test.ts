/**
 * Wrap onto cones (Onshape's): the flat shapes unrolled exactly onto the cone (a flat sector), so lengths and areas are
 * kept. Real OpenCascade; volumes checked against the exact sums (src/model/wrap.ts `coneWrapVolume`).
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import { planeOnFace } from "../src/sketch/planes";
import type { Feature } from "../src/model/types";
import { coneWrapVolume, developedInverseRho } from "../src/model/wrap";
import { addLine, addRectangle } from "../src/sketch/ops";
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

function polygon(points: [number, number][]): SketchData {
  let s = emptySketch();
  let end = "";
  let first = "";
  points.forEach((p, i) => {
    const q = points[(i + 1) % points.length];
    const r = addLine(s, { x: p[0], y: p[1], ...(end ? { snap: { kind: "point" as const, id: end } } : {}) }, { x: q[0], y: q[1], ...(i === points.length - 1 ? { snap: { kind: "point" as const, id: first } } : {}) });
    s = r.sketch;
    if (!first) first = (s.curves[0] as { p1: string }).p1;
    end = r.endId;
  });
  return s;
}

/** A cone frustum standing on z = 0: radius `bottom` there, `top` at z = 40 (the tip above, at z = 40·bottom/(bottom − top)). */
function frustum(bottom: number, top: number, op: "new" | "remove" = "new") {
  const sk = sketchFeature({ kind: "default", name: "Front" }, polygon([[0, 0], [bottom, 0], [top, 40], [0, 40]]));
  const rev: Feature = { ...feature("revolve", { angle: 360 }, op), sketchRef: sk.id, revolve: { axis: "vertical", flip: false } };
  return { sk, rev, apexZ: (40 * bottom) / (bottom - top), angle: Math.atan((bottom - top) / 40) };
}
const frustumVolume = (bottom: number, top: number) => (Math.PI * 40 * (bottom * bottom + bottom * top + top * top)) / 3;
/** Within 1e-5 of the exact sum (relative). */
const near = (got: number, want: number) => expect(Math.abs(got - want) / want).toBeLessThan(1e-5);
const coneFace = (r: ReturnType<typeof build>, partId: string) => r.parts.find((p) => p.id === partId)!.faceRefs.find((f) => f.kind === "face" && f.surface === "CONE")!;

/** A 20 × 10 rectangle on a Front plane 50 in front (x −10…10, z 10…20): over the cone's front. */
const front = sketchFeature(planeOnFace([0, -1, 0], [0, -50, 0], "front"), addRectangle(emptySketch(), { x: -10, y: 10 }, { x: 10, y: 20 }).sketch);

/**
 * The rectangle unrolled: the anchor is on the cone's bottom ring (level with the sketch's origin), and up the drawing is
 * up the slant towards the tip — so (s, t) = (−10…10, 10…20), the tip at (0, slant).
 */
function rectangleSums(apexZ: number, angle: number) {
  const slant = apexZ / Math.cos(angle);
  // t up the slant runs towards the tip here (the cone narrows upwards): t = −20…−10 measured from the tip's side.
  const poly: [number, number][] = [[-10, -20], [10, -20], [10, -10], [-10, -10]];
  return { area: 200, inv: developedInverseRho(poly, slant) };
}

describe("Wrap onto a cone (exact)", () => {
  it("raises, engraves, marks and makes a surface, exactly", () => {
    const { sk, rev, apexZ, angle } = frustum(30, 15);
    const r0 = build([sk, rev]);
    expect(r0.featureErrors).toEqual({});
    const ref = coneFace(r0, rev.id);
    expect(ref).toBeTruthy();
    const solid = frustumVolume(30, 15);
    expect(volumeOf(rev.id)).toBeCloseTo(solid, 3);
    const { area, inv } = rectangleSums(apexZ, angle);
    expect(inv).toBeGreaterThan(0);
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: front.id, picks: [{ partId: rev.id, ref }], wrap: {} };
    const r = build([sk, rev, front, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    near(volumeOf(rev.id) - solid, coneWrapVolume(area, inv, angle, 1, true));
    expect(engine.check("normal").parts[0].geometryValid).toBe(true);
    // On the front (−Y): the shapes stand out past the cone's side there.
    const box = engine.massProperties([rev.id])[0].box;
    expect(box[0][1]).toBeLessThan(-30 + 20 * Math.tan(angle));

    const cut = build([sk, rev, front, { ...wrap, operation: "remove" }]);
    expect(cut.featureErrors).toEqual({});
    near(solid - volumeOf(rev.id), coneWrapVolume(area, inv, angle, 1, false));

    const mark = build([sk, rev, front, { ...wrap, wrap: { mode: "imprint" } }]);
    expect(mark.featureErrors).toEqual({});
    expect(mark.parts[0].faceRefs.length).toBeGreaterThan(3);
    expect(volumeOf(rev.id)).toBeCloseTo(solid, 4);

    const skin = build([sk, rev, front, { ...wrap, wrap: { mode: "surface" } }]);
    expect(skin.featureErrors).toEqual({});
    const surf = skin.parts.find((p) => p.surface)!;
    // Unrolling a cone keeps areas: the skin's area is the drawing's.
    near(engine.massProperties([surf.id])[0].area, area);
  }, 180_000);

  it("goes right round the cone, across its seam", () => {
    const { sk, rev, apexZ, angle } = frustum(30, 15);
    const ref = coneFace(build([sk, rev]), rev.id);
    const { area, inv } = rectangleSums(apexZ, angle);
    // Moved round a quarter, a half and three quarters of the way (2π·30 round the bottom ring): somewhere it crosses the seam.
    for (const x of [47, 94, 141]) {
      const wrap: Feature = { ...feature("wrap", { depth: 1, x }, "add"), sketchRef: front.id, picks: [{ partId: rev.id, ref }], wrap: {} };
      const r = build([sk, rev, front, wrap]);
      expect(r.featureErrors).toEqual({});
      near(volumeOf(rev.id) - frustumVolume(30, 15), coneWrapVolume(area, inv, angle, 1, true));
      expect(engine.check("normal").parts[0].geometryValid).toBe(true);
    }
  }, 180_000);

  it("follows the cone when it changes size", () => {
    const { sk, rev } = frustum(30, 15);
    const ref = coneFace(build([sk, rev]), rev.id);
    const bigger = frustum(36, 20);
    const sk2 = { ...sk, sketch: bigger.sk.sketch };
    const wrap: Feature = { ...feature("wrap", { depth: 1.5 }, "add"), sketchRef: front.id, picks: [{ partId: rev.id, ref }], wrap: {} };
    const r = build([sk2, rev, front, wrap]);
    expect(r.featureErrors).toEqual({});
    const { area, inv } = rectangleSums(bigger.apexZ, bigger.angle);
    near(volumeOf(rev.id) - frustumVolume(36, 20), coneWrapVolume(area, inv, bigger.angle, 1.5, true));
  }, 180_000);

  it("wraps the inside of a cone-shaped hole (a cup)", () => {
    // A Ø80 × 40 block of a cylinder with the frustum taken out: the hole's wall is the cone's inside.
    const cup = feature("cylinder", { diameter: 80, height: 40, x: 0, y: 0, z: 0 });
    const { sk, rev, apexZ, angle } = frustum(30, 15, "remove");
    const r0 = build([cup, sk, rev]);
    expect(r0.featureErrors).toEqual({});
    const ref = coneFace(r0, cup.id);
    const before = volumeOf(cup.id);
    const { area, inv } = rectangleSums(apexZ, angle);
    for (const op of ["add", "remove"] as const) {
      const wrap: Feature = { ...feature("wrap", { depth: 1 }, op), sketchRef: front.id, picks: [{ partId: cup.id, ref }], wrap: {} };
      const r = build([cup, sk, rev, front, wrap]);
      expect(r.featureErrors).toEqual({});
      // Raised inside the hole: in towards the axis (the area shrinks); engraved: out into the block (it grows).
      near(Math.abs(volumeOf(cup.id) - before), coneWrapVolume(area, inv, angle, 1, op === "remove"));
      expect(engine.check("normal").parts[0].geometryValid).toBe(true);
    }
  }, 180_000);

  it("wraps words round a lamp shade", () => {
    const { sk, rev, angle } = frustum(30, 15);
    const ref = coneFace(build([sk, rev]), rev.id);
    const words = addText(emptySketch(), { x: -15, y: 10 }, { ...DEFAULT_TEXT, value: "HOB", size: 10 }).sketch;
    const ws = sketchFeature(planeOnFace([0, -1, 0], [0, -50, 0], "front"), words);
    const regions = findRegions(words).regions;
    const area = regions.reduce((a, g) => a + g.outer.area - g.holes.reduce((h, x) => h + x.area, 0), 0);
    const wrap: Feature = { ...feature("wrap", { depth: 0.8 }, "add"), sketchRef: ws.id, picks: [{ partId: rev.id, ref }], wrap: {} };
    const r = build([sk, rev, ws, wrap]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    // About depth × area (the cone's bend adds a little; the sketch's areas are measured on polygons).
    expect((volumeOf(rev.id) - frustumVolume(30, 15)) / (0.8 * area)).toBeCloseTo(1, 1);
    expect(engine.check("normal").parts[0].geometryValid).toBe(true);
    expect(angle).toBeGreaterThan(0);
  }, 180_000);

  it("refuses shapes past the tip, too wide, or too deep", () => {
    const { sk, rev } = frustum(30, 15);
    const ref = coneFace(build([sk, rev]), rev.id);
    const wrap: Feature = { ...feature("wrap", { depth: 1 }, "add"), sketchRef: front.id, picks: [{ partId: rev.id, ref }], wrap: {} };
    // Moved 75 mm up the slant (the drawing is turned round, so that's −75): past the tip (80/cos α ≈ 85 up; the shapes reach 20 further).
    expect(build([sk, rev, front, { ...wrap, params: { ...wrap.params, y: "-75" } }]).featureErrors[wrap.id]).toMatch(/tip/);
    const wide = sketchFeature(planeOnFace([0, -1, 0], [0, -50, 0], "front"), addRectangle(emptySketch(), { x: -300, y: 2 }, { x: 300, y: 4 }).sketch);
    expect(build([sk, rev, wide, { ...wrap, sketchRef: wide.id }]).featureErrors[wrap.id]).toMatch(/too wide/);
    const deep = { ...wrap, operation: "remove" as const, params: { ...wrap.params, depth: "40" } };
    expect(build([sk, rev, front, deep]).featureErrors[wrap.id]).toMatch(/middle/);
  }, 180_000);
});
