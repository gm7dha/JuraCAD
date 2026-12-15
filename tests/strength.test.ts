import { describe, expect, it } from "vitest";

import { solveVoxels, Stopped } from "../src/analysis/fem";
import { unitStiffness } from "../src/analysis/hexElement";
import { facePoints, MOST_OVERLAY_TRIANGLES, refineMesh, strengthCheck, strongerHint, type StrengthOk } from "../src/analysis/strength";
import { safetyText, strengthMaterialOf, verdictFor } from "../src/analysis/strengthMaterials";
import { cellSizeFor, meshSize, voxelise } from "../src/analysis/voxelise";
import { boxMesh as partBox } from "./support/boxMesh";

/** A box's display mesh (faces −X, +X, −Y, +Y, −Z, +Z), at `at`. */
function boxMesh(size: [number, number, number], at: [number, number, number] = [0, 0, 0]) {
  return partBox("box", at, [at[0] + size[0], at[1] + size[1], at[2] + size[2]]);
}

const E_PLA = 3500;

/** A cantilever 100 × 10 × 10, held at x = 0, 10 N down at x = 100. */
function cantilever(cell: number): StrengthOk {
  const m = boxMesh([100, 10, 10]);
  const r = strengthCheck({ ...m, fixedFaces: [0], loadFaces: [1], force: 10, direction: "-z", material: "pla", cell });
  if (!r.ok) throw new Error(r.error);
  return r;
}

describe("the brick element", () => {
  it("is symmetric and doesn't resist moving or turning as a whole", () => {
    const K = unitStiffness(0.3);
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) expect(K[i * 24 + j]).toBeCloseTo(K[j * 24 + i], 12);
    const corners = Array.from({ length: 8 }, (_, n) => [n & 1, (n >> 1) & 1, (n >> 2) & 1]);
    const modes = [
      corners.flatMap(() => [1, 0, 0]),
      corners.flatMap(() => [0, 0, 1]),
      corners.flatMap(([x, y]) => [-y, x, 0]), // turning about z
    ];
    for (const u of modes)
      for (let i = 0; i < 24; i++) {
        let s = 0;
        for (let j = 0; j < 24; j++) s += K[i * 24 + j] * u[j];
        expect(Math.abs(s)).toBeLessThan(1e-12);
      }
  });
});

describe("voxels", () => {
  it("fill a part with cubes that add up to its volume, even when a wall isn't a whole number of cubes thick", () => {
    const m = boxMesh([30, 20, 2.3]);
    const g = voxelise(m, 0.6);
    let v = 0;
    for (let c = 0; c < g.solid.length; c++) if (g.solid[c]) v += g.fill![c] * g.size[0] * g.size[1] * g.size[2];
    expect(v / (30 * 20 * 2.3)).toBeGreaterThan(0.98);
    expect(v / (30 * 20 * 2.3)).toBeLessThan(1.02);
  });

  it("picks about the usual number of cubes, and more across thin walls", () => {
    const beam = boxMesh([100, 10, 10]);
    const h = cellSizeFor(beam);
    const n = meshSize(beam).volume / h ** 3;
    expect(n).toBeGreaterThan(20_000);
    expect(n).toBeLessThan(80_000);
    const plate = boxMesh([60, 40, 2]);
    expect(2 / cellSizeFor(plate)).toBeGreaterThanOrEqual(2.9);
  });

  it("spreads points over a face, adding up to its area", () => {
    const m = boxMesh([10, 20, 30]);
    const pts = facePoints(m, [5], 1);
    expect(pts.reduce((s, p) => s + p.area, 0)).toBeCloseTo(200, 6);
    expect(pts.every((p) => p.n[2] > 0.999 && Math.abs(p.p[2] - 30) < 1e-6)).toBe(true);
  });
});

describe("the colouring mesh", () => {
  const area = (v: ArrayLike<number>, t: ArrayLike<number>) => {
    let s = 0;
    for (let i = 0; i < t.length; i += 3) {
      const a = 3 * t[i], b = 3 * t[i + 1], c = 3 * t[i + 2];
      const u = [v[b] - v[a], v[b + 1] - v[a + 1], v[b + 2] - v[a + 2]], w = [v[c] - v[a], v[c + 1] - v[a + 1], v[c + 2] - v[a + 2]];
      s += Math.hypot(u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]) / 2;
    }
    return s;
  };
  it("cuts big triangles small, covering the same area", () => {
    const m = boxMesh([40, 30, 20]);
    const r = refineMesh(m.vertices, m.triangles, 2);
    expect(r.triangles.length / 3).toBeGreaterThan(1000);
    expect(area(r.positions, r.triangles)).toBeCloseTo(area(m.vertices, m.triangles), 3);
  });
  it("keeps to its most triangles", () => {
    const m = boxMesh([400, 300, 200]);
    const r = refineMesh(m.vertices, m.triangles, 0.1);
    expect(r.triangles.length / 3).toBeLessThanOrEqual(MOST_OVERLAY_TRIANGLES);
    expect(area(r.positions, r.triangles)).toBeCloseTo(area(m.vertices, m.triangles), -1);
  });
});

describe("a cantilever, against the beam formulas", () => {
  const I = 10 ** 4 / 12;
  const bend = (10 * 100 ** 3) / (3 * E_PLA * I); // PL³/3EI = 1.143 mm
  const stress = (10 * 100 * 5) / I; // Mc/I = 6 MPa at the held end
  const results = [2.5, 1.25, 0.625].map((cell) => ({ cell, r: cantilever(cell) }));

  it("bends as PL³/3EI says, closer with smaller cubes", () => {
    const errors = results.map(({ r }) => Math.abs(r.maxDeflection - bend) / bend);
    // Measured: 4.3%, 1.1%, 0.25%.
    expect(errors[0]).toBeLessThan(0.08);
    expect(errors[1]).toBeLessThan(errors[0]);
    expect(errors[2]).toBeLessThan(errors[1]);
    expect(errors[2]).toBeLessThan(0.02);
    // It bends down.
    expect(results[2].r.vertexMove.some((z, i) => i % 3 === 2 && z < -1)).toBe(true);
  });

  it("finds the highest stress within ~10% of Mc/I, near the held end, on the top or bottom", () => {
    for (const { cell, r } of results.slice(1)) {
      expect(Math.abs(r.maxStress - stress) / stress, `cubes of ${cell} mm`).toBeLessThan(0.12);
      expect(r.stressAt[0]).toBeLessThan(10);
      expect(Math.min(r.stressAt[2], 10 - r.stressAt[2])).toBeLessThan(0.01);
    }
  });

  it("solves 40,000 cubes in a few dozen steps", () => {
    const { r } = results[2];
    expect(r.cells).toBe(40960);
    expect(r.cell).toBeCloseTo(0.625, 9);
    expect(r.iterations).toBeLessThan(40);
    expect(r.converged).toBe(true);
  });

  it("says it's comfortably strong, with a safety factor of strength ÷ stress", () => {
    const { r } = results[2];
    expect(r.safety).toBeCloseTo(50 / r.maxStress, 9);
    expect(r.verdict.words).toBe("Comfortably strong");
    expect(r.notes.join(" ")).toMatch(/weaker between their layers/);
    expect(r.hint).toMatch(/where it's held/);
  });
});

describe("a bar pulled along its length", () => {
  it("stretches PL/AE", () => {
    const m = boxMesh([100, 10, 10]);
    const r = strengthCheck({ ...m, fixedFaces: [0], loadFaces: [1], force: 1000, direction: "pull", material: "pla", cell: 1.25 });
    if (!r.ok) throw new Error(r.error);
    const stretch = (1000 * 100) / (100 * E_PLA);
    expect(Math.abs(r.maxDeflection - stretch) / stretch).toBeLessThan(0.03);
    // 10 MPa along the bar (a little more where the force is pressed in at the end).
    expect(r.maxStress).toBeGreaterThan(9.5);
    expect(r.maxStress).toBeLessThan(12.5);
    // Pushing the same face the other way squashes it as much.
    const push = strengthCheck({ ...m, fixedFaces: [0], loadFaces: [1], force: 1000, direction: "push", material: "pla", cell: 1.25 });
    if (!push.ok) throw new Error(push.error);
    expect(push.maxDeflection).toBeCloseTo(r.maxDeflection, 6);
  });
});

describe("a thin plate", () => {
  it("bends close to a wide plate's formula and still solves quickly", () => {
    const m = boxMesh([60, 40, 2]);
    const r = strengthCheck({ ...m, fixedFaces: [0], loadFaces: [1], force: 5, direction: "-z", material: "petg", cell: 2 / 3 });
    if (!r.ok) throw new Error(r.error);
    const nu = strengthMaterialOf("petg").nu;
    const wide = ((5 * 60 ** 3) / (3 * 2100 * ((40 * 8) / 12))) * (1 - nu * nu);
    expect(Math.abs(r.maxDeflection - wide) / wide).toBeLessThan(0.1);
    expect(r.iterations).toBeLessThan(80);
  });
});

describe("refusals and words", () => {
  const m = boxMesh([20, 10, 10]);
  it("says what's missing", () => {
    expect(strengthCheck({ ...m, fixedFaces: [], loadFaces: [1], force: 1, direction: "-z", material: "pla" })).toMatchObject({ ok: false });
    expect(strengthCheck({ ...m, fixedFaces: [0], loadFaces: [], force: 1, direction: "-z", material: "pla" })).toMatchObject({ ok: false });
    expect(strengthCheck({ ...m, fixedFaces: [0], loadFaces: [1], force: 0, direction: "-z", material: "pla" })).toMatchObject({ ok: false });
    const held = strengthCheck({ ...m, fixedFaces: [0], loadFaces: [0], force: 5, direction: "-z", material: "pla", cell: 1 });
    expect(held.ok).toBe(false);
    if (!held.ok) expect(held.error).toMatch(/held still/);
  });

  it("stops when asked", () => {
    const g = voxelise(m, 1);
    const fixed: number[] = [];
    for (let k = 0; k <= g.nz; k++) for (let j = 0; j <= g.ny; j++) fixed.push((g.nx + 1) * (j + (g.ny + 1) * k));
    const loads = new Map<number, [number, number, number]>([[g.nx + (g.nx + 1) * (g.ny + 1) * g.nz, [0, 0, -1]]]);
    expect(() => solveVoxels({ grid: g, E: 1000, nu: 0.3, fixedNodes: fixed, loads }, undefined, () => true)).toThrow(Stopped);
  });

  it("leaves out a piece that nothing holds, and says so", () => {
    const a = boxMesh([20, 10, 10]);
    const b = boxMesh([10, 10, 10], [40, 0, 0]);
    const off = a.vertices.length / 3;
    const joined = {
      vertices: Float32Array.from([...a.vertices, ...b.vertices]),
      normals: Float32Array.from([...a.normals, ...b.normals]),
      triangles: Uint32Array.from([...a.triangles, ...[...b.triangles].map((t) => t + off)]),
      faceGroups: [...a.faceGroups, ...b.faceGroups.map((g) => ({ ...g, start: g.start + a.triangles.length }))],
    };
    const r = strengthCheck({ ...joined, fixedFaces: [0], loadFaces: [1], force: 5, direction: "-z", material: "pla", cell: 1 });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.notes.join(" ")).toMatch(/left out/);
  });

  it("puts the safety factor in plain words, with more room for prints", () => {
    const pla = strengthMaterialOf("pla"), steel = strengthMaterialOf("steel");
    expect(verdictFor(4, pla).words).toBe("Comfortably strong");
    expect(verdictFor(2, pla).words).toBe("Close to its limit");
    expect(verdictFor(2, steel).words).toBe("Comfortably strong");
    expect(verdictFor(1.2, steel).words).toBe("Close to its limit");
    expect(verdictFor(0.8, steel)).toEqual({ level: "error", words: "Likely to break" });
    expect(safetyText(2.345)).toBe("2.3");
    expect(safetyText(14.6)).toBe("15");
    expect(safetyText(Infinity)).toBe("over 100");
    expect(strongerHint({ nearHold: 50, cell: 1, size: 100, maxDeflection: 1, safety: 2, printed: true })).toMatch(/50\.0 mm from where it.s held/);
    expect(strongerHint({ nearHold: 50, cell: 1, size: 100, maxDeflection: 1, safety: 20, printed: true })).toMatch(/to spare/);
  });
});

describe("colours", () => {
  it("runs blue → red, and the bend is drawn big enough to see", async () => {
    const { stressColour, bendScale, vertexColours } = await import("../src/analysis/stressColours");
    expect(stressColour(0)[2]).toBeGreaterThan(0.8);
    expect(stressColour(1)[0]).toBeGreaterThan(0.8);
    expect(stressColour(2)).toEqual(stressColour(1));
    expect(vertexColours([0, 5, 10], 10).length).toBe(9);
    expect(bendScale(0.01, 100)).toBe(1000);
    expect(bendScale(0.3, 100)).toBe(20);
    expect(bendScale(20, 100)).toBe(1);
  });
});
