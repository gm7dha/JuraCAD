/**
 * An island puzzle's outline from above (for JuraCUT's base board shaped to the coast): every piece inside it, the coast
 * followed closely, one loop per bit of land, simplified, and sent over the link with the base's details.
 */
import { describe, expect, it } from "vitest";
import { gridFrom } from "../src/terrain/elevation";
import { loopsBox, outsideLoops, ringArea, simplifyRing, traceField } from "../src/terrain/footprint";
import { ISLAND_DEFAULTS, makeIslandPuzzle, puzzleFootprint, type IslandSpec } from "../src/terrain/islandPuzzle";
import { undersideLoops } from "../src/terrain/topOutline";
import { puzzleBaseText, readPuzzleBase } from "../src/link/juraLink";

type XY = [number, number];

function inside(p: XY, loops: XY[][]): boolean {
  let n = 0;
  for (const r of loops)
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      const [a, b] = [r[i], r[j]];
      if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) n++;
    }
  return n % 2 === 1;
}
function distToLoops(p: XY, loops: XY[][]): number {
  let best = Infinity;
  for (const r of loops)
    for (let i = 0; i < r.length; i++) {
      const [a, b] = [r[i], r[(i + 1) % r.length]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const L = dx * dx + dy * dy;
      const t = L ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
      best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
    }
  return best;
}

// A lumpy island with a bay and a far islet, on 6 × 4 km.
const W = 6000;
const H = 4000;
const sw = { e: 300000, n: 700000 };
const grid = gridFrom(sw, W, H, 25, (e, n) => {
  const [x, y] = [(e - sw.e) / W - 0.5, (n - sw.n) / H - 0.5];
  const r = Math.hypot(x / 0.36, y / 0.36) + 0.15 * Math.sin(Math.atan2(y, x) * 3);
  const islet = Math.hypot(x - 0.42, y + 0.38) < 0.04 ? 30 : 0;
  return Math.max(0, (1 - r) * 400 + 60 * Math.sin(e / 300) * (1 - r)) + islet;
});
const SPEC: IslandSpec = { ...ISLAND_DEFAULTS, bed: [256, 256, 256], land: "all", piece: 40 };

describe("traceField", () => {
  it("traces a disc as one anticlockwise loop near its edge", () => {
    const n = 40;
    const f = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[j * n + i] = 10 - Math.hypot(i - 20, j - 20);
    const loops = traceField(f, n, n, (i) => i, (j) => j);
    expect(loops.length).toBe(1);
    expect(ringArea(loops[0])).toBeGreaterThan(0);
    for (const [x, y] of loops[0]) expect(Math.abs(Math.hypot(x - 20, y - 20) - 10)).toBeLessThan(0.05);
    const out = outsideLoops(loops, 0.05);
    expect(out[0].length).toBeLessThan(loops[0].length);
  });
  it("keeps holes out of the outside loops", () => {
    const n = 40;
    const f = new Float64Array(n * n);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) f[j * n + i] = Math.min(15 - Math.hypot(i - 20, j - 20), Math.hypot(i - 20, j - 20) - 5);
    const loops = traceField(f, n, n, (i) => i, (j) => j);
    expect(loops.length).toBe(2);
    expect(outsideLoops(loops).length).toBe(1);
  });
  it("simplifies a straight run to its corners", () => {
    const sq: XY[] = [];
    for (let i = 0; i < 10; i++) sq.push([i, 0]);
    for (let i = 0; i < 10; i++) sq.push([10, i]);
    for (let i = 10; i > 0; i--) sq.push([i, 10]);
    for (let i = 10; i > 0; i--) sq.push([0, i]);
    expect(simplifyRing(sq, 0.05).length).toBe(4);
  });
});

describe("puzzleFootprint", () => {
  it("is a square's cells less the fit", () => {
    const [nx, ny] = [20, 10];
    const piece = new Int32Array(nx * ny).fill(-1);
    for (let j = 2; j < 8; j++) for (let i = 2; i < 18; i++) piece[j * nx + i] = i < 10 ? 0 : 1;
    const loops = puzzleFootprint(piece, nx, ny, 1, 0.1);
    expect(loops.length).toBe(1);
    const b = loopsBox(loops)!;
    // The cells reach 2…18 × 2…8; the outline is about half a cell in from their middles' outside, less the fit.
    expect(b[0]).toBeGreaterThan(2 - 0.01);
    expect(b[2]).toBeLessThan(18 + 0.01);
    expect(b[2] - b[0]).toBeGreaterThan(15);
  });

  for (const sea of [undefined, 8]) {
    it(`holds every piece and follows the coast${sea ? " (a border of sea)" : ""}`, () => {
      const p = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, ...(sea ? { seaMargin: sea } : {}) });
      const fp = p.footprint!;
      expect(fp.length).toBeGreaterThanOrEqual(2); // the island and the far islet
      expect(fp.every((r) => ringArea(r) > 0)).toBe(true);
      const points = fp.reduce((n, r) => n + r.length, 0);
      expect(points).toBeLessThan(20000);
      let far = 0;
      for (const piece of p.pieces)
        for (const l of undersideLoops(piece.bodies[0]))
          for (let k = 0; k < l.length; k += 2) {
            const q: XY = [l[k], l[k + 1]];
            // Inside the outline, or on it (the simplification may cut a hair inside).
            if (!inside(q, fp)) expect(distToLoops(q, fp)).toBeLessThan(0.06);
            far = Math.max(far, distToLoops(q, fp));
          }
      // Pieces' outer edges are the outline (to within the simplification and a cell), not well inside it.
      let near = 0;
      let all = 0;
      for (const r of fp)
        for (const q of r) {
          all++;
          let d = Infinity;
          for (const piece of p.pieces) for (const l of undersideLoops(piece.bodies[0])) for (let k = 0; k < l.length; k += 2) d = Math.min(d, Math.hypot(l[k] - q[0], l[k + 1] - q[1]));
          if (d < 0.6) near++;
        }
      expect(near / all).toBeGreaterThan(0.95);
      expect(far).toBeGreaterThan(0);
    });
  }

  it("is left out for a rectangle of sea", () => {
    const p = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaFill: true });
    expect(p.footprint).toBeUndefined();
  });
});

describe("the base parcel", () => {
  it("carries the windows' outlines (and old parcels still read)", () => {
    const windows: XY[][] = [
      [
        [0, 0],
        [50, 0],
        [40, 30],
      ],
      [
        [60, 10],
        [70, 10],
        [65, 20],
      ],
    ];
    const b = readPuzzleBase(puzzleBaseText({ width: 70, height: 30, name: "Isle", seaTop: 3, windows }))!;
    expect(b.windows).toEqual(windows);
    expect(b.width).toBe(70);
    const old = readPuzzleBase(puzzleBaseText({ width: 70, height: 30, name: "Isle" }))!;
    expect(old.windows).toBeUndefined();
    // Bad points and too many are dropped, not taken.
    const bad = readPuzzleBase(JSON.stringify({ format: "jura-puzzle-base", version: 1, width: 10, height: 10, name: "", windows: [[[0, 0], [1, "x"], [2, 2]], "nope"] }))!;
    expect(bad.windows).toBeUndefined();
  });
});
