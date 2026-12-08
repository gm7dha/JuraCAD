/**
 * The base's window (pure): the puzzle's own cells traced at its fit gap and pushed together give exactly what its meshes
 * pushed together give — checked on a Jura-like island (long and thin, with Loch Tarbert's narrow inlet) and an Arran-like
 * one — and the window is that grown by the room round the puzzle. (The owner's real Jura puzzle and base: baseFitJura.)
 * Tracing at another fit gap (pieceOutlines) still gives what a build at that fit gap gives.
 */
import { describe, expect, it } from "vitest";
import { BASE_ROOM, baseOutline, grownRings, MOST_BASE_ROOM, pieceOutlines, readBaseRoom } from "../src/terrain/baseOutline";
import { loopsBox } from "../src/terrain/footprint";
import { ISLAND_DEFAULTS, makeIslandPuzzle, type IslandSpec, type PieceCells } from "../src/terrain/islandPuzzle";
import { pushedTogether } from "../src/terrain/settle";
import { puzzleBaseText, readPuzzleBase } from "../src/link/juraLink";
import { arranLike, crossingsAlong, juraLike, tarbertLine } from "./support/testIslands";

type XY = [number, number];

/** The distance from p to the nearest side of the rings (mm). */
function toSides(p: XY, rings: XY[][]): number {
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
}

/** The largest distance from any corner of one outline to the other's sides, both ways (mm). */
function farthest(a: XY[][], b: XY[][]): number {
  let most = 0;
  for (const r of a) for (const p of r) most = Math.max(most, toSides(p, b));
  for (const r of b) for (const p of r) most = Math.max(most, toSides(p, a));
  return most;
}

const size = (r: XY[][]) => {
  const b = loopsBox(r)!;
  return [b[2] - b[0], b[3] - b[1]];
};

describe("the room round the puzzle kept", () => {
  it("reads what was kept, else the usual 0.2 mm", () => {
    expect(BASE_ROOM).toBe(0.2);
    expect(readBaseRoom(null)).toBe(BASE_ROOM);
    expect(readBaseRoom("")).toBe(BASE_ROOM);
    expect(readBaseRoom("nonsense")).toBe(BASE_ROOM);
    expect(readBaseRoom("0.15")).toBe(0.15);
    expect(readBaseRoom("0")).toBe(0);
    expect(readBaseRoom(String(MOST_BASE_ROOM + 0.1))).toBe(BASE_ROOM);
    expect(readBaseRoom("-0.1")).toBe(BASE_ROOM);
  });
});

describe("an outline grown by the room", () => {
  it("moves every side out by the room, the same way round either way", () => {
    const sq: XY[] = [[0, 0], [10, 0], [10, 10], [0, 10]];
    for (const r of [sq, [...sq].reverse()]) {
      const g = grownRings([r], 0.24);
      expect(g.length).toBe(1);
      const b = loopsBox(g)!;
      for (const [v, want] of [[b[0], -0.24], [b[1], -0.24], [b[2], 10.24], [b[3], 10.24]]) expect(Math.abs(v - want)).toBeLessThan(0.005);
      // Every corner of the grown outline 0.24 from the square (its corners rounded, within the outline's 0.05 mm tolerance).
      for (const p of g[0]) expect(Math.abs(toSides(p, [r]) - 0.24)).toBeLessThan(0.06);
    }
    expect(grownRings([sq], 0)).toEqual([sq]);
  });

  it("closes a notch narrower than twice the room", () => {
    // A 10 × 10 square with a 0.3 mm wide slot 5 mm deep from the top: grown 0.24 the slot is gone.
    const notched: XY[] = [[0, 0], [10, 0], [10, 10], [5.15, 10], [5.15, 5], [4.85, 5], [4.85, 10], [0, 10]];
    const g = grownRings([notched], 0.24);
    expect(g.length).toBe(1);
    expect(farthest(g, grownRings([[[0, 0], [10, 0], [10, 10], [0, 10]]], 0.24))).toBeLessThan(0.06);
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
    // Pushed together they close up by exactly their gap; the room is added all round.
    const pb = baseOutline(cells, 0, false)!;
    expect(Math.abs(pb.width - pb.pushedWidth - (b[1][0] - b[0][1]))).toBeLessThan(0.011);
    const room = baseOutline(cells, 0.24, false)!;
    expect(room.pushedWidth - pb.pushedWidth).toBeCloseTo(0.48, 2);
    expect(room.pushedHeight - pb.pushedHeight).toBeCloseTo(0.48, 2);
    expect(room.width - pb.width).toBeCloseTo(0.48, 2);
  });
});

describe("the puzzle's own pieces pushed together, with room round them", () => {
  const spec = (fit: number, extra: Partial<IslandSpec> = {}): IslandSpec => ({ ...ISLAND_DEFAULTS, bed: [256, 256, 260], land: "all", piece: 35, fit, inPlace: true, ...extra });
  for (const [name, isl] of [
    ["Jura-like", juraLike()],
    ["Arran-like", arranLike()],
  ] as const)
    it(`${name}: the cells traced at the puzzle's fit gap = its meshes pushed together; the room added all round`, () => {
      const p1 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.1));
      expect(p1.cells?.fit).toBe(0.1);
      const own = baseOutline(p1.cells!, 0, true)!;
      expect(farthest(own.built!, p1.footprint!)).toBeLessThan(0.02);
      const full = pushedTogether(p1.pieces, p1.footprint)!;
      expect(farthest(own.pushed!, full.footprint!)).toBeLessThan(0.02);
      expect(Math.abs(own.pushedWidth - full.width)).toBeLessThan(0.02);
      expect(Math.abs(own.pushedHeight - full.height)).toBeLessThan(0.02);
      // With the room: every side that much further out (corners rounded), so 0.48 wider and longer.
      const base = baseOutline(p1.cells!, BASE_ROOM, true)!;
      for (const r of base.pushed!) for (const p of r) expect(Math.abs(toSides(p, own.pushed!) - BASE_ROOM)).toBeLessThan(0.06);
      expect(Math.abs(base.pushedWidth - own.pushedWidth - 2 * BASE_ROOM)).toBeLessThan(0.05);
      expect(Math.abs(base.pushedHeight - own.pushedHeight - 2 * BASE_ROOM)).toBeLessThan(0.05);
      const [w0, h0] = size(own.built!);
      const [w1, h1] = size(base.built!);
      expect(Math.abs(w1 - w0 - 2 * BASE_ROOM)).toBeLessThan(0.05);
      expect(Math.abs(h1 - h0 - 2 * BASE_ROOM)).toBeLessThan(0.05);
      // The pushed size never bigger than as built (both with the room); the parcel carries both.
      expect(base.pushedWidth).toBeLessThanOrEqual(base.width);
      expect(base.pushedHeight).toBeLessThanOrEqual(base.height);
      const at0 = (r: XY[][]) => {
        const b = loopsBox(r)!;
        return r.map((l) => l.map(([x, y]): XY => [x - b[0], y - b[1]]));
      };
      const sent = readPuzzleBase(
        puzzleBaseText({ width: base.width, height: base.height, name, windows: at0(base.built!), pushed: { width: base.pushedWidth, height: base.pushedHeight, windows: at0(base.pushed!) } }),
      )!;
      expect(sent.baseFit).toBeUndefined();
      expect(sent.pushed?.windows?.length).toBe(base.pushed!.length);
    });

  it("a rectangle of sea: the pieces' box pushed together, with the room round it", () => {
    const isl = arranLike();
    const p1 = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, spec(0.1, { seaFill: true, piece: 40 }));
    expect(baseOutline(p1.cells!, BASE_ROOM, false)!.pushed).toBeUndefined();
    const base = baseOutline(p1.cells!, BASE_ROOM, false)!;
    const full = pushedTogether(p1.pieces)!;
    expect(Math.abs(base.pushedWidth - full.width - 2 * BASE_ROOM)).toBeLessThan(0.02);
    expect(Math.abs(base.pushedHeight - full.height - 2 * BASE_ROOM)).toBeLessThan(0.02);
    // The rectangle as built is the area less a little over the fit gap each side, plus the room.
    const cellsWide = p1.cells!.nx * p1.cells!.cell;
    expect(base.width).toBeLessThan(cellsWide + 2 * BASE_ROOM);
    expect(base.width).toBeGreaterThan(cellsWide - 0.5 + 2 * BASE_ROOM);
  });
});

describe("Loch Tarbert", () => {
  it("the inlet in the window's outline is as wide as in the printed puzzle pushed together (350 m channel, ~5 mm/km)", () => {
    const isl = juraLike(350);
    const p = makeIslandPuzzle(isl.grid, isl.sw, isl.width, isl.height, { ...ISLAND_DEFAULTS, bed: [256, 256, 260], land: "all", piece: 35, fit: 0.1, inPlace: true });
    const base = baseOutline(p.cells!, BASE_ROOM, true)!;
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
      // Pushed together the north side comes down a little; the window's inlet is the printed puzzle's, less the room each side.
      expect(inlet(base.pushed!)).toBeGreaterThan(1.0);
      expect(Math.abs(inlet(base.pushed!) - (inlet(printed) - 2 * BASE_ROOM))).toBeLessThan(0.1);
    }
  });
});
