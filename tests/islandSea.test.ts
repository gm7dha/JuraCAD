/**
 * A border of sea round the island puzzle's coast (pure; its own file for time): every point within the margin of the
 * coast is printed (up to the area's edge), the land keeps its ground, the gap between two islands closer than twice the
 * margin fills with sea, a sea loch closed in by the land prints as sea (never filled as land), every piece is one solid
 * with every dovetail catching, colour bands put the sea on the water filament with every part closed, and nearby small
 * islands of a list island come in only when ticked.
 */
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { bandParts, filaments, GROUND_BROWN, islandBands, mapOnPuzzle, mapRaster, meshCheck, SEA_BLUE, type ColourSpec } from "../src/terrain/colour";
import { gridFrom, heightAt, type HeightGrid } from "../src/terrain/elevation";
import { borderShrinkNote, distanceTransform, featuresForIsland, FLUSH_RISE, flushSeaTop, ISLAND_DEFAULTS, islandChecks, LEAST_BASE, makeIslandPuzzle, type IslandPuzzle, type IslandSpec } from "../src/terrain/islandPuzzle";
import { maskRings, SEA_BELOW, seaBand, seaPreview, withNearby, withSea } from "../src/terrain/islandSea";
import { ISLANDS } from "../src/terrain/islands";
import { closedMesh } from "../src/terrain/waterPart";
import { collides, outlineSegs, SegGrid, type Seg } from "./support/outlineGeom";

const sw = { e: 300000, n: 700000 };
const [W, H] = [6000, 4000];
const SPEC: IslandSpec = { ...ISLAND_DEFAULTS, bed: [200, 200, 200] };
const grid = (h: (x: number, y: number, a: number, e: number, n: number) => number) =>
  gridFrom(sw, W, H, 25, (e, n) => {
    const [x, y] = [(e - sw.e) / W - 0.5, (n - sw.n) / H - 0.5];
    return h(x, y, Math.atan2(y, x), e, n);
  });
// A ragged island well inside the area (so there's room for the border all round), with no islets off it.
const ragged = grid((x, y, a) => Math.max(0, (1 - (Math.hypot(x / 0.33, y / 0.31) + 0.12 * Math.sin(a * 7) + 0.08 * Math.sin(a * 13 + 1) + 0.05 * Math.sin(a * 29))) * 300));
// Two islands 150 m apart (6 mm at this scale, about 0.04 mm per metre… see `gapMm`).
const pair = grid((x, y) => Math.max(0, 200 * (1 - Math.hypot(x + 0.22, y) / 0.2)) + Math.max(0, 200 * (1 - Math.hypot(x - 0.22, y) / 0.2)));
// An island with a round sea loch inside it, closed in (its water below 0 m), and an open inlet on the east.
const withLoch = grid((x, y) => {
  const r = Math.hypot(x / 0.33, y / 0.33);
  if (Math.hypot(x + 0.08, y) < 0.06) return -5;
  if (x > 0.05 && Math.abs(y) < 0.025) return -3;
  return Math.max(0, (1 - r) * 200);
});

const segsOf = (p: IslandPuzzle) => p.pieces.map((q) => outlineSegs(q.bodies[0]));
/** Is (x, y) inside some piece's underside, or within `near` mm of its outline (the fit gaps between pieces)? */
function printedAt(segs: Seg[][], x: number, y: number, near = 0.35): boolean {
  for (const s of segs) {
    let inside = false;
    for (const [ax, ay, bx, by] of s) {
      if (ay > y !== by > y && x < ax + ((y - ay) * (bx - ax)) / (by - ay)) inside = !inside;
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(x - ax - t * dx, y - ay - t * dy) < near) return true;
    }
    if (inside) return true;
  }
  return false;
}
const isLandAt = (g: HeightGrid, p: IslandPuzzle, x: number, y: number) => heightAt(g, p.origin.e + x / p.k, p.origin.n + y / p.k) > SPEC.sea;

/** A piece's underside outline as loops with their signed areas (as islandOneSolid). */
function loopAreas(b: { vertices: ArrayLike<number>; triangles: ArrayLike<number> }): number[] {
  const segs = outlineSegs(b);
  const key = (x: number, y: number) => `${x.toFixed(5)},${y.toFixed(5)}`;
  const up = new Map<string, string>();
  const find = (a: string): string => {
    while (up.get(a) !== a) a = up.get(a)!;
    return a;
  };
  for (const [ax, ay, bx, by] of segs) {
    const [a, c] = [key(ax, ay), key(bx, by)];
    if (!up.has(a)) up.set(a, a);
    if (!up.has(c)) up.set(c, c);
    up.set(find(a), find(c));
  }
  const area = new Map<string, number>();
  for (const [ax, ay, bx, by] of segs) {
    const r = find(key(ax, ay));
    area.set(r, (area.get(r) ?? 0) + (ax * by - bx * ay) / 2);
  }
  return [...area.values()];
}
function oneSolidEach(p: IslandPuzzle, label: string) {
  for (const q of p.pieces) {
    const loops = loopAreas(q.bodies[0]);
    expect(loops.filter((a) => a < 0).length, `${label}: piece ${q.name} in bits`).toBe(1);
    expect(loops.filter((a) => a > 0), `${label}: piece ${q.name} holes`).toEqual([]);
  }
  const O = segsOf(p);
  const G = O.map((s) => new SegGrid(s, 1));
  for (const t of p.tabs) {
    let [d, hit] = [0, false];
    while (d < t.reach + 1 && !hit) {
      d += 0.05;
      hit = collides(O[t.from], G[t.into], -t.dir[0] * d, -t.dir[1] * d);
    }
    expect(hit, `${label}: a dovetail slides out`).toBe(true);
  }
}

describe("the sea band (pure)", () => {
  it("is every non-land cell within the margin, never land, and its rings fill exactly it", () => {
    const [nx, ny] = [60, 40];
    const land = new Uint8Array(nx * ny);
    for (let j = 10; j < 30; j++) for (let i = 10; i < 25; i++) land[j * nx + i] = 1;
    for (let j = 12; j < 28; j++) for (let i = 28; i < 40; i++) land[j * nx + i] = 1;
    const band = seaBand(land, nx, ny, 0.5, 2);
    for (let c = 0; c < nx * ny; c++) if (land[c]) expect(band[c]).toBe(0);
    // The gap between the two (3 cells = 1.5 mm) is all sea; 4 cells off the coast still sea, 6 not.
    for (let j = 12; j < 28; j++) for (let i = 25; i < 28; i++) expect(band[j * nx + i]).toBe(1);
    expect(band[20 * nx + 6]).toBe(1);
    expect(band[20 * nx + 4]).toBe(0);
    // Rings along the cells' edges: an even–odd test at every cell's middle gives the band back.
    const rings = maskRings(band, nx, ny, (i, j) => [i, j]);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        let inside = false;
        for (const r of rings)
          for (let q = 0, p = r.length - 1; q < r.length; p = q++) {
            const [a, b] = [r[q], r[p]];
            if (a[1] > j + 0.5 !== b[1] > j + 0.5 && i + 0.5 < a[0] + ((j + 0.5 - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
          }
        expect(inside ? 1 : 0).toBe(band[j * nx + i]);
      }
  });
  it("none: nothing at all", () => {
    expect(seaBand(new Uint8Array(4).fill(1), 2, 2, 1, 0).every((v) => v === 0)).toBe(true);
    expect(withSea({ lines: [], shapes: [], names: [] }, undefined).shapes).toEqual([]);
  });
});

describe("a border of sea round the coast", () => {
  it("is at least the margin wide all round a ragged coast, the land keeping its ground", () => {
    const p = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 25, seaMargin: 10, seaStep: SEA_BELOW });
    const plain = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 25 });
    expect(p.sea?.length).toBeGreaterThan(0);
    expect(p.seaLevel).toBeDefined();
    // The sea's top (a step asked for): below the base at the coast, on a print layer.
    expect(p.seaLevel!).toBeLessThan(SPEC.base);
    // A clear step: at least SEA_BELOW under the coast (a 0.6 mm step was hardly there on a low coast).
    expect(p.seaLevel!).toBeLessThanOrEqual(SPEC.base - SEA_BELOW + 1e-9);
    expect(p.seaLevel!).toBeGreaterThanOrEqual(SPEC.base - SEA_BELOW - 0.3);
    const segs = segsOf(p);
    // The land on a 0.25 mm raster, and how far each spot is from land and from the sea.
    const r = 0.25;
    const [mx, my] = [Math.floor(p.width / r), Math.floor(p.height / r)];
    const land = new Uint8Array(mx * my);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) land[j * mx + i] = isLandAt(ragged, p, (i + 0.5) * r, (j + 0.5) * r) ? 1 : 0;
    const toLand = distanceTransform(land, mx, my);
    const toSea = distanceTransform(land.map((v) => 1 - v), mx, my);
    let tested = 0;
    for (let j = 4; j < my - 4; j += 3)
      for (let i = 4; i < mx - 4; i += 3) {
        const [x, y] = [(i + 0.5) * r, (j + 0.5) * r];
        const c = j * mx + i;
        if (land[c]) {
          // Land (a little in from the coast): at the ground's height, as without the border.
          if (Math.sqrt(toSea[c]) * r < 1.2) continue;
          expect(p.groundAt(x, y)).toBeCloseTo(plain.groundAt(x, y), 6);
          expect(p.groundAt(x, y)).toBeGreaterThan(p.seaLevel!);
          continue;
        }
        // Sea within the margin (less the gap and a cell or two at the coast): printed, flat at the sea's level.
        const d = Math.sqrt(toLand[c]) * r;
        if (d < 1.5 || d > 9.4) continue;
        tested++;
        expect(printedAt(segs, x, y)).toBe(true);
        expect(p.groundAt(x, y)).toBeCloseTo(p.seaLevel!, 6);
      }
    expect(tested).toBeGreaterThan(1000);
    oneSolidEach(p, "ragged 25 mm with sea");
    // More pieces than the land alone (the sea is cut up too).
    expect(p.pieces.length).toBeGreaterThan(plain.pieces.length);
  });

  it("fills the gap between two islands close together, so they're one puzzle", () => {
    const p = makeIslandPuzzle(pair, sw, W, H, { ...SPEC, piece: 30, seaMargin: 10 });
    const gapMm = 0.04 * W * p.k; // the islands are 0.04 of the area apart at their nearest
    expect(gapMm).toBeLessThan(20);
    const segs = segsOf(p);
    const mid = [p.width / 2, p.height / 2];
    expect(isLandAt(pair, p, mid[0], mid[1])).toBe(false);
    expect(printedAt(segs, mid[0], mid[1])).toBe(true);
    expect(p.loose).toBe(0);
    oneSolidEach(p, "pair with sea");
    const one = makeIslandPuzzle(pair, sw, W, H, { ...SPEC, onePiece: true, inPlace: true, seaMargin: 10 });
    expect(one.pieces.length).toBe(1);
    const apart = makeIslandPuzzle(pair, sw, W, H, { ...SPEC, onePiece: true, inPlace: true });
    expect(apart.pieces.length).toBe(2);
  });

  it("prints a closed-in sea loch and an inlet as sea, never as filled land", () => {
    const p = makeIslandPuzzle(withLoch, sw, W, H, { ...SPEC, piece: 25, seaMargin: 10 });
    const at = (x: number, y: number): [number, number] => [(x + 0.5) * W * p.k - (p.origin.e - sw.e) * p.k, (y + 0.5) * H * p.k - (p.origin.n - sw.n) * p.k];
    const segs = segsOf(p);
    for (const [x, y] of [at(-0.08, 0), at(-0.06, 0.02), at(0.2, 0)]) {
      expect(printedAt(segs, x, y)).toBe(true);
      expect(p.groundAt(x, y)).toBeCloseTo(p.seaLevel!, 6);
    }
    expect(p.warnings.join(" ")).not.toMatch(/filled in/);
    oneSolidEach(p, "loch with sea");
    // Without the border the loch is filled in, as before.
    const plain = makeIslandPuzzle(withLoch, sw, W, H, { ...SPEC, piece: 25 });
    expect(plain.warnings.join(" ")).toMatch(/kept as sea|filled in/);
  });

  it("put together, the box takes in the border", () => {
    const p = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 25, inPlace: true, seaMargin: 10 });
    const plain = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 25, inPlace: true });
    // The land at a smaller scale, the border round it.
    expect(p.k).toBeLessThan(plain.k);
    const xs = p.pieces.flatMap((q) => q.outline.map((pt) => pt[0]));
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThanOrEqual(200);
    const segs = segsOf(p);
    // 9 mm out from the land's west end, the sea is still printed.
    let west = Infinity;
    for (let x = 0; x < p.width; x += 0.25) if (isLandAt(ragged, p, x, p.height / 2)) {
      west = x;
      break;
    }
    expect(printedAt(segs, west - 9, p.height / 2)).toBe(true);
    oneSolidEach(p, "put together with sea");
    // The window says so, with how much smaller (the land is the same land, only scaled down); laid out, nothing changes.
    const said = p.warnings.find((w) => w.includes("border of sea"));
    expect(said).toContain(`${Math.round((1 - p.k / plain.k) * 100)}% smaller`);
    expect(plain.warnings.join(" ")).not.toMatch(/smaller than without/);
    const laid = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 25, seaMargin: 10 });
    expect(laid.warnings.join(" ")).not.toMatch(/smaller than without/);
  });

  it("says how much smaller only when it's worth saying, at the right scales", () => {
    expect(borderShrinkNote(1, 1, 10)).toBeNull();
    expect(borderShrinkNote(0.995, 1, 10)).toBeNull();
    // 5.407 and 5.911 mm per km (the Isle of Man put together on a 256 bed): 1:185,000 instead of 1:169,000.
    expect(borderShrinkNote(0.005407, 0.005911, 10)).toBe(
      "The 10 mm border of sea round the coast takes room on the bed, so the island is printed 9% smaller than without it (1:185,000 instead of 1:169,000). For a bigger island, make the border narrower or untick it.",
    );
  });

  it("colour bands: the sea is its own part on the water filament, every part closed and adding up", () => {
    const spec: IslandSpec = { ...SPEC, piece: 35, seaMargin: 10 };
    const p = makeIslandPuzzle(ragged, sw, W, H, spec);
    const map = mapRaster(mapOnPuzzle(withSea(featuresForIsland({ lines: [], shapes: [], names: [] }, p.k).features, p.sea), p.origin.e, p.origin.n, p.k), p.width, p.height);
    const scale = { z0: spec.base, h0: 0, mmPerM: spec.relief / Math.max(p.high, 1) };
    const cspec: ColourSpec = { mode: "bands", bands: islandBands(p.high), base: GROUND_BROWN, water: SEA_BLUE, layer: 0.2 };
    const waterN = filaments(cspec, map).find((f) => f.colour === SEA_BLUE.toLowerCase())!.n;
    let wetPieces = 0;
    for (const q of p.pieces) {
      const parts = bandParts(q.bodies, q.z0, { spec: cspec, scale, map });
      const whole = meshCheck(q.bodies[0].vertices, q.bodies[0].triangles).volume;
      let sum = 0;
      for (const part of parts) {
        expect(closedMesh(part), `piece ${q.name} filament ${part.filament}`).toBe(true);
        sum += meshCheck(part.vertices, part.triangles).volume;
      }
      expect(Math.abs(sum - whole) / whole).toBeLessThan(1e-8);
      if (parts.some((part) => part.filament === waterN && !part.paint)) wetPieces++;
    }
    // Every piece reaching the sea has its slab of water (pieces lie all round the coast).
    expect(wetPieces).toBeGreaterThan(p.pieces.length / 2);
    // The plain preview paints the sea's top blue.
    const pv = seaPreview(p.pieces[0].bodies, p.seaLevel!);
    expect(pv.col.length).toBe(pv.pos.length);
  });

  it("every piece one solid on rougher coasts (islets, low ragged shores), at 15 and 35 mm", () => {
    const low = grid((x, y, a, e, n) => Math.max(0, (1 - (Math.hypot(x / 0.33, y / 0.31) + 0.12 * Math.sin(a * 9) + 0.07 * Math.sin(a * 23 + 1) + 0.04 * Math.sin(e / 70) * Math.cos(n / 80))) * 25));
    const lumpy = grid((x, y, a, e) => {
      const r = Math.hypot(x / 0.33, y / 0.31) + 0.15 * Math.sin(a * 3);
      return Math.max(0, (1 - r) * 400 + 60 * Math.sin(e / 300) * (1 - r)) + (Math.hypot(x - 0.38, y + 0.36) < 0.04 ? 30 : 0);
    });
    for (const [name, g] of [["low", low], ["lumpy", lumpy]] as const)
      for (const piece of [15, 35]) for (const seed of [1, 2]) oneSolidEach(makeIslandPuzzle(g, sw, W, H, { ...SPEC, piece, seed, seaMargin: 10 }), `${name} ${piece} mm pattern ${seed}`);
  });

  it("with a step asked for, the sea stays a print layer below the coast, however thin the base", () => {
    expect(() => makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 35, base: 1.5, seaMargin: 10, seaStep: SEA_BELOW })).toThrow(/at least 2 mm/);
    for (const base of [2, 2.1, 3])
      for (const pl of [undefined, { layer: 0.28 }, { layer: 0.12 }, { layer: 0.2, first: 0.24 }]) {
        const p = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 35, base, seaMargin: 10, seaStep: SEA_BELOW, ...(pl ? { printLayer: pl } : {}) });
        const layer = pl?.layer ?? 0.2;
        expect(p.seaLevel!, `base ${base} layer ${layer}`).toBeLessThanOrEqual(base - layer + 1e-9);
        expect(p.seaLevel!).toBeGreaterThan(0.9);
        // SEA_BELOW under the coast where the base leaves room, never under the thinnest base for it.
        expect(p.seaLevel!).toBeLessThanOrEqual(Math.max(base - SEA_BELOW, LEAST_BASE + layer) + 1e-9);
        // Nothing of the land is at the sea's level: the plain preview paints only the sea blue.
        for (const q of p.pieces) {
          const v = q.bodies[0].vertices;
          for (let i = 0; i < v.length; i += 3)
            if (isLandAt(ragged, p, v[i], v[i + 1]) && isLandAt(ragged, p, v[i] + 1, v[i + 1]) && isLandAt(ragged, p, v[i] - 1, v[i + 1]) && isLandAt(ragged, p, v[i], v[i + 1] + 1) && isLandAt(ragged, p, v[i], v[i + 1] - 1) && v[i + 2] > 0)
              expect(v[i + 2]).toBeGreaterThanOrEqual(base - 1e-9);
          const pv = seaPreview(q.bodies, p.seaLevel!);
          for (let t = 0; t < pv.pos.length; t += 9)
            if (pv.col[t] < 0.4) for (let k = 0; k < 3; k++) expect(pv.pos[t + k * 3 + 2]).toBeLessThan(base - layer / 2);
        }
      }
  });

  it("with no border, or 0, the puzzle is exactly as before", () => {
    const a = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 30 });
    const b = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 30, seaMargin: 0 });
    expect(b.pieces.map((q) => Array.from(q.bodies[0].vertices))).toEqual(a.pieces.map((q) => Array.from(q.bodies[0].vertices)));
    expect(b.sea).toBeUndefined();
  });
});

describe("the sea flush with the coast (the usual)", () => {
  /** Everything a puzzle's meshes hold, as a short hash. */
  const meshHash = (p: IslandPuzzle) => {
    const h = createHash("sha256");
    for (const q of p.pieces)
      for (const b of q.bodies) {
        h.update(new Float64Array(Array.from(b.vertices)));
        h.update(new Int32Array(Array.from(b.triangles)));
      }
    return h.digest("hex").slice(0, 16);
  };
  const low = grid((x, y, a, e, n) => Math.max(0, (1 - (Math.hypot(x / 0.33, y / 0.31) + 0.12 * Math.sin(a * 9) + 0.07 * Math.sin(a * 23 + 1) + 0.04 * Math.sin(e / 70) * Math.cos(n / 80))) * 25));

  it("puts the sea's top on the print layer at or just under the base, never above the coast", () => {
    expect(flushSeaTop(3)).toBeCloseTo(3, 9);
    expect(flushSeaTop(3.1)).toBeCloseTo(3, 9);
    expect(flushSeaTop(2.5, { layer: 0.12 })).toBeCloseTo(2.4, 9);
    expect(flushSeaTop(3, { layer: 0.12, first: 0.2 })).toBeCloseTo(2.96, 9);
    expect(flushSeaTop(3, { layer: 0.28, first: 0.2 })).toBeCloseTo(3, 9);
  });

  it("the sea's top is the height the land at 0 m prints at: no coast cell below it, the land rising from it", () => {
    const cases: [string, HeightGrid, number, { layer: number; first?: number } | undefined][] = [
      ["ragged", ragged, 3, undefined],
      ["low", low, 2, { layer: 0.12, first: 0.2 }],
      ["low", low, 3, undefined],
    ];
    for (const [name, g, base, pl] of cases) {
          const spec: IslandSpec = { ...SPEC, piece: 25, base, seaMargin: 10, ...(pl ? { printLayer: pl } : {}) };
          expect(islandChecks(spec)).toEqual([]);
          const p = makeIslandPuzzle(g, sw, W, H, spec);
          const what = `${name} base ${base} layers ${pl?.layer ?? 0.2}`;
          expect(p.seaLevel!, what).toBeCloseTo(flushSeaTop(base, pl), 9);
          // Less than a print layer under the base (none at all when the base is on one), never above it.
          expect(p.seaLevel!, what).toBeLessThanOrEqual(base + 1e-9);
          expect(p.seaLevel!, what).toBeGreaterThan(base - (pl?.layer ?? 0.2));
          if (base === 3 && !pl) expect(p.seaLevel!).toBeCloseTo(3, 9);
          // Every corner of every piece above the bed: at the sea's level or above (the land at 0 m a hair above it, the
          // same print layer), so there's no step down at the coast.
          let atSea = 0;
          for (const q of p.pieces) {
            const v = q.bodies[0].vertices;
            for (let i = 2; i < v.length; i += 3) {
              if (v[i] < 1e-9) continue;
              expect(v[i], what).toBeGreaterThanOrEqual(p.seaLevel! - 1e-9);
              if (Math.abs(v[i] - p.seaLevel!) < 1e-6) atSea++;
            }
          }
          expect(atSea).toBeGreaterThan(100);
          // On a raster: land a little in from the coast is at least the base, and as high as without the border
          // wherever it's higher than the hair; sea is exactly the sea's level.
          const plain = makeIslandPuzzle(g, sw, W, H, { ...spec, seaMargin: undefined });
          const r = 0.5;
          for (let y = 2; y < p.height - 2; y += r)
            for (let x = 2; x < p.width - 2; x += r) {
              const land = [[0, 0], [0.6, 0], [-0.6, 0], [0, 0.6], [0, -0.6]].every(([dx, dy]) => isLandAt(g, p, x + dx, y + dy));
              if (!land) continue;
              const z = p.groundAt(x, y);
              expect(z, what).toBeGreaterThanOrEqual(base + FLUSH_RISE - 1e-9);
              expect(z, what).toBeGreaterThan(p.seaLevel!);
              if (plain.groundAt(x, y) > base + FLUSH_RISE + 1e-6) expect(z).toBeCloseTo(plain.groundAt(x, y), 6);
            }
          oneSolidEach(p, what);
        }
  });

  it("colour bands on a low coast: the sea its own water part, the coast still showing, every part closed and adding up", () => {
    for (const fill of [false, true]) {
      const spec: IslandSpec = { ...SPEC, piece: 35, ...(fill ? { seaFill: true } : { seaMargin: 10 }) };
      const p = makeIslandPuzzle(low, sw, W, H, spec);
      const map = mapRaster(mapOnPuzzle(withSea(featuresForIsland({ lines: [], shapes: [], names: [] }, p.k).features, p.sea), p.origin.e, p.origin.n, p.k), p.width, p.height);
      const scale = { z0: spec.base, h0: 0, mmPerM: spec.relief / Math.max(p.high, 1) };
      const cspec: ColourSpec = { mode: "bands", bands: islandBands(p.high), base: GROUND_BROWN, water: SEA_BLUE, layer: 0.2 };
      const waterN = filaments(cspec, map).find((f) => f.colour === SEA_BLUE.toLowerCase())!.n;
      let water = 0;
      let land = 0;
      for (const q of p.pieces) {
        const parts = bandParts(q.bodies, q.z0, { spec: cspec, scale, map });
        const whole = meshCheck(q.bodies[0].vertices, q.bodies[0].triangles).volume;
        let sum = 0;
        for (const part of parts) {
          expect(closedMesh(part), `${fill ? "rectangle" : "border"} piece ${q.name} filament ${part.filament}`).toBe(true);
          const vol = meshCheck(part.vertices, part.triangles).volume;
          sum += vol;
          // The sea's water part reaches the sea's top; the land's parts above it are another filament.
          if (part.filament === waterN && !part.paint) water += vol;
          else if (part.filament !== waterN && part.high > p.seaLevel! - 1e-6) land += vol;
        }
        expect(Math.abs(sum - whole) / whole).toBeLessThan(1e-8);
      }
      expect(water).toBeGreaterThan(0);
      expect(land).toBeGreaterThan(0);
      // The plain preview paints only the sea blue: no land at the sea's level.
      for (const q of p.pieces) {
        const pv = seaPreview(q.bodies, p.seaLevel!);
        for (let t = 0; t < pv.pos.length; t += 9)
          if (pv.col[t] < 0.4) for (let k = 0; k < 3; k++) expect(Math.abs(pv.pos[t + k * 3 + 2] - p.seaLevel!)).toBeLessThan(1e-6);
      }
    }
  });

  it("a step below the coast, when asked, is exactly as v0.141 made it", () => {
    const pinned: [Partial<IslandSpec>, number, string][] = [
      [{ seaMargin: 10 }, 2, "19b9dfa9730253aa"],
      [{ seaFill: true }, 2, "00d1c63b7d6a7fe0"],
      [{ seaFill: true, seaTop: 3, base: 4 }, 3, "7495c7b83f18feed"],
      [{ seaMargin: 8, printLayer: { layer: 0.12 } }, 1.92, "a69fdee5eb38edc1"],
    ];
    for (const [s, level, hash] of pinned) {
      const p = makeIslandPuzzle(ragged, sw, W, H, { ...SPEC, piece: 30, ...s, seaStep: SEA_BELOW } as IslandSpec);
      expect(p.seaLevel!).toBeCloseTo(level, 9);
      expect(meshHash(p), JSON.stringify(s)).toBe(hash);
    }
  });
});

describe("nearby small islands", () => {
  const arran = ISLANDS.find((i) => i.id === "arran")!.only!;
  const skye = ISLANDS.find((i) => i.id === "skye")!.only!;
  it("none ticked: the very same choice of land", () => {
    expect(withNearby(arran, new Set())).toBe(arran);
    expect(withNearby(arran, new Set(["nothing"]))).toBe(arran);
  });
  it("ticked: kept instead of left out, with their own sea points", () => {
    const a = withNearby(arran, new Set(["holy-isle"]))!;
    expect(a.keep.length).toBe(arran.keep.length + 1);
    expect(a.apart!.length).toBe(arran.apart!.length - 1);
    expect(a.sea!.length).toBeGreaterThan(0);
    const s = withNearby(skye, new Set(["raasay"]))!;
    // Raasay's apart point kept, and a point of its own.
    expect(s.keep.length).toBe(skye.keep.length + 2);
    expect(s.apart!.length).toBe(skye.apart!.length - 1);
    // Every nearby island of every list place can be cut away when it isn't ticked: it has an apart point (or an outline left out).
    for (const place of ISLANDS) for (const n of place.only?.nearby ?? []) expect((n.apart?.length ?? 0) + (n.leaveOut?.length ?? 0), `${place.name}: ${n.name}`).toBeGreaterThan(0);
  });
  // A made-up Arran-like island: a big island, a small one 1 km off its east coast joined to it by low ground the data
  // reads just above the sea (a bay closed in between them), and a mainland running off the east edge joined to the small one.
  const isl = gridFrom(sw, W, H, 20, (e, n) => {
    const [x, y] = [e - sw.e, n - sw.n];
    const big = Math.max(0, 400 * (1 - Math.hypot(x - 2000, y - 2000) / 1500));
    const small = Math.max(0, 150 * (1 - Math.hypot(x - 4000, y - 2000) / 350));
    // The sounds north and south of the bay (shallows at 1 m), the bay between at −5 m.
    const sounds = x > 3300 && x < 3800 && (Math.abs(y - 2600) < 120 || Math.abs(y - 1400) < 120) ? 1 : 0;
    const bay = x > 3200 && x < 3800 && Math.abs(y - 2000) < 500 ? -5 : 0;
    const mainland = x > 5600 ? 60 : 0;
    const joinMain = x > 4300 && x < 5700 && Math.abs(y - 2000) < 30 ? 2 : 0;
    return bay < 0 && !sounds ? Math.max(bay, big, small) : Math.max(big, small, sounds, mainland, joinMain);
  });
  const P = (x: number, y: number) => ({ e: sw.e + x, n: sw.n + y });
  const only = { keep: [P(2000, 2000)], apart: [P(4000, 2000)], nearby: [{ id: "small", name: "Small Isle", apart: [0], sea: [P(3500, 2000)] }] };
  it("a ticked islet is kept (the mainland still left out), and the bay between stays sea", () => {
    for (const margin of [0, 10]) {
      const without = makeIslandPuzzle(isl, sw, W, H, { ...SPEC, piece: 30, seaMargin: margin, only });
      const ticked = makeIslandPuzzle(isl, sw, W, H, { ...SPEC, piece: 30, seaMargin: margin, only: withNearby(only, new Set(["small"])) });
      const spanE = (p: IslandPuzzle) => {
        const xs = p.pieces.flatMap((q) => q.outline.map((pt) => pt[0]));
        return Math.max(...xs) / p.k;
      };
      // The islet reaches 4.35 km, the mainland past 5.6 km.
      expect(spanE(without)).toBeLessThan(3900 + (margin * 1.2) / without.k);
      expect(spanE(ticked)).toBeGreaterThan(4200);
      expect(spanE(ticked), `margin ${margin}`).toBeLessThan(5400 + (margin * 1.05) / ticked.k);
      // The bay: sea (no ground over it), not filled land.
      const [bx, by] = [(sw.e + 3575 - ticked.origin.e) * ticked.k, (sw.n + 2000 - ticked.origin.n) * ticked.k];
      if (margin) expect(ticked.groundAt(bx, by)).toBeCloseTo(ticked.seaLevel!, 6);
      else expect(printedAt(segsOf(ticked), bx, by, 0)).toBe(false);
    }
  });
});
