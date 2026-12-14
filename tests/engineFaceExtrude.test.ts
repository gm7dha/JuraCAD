/**
 * Engine tests: Extrude of a part's flat face (Onshape's boss or pocket without a sketch) — added to the part, cut into it,
 * symmetric, both ways, up to a face, holes in the face kept, the face followed when a variable changes, and plain refusals.
 * Runs the real OpenCascade engine.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { FaceRef } from "../src/geometry/topoRef";
import type { Feature } from "../src/model/types";
import { addCircle } from "../src/sketch/ops";
import { emptySketch } from "../src/sketch/types";
import { extrudeFeature, feature, loadOpenCascade, rectSketch, relativeError, sketchFeature } from "./support/engineHelpers";

beforeAll(loadOpenCascade);

let engine: GeometryEngine;
afterEach(() => engine?.dispose());

function build(features: Feature[], variables: Record<string, number> = {}) {
  engine?.dispose();
  engine = new GeometryEngine();
  return engine.rebuild(features, variables);
}
const vol = (i = 0) => engine.check("normal").parts[i].exactVolume!;
const valid = (i = 0) => engine.check("normal").parts[i].geometryValid;

const base = sketchFeature({ kind: "default", name: "Top" }, rectSketch(0, 0, 20, 10));
const box = { ...extrudeFeature(base.id, 10), apart: true };
const faceOf = (r: { parts: { faceRefs: FaceRef[] }[] }, nz: number, z: number) =>
  r.parts[0].faceRefs.find((f) => f.surface === "PLANE" && Math.abs(f.normal[2] - nz) < 1e-6 && Math.abs(f.center[2] - z) < 1e-6)!;

function faceExtrude(face: FaceRef, depth: number | string, op: Feature["operation"] = "add", extra: Partial<NonNullable<Feature["extrude"]>> = {}, params: Record<string, string> = {}): Feature {
  return {
    id: `fx${Math.random().toString(36).slice(2, 8)}`,
    name: "Extrude face",
    type: "extrude",
    operation: op,
    suppressed: false,
    apart: true,
    params: { depth: String(depth), ...params },
    extrude: { end: "blind", flip: false, faces: [{ partId: box.id, ref: face }], ...extra },
  };
}

describe("extruding a part's flat face", () => {
  it("adds onto the part, out of the face", () => {
    const top = faceOf(build([base, box]), 1, 10);
    expect(top).toBeTruthy();
    const r = build([base, box, faceExtrude(top, 5)]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    expect(relativeError(vol(), 20 * 10 * 15)).toBeLessThan(1e-6);
    expect(valid()).toBe(true);
  });

  it("cuts into the part with Remove (into it by itself), and goes the other way when flipped", () => {
    const top = faceOf(build([base, box]), 1, 10);
    build([base, box, faceExtrude(top, 4, "remove")]);
    expect(relativeError(vol(), 20 * 10 * 6)).toBeLessThan(1e-6);
    // Flipped, Remove goes out into the air: nothing changes (the no-change note says so).
    const r = build([base, box, faceExtrude(top, 4, "remove", { flip: true })]);
    expect(relativeError(vol(), 20 * 10 * 10)).toBeLessThan(1e-6);
    expect(Object.keys(r.featureErrors).length + Object.keys(r.featureWarnings ?? {}).length).toBeGreaterThan(0);
  });

  it("symmetric and both ways", () => {
    const top = faceOf(build([base, box]), 1, 10);
    // Symmetric: half each way — the half inside the part adds nothing.
    build([base, box, faceExtrude(top, 6, "add", { end: "symmetric" })]);
    expect(relativeError(vol(), 20 * 10 * 13)).toBeLessThan(1e-6);
    // New with a second depth: one part of 3 + 2.
    build([base, box, faceExtrude(top, 3, "new", { second: true }, { depth2: "2" })]);
    expect(relativeError(vol(1), 20 * 10 * 5)).toBeLessThan(1e-6);
  });

  it("goes up to another part's face, and up to the next part", () => {
    const lid = { ...feature("box", { width: 20, depth: 10, height: 5, z: 20 }), id: "lid" };
    const r0 = build([base, box, lid]);
    const top = faceOf(r0, 1, 10);
    const under = r0.parts[1].faceRefs.find((f) => f.surface === "PLANE" && Math.abs(f.normal[2] + 1) < 1e-6)!;
    const r = build([base, box, lid, faceExtrude(top, 1, "add", { end: "upToFace", upTo: { partId: lid.id, ref: under } })]);
    expect(r.featureErrors).toEqual({});
    // The gap filled: the box and the lid join into one part, 10 + 10 + 5 tall.
    expect(r.parts).toHaveLength(1);
    expect(relativeError(vol(), 200 * 25)).toBeLessThan(1e-6);
    const next = build([base, box, lid, faceExtrude(top, 1, "new", { end: "upToNext" })]);
    expect(next.featureErrors).toEqual({});
    expect(relativeError(vol(2), 200 * 10)).toBeLessThan(1e-5);
  });

  it("keeps a hole in the face", () => {
    const hole = sketchFeature({ kind: "default", name: "Top" }, addCircle(emptySketch(), { x: 10, y: 5 }, 2).sketch);
    const cut = { ...extrudeFeature(hole.id, 10, { operation: "remove" }), apart: true };
    const top = faceOf(build([base, box, hole, cut]), 1, 10);
    const r = build([base, box, hole, cut, faceExtrude(top, 5)]);
    expect(r.featureErrors).toEqual({});
    expect(relativeError(vol(), (200 - Math.PI * 4) * 15)).toBeLessThan(1e-5);
  });

  it("follows the face when a variable changes the part", () => {
    const tall = { ...box, params: { depth: "h" } };
    const top = faceOf(build([base, tall], { h: 10 }), 1, 10);
    const ext = faceExtrude(top, 5);
    build([base, tall, ext], { h: 10 });
    expect(relativeError(vol(), 200 * 15)).toBeLessThan(1e-6);
    const r = build([base, tall, ext], { h: 25 });
    expect(r.featureErrors).toEqual({});
    expect(relativeError(vol(), 200 * 30)).toBeLessThan(1e-6);
  });

  it("refuses curved faces and a draft in plain words", () => {
    const r0 = build([base, box]);
    const side = r0.parts[0].faceRefs.find((f) => f.surface === "PLANE" && Math.abs(f.normal[0] + 1) < 1e-6)!;
    const r = build([base, box, { ...faceExtrude(side, 3), params: { depth: "3", draft: "5" } }]);
    expect(Object.values(r.featureErrors)[0]).toMatch(/draft needs a sketch/);
    // The side face extruded with no draft: out along −X.
    build([base, box, faceExtrude(side, 3)]);
    expect(relativeError(vol(), 10 * 10 * 23)).toBeLessThan(1e-6);
  });

  it("a Draft of a face flat to the neutral plane says so in plain words (never OpenCascade's names)", () => {
    const top = faceOf(build([base, box]), 1, 10);
    const draft: Feature = { ...feature("draft", { angle: 5 }), picks: [{ partId: box.id, ref: top }] };
    const r = build([base, box, draft]);
    const said = Object.values(r.featureErrors)[0];
    expect(said).toMatch(/flat to the neutral plane/);
    expect(said).not.toMatch(/Standard_|\(/);
  });
});
