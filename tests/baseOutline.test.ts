/**
 * The base's window at a "base fit gap" (pure): the puzzle's own cells traced at another fit gap and pushed together give
 * exactly what a whole build at that fit gap gives — checked on a Jura-like island (long and thin, with Loch Tarbert's
 * narrow inlet) and an Arran-like one — and the window comes out bigger than the puzzle as printed (0.02 vs 0.1 mm).
 */
import { describe, expect, it } from "vitest";
import { BASE_FIT, baseOutline, MOST_BASE_FIT, pieceOutlines, puzzleOutline, readBaseFit } from "../src/terrain/baseOutline";
import { loopsBox } from "../src/terrain/footprint";
import { ISLAND_DEFAULTS, makeIslandPuzzle, type IslandSpec, type PieceCells } from "../src/terrain/islandPuzzle";
import { pushedTogether } from "../src/terrain/settle";
import { puzzleBaseText, readPuzzleBase } from "../src/link/juraLink";
import { arranLike, crossingsAlong, juraLike, tarbertLine } from "./support/testIslands";

type XY = [number, number];

/** The largest distance from any corner of one outline to the other's sides, both ways (mm). */
function farthest(a: XY[][], b: XY[][]): number {
  const toSides = (p: XY, rings: XY[][]) => {
    let best = Infinity;
    for (const r of rings)
      for (let i = 0; i < r.length; i++) {
        const [s, e] = [r[i], r[(i + 1) % r.length]];
        const [dx, dy] = [e[0] - s[0], e[1] - s[1]];
        const L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dy) / L)) : 0;
        best = Math.min(best, Math.hypot(p[0] - s[0] - t * dx, p[1] - s[1] - t * dy));
      }
    return best;
  };
  let most = 0;
  for (const r of a) for (const p of r) most = Math.max(most, toSides(p, b));
  for (const r of b) for (const p of r) most = Math.max(most, toSides(p, a));
  return most;
}

const size = (r: XY[][]) => {
  const b = loopsBox(r)!;
  return [b[2] - b[0], b[3] - b[1]];
};

describe("the base fit gap kept", () => {
  it("reads what was kept, else the usual 0.02 mm", () => {
    expect(BASE_FIT).toBe(0.02);
    expect(readBaseFit(null)).toBe(BASE_FIT);
    expect(readBaseFit("")).toBe(BASE_FIT);
    expect(readBaseFit("nonsense")).toBe(BASE_FIT);
    expect(readBaseFit("0.15")).toBe(0.15);
    expect(readBaseFit("0")).toBe(0);
    expect(readBaseFit(String(MOST_BASE_FIT + 0.1))).toBe(BASE_FIT);
    expect(readBaseFit("-0.1")).toBe(BASE_FIT);
  });
});

describe("pieces traced at another fit gap", () => {
  it("sets a block of cells in by the fit gap: the gap between two pieces is 2 × the fit", () => {
    // Two pieces of 20 × 20 cells side by side (cells 0.5 mm).
    const [nx, ny] = [40, 20];
    const piece = new Int32Array(nx * ny);
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) piece[j * nx + i] = i < 20 ? 0 : 1;
    const cells: PieceCells = { piece, nx, ny, cell: 0.5, fit: 0.1 };
    const widths = (fit: number) => pieceOutlines(cells, fit).map((loops) => {
      let [x0, x1] = [Infinity, -Infinity];
      for (const l of loops) for (let k = 0; k < l.length; k += 2) [x0, x1] = [Math.min(x0, l[k]), Math.max(x1, l[k])];
      return [x0, x1];
    });
    const [a, b] = [widths(0.02), widths(0.1)];
    // The meshes' rule (pieceMesh): the field between a cell's middle inside and the next outside runs (1 − ½√2 + ½) of a
    // cell, so each 0.01 mm of fit gap moves the side 0.01 / 0.793 mm — the same for every fit, as the pieces are built.
    const slope = 1 - Math.SQRT1_2 + 0.5;
    expect(b[1][0] - b[0][1] - (a[1][0] - a[0][1])).toBeCloseTo(0.16 / slope, 9);
    expect(a[0][1] - a[0][0] - (b[0][1] - b[0][0])).toBeCloseTo(0.16 / slope, 9);
    // Pushed together they close up by exactly their gap.
    const pa = baseOutline(cells, 0.02, false)!;
    const pb = baseOutline(cells, 0.1, false)!;
    expect(Math.abs(pa.width - pa.pushedWidth - (a[1][0] - a[0][1]))).toBeLessThan(0.011);
    expect(Math.abs(pb.width - pb.pushedWidth - (b[1][0] - b[0][1]))).toBeLessThan(0.011);
  });
});

describe("the same as building the puzzle again at the base fit gap", () => {
  const spec = (fit: number, extra: Partial<IslandSpec> = {}): IslandSpec => ({ ...ISLAND_DEFAULTS, bed: [256, 256, 260], land: "all", piece: 35, fit, inPlace: true, ...extra });
  for (const [name, isl] of [
    ["Jura-like", juraLike()],
    ["Arran-like", arranLike()],
  ] as const)
    it(`${name}: the cells traced at 0.02 mm = a whole build at 0.02 mm, pushed together`, () => {
      const p1 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.1));
      const p2 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.02));
      expect(p1.cells?.fit).toBe(0.1);
      // The puzzle's outside is the same land whatever the fit gap (only dovetails move cells between pieces).
      expect(p1.cells!.piece.every((v, i) => v >= 0 === p2.cells!.piece[i] >= 0)).toBe(true);
      // Exact, given the same cells: the 0.02 build's own cells traced at 0.02 = its meshes, as built and pushed together.
      const same = baseOutline(p2.cells!, 0.02, true)!;
      expect(farthest(same.built!, p2.footprint!)).toBeLessThan(0.02);
      const full = pushedTogether(p2.pieces, p2.footprint)!;
      expect(farthest(same.pushed!, full.footprint!)).toBeLessThan(0.02);
      expect(Math.abs(same.pushedWidth - full.width)).toBeLessThan(0.02);
      expect(Math.abs(same.pushedHeight - full.height)).toBeLessThan(0.02);
      // The printed (0.1) puzzle's cells at 0.02: the same outline as built; pushed together within a couple of tenths
      // (a build at 0.02 may join pieces differently — its dovetails catch at other sizes — so it closes up a little
      // differently; the base is for the puzzle as printed, so its own pieces are the ones pushed together).
      const base = baseOutline(p1.cells!, 0.02, true)!;
      expect(farthest(base.built!, p2.footprint!)).toBeLessThan(0.02);
      expect(Math.abs(base.pushedWidth - full.width)).toBeLessThan(0.2);
      expect(Math.abs(base.pushedHeight - full.height)).toBeLessThan(0.2);
      // At the puzzle's own fit gap it's what the meshes pushed together give.
      const own = baseOutline(p1.cells!, 0.1, true)!;
      expect(farthest(own.pushed!, pushedTogether(p1.pieces, p1.footprint)!.footprint!)).toBeLessThan(0.02);
      // At 0.02 the window is bigger than the puzzle printed at 0.1 and pushed together: 0.08 a side across or more,
      // more up (its gaps close up less), never smaller than the puzzle as built at 0.1 less a mm.
      const [w1, h1] = size(own.pushed!);
      const [w2, h2] = size(base.pushed!);
      expect((w2 - w1) / 2).toBeGreaterThan(0.07);
      expect((h2 - h1) / 2).toBeGreaterThan((w2 - w1) / 2);
      expect((h2 - h1) / 2).toBeLessThan(1);
      // The parcel carries it: the pushed size never bigger than as built (at the base fit gap), and the base fit gap.
      const at0 = (r: XY[][]) => {
        const b = loopsBox(r)!;
        return r.map((l) => l.map(([x, y]): XY => [x - b[0], y - b[1]]));
      };
      const sent = readPuzzleBase(
        puzzleBaseText({ width: base.width, height: base.height, name, windows: at0(base.built!), pushed: { width: base.pushedWidth, height: base.pushedHeight, windows: at0(base.pushed!) }, baseFit: 0.02 }),
      )!;
      expect(sent.baseFit).toBe(0.02);
      expect(sent.pushed?.windows?.length).toBe(base.pushed!.length);
    });

  it("a rectangle of sea: the pieces' box at the base fit gap, pushed together", () => {
    const isl = arranLike();
    const p1 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.1, { seaFill: true, piece: 40 }));
    const p2 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.02, { seaFill: true, piece: 40 }));
    expect(baseOutline(p1.cells!, 0.02, false)!.pushed).toBeUndefined();
    const base = baseOutline(p2.cells!, 0.02, false)!;
    const full = pushedTogether(p2.pieces)!;
    expect(Math.abs(base.pushedWidth - full.width)).toBeLessThan(0.02);
    expect(Math.abs(base.pushedHeight - full.height)).toBeLessThan(0.02);
    // The rectangle as built is the area less a little over the fit gap each side.
    const cellsWide = p2.cells!.nx * p2.cells!.cell;
    expect(base.width).toBeLessThan(cellsWide);
    expect(base.width).toBeGreaterThan(cellsWide - 0.3);
  });
});

describe("Loch Tarbert", () => {
  it("the inlet in the window's outline is as wide as in the printed puzzle pushed together (350 m channel, ~5 mm/km)", () => {
    const isl = juraLike(350);
    const p = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, { ...ISLAND_DEFAULTS, bed: [256, 256, 260], land: "all", piece: 35, fit: 0.1, inPlace: true });
    const base = baseOutline(p.cells!, 0.02, true)!;
    const printed = pushedTogether(p.pieces, p.footprint)!.footprint!;
    for (const into of [800, 1900]) {
      const [A, B] = tarbertLine(isl, p, into);
      const inlet = (rings: XY[][]) => {
        const c = crossingsAlong(rings, A, B);
        expect(c.length).toBe(2);
        return c[1] - c[0];
      };
      // As built at 0.1 the sea between the land is the channel's 1.83 mm on the puzzle plus the fit each side.
      expect(inlet(p.footprint!)).toBeGreaterThan(1.8);
      expect(inlet(p.footprint!)).toBeLessThan(2.1);
      // Pushed together the north side comes down a little; the outline at 0.02 agrees with the printed puzzle there.
      expect(inlet(base.pushed!)).toBeGreaterThan(1.5);
      expect(Math.abs(inlet(base.pushed!) - inlet(printed))).toBeLessThan(0.1);
    }
  });
});
