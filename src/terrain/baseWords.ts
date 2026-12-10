/**
 * The words on a laser-cut base for an island puzzle (pure; the owner's wish): its name and a details line, set as the
 * island cards set them on the base — "55.6° N · 5.3° W · Goat Fell 874 m". A list isle starts with its card's words; an
 * area round a grid reference or from a map file gets suggestions worked out from the map: a loch the area is about
 * ("57.3° N · 4.5° W · Loch Ness · 56 km²", or "· 230 m deep" when the map gives its depth), the highest named summit, the
 * nearest named place, or the grid reference itself. Every suggestion is only a start: the window's boxes can be typed in.
 */
import { gridToLatLon, latLonToGrid, formatGridRef, type GridPoint } from "./osGrid";
import { highestNamedPeak, peakFromLabel, type NamedPeak } from "./baseDetails";
import type { OsmData } from "./osm";

/** Between the details line's parts, as on the base (JuraCUT's cardDetails.ts DETAILS_SEP). */
export const DETAILS_SEP = " · ";

const line = (lat: string, lon: string, peak: string) => [lat, lon, peak].join(DETAILS_SEP);

/**
 * Each list isle's card line as JuraCUT engraves it (JuraCUT's src/model/cardDetails.ts CARD_DETAILS — keep the two the
 * same): where it is and its highest summit as Coast & Contour's island card names it.
 */
export const CARD_LINES: Record<string, string> = {
  "ailsa-craig": line("55.3° N", "5.1° W", "The Cairn 338 m"),
  anglesey: line("53.3° N", "4.4° W", "Mynydd Bodafon 178 m"),
  arran: line("55.6° N", "5.3° W", "Goat Fell 874 m"),
  "great-britain": line("54.0° N", "2.5° W", "Ben Nevis 1,345 m"),
  islay: line("55.8° N", "6.3° W", "Beinn Bheigeir 491 m"),
  jura: line("55.9° N", "5.9° W", "Beinn an Òir 785 m"),
  "lewis-harris": line("58.1° N", "6.7° W", "Clisham 799 m"),
  man: line("54.2° N", "4.5° W", "Snaefell 621 m"),
  mull: line("56.5° N", "5.9° W", "Ben More 966 m"),
  orkney: line("59.1° N", "2.9° W", "Ward Hill, Hoy 481 m"),
  scotland: line("56.8° N", "4.2° W", "Ben Nevis 1,345 m"),
  shetland: line("60.4° N", "1.4° W", "Ronas Hill 450 m"),
  skye: line("57.3° N", "6.2° W", "Sgùrr Alasdair 992 m"),
  wight: line("50.7° N", "1.3° W", "St Boniface Down 241 m"),
};

/** A named loch, lake or reservoir on the OS grid: its outline(s) (outside ring first, then islands in it) and depth (m). */
export interface NamedLoch {
  name: string;
  /** Each piece the map draws it in: outside ring, then islands (grid m). */
  shapes: GridPoint[][][];
  depth?: number;
}

/** A named place (town, village…) on the grid, with how much of a place it is (bigger = more of one). */
export interface NamedPlace {
  name: string;
  at: GridPoint;
  rank: number;
}

/** The names a base's words can come from. */
export interface MapNames {
  peaks: NamedPeak[];
  lochs: NamedLoch[];
  places: NamedPlace[];
}

export const NO_NAMES: MapNames = { peaks: [], lochs: [], places: [] };

/** How much of a place each kind is (towns before villages before farms). */
const PLACE_RANK: Record<string, number> = { city: 6, town: 5, village: 4, hamlet: 3, locality: 2, isolated_dwelling: 1, farm: 1 };

/** The names on a map (a map file, or names fetched for the area): named summits with heights, lochs, places. */
export function namesFromMap(data: OsmData | null | undefined): MapNames {
  if (!data) return NO_NAMES;
  const peaks: NamedPeak[] = [];
  const places: NamedPlace[] = [];
  for (const n of data.names) {
    if (n.kind === "peak") {
      const p = peakFromLabel(n.text, latLonToGrid(n.at));
      if (p) peaks.push(p);
    } else if (n.kind === "place" && n.text) places.push({ name: n.text, at: latLonToGrid(n.at), rank: PLACE_RANK[n.place ?? ""] ?? 2 });
  }
  // A loch drawn in several pieces (a multipolygon's outsides) is one loch: joined by name.
  const lochs = new Map<string, NamedLoch>();
  for (const s of data.shapes) {
    if (s.kind !== "water" || !s.name || s.flowing) continue;
    const rings = s.rings.map((r) => r.map(latLonToGrid));
    const l = lochs.get(s.name) ?? { name: s.name, shapes: [] };
    l.shapes.push(rings);
    if (s.depth !== undefined) l.depth = Math.max(l.depth ?? 0, s.depth);
    lochs.set(s.name, l);
  }
  return { peaks, lochs: [...lochs.values()], places };
}

/** Two sets of names together (the map file's and those fetched, say). */
export function joinNames(a: MapNames, b: MapNames): MapNames {
  if (a === NO_NAMES) return b;
  if (b === NO_NAMES) return a;
  return { peaks: [...a.peaks, ...b.peaks], lochs: [...a.lochs, ...b.lochs.filter((l) => !a.lochs.some((m) => m.name === l.name))], places: [...a.places, ...b.places] };
}

/** A ring's area (m², either way round). */
function ringArea(r: GridPoint[]): number {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += (r[j].e - r[i].e) * (r[j].n + r[i].n);
  return Math.abs(a) / 2;
}

/** A ring cut to a box (Sutherland–Hodgman). */
function clipRing(r: GridPoint[], x0: number, y0: number, x1: number, y1: number): GridPoint[] {
  const edges: [(p: GridPoint) => number][] = [[(p) => p.e - x0], [(p) => x1 - p.e], [(p) => p.n - y0], [(p) => y1 - p.n]];
  let out = r;
  for (const [f] of edges) {
    if (!out.length) break;
    const next: GridPoint[] = [];
    for (let i = 0; i < out.length; i++) {
      const a = out[i];
      const b = out[(i + 1) % out.length];
      const [fa, fb] = [f(a), f(b)];
      if (fa >= 0) next.push(a);
      if (fa >= 0 !== fb >= 0) {
        const t = fa / (fa - fb);
        next.push({ e: a.e + (b.e - a.e) * t, n: a.n + (b.n - a.n) * t });
      }
    }
    out = next;
  }
  return out;
}

const inside = (p: GridPoint, r: GridPoint[]) => {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i], r[j]];
    if (a.n > p.n !== b.n > p.n && p.e < ((b.e - a.e) * (p.n - a.n)) / (b.n - a.n) + a.e) c = !c;
  }
  return c;
};

/** The whole loch's area (m²): its outsides less its islands. */
export function lochArea(l: NamedLoch): number {
  return l.shapes.reduce((s, rings) => s + ringArea(rings[0]) - rings.slice(1).reduce((t, r) => t + ringArea(r), 0), 0);
}

/** The area's box: south-west corner (grid m) and size (m). */
export interface BaseArea {
  sw: GridPoint;
  width: number;
  height: number;
  /** Its highest ground (m), from the heights. */
  high: number;
}

/** A loch takes up at least this share of the area, or… */
export const LOCH_SHARE = 0.15;
/** …at least this share and lies across the area's middle (the area's middle in it, or its own middle near the area's). */
export const CENTRED_LOCH_SHARE = 0.02;

/** How much of the area each named loch takes up (0…1), and whether it's across the middle. */
function lochsIn(area: BaseArea, lochs: NamedLoch[]): { loch: NamedLoch; share: number; centred: boolean }[] {
  const [x0, y0, x1, y1] = [area.sw.e, area.sw.n, area.sw.e + area.width, area.sw.n + area.height];
  const mid = { e: (x0 + x1) / 2, n: (y0 + y1) / 2 };
  const box = area.width * area.height;
  return lochs
    .map((loch) => {
      let a = 0;
      let [ce, cn] = [0, 0];
      let middle = false;
      for (const rings of loch.shapes) {
        const out = ringArea(clipRing(rings[0], x0, y0, x1, y1)) - rings.slice(1).reduce((t, r) => t + ringArea(clipRing(r, x0, y0, x1, y1)), 0);
        if (out <= 0) continue;
        const c = clipRing(rings[0], x0, y0, x1, y1);
        const m = c.reduce((s, p) => ({ e: s.e + p.e / c.length, n: s.n + p.n / c.length }), { e: 0, n: 0 });
        a += out;
        ce += m.e * out;
        cn += m.n * out;
        if (inside(mid, rings[0]) && !rings.slice(1).some((r) => inside(mid, r))) middle = true;
      }
      const near = a > 0 && Math.abs(ce / a - mid.e) <= area.width / 6 && Math.abs(cn / a - mid.n) <= area.height / 6;
      return { loch, share: a / box, centred: middle || near };
    })
    .filter((x) => x.share > 0)
    .sort((p, q) => q.share - p.share);
}

/** The loch the area is about, if any: one taking up a good share of it, or a fair share across its middle. */
export function mainLoch(area: BaseArea, lochs: NamedLoch[]): NamedLoch | null {
  const found = lochsIn(area, lochs).find((x) => x.share >= LOCH_SHARE || (x.share >= CENTRED_LOCH_SHARE && x.centred));
  return found?.loch ?? null;
}

const thousands = (v: number) => Math.round(v).toLocaleString("en-GB");

/** An area in words: "56 km²", "2.3 km²", "0.45 km²", or hectares under a tenth of a km² ("8 ha"). */
export function areaWords(m2: number): string {
  const km2 = m2 / 1e6;
  if (km2 >= 10) return `${thousands(km2)} km²`;
  if (km2 >= 1) return `${Number(km2.toFixed(1))} km²`;
  if (km2 >= 0.1) return `${Number(km2.toFixed(2))} km²`;
  const ha = m2 / 1e4;
  return `${ha >= 1 ? thousands(ha) : Number(ha.toFixed(1))} ha`;
}

/** Where the area is, in a tenth of a degree: "56.8° N · 4.2° W" (its middle). */
export function whereWords(area: { sw: GridPoint; width: number; height: number }): string {
  const mid = gridToLatLon({ e: area.sw.e + area.width / 2, n: area.sw.n + area.height / 2 });
  const deg = (x: number, pos: string, neg: string) => `${Math.abs(x).toFixed(1)}° ${x >= 0 ? pos : neg}`;
  return `${deg(mid.lat, "N", "S")}${DETAILS_SEP}${deg(mid.lon, "E", "W")}`;
}

/** The area's middle as a six-figure grid reference, "NN 166 712" (null outside the grid). */
export function middleRef(area: { sw: GridPoint; width: number; height: number }): string | null {
  return formatGridRef({ e: area.sw.e + area.width / 2, n: area.sw.n + area.height / 2 }, 6);
}

/** One way of wording the base: what the drop-down calls it, the name and the details line. */
export interface BaseWordsChoice {
  /** "Loch", "Summit", "Place", "Grid reference". */
  kind: "loch" | "peak" | "place" | "ref";
  label: string;
  name: string;
  details: string;
}

/**
 * The ways the base can be worded for an area round a grid reference or from a map file, the best first: the loch the area
 * is about; its highest named summit (else its highest ground); the nearest named place; the grid reference. Each comes as
 * a name and a details line in the same style. The first is what the window starts with.
 */
export function baseWordsChoices(area: BaseArea, names: MapNames): BaseWordsChoice[] {
  const where = whereWords(area);
  const ref = middleRef(area);
  const peak = highestNamedPeak(area.sw, area.width, area.height, area.high, names.peaks);
  const peakPart = peak ? `${peak.name} ${thousands(peak.height)} m` : `Highest point ${thousands(area.high)} m`;
  const peakLine = `${where}${DETAILS_SEP}${peakPart}`;
  const out: BaseWordsChoice[] = [];
  const loch = mainLoch(area, names.lochs);
  if (loch) {
    const size = loch.depth !== undefined ? `${thousands(loch.depth)} m deep` : areaWords(lochArea(loch));
    out.push({ kind: "loch", label: `Loch: ${loch.name}`, name: loch.name, details: `${where}${DETAILS_SEP}${loch.name}${DETAILS_SEP}${size}` });
  }
  if (peak) out.push({ kind: "peak", label: `Summit: ${peak.name}`, name: peak.name, details: peakLine });
  const mid = { e: area.sw.e + area.width / 2, n: area.sw.n + area.height / 2 };
  const inBox = (p: GridPoint) => p.e >= area.sw.e && p.e <= area.sw.e + area.width && p.n >= area.sw.n && p.n <= area.sw.n + area.height;
  // The nearest place, a town counting as nearer than a farm the same way off (each step of rank halves the distance).
  const place = names.places
    .filter((p) => inBox(p.at))
    .map((p) => ({ p, d: Math.hypot(p.at.e - mid.e, p.at.n - mid.n) / 2 ** p.rank }))
    .sort((a, b) => a.d - b.d)[0]?.p;
  if (place) out.push({ kind: "place", label: `Place: ${place.name}`, name: place.name, details: peakLine });
  if (ref) out.push({ kind: "ref", label: `Grid reference: ${ref}`, name: ref, details: `${where}${DETAILS_SEP}${ref}` });
  if (!out.length) out.push({ kind: "ref", label: "Where it is", name: "Island", details: peakLine });
  // With no loch, summit or place named, the grid reference names it but the line still gives the highest ground.
  if (out[0].kind === "ref" && ref) out[0] = { ...out[0], details: peakLine };
  return out;
}

/** What the window offers and starts with for a list isle: its name and its card's line (no map needed). */
export function listIsleWords(name: string, islandId: string, fallback: string): BaseWordsChoice {
  return { kind: "peak", label: "The island's card", name, details: CARD_LINES[islandId] ?? fallback };
}

/** The biggest area (m across) whose names are fetched for the base's words (as the map's marks, islands.ts MARKS_MOST). */
export const NAMES_MOST = 130_000;

/**
 * An OpenStreetMap query for the names a base's words come from, in the area: named summits and hills (with their heights),
 * towns, villages and hamlets, and named lochs, lakes and reservoirs (outlines, for their area, and any depth). Null when the
 * area is too big to ask for.
 */
export function baseNamesQuery(sw: GridPoint, width: number, height: number): string | null {
  if (Math.max(width, height) > NAMES_MOST) return null;
  const corners = [sw, { e: sw.e + width, n: sw.n }, { e: sw.e, n: sw.n + height }, { e: sw.e + width, n: sw.n + height }].map(gridToLatLon);
  const r = (x: number) => x.toFixed(4);
  const box = [Math.min(...corners.map((c) => c.lat)), Math.min(...corners.map((c) => c.lon)), Math.max(...corners.map((c) => c.lat)), Math.max(...corners.map((c) => c.lon))].map(r).join(",");
  const parts = [
    `node["natural"~"^(peak|hill)$"]["name"](${box});`,
    `node["place"~"^(city|town|village|hamlet)$"]["name"](${box});`,
    `way["natural"="water"]["name"](${box});`,
    `relation["type"="multipolygon"]["natural"="water"]["name"](${box});`,
    `way["landuse"="reservoir"]["name"](${box});`,
  ];
  return `[out:xml][timeout:90][maxsize:62914560];(${parts.join("")});(._;>;);out qt;`;
}
