/**
 * The lochs of a very big area, in pieces (pure): an area too big for one request for its map marks (`MARKS_MOST`, all
 * of Scotland is 700 km tall with tens of thousands of lochans) gets only its lochs, lakes and reservoirs, fetched tile by
 * tile as its coastline is (coastTiles.ts: the same tiles, servers, retries and keeping in the browser) — and only the
 * big ones: the query asks for water whose outline is at least `lochPerimeter` long (OpenStreetMap's own measure,
 * `length()`), which every loch of at least `lochLeastArea` has (a circle has the shortest outline for its area), so the
 * answer is a few thousand outlines, not hundreds of thousands. Each tile's lochs are moved onto the OS grid, made
 * simpler (the coastline's tolerance) and those smaller than `lochLeastArea` dropped at once; a loch fetched with two
 * tiles comes whole in both, so the copies are dropped when the tiles are put together.
 *
 * On the puzzle a loch must be at least `LEAST_BIG_LOCH` mm² (the usual floor for lochs is 4 mm²; Loch Lomond, Scotland's
 * biggest, is ~9 mm² on a Scotland that fills a 256 mm bed, and Loch Ness a groove about half a millimetre wide).
 */
import { checkTileAnswer, coastTolerance, simplifyLine, type CoastTile } from "./coastTiles";
import { COAST_SERVER_TIMEOUT } from "./coastline";
import { latLonToGrid } from "./osGrid";
import { OverpassError } from "./overpass";
import { OsmError, readOsm, type MapFeatures } from "./osm";

type XY = [number, number];

/** The smallest loch (mm² on the puzzle) a very big area keeps: about 0.7 × 0.7 mm, a few cells of the puzzle. */
export const LEAST_BIG_LOCH = 0.5;
/** The bed the fetch is sized for (mm across the area's longer side): lochs that would be `LEAST_BIG_LOCH` there, and a
 * quarter of that, so a trimmed or bigger print still has them. */
export const BIG_LOCH_BED = 250;

/** The smallest loch (m²) fetched for an area: `LEAST_BIG_LOCH` on a `BIG_LOCH_BED` print of it, less a factor of 4. */
export function lochLeastArea(width: number, height: number): number {
  const mPerMm = Math.max(width, height) / BIG_LOCH_BED;
  return (LEAST_BIG_LOCH * mPerMm * mPerMm) / 4;
}

/** The shortest outline (m) a loch of `area` m² can have (a circle's), down to a whole 500 m (so tiles kept serve again). */
export function lochPerimeter(area: number): number {
  return Math.max(500, Math.floor((2 * Math.sqrt(Math.PI * area)) / 500) * 500);
}

/** The query for one tile's big lochs, lakes and reservoirs (ways and multipolygons), with their points, as an .osm file. */
export function lochTileQuery(tile: CoastTile, perimeter: number): string {
  const b = tile.box;
  const p = `(if:length()>${Math.round(perimeter)})`;
  return `[out:xml][timeout:${COAST_SERVER_TIMEOUT}][maxsize:134217728];(way["natural"="water"](${b})${p};way["landuse"="reservoir"](${b})${p};relation["type"="multipolygon"]["natural"="water"](${b})${p};relation["type"="multipolygon"]["landuse"="reservoir"](${b})${p};);(._;>;);out qt;`;
}

const ringArea = (r: XY[]) => {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
};

/**
 * One tile's answer (status and text as the service gave them) as its lochs' rings on the OS grid, made simpler (`tolerance` m),
 * lochs smaller than `least` m² left out: each loch's outline anticlockwise, then any islands in it (at least `least` too)
 * clockwise — so they're kept as plain lines (coastKeep) and read back by `lochsFrom`. Rivers' and canals' water isn't a loch.
 */
export function readLochTile(status: number, text: string, tolerance: number, least: number): XY[][] {
  // A server that can't read the query (an old one without `length()`): only that server is given up, the other may.
  if (status === 400) throw new OverpassError("One of OpenStreetMap's map servers couldn't make sense of the request for the lochs.", false);
  checkTileAnswer(status, text, "lochs");
  // An answer with no water in it (all sea, or no big lochs) has no nodes at all.
  if (!/<node\b/.test(text)) return [];
  let data;
  try {
    data = readOsm(text);
  } catch (e) {
    if (e instanceof OsmError) return [];
    throw e;
  }
  const out: XY[][] = [];
  const onGrid = (r: { lat: number; lon: number }[]): XY[] => {
    const pts = r.map((p): XY => {
      const g = latLonToGrid(p);
      return [Math.round(g.e * 10) / 10, Math.round(g.n * 10) / 10];
    });
    // Closed for the simplifying (it keeps a closed line's far point), then open again.
    if (pts.length && (pts[0][0] !== pts[pts.length - 1][0] || pts[0][1] !== pts[pts.length - 1][1])) pts.push(pts[0]);
    const s = simplifyLine(pts, tolerance);
    return s.slice(0, -1);
  };
  for (const s of data.shapes) {
    if (s.kind !== "water" || s.flowing || !s.rings.length) continue;
    const outer = onGrid(s.rings[0]);
    if (outer.length < 3) continue;
    const a = ringArea(outer);
    if (Math.abs(a) < least) continue;
    out.push(a > 0 ? outer : outer.reverse());
    for (const h of s.rings.slice(1)) {
      const hole = onGrid(h);
      const ha = ringArea(hole);
      if (hole.length < 3 || Math.abs(ha) < least) continue;
      out.push(ha < 0 ? hole : hole.reverse());
    }
  }
  return out;
}

/** Lines kept by `readLochTile` back into lochs (outline, then its islands). */
export function lochsFrom(lines: XY[][]): XY[][][] {
  const lochs: XY[][][] = [];
  for (const r of lines) {
    if (r.length < 3) continue;
    if (ringArea(r) > 0) lochs.push([r]);
    else if (lochs.length) lochs[lochs.length - 1].push(r);
  }
  return lochs;
}

/** The tiles' lochs together, each loch once (one crossing a tile's edge comes whole with both tiles). */
export function stitchLochs(tiles: XY[][][]): XY[][][] {
  const seen = new Set<string>();
  const out: XY[][][] = [];
  for (const t of tiles)
    for (const l of lochsFrom(t)) {
      const r = l[0];
      const k = `${r.length}|${Math.round(ringArea(r) / 100)}|${Math.round(Math.min(...r.map((p) => p[0])))}|${Math.round(Math.min(...r.map((p) => p[1])))}`;
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(l);
    }
  return out;
}

/** The lochs as map marks (lochs only), each to be pressed in when at least `LEAST_BIG_LOCH` mm² on the puzzle. */
export function lochFeatures(lochs: XY[][][]): MapFeatures {
  return { lines: [], shapes: lochs.map((rings) => ({ kind: "water" as const, rings, least: LEAST_BIG_LOCH })), names: [] };
}

/** How far (m) a big area's lochs are made simpler: as its coastline. */
export const lochTolerance = coastTolerance;

/** The key a tile's lochs are kept under in the browser. */
export const lochKeepBox = (tile: CoastTile, perimeter: number, tolerance: number) => `lochs:${tile.box}:${perimeter}:${tolerance}`;
