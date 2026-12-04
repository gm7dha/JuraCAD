/**
 * The real Isle of Man (tests/support/isleOfMan: the terrain tiles and OpenStreetMap's coastline the Island puzzle
 * window fetches) made as the window makes it, with its usual 10 mm border of sea, laid out and put together: the
 * coastline decides the land, the Calf of Man is an island of its own across Calf Sound (or left out when unticked), and
 * the coast — Langness's narrow peninsula included — stands above the sea all the way to its edge.
 */
import { describe, expect, it } from "vitest";
import { coastMask } from "../src/terrain/coastline";
import { coastFits, ISLAND_DEFAULTS, makeIslandPuzzle, type IslandPuzzle, type IslandSpec } from "../src/terrain/islandPuzzle";
import { nearbyAtFirst, withNearby } from "../src/terrain/islandSea";
import { latLonToGrid } from "../src/terrain/osGrid";
import { ISLE_OF_MAN, isleOfMan } from "./support/isleOfMan";

const area = ISLE_OF_MAN;

async function build(opts: { inPlace?: boolean; calf?: boolean; coast?: boolean } = {}) {
  const { grid, coast } = await isleOfMan();
  const useCoast = opts.coast !== false;
  const coastOk = useCoast ? coastFits(grid, area.sw, area.width, area.height, coast) : undefined;
  const only = withNearby(area.only, opts.calf === false ? new Set<string>() : nearbyAtFirst(area.only));
  const bed: [number, number, number] = [256, 256, 260];
  const spec = { ...ISLAND_DEFAULTS, bed, only, seaMargin: 10, ...(opts.inPlace ? { inPlace: true, keepOut: [], tower: false } : {}) } as IslandSpec;
  return { p: makeIslandPuzzle(grid, area.sw, area.width, area.height, spec, undefined, undefined, useCoast ? coast : undefined, coastOk), coast, coastOk };
}

/** The puzzle's ground (mm) at a place. */
const groundAt = (p: IslandPuzzle, lat: number, lon: number) => {
  const g = latLonToGrid({ lat, lon });
  return p.groundAt((g.e - p.origin.e) * p.k, (g.n - p.origin.n) * p.k);
};
const isSea = (p: IslandPuzzle, z: number) => z <= (p.seaLevel ?? 0) + 1e-6;

/**
 * Of the coastline's land cells (the puzzle's own 0.25 mm grid) inside a box (lat/lon), the share with any of four
 * points inside them (a quarter in from each corner) at the sea's level — land printed as sea.
 */
function flattened(p: IslandPuzzle, coast: [number, number][][], box?: [number, number, number, number]) {
  const cell = Math.min(0.6, Math.max(0.25, Math.sqrt((p.width * p.height) / 700000)));
  const nx = Math.ceil(p.width / cell);
  const ny = Math.ceil(p.height / cell);
  const land = coastMask(coast, p.origin, cell / p.k, nx, ny)!;
  const [a, b] = box ? [latLonToGrid({ lat: box[0], lon: box[1] }), latLonToGrid({ lat: box[2], lon: box[3] })] : [null, null];
  let [cells, flat] = [0, 0];
  for (let j = 1; j < ny - 1; j++)
    for (let i = 1; i < nx - 1; i++) {
      if (!land[j * nx + i]) continue;
      const [e, n] = [p.origin.e + ((i + 0.5) * cell) / p.k, p.origin.n + ((j + 0.5) * cell) / p.k];
      if (a && b && !(e >= a.e && e <= b.e && n >= a.n && n <= b.n)) continue;
      cells++;
      if ([0.25, 0.75].some((u) => [0.25, 0.75].some((v) => isSea(p, p.groundAt((i + u) * cell, (j + v) * cell))))) flat++;
    }
  return { cells, share: flat / Math.max(1, cells) };
}

// The Calf's middle, the middle of Calf Sound, and Langness (its narrow peninsula south of Derbyhaven).
const CALF: [number, number] = [54.0528, -4.8203];
const SOUND: [number, number] = [54.0585, -4.795];
const LANGNESS: [number, number, number, number] = [54.048, -4.64, 54.068, -4.61];

describe("the real Isle of Man", () => {
  it("laid out: the coastline is used; the Calf is its own island across Calf Sound; the coast stands above the sea", async () => {
    const { p, coast, coastOk } = await build();
    expect(coastOk).toBe(true);
    expect(p.coastline).toBe(true);
    expect(p.seaLevel).toBeDefined();
    expect(isSea(p, groundAt(p, ...CALF))).toBe(false);
    expect(isSea(p, groundAt(p, ...SOUND))).toBe(true);
    // The border's water reached half a cell onto the land on its west and south sides: over a quarter of the coast's
    // cells (and much of Langness) were printed at the sea's level.
    expect(flattened(p, coast).share).toBeLessThan(0.03);
    const lang = flattened(p, coast, LANGNESS);
    expect(lang.cells).toBeGreaterThan(100);
    expect(lang.share).toBeLessThan(0.03);
  });

  it("put together: the same", async () => {
    const { p, coast } = await build({ inPlace: true });
    expect(p.coastline).toBe(true);
    expect(isSea(p, groundAt(p, ...CALF))).toBe(false);
    expect(isSea(p, groundAt(p, ...SOUND))).toBe(true);
    expect(flattened(p, coast).share).toBeLessThan(0.03);
    expect(flattened(p, coast, LANGNESS).share).toBeLessThan(0.03);
  });

  it("the Calf unticked: left out (sea in the border)", async () => {
    const { p } = await build({ calf: false });
    expect(isSea(p, groundAt(p, ...CALF))).toBe(true);
    expect(isSea(p, groundAt(p, 54.15, -4.668))).toBe(false);
  });
});
