/**
 * The coastline of a big area in pieces (pure): an area too big for one request to OpenStreetMap's map service
 * (`COAST_MOST`; all of Britain and Ireland is ~1,250 km tall, with millions of points of coast) is fetched as tiles of
 * latitude and longitude, a few at a time, each kept in the browser on its own; each tile's coastline ways are made
 * simpler straight away (Douglas–Peucker, in metres, far finer than one cell of the puzzle) and the tiles are stitched
 * back together: a way crossing a tile's edge comes whole in every tile it touches, so the copies are dropped, and the
 * ways are then joined end to end as usual (coastRings).
 *
 * The tiles are fixed on the globe (whole multiples of their size), so tiles fetched for one area are used again for
 * another. Areas up to `COAST_MOST` are fetched in one request, exactly as before.
 */
import { coastOnGrid, COAST_MOST, COAST_SERVER_TIMEOUT } from "./coastline";
import { gridToLatLon, latLonToGrid, type GridPoint, type LatLon } from "./osGrid";
import { OverpassError } from "./overpass";

type XY = [number, number];

/** A tile's size (degrees of latitude, of longitude): about 111 × 125 km in Britain. */
export const TILE_LAT = 1;
export const TILE_LON = 2;
/** Tiles fetched at once (the main public map server lets one address run two requests at a time). */
export const TILES_AT_ONCE = 2;
/**
 * The map servers a tile is asked of, at once (a race, as askOverpass does): the main public one and Mail.ru's copy, which
 * any web page may ask too and was the quicker in tests (a dense 1° × 2° tile of the west Highlands, 7 MB: 8 s against
 * 30 s). overpass.kumi.systems is left out: it has been sending error pages.
 */
export const TILE_SERVERS = ["https://overpass-api.de/api/interpreter", "https://maps.mail.ru/osm/tools/overpass/api/interpreter"];
export const TILE_LANES = [
  { server: 0, start: 0 },
  { server: 1, start: 500 },
];
/**
 * Rounds of asking: tiles that failed (busy servers turn some away — about one in seven in a test of all of Britain and
 * Ireland) are asked again after the others, with a longer pause each round.
 */
export const TILE_ROUNDS = 4;
export const ROUND_PAUSE_MS = 15_000;
/** Asks of each server per tile, and the wait (ms) between them (a busy server answers 504 within seconds). */
export const TILE_ATTEMPTS = 3;
export const TILE_RETRY_MS = 5000;
/** How long (ms) one tile may take, every server together, before it's asked again later. */
export const TILE_WAIT_MS = 150_000;
/** Fetched this far (m) past the area's edges, as `coastBox`. */
const MARGIN = 2000;

/** A tile: its box as `south,west,north,east` (degrees, the query's form) and its corner on the tile grid. */
export interface CoastTile {
  box: string;
  i: number;
  j: number;
}

/** Whether an area's coastline is fetched in tiles (it's too big for one request). */
export const needsTiles = (width: number, height: number): boolean => Math.max(width, height) > COAST_MOST;

/** The latitude/longitude box (south, west, north, east) round an area on the OS grid, `margin` m past its edges. */
export function latLonBox(sw: GridPoint, width: number, height: number, margin = MARGIN): [number, number, number, number] {
  // The grid's edges bow a little in latitude and longitude: points along each side, not just the corners.
  const pts: LatLon[] = [];
  const steps = 16;
  for (let s = 0; s <= steps; s++) {
    const t = s / steps;
    pts.push(
      gridToLatLon({ e: sw.e - margin + t * (width + 2 * margin), n: sw.n - margin }),
      gridToLatLon({ e: sw.e - margin + t * (width + 2 * margin), n: sw.n + height + margin }),
      gridToLatLon({ e: sw.e - margin, n: sw.n - margin + t * (height + 2 * margin) }),
      gridToLatLon({ e: sw.e + width + margin, n: sw.n - margin + t * (height + 2 * margin) }),
    );
  }
  return [Math.min(...pts.map((p) => p.lat)), Math.min(...pts.map((p) => p.lon)), Math.max(...pts.map((p) => p.lat)), Math.max(...pts.map((p) => p.lon))];
}

/**
 * Does a tile (degrees) reach the area (OS grid, `margin` m past its edges)? The grid's rectangle is skewed in latitude
 * and longitude (all of Britain and Ireland spans 18° of longitude at 60° N but 13° at 50°), so the corner tiles of the
 * box round it often miss it: they aren't fetched.
 */
export function tileTouches(t: { s: number; w: number; n: number; e: number }, sw: GridPoint, width: number, height: number, margin = MARGIN): boolean {
  const [x0, y0, x1, y1] = [sw.e - margin, sw.n - margin, sw.e + width + margin, sw.n + height + margin];
  // The tile's outline on the grid (its sides bow a little: points along them).
  const ring: XY[] = [];
  const steps = 8;
  for (let k = 0; k < steps; k++) ring.push(onGrid(t.s, t.w + ((t.e - t.w) * k) / steps));
  for (let k = 0; k < steps; k++) ring.push(onGrid(t.s + ((t.n - t.s) * k) / steps, t.e));
  for (let k = 0; k < steps; k++) ring.push(onGrid(t.n, t.e - ((t.e - t.w) * k) / steps));
  for (let k = 0; k < steps; k++) ring.push(onGrid(t.n - ((t.n - t.s) * k) / steps, t.w));
  if (ring.some(([x, y]) => x >= x0 && x <= x1 && y >= y0 && y <= y1)) return true;
  const inRing = (x: number, y: number) => {
    let a = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++)
      if (ring[i][1] > y !== ring[j][1] > y && x < ring[i][0] + ((y - ring[i][1]) * (ring[j][0] - ring[i][0])) / (ring[j][1] - ring[i][1])) a = !a;
    return a;
  };
  if (inRing(x0, y0) || inRing(x1, y0) || inRing(x0, y1) || inRing(x1, y1)) return true;
  // Sides crossing (a tile across the area's middle with no corner either way).
  const cross = (a: XY, b: XY, c: XY, d: XY) => {
    const o = (p: XY, q: XY, r: XY) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
    return o(a, b, c) !== o(a, b, d) && o(c, d, a) !== o(c, d, b);
  };
  const box: XY[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  for (let i = 0; i < ring.length; i++) for (let k = 0; k < 4; k++) if (cross(ring[i], ring[(i + 1) % ring.length], box[k], box[(k + 1) % 4])) return true;
  return false;
}

const onGrid = (lat: number, lon: number): XY => {
  const g = latLonToGrid({ lat, lon });
  return [g.e, g.n];
};

/** The tiles covering an area (south-west first, row by row); tiles of its latitude/longitude box that miss it are left out. */
export function coastTiles(sw: GridPoint, width: number, height: number): CoastTile[] {
  const [s, w, n, e] = latLonBox(sw, width, height);
  const out: CoastTile[] = [];
  const r = (x: number) => String(Math.round(x * 1e4) / 1e4);
  for (let j = Math.floor(s / TILE_LAT); j * TILE_LAT < n; j++)
    for (let i = Math.floor(w / TILE_LON); i * TILE_LON < e; i++) {
      const t = { s: j * TILE_LAT, w: i * TILE_LON, n: (j + 1) * TILE_LAT, e: (i + 1) * TILE_LON };
      if (tileTouches(t, sw, width, height)) out.push({ i, j, box: [t.s, t.w, t.n, t.e].map(r).join(",") });
    }
  return out;
}

/**
 * The query for one tile's coastline: each way with its points written in it (`out geom`), and nothing else — about
 * half the size of the usual node list. Read with `readCoastWays`.
 */
export function tileQuery(tile: CoastTile): string {
  return `[out:xml][timeout:${COAST_SERVER_TIMEOUT}][maxsize:134217728];way["natural"="coastline"](${tile.box});out skel geom qt;`;
}

/**
 * How far (m) a big area's coastline may be made simpler: a tenth of a thousandth of its longer side (125 m for all of
 * Britain and Ireland, ~1/10 of a puzzle cell there), in steps so tiles kept for one area serve similar ones.
 */
export function coastTolerance(width: number, height: number): number {
  const want = Math.max(width, height) / 10000;
  for (const t of [10, 25, 50, 100]) if (want <= t * 1.5) return t;
  return 200;
}

/** The key a tile's simplified coastline is kept under in the browser. */
export const tileKeepBox = (tile: CoastTile, tolerance: number) => `tile:${tile.box}:${tolerance}`;

/**
 * Coastline ways from an `out geom` answer (status and text as the service gave them), as lat/lon point lists, or an
 * OverpassError (as overpassAnswer's). No ways (all sea, or all inland): an empty list.
 */
export function readCoastWays(status: number, text: string, what = "coastline"): LatLon[][] {
  checkTileAnswer(status, text, what);
  const ways: LatLon[][] = [];
  const wayRe = /<way\b[^>]*>([\s\S]*?)<\/way>/g;
  const ndRe = /<nd\b[^>]*?\blat="([-\d.eE+]+)"[^>]*?\blon="([-\d.eE+]+)"/g;
  for (let m = wayRe.exec(text); m; m = wayRe.exec(text)) {
    const pts: LatLon[] = [];
    ndRe.lastIndex = 0;
    for (let n = ndRe.exec(m[1]); n; n = ndRe.exec(m[1])) pts.push({ lat: Number(n[1]), lon: Number(n[2]) });
    // A way with points missing (nodes deleted, or cut off by the server) can't be joined truly: left out.
    const nds = (m[1].match(/<nd\b/g) ?? []).length;
    if (pts.length >= 2 && pts.length === nds && pts.every((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))) ways.push(pts);
  }
  return ways;
}

/** Throws an OverpassError (as overpassAnswer's) when an answer isn't a map: busy, refused, too big, cut short, an error page. */
export function checkTileAnswer(status: number, text: string, what: string): void {
  if (status === 429 || status === 504 || status === 502 || status === 503)
    throw new OverpassError(`OpenStreetMap's map service is busy — try again in a minute.`, true);
  if (status === 400) throw new OverpassError(`OpenStreetMap's map service couldn't make sense of the request for the ${what}.`, false, true);
  if (status < 200 || status >= 300) throw new OverpassError(`OpenStreetMap's map service didn't answer properly (error ${status}). Try again later.`, status >= 500);
  const remark = /<remark>([\s\S]*?)<\/remark>/.exec(text)?.[1] ?? "";
  if (/out of memory|memory/i.test(remark)) throw new OverpassError(`There's too much ${what} in one piece for OpenStreetMap's map service to send.`, false);
  if (/timed out|timeout/i.test(remark)) throw new OverpassError(`OpenStreetMap's map service ran out of time sending the ${what}.`, true);
  if (remark) throw new OverpassError(`OpenStreetMap's map service couldn't send the ${what} (${remark.trim().slice(0, 120)}).`, true);
  if (!/<osm\b/.test(text)) throw new OverpassError(`OpenStreetMap's map service sent an error page instead of the ${what}. Try again in a minute.`, true);
}

/** Douglas–Peucker: the line kept within `tol` m, its ends (and, for a closed line, its far point) always kept. */
export function simplifyLine(line: XY[], tol: number): XY[] {
  const n = line.length;
  if (n <= 2 || !(tol > 0)) return line;
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const t2 = tol * tol;
  // A closed line (first point = last): split at the point farthest from its start, so both halves have a chord.
  const stack: [number, number][] = [];
  if (line[0][0] === line[n - 1][0] && line[0][1] === line[n - 1][1]) {
    let [far, fd] = [-1, -1];
    for (let i = 1; i < n - 1; i++) {
      const d = (line[i][0] - line[0][0]) ** 2 + (line[i][1] - line[0][1]) ** 2;
      if (d > fd) [fd, far] = [d, i];
    }
    if (far < 0) return line;
    keep[far] = 1;
    stack.push([0, far], [far, n - 1]);
  } else stack.push([0, n - 1]);
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const [ax, ay] = line[a];
    const [dx, dy] = [line[b][0] - ax, line[b][1] - ay];
    const L2 = dx * dx + dy * dy;
    let [far, fd] = [-1, -1];
    for (let i = a + 1; i < b; i++) {
      const [px, py] = [line[i][0] - ax, line[i][1] - ay];
      let d: number;
      if (L2 === 0) d = px * px + py * py;
      else {
        const t = Math.max(0, Math.min(1, (px * dx + py * dy) / L2));
        d = (px - t * dx) ** 2 + (py - t * dy) ** 2;
      }
      if (d > fd) [fd, far] = [d, i];
    }
    if (fd > t2) {
      keep[far] = 1;
      stack.push([a, far], [far, b]);
    }
  }
  const out: XY[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(line[i]);
  return out;
}

/** One tile's ways, on the OS grid and made simpler (each way on its own, so its ends — where ways join — stay exact). */
export function tileLines(ways: LatLon[][], tolerance: number): XY[][] {
  return coastOnGrid(ways).map((w) => simplifyLine(w, tolerance));
}

/** A way's fingerprint: copies of one way (fetched with two tiles it crosses) have the same one. */
const sig = (w: XY[]) => `${w[0][0]},${w[0][1]}|${w[w.length - 1][0]},${w[w.length - 1][1]}|${w.length}|${w[w.length >> 1][0]},${w[w.length >> 1][1]}`;

/** The tiles' ways together, each way once. */
export function stitchTiles(tiles: XY[][][]): XY[][] {
  const seen = new Set<string>();
  const out: XY[][] = [];
  for (const t of tiles)
    for (const w of t) {
      if (w.length < 2) continue;
      const k = sig(w);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(w);
    }
  return out;
}

export interface TileFetch {
  /** A tile kept in the browser before (null: none). */
  kept: (tile: CoastTile) => Promise<XY[][] | null>;
  /** Keep a tile fetched (callers needn't wait). */
  keep: (tile: CoastTile, lines: XY[][]) => void;
  /** Fetch one tile's ways (as lat/lon), retrying busy servers itself; throws an OverpassError when it can't. */
  fetch: (tile: CoastTile) => Promise<LatLon[][]>;
  /** Called as tiles come in (done of all). */
  progress?: (done: number, all: number) => void;
  signal?: AbortSignal;
  /** Tiles at once (default TILES_AT_ONCE). */
  atOnce?: number;
  /** Rounds (default TILE_ROUNDS): a tile that fails is asked again after the others. */
  tries?: number;
  /** Waits between rounds (missing: no wait). */
  sleep?: (ms: number) => Promise<void>;
}

/** As TileFetch, but `fetch` gives the tile's lines ready to keep (on the grid, made simpler): any map of tiles (lochTiles.ts). */
export type TileLinesFetch = Omit<TileFetch, "fetch"> & { fetch: (tile: CoastTile) => Promise<XY[][]> };

/**
 * The coastline of a big area, tile by tile (see the file's note): kept tiles first, then the rest fetched a few at a
 * time; a tile that fails is tried again; if one still fails, the whole fetch fails with a plain reason (a coastline
 * with a tile missing would have a gap there).
 */
export async function fetchCoastTiles(sw: GridPoint, width: number, height: number, f: TileFetch): Promise<XY[][]> {
  const tol = coastTolerance(width, height);
  return stitchTiles(await fetchTilesOf(coastTiles(sw, width, height), { ...f, fetch: async (t) => tileLines(await f.fetch(t), tol) }, "the coastline"));
}

/** Every tile's lines (in the tiles' order): kept ones first, the rest fetched; any still missing after every round = an OverpassError naming `what`. */
export async function fetchTilesOf(tiles: CoastTile[], f: TileLinesFetch, what: string): Promise<XY[][][]> {
  const got: (XY[][] | null)[] = tiles.map(() => null);
  let done = 0;
  f.progress?.(0, tiles.length);
  const stopped = () => f.signal?.aborted;
  // Kept ones first (quick), all looked up together: a browser whose storage never answers then costs one wait, not one
  // per tile (keptCoast gives up after a couple of seconds each — a hundred tiles one by one would be minutes).
  if (stopped()) throw new OverpassError("Stopped.", true);
  const kept = await Promise.all(tiles.map((t) => f.kept(t).catch(() => null)));
  for (let q = 0; q < tiles.length; q++) {
    const k = kept[q];
    if (k) {
      got[q] = k;
      f.progress?.(++done, tiles.length);
    }
  }
  if (stopped()) throw new OverpassError("Stopped.", true);
  const tries = Math.max(1, f.tries ?? TILE_ROUNDS);
  let last: unknown = null;
  for (let round = 0; round < tries; round++) {
    const todo = tiles.map((_, q) => q).filter((q) => !got[q]);
    if (!todo.length) break;
    if (round > 0 && f.sleep) await f.sleep(ROUND_PAUSE_MS * round);
    if (stopped()) break;
    let next = 0;
    const worker = async () => {
      while (next < todo.length) {
        if (stopped()) return;
        const q = todo[next++];
        try {
          const lines = await f.fetch(tiles[q]);
          got[q] = lines;
          if (lines.length) f.keep(tiles[q], lines);
          f.progress?.(++done, tiles.length);
        } catch (e) {
          // A query the server can't read: every tile would fail the same way.
          if (e instanceof OverpassError && e.everyServer) throw e;
          last = e;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, f.atOnce ?? TILES_AT_ONCE) }, worker));
    if (stopped()) throw new OverpassError(`OpenStreetMap's map service took too long to send ${what}.`, true);
  }
  const missing = got.filter((g) => !g).length;
  if (missing) {
    const why = last instanceof Error ? ` (${last.message})` : "";
    throw new OverpassError(
      `${missing} of the ${tiles.length} pieces of ${what} couldn't be fetched${why}. Try again — the pieces already fetched are kept, so it carries on where it stopped.`,
      true,
    );
  }
  return got as XY[][][];
}
