/**
 * Scotland and its isles (the owner's wish): the list entry's rectangle and the outlines that cut England and Ireland away;
 * a very big area's lochs fetched in pieces (lochTiles.ts); the sea's top at a set height so the puzzle sits flush in a
 * base board; what goes to JuraCUT to make that base (juraLink.ts's puzzle-base parcel).
 */
import { describe, expect, it } from "vitest";
import { gridFrom, zoomFor, areaProblem, tilesFor, MAX_TILES } from "../src/terrain/elevation";
import { baseForSeaTop, featuresForIsland, ISLAND_DEFAULTS, islandChecks, keepLand, makeIslandPuzzle, onlyCells, seaTopOn, type IslandSpec } from "../src/terrain/islandPuzzle";
import { nearbyAtFirst, SEA_BELOW, withNearby } from "../src/terrain/islandSea";
import { ISLANDS, MARKS_MOST, placeArea, SCOTLAND } from "../src/terrain/islands";
import { latLonToGrid } from "../src/terrain/osGrid";
import { coastTiles, coastTolerance, needsTiles } from "../src/terrain/coastTiles";
import { LEAST_BIG_LOCH, lochFeatures, lochLeastArea, lochPerimeter, lochsFrom, lochTileQuery, readLochTile, stitchLochs } from "../src/terrain/lochTiles";
import { OverpassError } from "../src/terrain/overpass";
import { ISLAND_MOST } from "../src/terrain/islandArea";
import { MOST_OUTLINE_POINTS, puzzleBaseText, readMessage, readPuzzleBase } from "../src/link/juraLink";
import { cardDetails } from "../src/terrain/baseDetails";
import { ISLAND_PRESET_USUAL, readIslandValues } from "../src/terrain/puzzlePresets";

const inside = (r: { e: number; n: number }[], p: { e: number; n: number }) => {
  let a = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++)
    if (r[i].n > p.n !== r[j].n > p.n && p.e < r[i].e + ((p.n - r[i].n) * (r[j].e - r[i].e)) / (r[j].n - r[i].n)) a = !a;
  return a;
};
const S = SCOTLAND;

describe("Scotland and its isles", () => {
  // [England, Ireland, St Kilda] (Shetland's outline is tested below).
  const where = (lat: number, lon: number) => S.only!.leaveOut!.slice(0, 3).map((r) => inside(r, latLonToGrid({ lat, lon })));
  const inBox = (lat: number, lon: number) => {
    const g = latLonToGrid({ lat, lon });
    return g.e > S.sw.e && g.n > S.sw.n && g.e < S.sw.e + S.width && g.n < S.sw.n + S.height;
  };

  it("is in the list, after Britain and Ireland, and its area can be fetched", () => {
    expect(ISLANDS[1]).toBe(S);
    expect(S.start).toEqual({ seaFill: true, lochs: true });
    const z = zoomFor(S.sw, S.width, S.height);
    expect(areaProblem(S.sw, S.width, S.height, ISLAND_MOST, z)).toBeNull();
    expect(tilesFor(S.sw, S.width, S.height, z).length).toBeLessThanOrEqual(MAX_TILES);
    expect(needsTiles(S.width, S.height)).toBe(true);
    expect(Math.max(S.width, S.height)).toBeGreaterThan(MARKS_MOST);
    // Its coastline is kept to within 50 m (a fifth of a millimetre's worth on the puzzle is ~14 times that).
    expect(coastTolerance(S.width, S.height)).toBe(50);
    expect(coastTiles(S.sw, S.width, S.height).length).toBeLessThan(60);
  });

  it("reaches every corner of Scotland's isles, and not Rockall or the Isle of Man", () => {
    for (const [name, lat, lon] of [
      ["Mull of Galloway", 54.6346, -4.857],
      ["Out Stack", 60.8596, -0.8746],
      ["Bound Skerry", 60.4239, -0.7194],
      ["Soay, St Kilda", 57.818, -8.633],
      ["North Rona", 59.12, -5.82],
      ["Sula Sgeir", 59.097, -6.16],
      ["Fair Isle", 59.53, -1.63],
      ["Foula", 60.13, -2.07],
      ["Barra Head", 56.78, -7.65],
      ["Buchan Ness", 57.47, -1.77],
    ] as const)
      expect(inBox(lat, lon), name).toBe(true);
    expect(inBox(57.596, -13.687)).toBe(false); // Rockall
    expect(inBox(54.416, -4.368)).toBe(false); // Point of Ayre, Isle of Man
  });

  it("cuts England away along the Border, Ireland across the North Channel, St Kilda only when unticked", () => {
    // [England, Ireland, St Kilda]
    expect(where(54.89, -2.93)).toEqual([true, false, false]); // Carlisle
    expect(where(55.77, -2.0)).toEqual([true, false, false]); // Berwick-upon-Tweed
    expect(where(55.67, -1.8)).toEqual([true, false, false]); // Lindisfarne
    expect(where(54.71, -3.5)).toEqual([true, false, false]); // Maryport
    expect(where(55.3, -2.1)).toEqual([true, false, false]); // Otterburn (Northumberland)
    expect(where(54.9937, -3.0656)).toEqual([false, false, false]); // Gretna
    expect(where(55.0016, -3.0614)).toEqual([false, false, false]); // Gretna Green
    expect(where(54.99, -2.98)).toEqual([true, false, false]); // Longtown side of the Esk
    expect(where(55.86, -2.08)).toEqual([false, false, false]); // Eyemouth
    expect(where(55.6, -2.43)).toEqual([false, false, false]); // Kelso
    expect(where(55.33, -2.6)).toEqual([false, false, false]); // Hawick moors, north of the Cheviots
    expect(where(54.97, -3.26)).toEqual([false, false, false]); // Annan
    expect(where(54.9, -3.6)).toEqual([false, false, false]); // Southerness
    expect(where(54.65, -4.86)).toEqual([false, false, false]); // Mull of Galloway
    expect(where(55.2, -6.2)).toEqual([false, true, false]); // Ballycastle (Antrim)
    expect(where(55.38, -7.37)).toEqual([false, true, false]); // Malin Head (Donegal)
    expect(where(54.6, -5.93)).toEqual([false, true, false]); // Belfast
    expect(where(55.31, -5.8)).toEqual([false, false, false]); // Mull of Kintyre
    expect(where(55.25, -5.11)).toEqual([false, false, false]); // Ailsa Craig
    expect(where(56.5, -6.88)).toEqual([false, false, false]); // Tiree
    expect(where(57.81, -8.58)).toEqual([false, false, true]); // Hirta
    // St Kilda is in at first; unticked it goes too. England and Ireland always go.
    expect([...nearbyAtFirst(S.only)]).toEqual(["st-kilda", "shetland"]);
    expect(withNearby(S.only, nearbyAtFirst(S.only))!.leaveOut!.length).toBe(2);
    expect(withNearby(S.only, new Set(["shetland"]))!.leaveOut!.length).toBe(3);
    expect(withNearby(S.only, new Set())!.leaveOut!.length).toBe(4);
  });
});

describe("Scotland with or without Shetland (and St Kilda)", () => {
  const g = (lat: number, lon: number) => latLonToGrid({ lat, lon });
  const inArea = (a: { sw: { e: number; n: number }; width: number; height: number }, lat: number, lon: number) => {
    const p = g(lat, lon);
    return p.e > a.sw.e && p.n > a.sw.n && p.e < a.sw.e + a.width && p.n < a.sw.n + a.height;
  };
  const SHETLAND: [string, number, number][] = [
    ["Out Stack", 60.8596, -0.8746],
    ["Bound Skerry", 60.4239, -0.7194],
    ["Lerwick", 60.155, -1.145],
    ["Sumburgh Head", 59.855, -1.275],
    ["Fair Isle", 59.53, -1.63],
    ["Fair Isle's south end", 59.505, -1.65],
    ["Foula", 60.13, -2.07],
  ];
  const REST: [string, number, number][] = [
    ["North Ronaldsay's north end", 59.393, -2.42],
    ["Dennis Head", 59.389, -2.374],
    ["Kirkwall", 58.98, -2.96],
    ["Copinsay", 58.9, -2.67],
    ["North Rona", 59.124, -5.82],
    ["Sula Sgeir", 59.098, -6.161],
    ["Sule Skerry", 59.084, -4.406],
    ["Cape Wrath", 58.625, -5.0],
    ["Keith Inch (Peterhead)", 57.4964, -1.7738],
    ["Buchan Ness", 57.47, -1.77],
    ["Mull of Galloway", 54.6346, -4.857],
    ["Eyemouth", 55.87, -2.09],
    ["Barra Head", 56.787, -7.663],
    ["Haskeir", 57.693, -7.708],
    ["Monach Isles' Shillay", 57.525, -7.698],
    ["Flannan Isles", 58.289, -7.643],
  ];

  it("is in at first, and then the area is just as before", () => {
    const first = nearbyAtFirst(S.only);
    expect(first.has("shetland")).toBe(true);
    const a = placeArea(S, first);
    expect(a.sw).toBe(S.sw);
    expect([a.width, a.height]).toEqual([478000, 698000]);
    expect(S.sw).toEqual({ e: -2000, n: 526000 });
    // What the puzzle is made with: England and Ireland left out, as before (the very same outlines).
    const only = withNearby(S.only, first)!;
    expect(only.leaveOut).toEqual([S.only!.leaveOut![0], S.only!.leaveOut![1]]);
    expect(only.leaveOut![0]).toBe(S.only!.leaveOut![0]);
    expect(only.keep).toEqual([]);
    expect(only.apart).toEqual([]);
    expect(only.sea).toBeUndefined();
  });

  it("no other island's area changes with its ticks", () => {
    for (const isl of ISLANDS.filter((i) => i !== S)) {
      for (const chosen of [new Set<string>(), nearbyAtFirst(isl.only), new Set((isl.only?.nearby ?? []).map((n) => n.id))]) {
        const a = placeArea(isl, chosen);
        expect(a.sw, isl.id).toBe(isl.sw);
        expect([a.width, a.height], isl.id).toEqual([isl.width, isl.height]);
      }
    }
  });

  it("left out, the area ends just north of Orkney and east of Peterhead, and the rest prints bigger", () => {
    const a = placeArea(S, new Set(["st-kilda"]));
    expect(a.sw).toEqual(S.sw);
    expect(a.sw.n + a.height).toBe(1061000);
    expect(a.sw.e + a.width).toBe(419000);
    for (const [name, lat, lon] of SHETLAND) expect(inArea(a, lat, lon), name).toBe(false);
    for (const [name, lat, lon] of [...REST, ["Soay, St Kilda", 57.818, -8.633] as [string, number, number]]) expect(inArea(a, lat, lon), name).toBe(true);
    // Every remaining extreme at least 4 km inside the edges.
    for (const [name, lat, lon] of REST) {
      const p = g(lat, lon);
      expect(a.sw.n + a.height - p.n, name).toBeGreaterThan(4000);
      expect(a.sw.e + a.width - p.e, name).toBeGreaterThan(4000);
    }
    // Still taller than wide, so the scale goes up by the heights' ratio: about 30%.
    expect(a.height).toBeGreaterThan(a.width);
    expect(S.height / a.height).toBeGreaterThan(1.28);
    // Its heights and coastline are fetched for the smaller box; coastline pieces kept for the whole of Scotland serve.
    const z = zoomFor(a.sw, a.width, a.height);
    expect(areaProblem(a.sw, a.width, a.height, ISLAND_MOST, z)).toBeNull();
    expect(tilesFor(a.sw, a.width, a.height, z).length).toBeLessThanOrEqual(MAX_TILES);
    expect(coastTolerance(a.width, a.height)).toBe(coastTolerance(S.width, S.height));
    const all = new Set(coastTiles(S.sw, S.width, S.height).map((t) => t.box));
    expect(coastTiles(a.sw, a.width, a.height).every((t) => all.has(t.box))).toBe(true);
    // Shetland is in the outline left out too (Fair Isle and Foula with it), not Orkney, North Rona or the mainland.
    const only = withNearby(S.only, new Set(["st-kilda"]))!;
    const ring = only.leaveOut![2];
    for (const [name, lat, lon] of SHETLAND) expect(inside(ring, g(lat, lon)), name).toBe(true);
    for (const [name, lat, lon] of REST) expect(inside(ring, g(lat, lon)), name).toBe(false);
  });

  it("St Kilda left out brings the west side in to the Outer Hebrides", () => {
    const a = placeArea(S, new Set(["shetland"]));
    expect(a.sw).toEqual({ e: 49000, n: 526000 });
    expect(a.sw.e + a.width).toBe(476000);
    expect(a.sw.n + a.height).toBe(1224000);
    expect(inArea(a, 57.818, -8.633)).toBe(false); // Soay
    expect(inArea(a, 57.815, -8.57)).toBe(false); // Hirta
    for (const [name, lat, lon] of REST) {
      expect(inArea(a, lat, lon), name).toBe(true);
      expect(g(lat, lon).e - a.sw.e, name).toBeGreaterThan(4000);
    }
    // Both left out.
    const b = placeArea(S, new Set());
    expect([b.sw.e, b.sw.n, b.sw.e + b.width, b.sw.n + b.height]).toEqual([49000, 526000, 419000, 1061000]);
  });

  it("keeps Orkney and the rest when Shetland's land is in the area loaded", () => {
    // Land on a 2 km grid over the north (the area as it was): Orkney, North Ronaldsay, Shetland, Fair Isle, Foula.
    const sw = { e: 300000, n: 980000 };
    const cell = 2000;
    const [nx, ny] = [90, 120];
    const spots: [string, number, number, boolean][] = [
      ["Kirkwall", 58.98, -2.96, true],
      ["North Ronaldsay", 59.37, -2.43, true],
      ["Lerwick", 60.155, -1.145, false],
      ["Fair Isle", 59.535, -1.62, false],
      ["Foula", 60.13, -2.07, false],
    ];
    const at = (lat: number, lon: number) => {
      const p = g(lat, lon);
      return [Math.floor((p.e - sw.e) / cell), Math.floor((p.n - sw.n) / cell)];
    };
    const make = () => {
      const m = new Uint8Array(nx * ny);
      for (const [, lat, lon] of spots) {
        const [i, j] = at(lat, lon);
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) m[(j + dj) * nx + i + di] = 1;
      }
      return m;
    };
    const kept = (m: Uint8Array) => spots.map(([, lat, lon]) => {
      const [i, j] = at(lat, lon);
      return m[j * nx + i] === 1;
    });
    const without = make();
    keepLand(without, nx, ny, "all", [], onlyCells(withNearby(S.only, new Set(["st-kilda"]))!, sw, cell));
    expect(kept(without)).toEqual(spots.map((s) => s[3]));
    const withIt = make();
    keepLand(withIt, nx, ny, "all", [], onlyCells(withNearby(S.only, nearbyAtFirst(S.only))!, sw, cell));
    expect(kept(withIt)).toEqual([true, true, true, true, true]);
  });

  it("presets keep it left out, and older ones have it in", () => {
    const off = readIslandValues({ ...ISLAND_PRESET_USUAL, islandId: "scotland", nearby: ["st-kilda"], nearbyOff: ["shetland"] });
    expect(off.nearby).toEqual(["st-kilda"]);
    expect(off.nearbyOff).toEqual(["shetland"]);
    const a = placeArea(S, new Set(off.nearby));
    expect(a.sw.n + a.height).toBe(1061000);
    // Saved with St Kilda left out before Shetland was offered: Shetland comes in, as it always was.
    const old = readIslandValues({ ...ISLAND_PRESET_USUAL, islandId: "scotland", nearby: [], nearbyOff: ["st-kilda"] });
    expect(old.nearby).toEqual(["shetland"]);
    expect(placeArea(S, new Set(old.nearby)).sw.e).toBe(49000);
    expect(placeArea(S, new Set(old.nearby)).height).toBe(698000);
    // Round trip through a file's JSON.
    const back = readIslandValues(JSON.parse(JSON.stringify(off)));
    expect(back.nearby).toEqual(["st-kilda"]);
    expect(back.nearbyOff).toEqual(["shetland"]);
  });
});

describe("a very big area's lochs, in pieces", () => {
  it("fetches only lochs big enough to show, by their outline's length", () => {
    const least = lochLeastArea(S.width, S.height);
    // A quarter of LEAST_BIG_LOCH mm² on a 250 mm print of Scotland: about a square kilometre.
    expect(least).toBeGreaterThan(0.8e6);
    expect(least).toBeLessThan(1.2e6);
    const p = lochPerimeter(least);
    expect(p).toBeLessThanOrEqual(2 * Math.sqrt(Math.PI * least));
    expect(p % 500).toBe(0);
    const q = lochTileQuery({ i: -3, j: 56, box: "56,-6,57,-4" }, p);
    expect(q).toContain(`(if:length()>${p})`);
    expect(q).toContain('way["natural"="water"](56,-6,57,-4)');
    expect(q).toContain('relation["type"="multipolygon"]["landuse"="reservoir"]');
    expect(q).toContain("(._;>;);out qt;");
  });

  // A pretend tile: a big loch (with an island), a small one, a river's water, all in the Great Glen.
  const box = (lat: number, lon: number, dLat: number, dLon: number) => [
    [lat, lon],
    [lat, lon + dLon],
    [lat + dLat, lon + dLon],
    [lat + dLat, lon],
  ];
  const osm = (shapes: { id: number; tags: string; pts: number[][]; holes?: number[][][] }[]) => {
    let nid = 1;
    const nodes: string[] = [];
    const way = (wid: number, pts: number[][], tags: string) => {
      const ids = pts.map(([la, lo]) => {
        nodes.push(`<node id="${nid}" lat="${la}" lon="${lo}"/>`);
        return nid++;
      });
      return `<way id="${wid}">${[...ids, ids[0]].map((r) => `<nd ref="${r}"/>`).join("")}${tags}</way>`;
    };
    const ways: string[] = [];
    const rels: string[] = [];
    for (const s of shapes) {
      if (!s.holes) ways.push(way(s.id, s.pts, s.tags));
      else {
        ways.push(way(s.id * 10, s.pts, ""));
        s.holes.forEach((h, k) => ways.push(way(s.id * 10 + k + 1, h, "")));
        rels.push(`<relation id="${s.id}"><member type="way" ref="${s.id * 10}" role="outer"/>${s.holes.map((_, k) => `<member type="way" ref="${s.id * 10 + k + 1}" role="inner"/>`).join("")}<tag k="type" v="multipolygon"/>${s.tags}</relation>`);
      }
    }
    return `<?xml version="1.0"?><osm version="0.6">${nodes.join("")}${ways.join("")}${rels.join("")}</osm>`;
  };
  const water = '<tag k="natural" v="water"/>';
  const text = osm([
    { id: 1, tags: water, pts: box(57.2, -4.6, 0.04, 0.1), holes: [box(57.215, -4.56, 0.01, 0.02)] },
    { id: 2, tags: water, pts: box(57.3, -4.5, 0.002, 0.003) },
    { id: 3, tags: water + '<tag k="water" v="river"/>', pts: box(57.1, -4.4, 0.03, 0.08) },
  ]);

  it("reads a tile's lochs onto the grid, the small ones and rivers left out, islands kept", () => {
    const lines = readLochTile(200, text, 50, 1e6);
    const lochs = lochsFrom(lines);
    expect(lochs.length).toBe(1);
    expect(lochs[0].length).toBe(2);
    // The second time through (two tiles both holding it) it's kept once.
    expect(stitchLochs([lines, lines]).length).toBe(1);
    expect(readLochTile(200, '<?xml version="1.0"?><osm version="0.6"></osm>', 50, 1e6)).toEqual([]);
    expect(() => readLochTile(504, "", 50, 1e6)).toThrow(/busy/);
    // A server that can't read the query ends only its own lane of the race.
    let err: unknown = null;
    try {
      readLochTile(400, "", 50, 1e6);
    } catch (e) {
      err = e;
    }
    expect(err instanceof OverpassError).toBe(true);
    expect((err as OverpassError).everyServer).toBe(false);
  });

  it("presses lochs of half a square millimetre in, smaller than other maps' lochs", () => {
    const lochs = stitchLochs([readLochTile(200, text, 50, 1e4)]);
    expect(lochs.length).toBe(2);
    const f = lochFeatures(lochs);
    expect(f.shapes.every((s) => s.kind === "water" && s.least === LEAST_BIG_LOCH)).toBe(true);
    // The big loch: ~4.4 × 6 km ≈ 26 km²; the small one ~0.04 km². At Scotland's scale (1 mm ≈ 2.8 km) the big one shows.
    const k = 1 / 2800;
    expect(featuresForIsland(f, k).features.shapes.length).toBe(1);
    // A loch of 2 mm² is kept here (the usual floor would drop it).
    const k2 = Math.sqrt(2 / 26e6);
    expect(featuresForIsland(f, k2).features.shapes.length).toBe(1);
  });
});

describe("a sea that sits flush in a base board", () => {
  const sw = { e: 300000, n: 700000 };
  const [W, H] = [6000, 4000];
  const SPEC: IslandSpec = { ...ISLAND_DEFAULTS, bed: [200, 200, 200] };
  const bump = (x: number, y: number, cx: number, cy: number, r: number, h = 200) => Math.max(0, h * (1 - Math.hypot(x - cx, y - cy) / r));
  const grid = gridFrom(sw, W, H, 25, (e, n) => {
    const [x, y] = [(e - sw.e) / W - 0.5, (n - sw.n) / H - 0.5];
    return Math.max(bump(x, y, -0.15, 0, 0.2), bump(x, y, 0.3, 0.25, 0.06, 80));
  });

  it("puts the sea's top on the print layer nearest the height asked, the base level with it (or a step above)", () => {
    expect(seaTopOn(3)).toBeCloseTo(3, 9);
    expect(seaTopOn(3.05)).toBeCloseTo(3, 9);
    expect(seaTopOn(3.13)).toBeCloseTo(3.2, 9);
    expect(seaTopOn(3, { layer: 0.28, first: 0.2 })).toBeCloseTo(3.0, 9);
    expect(seaTopOn(3, { layer: 0.12 })).toBeCloseTo(3.0, 9);
    expect(baseForSeaTop(3)).toBeCloseTo(3, 9);
    expect(baseForSeaTop(3.05)).toBeCloseTo(3, 9);
    expect(baseForSeaTop(3, undefined, SEA_BELOW)).toBeCloseTo(3 + SEA_BELOW, 9);
  });

  it("prints the sea's flat top exactly there", () => {
    const p = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaFill: true, seaTop: 3, base: baseForSeaTop(3) });
    expect(p.seaLevel).toBeCloseTo(3, 6);
    expect(p.groundAt(p.width * 0.95, p.height * 0.5)).toBeCloseTo(3, 6);
    // The land stands on its own heights, from the sea's level up (flush: the base is the sea's height).
    expect(p.groundAt(p.width * 0.35, p.height * 0.5)).toBeGreaterThan(4);
    for (const q of p.pieces) {
      const v = q.bodies[0].vertices;
      for (let i = 2; i < v.length; i += 3) if (v[i] > 0.5) expect(v[i]).toBeGreaterThanOrEqual(3 - 1e-9);
    }
    // With a border of sea too.
    const b = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaMargin: 6, seaTop: 4.55, base: baseForSeaTop(4.55) });
    expect(b.seaLevel).toBeCloseTo(4.6, 6);
    // A step below the coast, as v0.141 had it.
    const st = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaFill: true, seaStep: SEA_BELOW, seaTop: 3, base: baseForSeaTop(3, undefined, SEA_BELOW) });
    expect(st.seaLevel).toBeCloseTo(3, 6);
    // Without it: flush with the coast.
    const usual = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaFill: true });
    expect(usual.seaLevel).toBeCloseTo(SPEC.base, 9);
    const usualStep = makeIslandPuzzle(grid, sw, W, H, { ...SPEC, seaFill: true, seaStep: SEA_BELOW });
    expect(usualStep.seaLevel).toBeLessThanOrEqual(SPEC.base - SEA_BELOW + 1e-9);
  });

  it("asks for sea round it and a base standing above it", () => {
    expect(islandChecks({ ...SPEC, seaTop: 3, base: 4 })[0]).toMatch(/sea round it/);
    expect(islandChecks({ ...SPEC, seaFill: true, seaTop: 3, base: 3, seaStep: SEA_BELOW })[0]).toMatch(/at least 3.2 mm/);
    expect(islandChecks({ ...SPEC, seaFill: true, seaTop: 3, base: 3 })).toEqual([]);
    expect(islandChecks({ ...SPEC, seaFill: true, seaTop: 3, base: 2.8 })[0]).toMatch(/at least 3 mm/);
    expect(islandChecks({ ...SPEC, seaFill: true, seaTop: 3, base: 4 })).toEqual([]);
    expect(islandChecks({ ...SPEC, seaFill: true, seaTop: 40, base: 41 })[0]).toMatch(/between/);
  });

  it("is kept in presets, and old presets have none", () => {
    expect(readIslandValues({ ...ISLAND_PRESET_USUAL, seaTop: 3 }).seaTop).toBe(3);
    expect("seaTop" in readIslandValues({ ...ISLAND_PRESET_USUAL })).toBe(false);
    expect("seaTop" in readIslandValues({ ...ISLAND_PRESET_USUAL, seaTop: "3" })).toBe(false);
    // The step below the coast: kept when saved; an older preset (or none saved) is flush, as the owner asked.
    expect(readIslandValues({ ...ISLAND_PRESET_USUAL, seaStep: 1 }).seaStep).toBe(1);
    expect("seaStep" in readIslandValues({ ...ISLAND_PRESET_USUAL })).toBe(false);
    expect("seaStep" in readIslandValues({ ...ISLAND_PRESET_USUAL, seaStep: 9 })).toBe(false);
  });
});

describe("the base JuraCUT makes", () => {
  it("goes as a puzzle-base parcel, checked on the way in", () => {
    const text = puzzleBaseText({ width: 168.2, height: 246, seaTop: 3, name: "Scotland", details: "57°00' N 4°00' W", islandId: "scotland", outline: [[[0, 0], [10, 0], [10, 10]]] });
    const b = readPuzzleBase(text)!;
    expect(b).toEqual({ width: 168.2, height: 246, seaTop: 3, name: "Scotland", details: "57°00' N 4°00' W", islandId: "scotland", outline: [[[0, 0], [10, 0], [10, 10]]] });
    expect(readPuzzleBase("{}")).toBeNull();
    expect(readPuzzleBase("not json")).toBeNull();
    expect(readPuzzleBase(puzzleBaseText({ width: -1, height: 5, name: "x" }))).toBeNull();
    expect(readPuzzleBase(puzzleBaseText({ width: 10, height: 5, name: "x", islandId: "../evil" }))!.islandId).toBeUndefined();
    const many = Array.from({ length: MOST_OUTLINE_POINTS + 5 }, (_, i): [number, number] => [i % 100, i / 100]);
    expect(readPuzzleBase(puzzleBaseText({ width: 10, height: 5, name: "x", outline: [many] }))!.outline).toBeUndefined();
    const m = readMessage({ type: "parcel", tab: "t", parcel: { id: "p", from: "juracad", to: "juracut", name: "Scotland", kind: "puzzle-base", content: text } });
    expect(m && m.type === "parcel" && m.parcel.kind).toBe("puzzle-base");
  });

  it("names where it is and its highest summit, as the island cards do", () => {
    expect(cardDetails(56.82, -4.2, { name: "Ben Nevis", height: 1345 }, 1344.6)).toBe("56.8° N  ·  4.2° W   ·   BEN NEVIS 1,345 m");
  });
});
