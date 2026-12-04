/**
 * A big area's coastline in pieces (pure): tiles cover the area and skip what misses it, an `out geom` answer is read
 * (and errors said plainly), ways are made simpler keeping their ends, copies of a way fetched with two tiles are kept
 * once and ways cut across tiles join up into the right land, a failing tile is asked again, one that keeps failing
 * gives a clear message, kept tiles aren't fetched, and an empty tile isn't kept.
 */
import { describe, expect, it } from "vitest";
import { coastMask } from "../src/terrain/coastline";
import { coastTiles, coastTolerance, fetchCoastTiles, needsTiles, readCoastWays, simplifyLine, stitchTiles, tileQuery, tileTouches, type CoastTile } from "../src/terrain/coastTiles";
import { BRITAIN_AND_IRELAND } from "../src/terrain/islands";
import { gridToLatLon, latLonToGrid, type LatLon } from "../src/terrain/osGrid";
import { askOverpass, OverpassError } from "../src/terrain/overpass";

type XY = [number, number];
const B = BRITAIN_AND_IRELAND;

/** An `out geom` answer for ways given as lat/lon lists. */
const answer = (ways: LatLon[][]) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<osm version="0.6" generator="Overpass API">\n` +
  ways
    .map(
      (w, k) =>
        `<way id="${k + 1}">\n  <bounds minlat="0" minlon="0" maxlat="0" maxlon="0"/>\n` +
        w.map((p, q) => `  <nd ref="${k * 1000 + q}" lat="${p.lat.toFixed(7)}" lon="${p.lon.toFixed(7)}"/>`).join("\n") +
        `\n</way>`,
    )
    .join("\n") +
  `\n</osm>\n`;

describe("tiles", () => {
  it("are only for areas too big for one request", () => {
    expect(needsTiles(B.width, B.height)).toBe(true);
    expect(needsTiles(105_000, 70_000)).toBe(false);
  });

  it("cover all of Britain and Ireland, leaving out the corners of its latitude/longitude box", () => {
    const tiles = coastTiles(B.sw, B.width, B.height);
    expect(tiles.length).toBeGreaterThan(80);
    expect(tiles.length).toBeLessThan(110);
    const covered = (lat: number, lon: number) =>
      tiles.some((t) => {
        const [s, w, n, e] = t.box.split(",").map(Number);
        return lat >= s && lat < n && lon >= w && lon < e;
      });
    // Every point of the area (and its margin) is in some tile.
    for (let a = 0; a <= 20; a++)
      for (let b = 0; b <= 20; b++) {
        const p = gridToLatLon({ e: B.sw.e + (B.width * a) / 20, n: B.sw.n + (B.height * b) / 20 });
        expect(covered(p.lat, p.lon), `${p.lat}, ${p.lon}`).toBe(true);
      }
    // A tile far off (the Bay of Biscay) misses it.
    expect(tileTouches({ s: 45, w: -6, n: 46, e: -4 }, B.sw, B.width, B.height)).toBe(false);
    expect(tileQuery(tiles[0])).toMatch(/out skel geom qt;$/);
    expect(coastTolerance(B.width, B.height)).toBe(100);
  });
});

describe("reading a tile", () => {
  it("reads ways with their points, and an empty answer as no ways", () => {
    const ways = readCoastWays(200, answer([[{ lat: 55, lon: -5 }, { lat: 55.1, lon: -5.1 }, { lat: 55.2, lon: -5 }]]));
    expect(ways).toEqual([[{ lat: 55, lon: -5 }, { lat: 55.1, lon: -5.1 }, { lat: 55.2, lon: -5 }]]);
    expect(readCoastWays(200, answer([]))).toEqual([]);
  });

  it("says plainly what went wrong", () => {
    const err = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return e;
      }
      return null;
    };
    expect(err(() => readCoastWays(502, "# 502 Gateway Timeout")) instanceof OverpassError).toBe(true);
    try {
      readCoastWays(429, "");
    } catch (e) {
      expect((e as OverpassError).again).toBe(true);
    }
    expect(() => readCoastWays(200, "<html>runtime error</html>")).toThrow(/error page/);
    expect(() => readCoastWays(200, `<osm><remark> runtime error: Query run out of memory </remark></osm>`)).toThrow(/too much/);
    expect((err(() => readCoastWays(400, "")) as OverpassError).everyServer).toBe(true);
  });

  it("goes through askOverpass with its own reader", async () => {
    const ways = await askOverpass("q", "coastline", { fetch: async () => ({ status: 200, text: async () => answer([[{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }]]) }), sleep: async () => {}, lanes: [{ server: 0, start: 0 }] }, readCoastWays);
    expect(ways).toEqual([[{ lat: 1, lon: 2 }, { lat: 3, lon: 4 }]]);
  });
});

describe("simplifying", () => {
  it("keeps the ends exactly and stays within the tolerance", () => {
    const line: XY[] = Array.from({ length: 1001 }, (_, i) => [i * 10 + 0.123, Math.sin(i / 7) * 30 + (i % 2) * 3]);
    const s = simplifyLine(line, 25);
    expect(s[0]).toBe(line[0]);
    expect(s[s.length - 1]).toBe(line[line.length - 1]);
    expect(s.length).toBeLessThan(line.length / 3);
    // Every original point within the tolerance of the simplified line.
    for (const p of line) {
      let best = Infinity;
      for (let i = 0; i + 1 < s.length; i++) {
        const [a, b] = [s[i], s[i + 1]];
        const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
        const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)));
        best = Math.min(best, Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy));
      }
      expect(best).toBeLessThanOrEqual(25 + 1e-9);
    }
  });

  it("keeps a closed ring a ring", () => {
    const ring: XY[] = Array.from({ length: 200 }, (_, i) => [Math.cos((i / 200) * 2 * Math.PI) * 1000, Math.sin((i / 200) * 2 * Math.PI) * 1000]);
    ring.push(ring[0]);
    const s = simplifyLine(ring, 10);
    expect(s[0]).toBe(s[s.length - 1]);
    expect(s.length).toBeGreaterThan(10);
  });
});

describe("stitching", () => {
  // A square island 20 km across, its coast as 4 ways (anticlockwise, land on the left), around 56° N, 5° W.
  const c = latLonToGrid({ lat: 56, lon: -5 });
  const corner = (dx: number, dy: number): XY => [c.e + dx, c.n + dy];
  const side = (a: XY, b: XY): XY[] => Array.from({ length: 21 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / 20, a[1] + ((b[1] - a[1]) * i) / 20]);
  const [p1, p2, p3, p4] = [corner(-10000, -10000), corner(10000, -10000), corner(10000, 10000), corner(-10000, 10000)];
  const ways = [side(p1, p2), side(p2, p3), side(p3, p4), side(p4, p1)];

  it("keeps a way fetched with two tiles once, and joins the pieces into the land", () => {
    // Tile A has the south and east sides, tile B the east (again), north and west.
    const lines = stitchTiles([
      [ways[0], ways[1]],
      [ways[1], ways[2], ways[3]],
    ]);
    expect(lines.length).toBe(4);
    const sw = { e: c.e - 15000, n: c.n - 15000 };
    const mask = coastMask(lines, sw, 1000, 30, 30)!;
    let land = 0;
    for (const v of mask) land += v;
    expect(land).toBe(400);
    expect(mask[15 * 30 + 15]).toBe(1);
    expect(mask[2 * 30 + 2]).toBe(0);
  });

  it("fetches each tile, asks a failing one again, uses kept ones and keeps only tiles with coast", async () => {
    // A small area made to need tiles: the island in the middle, 140 km across.
    const sw = { e: c.e - 70000, n: c.n - 70000 };
    const [W, H] = [140000, 140000];
    const tiles = coastTiles(sw, W, H);
    expect(tiles.length).toBeGreaterThan(1);
    const latlon = ways.map((w) => w.map(([e, n]) => gridToLatLon({ e, n })));
    // The island's ways come with every tile they cross (here: every tile whose box holds one of its points).
    const touches = (t: CoastTile, w: LatLon[]) => {
      const [s, west, n, east] = t.box.split(",").map(Number);
      return w.some((p) => p.lat >= s && p.lat <= n && p.lon >= west && p.lon <= east);
    };
    const asked = new Map<string, number>();
    const kept: string[] = [];
    const progress: number[] = [];
    const firstKept = tiles[tiles.length - 1];
    const lines = await fetchCoastTiles(sw, W, H, {
      kept: async (t) => (t.box === firstKept.box ? [] : null),
      keep: (t) => kept.push(t.box),
      fetch: async (t) => {
        const n = (asked.get(t.box) ?? 0) + 1;
        asked.set(t.box, n);
        // The first tile fails the first time it's asked.
        if (t.box === tiles[0].box && n === 1) throw new OverpassError("busy", true);
        return latlon.filter((w) => touches(t, w));
      },
      progress: (done) => progress.push(done),
    });
    expect(asked.get(tiles[0].box)).toBe(2);
    expect(asked.has(firstKept.box)).toBe(false);
    expect(progress[progress.length - 1]).toBe(tiles.length);
    // Only tiles that had coast were kept.
    for (const b of kept) expect(tiles.find((t) => t.box === b) && latlon.some((w) => touches(tiles.find((t) => t.box === b)!, w))).toBe(true);
    expect(lines.length).toBe(4);
    const mask = coastMask(lines, { e: c.e - 15000, n: c.n - 15000 }, 1000, 30, 30)!;
    let land = 0;
    for (const v of mask) land += v;
    expect(land).toBe(400);
  });

  it("says plainly when a tile can't be had, after trying it again", async () => {
    const sw = { e: c.e - 70000, n: c.n - 70000 };
    let asks = 0;
    await expect(
      fetchCoastTiles(sw, 140000, 140000, {
        kept: async () => null,
        keep: () => {},
        fetch: async (t) => {
          if (t.box === coastTiles(sw, 140000, 140000)[1].box) {
            asks++;
            throw new OverpassError("OpenStreetMap's map service is busy", true);
          }
          return [];
        },
      }),
    ).rejects.toThrow(/1 of the \d+ pieces of the coastline couldn't be fetched.*busy.*Try again/);
    expect(asks).toBe(4);
  });
});
