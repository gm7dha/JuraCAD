/**
 * Draft's further choices with the real OpenCascade engine: tangent propagation round a filleted box, "Draft every
 * side face" (holes too), the Parting line type (each side tapered away from a plane), refusals in plain words, old
 * drafts unchanged, and the in-view arc still lying on the drafted face. Face angles are checked by sampling normals
 * across every face; volumes against the integrals worked out by hand (the section at height h is the base shape
 * moved in by h·tan θ).
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import type { Shape3D } from "replicad";
import { GeometryEngine } from "../src/kernel/engine";
import { pullDots } from "../src/kernel/draftMore";
import { facesOf } from "../src/kernel/topology";
import type { FaceRef, TopoPick } from "../src/geometry/topoRef";
import { manipPoint, manipulatorsFor } from "../src/model/manipulators";
import type { Feature } from "../src/model/types";
import { feature, loadOpenCascade } from "./support/engineHelpers";

beforeAll(loadOpenCascade);
let engine: GeometryEngine;
afterEach(() => engine?.dispose());
function build(features: Feature[]) {
  engine?.dispose();
  engine = new GeometryEngine();
  return engine.rebuild(features);
}
type Built = ReturnType<typeof build>;
const volume = () => engine.check("normal").parts[0].exactVolume!;
const sound = () => engine.check("normal").parts[0].geometryValid;
const shape = () => (engine as unknown as { parts: { shape: Shape3D }[] }).parts[0].shape;
const faceRefs = (r: Built) => r.parts[0].faceRefs.filter((f): f is FaceRef => f.kind === "face");
const picks = (r: Built, test: (f: FaceRef) => boolean): TopoPick[] => faceRefs(r).filter(test).map((ref) => ({ partId: r.parts[0].id, ref }));
const front = (f: FaceRef) => f.surface === "PLANE" && f.normal[1] < -0.99;
const t5 = Math.tan((5 * Math.PI) / 180);
const s5 = Math.sin((5 * Math.PI) / 180);
const level = (z: number) => ({ kind: "face" as const, origin: [0, 0, z] as [number, number, number], u: [1, 0, 0] as [number, number, number], v: [0, 1, 0] as [number, number, number], label: `z = ${z}` });

/** n·z sampled across each face of the part: [geomType, dots][]. */
function leans() {
  return facesOf(shape()).map((f) => {
    const out = [f.geomType, pullDots(f, [0, 0, 1])] as const;
    f.delete();
    return out;
  });
}
/** Every face that isn't the top or bottom leans by exactly ±sin 5° everywhere sampled. */
function allSidesLean(sign: (dots: number[]) => number = () => 1) {
  const sides = leans().filter(([, d]) => d.every((x) => Math.abs(x) < 0.99));
  expect(sides.length).toBeGreaterThan(0);
  for (const [, d] of sides) for (const x of d) expect(x).toBeCloseTo(s5 * sign(d), 6);
  return sides;
}
/** ∫ A(h) dh over [0, H] by Simpson (exact for the quadratics here). */
const integral = (A: (h: number) => number, H: number) => (H / 6) * (A(0) + 4 * A(H / 2) + A(H));

function filletedBox(top = false) {
  const box = feature("box", { width: 40, depth: 30, height: 20 });
  const r1 = build([box]);
  const ups = r1.parts[0].edgeRefs.filter((e) => e.kind === "edge" && Math.abs(e.a[2] - e.b[2]) > 1);
  const fillet: Feature = { ...feature("fillet", { radius: 5 }), picks: ups.map((ref) => ({ partId: box.id, ref })) };
  const list = [box, fillet];
  if (top) {
    const r2 = build(list);
    const tops = r2.parts[0].edgeRefs.filter((e) => e.kind === "edge" && Math.abs(e.a[2] - 20) < 1e-6 && Math.abs(e.b[2] - 20) < 1e-6);
    list.push({ ...feature("fillet", { radius: 3 }), picks: tops.map((ref) => ({ partId: box.id, ref })) });
  }
  return { list, r: build(list) };
}
const draftOf = (p: TopoPick[], extra: Partial<Feature> = {}): Feature => ({ ...feature("draft", { angle: 5 }), picks: p, neutral: { kind: "default", name: "Top" }, ...extra });

describe("tangent propagation", () => {
  it("one picked side of a filleted box brings in its rounds and the other sides", () => {
    const { list, r } = filletedBox();
    const d = draftOf(picks(r, front), { draftDef: { tangent: true } });
    const out = build([...list, d]);
    expect(out.featureErrors).toEqual({});
    expect(out.featureNotes?.[d.id]).toMatch(/7 faces running smoothly on/);
    allSidesLean();
    // A rounded rectangle 40 × 30 (corners R5) moved in by h·tan 5°, 20 high.
    const A = (h: number) => {
      const dd = h * t5;
      return (40 - 2 * dd) * (30 - 2 * dd) - (4 - Math.PI) * (5 - dd) ** 2;
    };
    expect(volume()).toBeCloseTo(integral(A, 20), 3);
    expect(sound()).toBe(true);
  });

  it("unticked, says the rounds would be taken along anyway", () => {
    const { list, r } = filletedBox();
    const out = build([...list, draftOf(picks(r, front), { draftDef: { tangent: false } })]);
    expect(Object.values(out.featureErrors)[0]).toMatch(/Tick “Tangent propagation”/);
  });

  it("a draft made before these choices builds exactly as before", () => {
    const { list, r } = filletedBox();
    build([...list, draftOf(picks(r, front))]);
    const before = volume();
    build([...list, draftOf(picks(r, front), { draftDef: { tangent: true } })]);
    expect(volume()).toBeCloseTo(before, 6);
  });

  it("rounded top edges are refused in words, saying to draft first", () => {
    const { list, r } = filletedBox(true);
    const out = build([...list, draftOf(picks(r, front), { draftDef: { tangent: true } })]);
    const msg = Object.values(out.featureErrors)[0];
    expect(msg).toMatch(/Put the Draft before the feature that rounded those edges/);
    expect(msg).not.toMatch(/Standard_|BRep/);
  });
});

describe("draft every side face", () => {
  it("tapers a box's four sides and a hole's wall with nothing picked", () => {
    const box = feature("box", { width: 40, depth: 30, height: 20 });
    const hole = feature("cylinder", { diameter: 10, height: 20, x: 20, y: 15 }, "remove");
    const r1 = build([box, hole]);
    const d = draftOf([], { draftDef: { tangent: true, allSides: true, part: r1.parts[0].id } });
    const out = build([box, hole, d]);
    expect(out.featureErrors).toEqual({});
    expect(out.featureNotes?.[d.id]).toMatch(/5 faces running along the pull/);
    const sides = allSidesLean();
    expect(sides).toHaveLength(5);
    // Outside moved in by h·t, the hole's radius grows by h·t (it opens towards the pull).
    const A = (h: number) => (40 - 2 * h * t5) * (30 - 2 * h * t5) - Math.PI * (5 + h * t5) ** 2;
    expect(volume()).toBeCloseTo(integral(A, 20), 3);
  });

  it("pulled down, they lean the other way", () => {
    const box = feature("box", { width: 40, depth: 30, height: 20 });
    const r1 = build([box]);
    const out = build([box, draftOf([], { flipSide: true, neutral: level(20), draftDef: { allSides: true, part: r1.parts[0].id } })]);
    expect(out.featureErrors).toEqual({});
    allSidesLean(() => -1);
    const A = (h: number) => (40 - 2 * h * t5) * (30 - 2 * h * t5);
    expect(volume()).toBeCloseTo(integral(A, 20), 3);
  });
});

describe("parting line", () => {
  it("splits a box's sides at the plane and tapers each half away from it", () => {
    const box = feature("box", { width: 40, depth: 30, height: 20 });
    const r1 = build([box]);
    const d = draftOf([], { neutral: level(10), draftDef: { type: "parting", tangent: true, allSides: true, part: r1.parts[0].id } });
    const out = build([box, d]);
    expect(out.featureErrors).toEqual({});
    expect(out.featureNotes?.[d.id]).toMatch(/4 faces above the parting line and 4 faces below/);
    // Faces whose middle is above the line lean in going up, those below lean in going down.
    const all = facesOf(shape());
    let up = 0;
    let down = 0;
    for (const f of all) {
      const c = f.center;
      const dots = pullDots(f, [0, 0, 1]);
      if (dots.every((x) => Math.abs(x) < 0.99)) {
        if (c.z > 10) {
          up++;
          for (const x of dots) expect(x).toBeCloseTo(s5, 6);
        } else {
          down++;
          for (const x of dots) expect(x).toBeCloseTo(-s5, 6);
        }
      }
      c.delete();
      f.delete();
    }
    expect([up, down]).toEqual([4, 4]);
    const A = (h: number) => (40 - 2 * h * t5) * (30 - 2 * h * t5);
    expect(volume()).toBeCloseTo(2 * integral(A, 10), 3);
    expect(sound()).toBe(true);
  });

  it("a filleted box's side with tangent propagation: both halves of the whole ring", () => {
    const { list, r } = filletedBox();
    const d = draftOf(picks(r, front), { neutral: level(8), draftDef: { type: "parting", tangent: true } });
    const out = build([...list, d]);
    expect(out.featureErrors).toEqual({});
    expect(out.featureNotes?.[d.id]).toMatch(/8 faces above the parting line and 8 faces below/);
    const A = (h: number) => {
      const dd = h * t5;
      return (40 - 2 * dd) * (30 - 2 * dd) - (4 - Math.PI) * (5 - dd) ** 2;
    };
    expect(volume()).toBeCloseTo(integral(A, 12) + integral(A, 8), 3);
    expect(sound()).toBe(true);
  });

  it("a plane that misses the faces leaves them all on one side (tapered as a neutral plane at the line)", () => {
    const box = feature("box", { width: 40, depth: 30, height: 20 });
    const r1 = build([box]);
    const out = build([box, draftOf([], { neutral: level(0), draftDef: { type: "parting", allSides: true, part: r1.parts[0].id } })]);
    expect(out.featureErrors).toEqual({});
    const A = (h: number) => (40 - 2 * h * t5) * (30 - 2 * h * t5);
    expect(volume()).toBeCloseTo(integral(A, 20), 3);
  });

  it("the in-view arc lies on the upper half of the picked face", () => {
    const box = feature("box", { width: 40, depth: 30, height: 20 });
    const r1 = build([box]);
    const d = draftOf(picks(r1, front), { neutral: level(10), draftDef: { type: "parting", tangent: true } });
    const [m] = manipulatorsFor(d, { sketch: null, parts: r1.parts });
    expect(m.kind).toBe("arc");
    const out = build([box, d]);
    expect(out.featureErrors).toEqual({});
    const p = manipPoint(m);
    const upper = faceRefs(out).find((f) => f.surface === "PLANE" && f.normal[1] < -0.5 && f.normal[2] > 1e-4)!;
    const dist = Math.abs((p[0] - upper.center[0]) * upper.normal[0] + (p[1] - upper.center[1]) * upper.normal[1] + (p[2] - upper.center[2]) * upper.normal[2]);
    expect(dist).toBeLessThan(1e-3);
  });
});
