/**
 * The strength check on real parts' display meshes (the real OpenCascade engine): a box from the Box feature bends as the
 * beam sum says; a plate with a hole pulled along it is most stressed beside the hole.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { strengthCheck } from "../src/analysis/strength";
import { GeometryEngine } from "../src/kernel/engine";
import type { PartMesh } from "../src/kernel/protocol";
import type { Feature } from "../src/model/types";
import { feature, loadOpenCascade } from "./support/engineHelpers";

beforeAll(loadOpenCascade);

let engine: GeometryEngine;
afterEach(() => engine?.dispose());

function build(features: Feature[]): PartMesh {
  engine = new GeometryEngine();
  const r = engine.rebuild(features);
  expect(r.parts.length).toBe(1);
  return r.parts[0];
}

/** The face whose corners all lie on x = at. */
function faceAtX(p: PartMesh, at: number): number {
  const i = p.faceGroups.findIndex((g) => {
    for (let k = g.start; k < g.start + g.count; k++) if (Math.abs(p.vertices[3 * p.triangles[k]] - at) > 1e-6) return false;
    return true;
  });
  expect(i).toBeGreaterThanOrEqual(0);
  return i;
}

describe("the strength check on real parts", () => {
  it("a 100 × 10 × 10 PLA bar from the Box feature bends PL³/3EI", () => {
    const p = build([feature("box", { width: 100, depth: 10, height: 10 })]);
    const r = strengthCheck({ ...p, fixedFaces: [faceAtX(p, 0)], loadFaces: [faceAtX(p, 100)], force: 10, direction: "-z", material: "pla" });
    if (!r.ok) throw new Error(r.error);
    const exact = (10 * 100 ** 3) / (3 * 3500 * (10 ** 4 / 12));
    expect(Math.abs(r.maxDeflection - exact) / exact).toBeLessThan(0.03);
    expect(Math.abs(r.maxStress - 6) / 6).toBeLessThan(0.12);
    // Every corner of the mesh got a stress and a movement; the far end moved down by about the bend.
    expect(r.vertexStress.length).toBe(p.vertices.length / 3);
    let lowest = 0;
    for (let i = 0; i < p.vertices.length / 3; i++) if (p.vertices[3 * i] > 99.9) lowest = Math.min(lowest, r.vertexMove[3 * i + 2]);
    expect(Math.abs(-lowest - exact) / exact).toBeLessThan(0.05);
  });

  it("a plate with a hole, pulled, is most stressed beside the hole", () => {
    const p = build([
      feature("box", { width: 80, depth: 20, height: 3 }),
      feature("cylinder", { diameter: 8, height: 3, x: 40, y: 10, z: 0 }, "remove"),
    ]);
    const r = strengthCheck({ ...p, fixedFaces: [faceAtX(p, 0)], loadFaces: [faceAtX(p, 80)], force: 600, direction: "pull", material: "petg" });
    if (!r.ok) throw new Error(r.error);
    // 600 N over 20 × 3 = 10 MPa away from the hole; beside it the hole raises it (about 2.2 times the 15 MPa across the
    // 12 mm left — Peterson), which the cubes see only roughly.
    expect(r.maxStress).toBeGreaterThan(25);
    expect(r.maxStress).toBeLessThan(42);
    expect(Math.hypot(r.stressAt[0] - 40, r.stressAt[1] - 10)).toBeLessThan(7);
    expect(r.hint).toMatch(/from where it's held/);
  });
});
