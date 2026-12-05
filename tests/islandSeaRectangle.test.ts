/**
 * A rectangle of sea (pure): the whole area printed, every island held in one rectangular puzzle by the sea round it, the
 * sea flat at the border's level, pieces cut across the sea; a list island keeps its neighbours in a rectangle; land in a
 * `leaveOut` outline (France beside Britain) is never kept; Britain and Ireland's list entry; presets keep the choice.
 */
import { describe, expect, it } from "vitest";
import { gridFrom } from "../src/terrain/elevation";
import { ISLAND_DEFAULTS, islandChecks, keepLand, LEAST_BASE, makeIslandPuzzle, onlyCells, type IslandPuzzle, type IslandSpec } from "../src/terrain/islandPuzzle";
import { nearbyAtFirst, SEA_BELOW, withNearby } from "../src/terrain/islandSea";
import { BRITAIN_AND_IRELAND, ISLANDS } from "../src/terrain/islands";
import { latLonToGrid } from "../src/terrain/osGrid";
import { ISLAND_PRESET_USUAL, readIslandValues } from "../src/terrain/puzzlePresets";
import { outlineSegs } from "./support/outlineGeom";

const sw = { e: 300000, n: 700000 };
const [W, H] = [6000, 4000];
const SPEC: IslandSpec = { ...ISLAND_DEFAULTS, bed: [200, 200, 200] };
const bump = (x: number, y: number, cx: number, cy: number, r: number, h = 200) => Math.max(0, h * (1 - Math.hypot(x - cx, y - cy) / r));
// Three islands far apart (in fractions of the area, x and y from −0.5 to 0.5): a big one and two small ones.
const three = gridFrom(sw, W, H, 25, (e, n) => {
  const [x, y] = [(e - sw.e) / W - 0.5, (n - sw.n) / H - 0.5];
  return Math.max(bump(x, y, -0.15, 0, 0.2), bump(x, y, 0.3, 0.25, 0.06, 80), bump(x, y, 0.32, -0.28, 0.05, 60));
});
const area = (p: IslandPuzzle) => {
  let a = 0;
  for (const q of p.pieces) for (const [ax, ay, bx, by] of outlineSegs(q.bodies[0])) a += (ax * by - bx * ay) / 2;
  return Math.abs(a);
};

describe("a rectangle of sea", () => {
  const p = makeIslandPuzzle(three, sw, W, H, { ...SPEC, seaFill: true });

  it("prints the whole area, with every island joined into one held puzzle", () => {
    // Pieces' undersides cover the rectangle but for the fit gaps between them.
    expect(area(p)).toBeGreaterThan(0.95 * p.width * p.height);
    expect(p.loose).toBe(0);
    expect(p.pieces.length).toBeGreaterThan(5);
    for (const q of p.pieces) expect(q.joints, `piece ${q.name}`).toBeGreaterThanOrEqual(1);
  });

  it("sits the sea flat and flush with the coast, as the border's; a step below it when asked", () => {
    expect(p.sea?.length).toBeGreaterThan(0);
    expect(p.seaLevel).toBeDefined();
    expect(p.seaLevel!).toBeCloseTo(SPEC.base, 9);
    const stepped = makeIslandPuzzle(three, sw, W, H, { ...SPEC, seaFill: true, seaStep: SEA_BELOW });
    expect(stepped.seaLevel!).toBeLessThanOrEqual(SPEC.base - SEA_BELOW + 1e-9);
    expect(stepped.seaLevel!).toBeGreaterThanOrEqual(LEAST_BASE - 1e-9);
    expect(stepped.groundAt(stepped.width * 0.95, stepped.height * 0.5)).toBeCloseTo(stepped.seaLevel!, 6);
    // A point far out at sea, between the small islands, prints at the sea's level.
    expect(p.groundAt(p.width * 0.95, p.height * 0.5)).toBeCloseTo(p.seaLevel!, 6);
    // The big island's top stands on its own heights.
    expect(p.groundAt(p.width * 0.35, p.height * 0.5)).toBeGreaterThan(SPEC.base + 1);
  });

  it("cuts pieces across the sea, not just round the land", () => {
    const sea = p.pieces.filter((q) => {
      // A piece with no vertex above the base is all sea.
      const v = q.bodies[0].vertices;
      for (let i = 2; i < v.length; i += 3) if (v[i] > SPEC.base + 0.01) return false;
      return true;
    });
    expect(sea.length).toBeGreaterThan(0);
  });

  it("fills the bed with the whole rectangle when put together, not just the land", () => {
    const together = makeIslandPuzzle(three, sw, W, H, { ...SPEC, seaFill: true, inPlace: true });
    expect(together.width / together.height).toBeCloseTo(W / H, 2);
    expect(together.origin).toEqual(sw);
    const border = makeIslandPuzzle(three, sw, W, H, { ...SPEC, seaMargin: 5, inPlace: true });
    expect(border.width / border.height).not.toBeCloseTo(W / H, 2);
  });

  it("asks for a base thick enough for the sea to sit below the coast (with a step)", () => {
    expect(islandChecks({ ...SPEC, seaFill: true, base: 1.5, seaStep: SEA_BELOW }).length).toBe(1);
    expect(islandChecks({ ...SPEC, seaFill: true, seaStep: SEA_BELOW })).toEqual([]);
    // Flush, the thinnest base will do.
    expect(islandChecks({ ...SPEC, seaFill: true, base: 1.5 })).toEqual([]);
    expect(islandChecks({ ...SPEC, seaFill: true })).toEqual([]);
    expect(islandChecks({ ...SPEC, seaFill: true, seaStep: 0.1 }).length).toBe(1);
  });

  it("leaves a plain build alone (no sea)", () => {
    const plain = makeIslandPuzzle(three, sw, W, H, SPEC);
    expect(plain.sea).toBeUndefined();
    expect(area(plain)).toBeLessThan(0.3 * plain.width * plain.height);
  });
});

describe("which land a rectangle keeps", () => {
  // A 30 × 20 grid of 100 m cells: an island (keep point), its neighbour island with an apart point, another with none,
  // and "mainland" running off the east edge.
  const [nx, ny, cell] = [30, 20, 100];
  const land = () => {
    const m = new Uint8Array(nx * ny);
    const box = (i0: number, j0: number, i1: number, j1: number) => {
      for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) m[j * nx + i] = 1;
    };
    box(3, 3, 10, 10); // the island
    box(13, 3, 15, 5); // an apart island
    box(13, 13, 15, 15); // another island
    box(26, 2, 29, 17); // mainland
    return m;
  };
  const only = { keep: [{ e: 600, n: 600 }], apart: [{ e: 1400, n: 400 }] };
  const count = (m: Uint8Array, i: number, j: number) => m[j * nx + i];

  it("a list island alone keeps only itself", () => {
    const m = land();
    keepLand(m, nx, ny, "islands", [], onlyCells(only, { e: 0, n: 0 }, cell));
    expect([count(m, 5, 5), count(m, 14, 4), count(m, 14, 14), count(m, 28, 10)]).toEqual([1, 0, 0, 0]);
  });

  it("in a rectangle it keeps every island but the apart one and the mainland", () => {
    const m = land();
    keepLand(m, nx, ny, "islands", [], onlyCells({ ...only, keepOthers: true }, { e: 0, n: 0 }, cell));
    expect([count(m, 5, 5), count(m, 14, 4), count(m, 14, 14), count(m, 28, 10)]).toEqual([1, 0, 1, 0]);
  });

  it("never keeps land in a leaveOut outline, whatever the Land choice", () => {
    const m = land();
    const warnings: string[] = [];
    const leaveOut = [[{ e: 2500, n: -100 }, { e: 3100, n: -100 }, { e: 3100, n: 2100 }, { e: 2500, n: 2100 }]];
    keepLand(m, nx, ny, "all", warnings, onlyCells({ keep: [], leaveOut }, { e: 0, n: 0 }, cell));
    expect([count(m, 5, 5), count(m, 14, 4), count(m, 14, 14), count(m, 28, 10)]).toEqual([1, 1, 1, 0]);
    expect(warnings.some((w) => /neighbouring country/.test(w))).toBe(true);
  });
});

describe("Britain and Ireland", () => {
  const B = BRITAIN_AND_IRELAND;
  const inside = (r: { e: number; n: number }[], p: { e: number; n: number }) => {
    let a = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++)
      if (r[i].n > p.n !== r[j].n > p.n && p.e < r[i].e + ((p.n - r[i].n) * (r[j].e - r[i].e)) / (r[j].n - r[i].n)) a = !a;
    return a;
  };
  const where = (lat: number, lon: number) => {
    const g = latLonToGrid({ lat, lon });
    return B.only!.leaveOut!.map((r) => inside(r, g));
  };
  const inBox = (lat: number, lon: number) => {
    const g = latLonToGrid({ lat, lon });
    return g.e > B.sw.e && g.n > B.sw.n && g.e < B.sw.e + B.width && g.n < B.sw.n + B.height;
  };

  it("keeps its id (old presets load it) and is the first in the list", () => {
    expect(ISLANDS[0]).toBe(B);
    expect(B.id).toBe("great-britain");
  });

  it("covers Britain, all of Ireland, Shetland, Scilly and the Channel Islands", () => {
    for (const [lat, lon] of [
      [60.86, -0.88], // Out Stack
      [52.07, -10.66], // Tearaght
      [51.45, -9.82], // Mizen Head
      [55.38, -7.37], // Malin Head
      [49.87, -6.45], // Bishop Rock
      [52.48, 1.76], // Lowestoft
      [49.2, -2.13], // Jersey
    ])
      expect(inBox(lat, lon), `${lat}, ${lon}`).toBe(true);
  });

  it("leaves France out, the Channel Islands out until ticked, and Ireland in until unticked", () => {
    // [France, Channel Islands, Ireland]
    expect(where(49.72, -1.94)).toEqual([true, false, false]); // Cap de la Hague
    expect(where(50.87, 1.58)).toEqual([true, false, false]); // Cap Gris Nez
    expect(where(49.93, 1.08)).toEqual([true, false, false]); // Dieppe
    expect(where(51.13, 1.31)).toEqual([false, false, false]); // Dover
    expect(where(51.38, 1.45)).toEqual([false, false, false]); // North Foreland
    expect(where(50.57, -1.3)).toEqual([false, false, false]); // Isle of Wight
    expect(where(49.71, -2.2)).toEqual([false, true, false]); // Alderney
    expect(where(49.45, -2.58)).toEqual([false, true, false]); // Guernsey
    expect(where(49.21, -2.13)).toEqual([false, true, false]); // Jersey
    expect(where(53.35, -6.26)).toEqual([false, false, true]); // Dublin
    expect(where(55.29, -6.2)).toEqual([false, false, true]); // Rathlin
    expect(where(55.29, -5.8)).toEqual([false, false, false]); // Mull of Kintyre
    expect(where(55.59, -6.33)).toEqual([false, false, false]); // Islay
    expect(where(54.23, -4.55)).toEqual([false, false, false]); // Isle of Man
    expect(where(52.76, -4.79)).toEqual([false, false, false]); // Bardsey
  });

  it("starts with Ireland ticked and the Channel Islands not", () => {
    const first = nearbyAtFirst(B.only);
    expect([...first]).toEqual(["ireland"]);
    const withFirst = withNearby(B.only, first)!;
    expect(withFirst.leaveOut!.length).toBe(2);
    expect(withFirst.leaveOut).toContain(B.only!.leaveOut![0]);
    expect(withFirst.leaveOut).toContain(B.only!.leaveOut![1]);
    const all = withNearby(B.only, new Set(["ireland", "channel-islands"]))!;
    expect(all.leaveOut).toEqual([B.only!.leaveOut![0]]);
    // France always goes.
    expect(withNearby(B.only, new Set())!.leaveOut!.length).toBe(3);
  });
});

describe("presets", () => {
  it("keep the rectangle of sea, and old presets have none", () => {
    expect(readIslandValues({ ...ISLAND_PRESET_USUAL, seaFill: true }).seaFill).toBe(true);
    expect("seaFill" in readIslandValues({ ...ISLAND_PRESET_USUAL })).toBe(false);
    expect("seaFill" in readIslandValues({ ...ISLAND_PRESET_USUAL, seaFill: "yes" })).toBe(false);
    expect(JSON.stringify(readIslandValues(ISLAND_PRESET_USUAL))).toBe(JSON.stringify(readIslandValues(JSON.parse(JSON.stringify(ISLAND_PRESET_USUAL)))));
  });
});
