/**
 * A puzzle's pieces pushed together (pure): a base board stands tilted on a stand and the pieces close up every gap, so the
 * window is cut to the puzzle pushed together. Squares with known gaps, a dovetail that holds a piece up by its knob, loops
 * either way round, a real island puzzle (smaller, nothing overlapping) and the link's parcel.
 */
import { describe, expect, it } from "vitest";
import { gridFrom } from "../src/terrain/elevation";
import { ISLAND_DEFAULTS, makeIslandPuzzle, type IslandSpec } from "../src/terrain/islandPuzzle";
import { pieceLoops, pushedTogether, settlePieces, settledFootprint, type PieceLoops } from "../src/terrain/settle";
import { puzzleBaseText, readPuzzleBase } from "../src/link/juraLink";

type XY = [number, number];
const loop = (pts: XY[]): PieceLoops => [Float64Array.from(pts.flat())];
const rect = (x0: number, y0: number, x1: number, y1: number, clockwise = false): PieceLoops => {
  const pts: XY[] = [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
  ];
  return loop(clockwise ? pts.reverse() : pts);
};

/** Whether two pieces' outlines cross (edges crossing properly; touching is fine). */
function crosses(a: PieceLoops, ma: XY, b: PieceLoops, mb: XY): boolean {
  const segs = (p: PieceLoops, m: XY) => {
    const out: [number, number, number, number][] = [];
    for (const l of p) {
      const n = l.length / 2;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        out.push([l[i * 2] + m[0], l[i * 2 + 1] + m[1], l[j * 2] + m[0], l[j * 2 + 1] + m[1]]);
      }
    }
    return out;
  };
  const side = (ax: number, ay: number, bx: number, by: number, px: number, py: number) => (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  const sb = segs(b, mb);
  for (const [ax, ay, bx, by] of segs(a, ma))
    for (const [cx, cy, dx, dy] of sb) {
      const [d1, d2] = [side(ax, ay, bx, by, cx, cy), side(ax, ay, bx, by, dx, dy)];
      const [d3, d4] = [side(cx, cy, dx, dy, ax, ay), side(cx, cy, dx, dy, bx, by)];
      if (d1 * d2 < -1e-9 && d3 * d4 < -1e-9) return true;
    }
  return false;
}

describe("settlePieces", () => {
  it("closes every gap of a grid of squares: n gaps of 2 × the fit gap each way", () => {
    const gap = 0.2;
    for (const clockwise of [false, true]) {
      const pieces: PieceLoops[] = [];
      for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) pieces.push(rect(i * 10 + gap / 2, j * 10 + gap / 2, (i + 1) * 10 - gap / 2, (j + 1) * 10 - gap / 2, clockwise));
      const s = settlePieces(pieces)!;
      expect(s.built[2] - s.built[0]).toBeCloseTo(40 - gap, 9);
      expect(s.box[2] - s.box[0]).toBeCloseTo(40 - gap - 3 * gap, 9);
      expect(s.box[3] - s.box[1]).toBeCloseTo(30 - gap - 2 * gap, 9);
      // Pushed into the lower-left corner: the first piece stays put.
      expect(s.moves[0][0]).toBeCloseTo(0, 9);
      expect(s.moves[0][1]).toBeCloseTo(0, 9);
    }
  });

  it("lets pieces side by side slide past each other, but not through", () => {
    // Two columns, the right one standing 3 mm higher: it falls the whole 3 (its side only slides along the left one's).
    const s = settlePieces([rect(0, 0, 10, 10), rect(10.2, 3, 20, 13)])!;
    expect(s.moves[1][1]).toBeCloseTo(-3, 9);
    // A square straight above another, 2 mm up: it falls onto it.
    const t = settlePieces([rect(0, 0, 10, 10), rect(0, 12, 10, 22)])!;
    expect(t.moves[1][1]).toBeCloseTo(-2, 9);
    expect(t.box[3] - t.box[1]).toBeCloseTo(20, 9);
  });

  it("holds a piece up by a dovetail: its socket comes down onto the neighbour's knob", () => {
    // A stands on the floor with a knob on its right; B, beside it with nothing under it, hangs from the knob.
    const a = loop([
      [0, 0],
      [10, 0],
      [10, 4],
      [12, 4],
      [12, 6],
      [10, 6],
      [10, 10],
      [0, 10],
    ]);
    const b = loop([
      [10.2, 3],
      [20, 3],
      [20, 13],
      [10.2, 13],
      [10.2, 6.2],
      [12.2, 6.2],
      [12.2, 3.8],
      [10.2, 3.8],
    ]);
    const s = settlePieces([a, b])!;
    // Down by the gap over the knob only (not the 3 mm to the floor), then left by the gap.
    expect(s.moves[1][1]).toBeCloseTo(-0.2, 9);
    expect(s.moves[1][0]).toBeCloseTo(-0.2, 9);
    expect(crosses(a, s.moves[0], b, s.moves[1])).toBe(false);
  });

  it("moves an outline with its pieces", () => {
    const pieces = [rect(0.1, 0.1, 9.9, 9.9), rect(0.1, 10.1, 9.9, 19.9)];
    const s = settlePieces(pieces)!;
    const f = settledFootprint([[[0.1, 0.1], [9.9, 0.1], [9.9, 9.9], [9.9, 10.1], [9.9, 19.9], [0.1, 19.9], [0.1, 10.1], [0.1, 9.9]]], pieces, s);
    let top = -Infinity;
    for (const [, y] of f[0]) top = Math.max(top, y);
    expect(top).toBeCloseTo(19.7, 6);
  });
});

describe("a real island puzzle pushed together", () => {
  const sw = { e: 300000, n: 700000 };
  const [W, H] = [6000, 4000];
  const grid = gridFrom(sw, W, H, 25, (e, n) => {
    const [x, y] = [(e - sw.e) / W - 0.5, (n - sw.n) / H - 0.5];
    const r = Math.hypot(x / 0.36, y / 0.36) + 0.15 * Math.sin(Math.atan2(y, x) * 3);
    return Math.max(0, (1 - r) * 400 + 60 * Math.sin(e / 300) * (1 - r));
  });

  for (const [what, extra] of [
    ["a rectangle of sea", { seaFill: true }],
    ["following the coast", {}],
  ] as const) {
    it(`comes out smaller, its pieces never overlapping: ${what}`, () => {
      const spec: IslandSpec = { ...ISLAND_DEFAULTS, bed: [150, 150, 150], land: "all", piece: 15, inPlace: true, ...extra };
      const p = makeIslandPuzzle(grid, sw, W, H, spec);
      const loops = p.pieces.map((q) => pieceLoops(q.bodies));
      const s = settlePieces(loops)!;
      const rows = (s.built[3] - s.built[1]) / spec.piece;
      // Each row of joins closes by about its gap (2 × the fit, a little more where the outline cuts corners).
      expect(s.built[3] - s.built[1] - (s.box[3] - s.box[1])).toBeGreaterThan(0.1 * (rows - 1));
      expect(s.built[3] - s.built[1] - (s.box[3] - s.box[1])).toBeLessThan(1.5 * rows);
      const box = (l: PieceLoops, m: XY) => {
        let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
        for (const r of l)
          for (let k = 0; k < r.length; k += 2) [x0, y0, x1, y1] = [Math.min(x0, r[k] + m[0]), Math.min(y0, r[k + 1] + m[1]), Math.max(x1, r[k] + m[0]), Math.max(y1, r[k + 1] + m[1])];
        return [x0, y0, x1, y1];
      };
      const boxes = loops.map((l, i) => box(l, s.moves[i]));
      const apart = (i: number, j: number) => boxes[i][0] > boxes[j][2] || boxes[j][0] > boxes[i][2] || boxes[i][1] > boxes[j][3] || boxes[j][1] > boxes[i][3];
      for (let i = 0; i < loops.length; i++)
        for (let j = i + 1; j < loops.length; j++) if (!apart(i, j)) expect(crosses(loops[i], s.moves[i], loops[j], s.moves[j]), `pieces ${i} and ${j}`).toBe(false);
      const pushed = pushedTogether(p.pieces, spec.seaFill ? undefined : p.footprint)!;
      expect(pushed.height).toBeCloseTo(s.box[3] - s.box[1], 1);
      expect(pushed.smaller[1]).toBeGreaterThan(0);
      if (!spec.seaFill) expect(pushed.footprint?.length).toBeGreaterThan(0);
    });
  }
});

describe("the puzzle-base parcel", () => {
  const base = { width: 120, height: 80, name: "Arran", windows: [[[0, 0], [120, 0], [120, 80], [0, 80]]] as [number, number][][] };
  it("carries the size pushed together", () => {
    const pushed = { width: 118.5, height: 77, windows: [[[0, 0], [118.5, 0], [118.5, 77], [0, 77]]] as [number, number][][] };
    expect(readPuzzleBase(puzzleBaseText({ ...base, pushed }))?.pushed).toEqual(pushed);
  });
  it("leaves out a pushed size bigger than the puzzle, or far smaller", () => {
    expect(readPuzzleBase(puzzleBaseText({ ...base, pushed: { width: 121, height: 77 } }))?.pushed).toBeUndefined();
    expect(readPuzzleBase(puzzleBaseText({ ...base, pushed: { width: 50, height: 77 } }))?.pushed).toBeUndefined();
  });
  it("reads an older parcel as before", () => {
    const old = readPuzzleBase(puzzleBaseText(base))!;
    expect(old.pushed).toBeUndefined();
    expect(old.width).toBe(120);
  });
});
