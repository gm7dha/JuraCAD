/** Words for the base board JuraCUT makes for a printed puzzle (pure). */
import { gridToLatLon, latLonToGrid, parseGridRef, type GridPoint } from "./osGrid";
import { PEAKS } from "./peaks";

/** A named summit with its height (m) and where it is on the OS grid (m). */
export interface NamedPeak {
  name: string;
  height: number;
  at: GridPoint;
}

/**
 * The isles' highest summits as Coast & Contour's island cards name them (the cards' own words and heights), with roughly
 * where each is — so a puzzle of an area round one names it as its card does.
 */
const CARD_PEAKS: [string, number, number, number][] = [
  ["The Cairn", 338, 55.2525, -5.1158],
  ["Mynydd Bodafon", 178, 53.339, -4.305],
  ["Goat Fell", 874, 55.6255, -5.1919],
  ["Beinn Bheigeir", 491, 55.7331, -6.1017],
  ["Beinn an Òir", 785, 55.9077, -5.9637],
  ["Clisham", 799, 57.9637, -6.81],
  ["Snaefell", 621, 54.2632, -4.4617],
  ["Ben More", 966, 56.4246, -6.0146],
  ["Ward Hill, Hoy", 481, 58.9, -3.337],
  ["Ronas Hill", 450, 60.534, -1.445],
  ["Sgùrr Alasdair", 992, 57.2063, -6.2243],
  ["St Boniface Down", 241, 50.6035, -1.1987],
];

/** Every summit the app knows by name: the cards' and the Mountain puzzle's well-known ones. */
export const NAMED_PEAKS: NamedPeak[] = [
  ...CARD_PEAKS.map(([name, height, lat, lon]) => ({ name, height, at: latLonToGrid({ lat, lon }) })),
  ...PEAKS.flatMap((p) => {
    const at = parseGridRef(p.ref);
    // "Sgùrr Alasdair (Skye)": the bracket is for the list, not the name.
    return at && !CARD_PEAKS.some(([n]) => p.name.startsWith(n)) ? [{ name: p.name.replace(/\s*\(.*\)\s*$/, ""), height: p.height, at }] : [];
  }),
];

/** An OpenStreetMap peak's label ("Ben Nevis 1345 m", osm.ts' peakText) as a name and height; null without a height. */
export function peakFromLabel(text: string, at: GridPoint): NamedPeak | null {
  const m = /^(.+?) (\d{1,4}) m$/.exec(text.trim());
  return m ? { name: m[1], height: Number(m[2]), at } : null;
}

/**
 * The highest named summit within the puzzle's area (grid box: south-west corner + width × height, m) that can be its
 * highest ground `high` (m, from the height tiles, which read summits a little low): within max(40 m, 10%) either way, so
 * a summit on land the puzzle leaves out (higher, or far lower) isn't named. Null: nothing named fits — "highest point".
 */
export function highestNamedPeak(sw: GridPoint, width: number, height: number, high: number, more: NamedPeak[] = []): NamedPeak | null {
  const tol = Math.max(40, high * 0.1);
  let best: NamedPeak | null = null;
  for (const p of [...more, ...NAMED_PEAKS]) {
    if (p.at.e < sw.e || p.at.e > sw.e + width || p.at.n < sw.n || p.at.n > sw.n + height) continue;
    if (Math.abs(p.height - high) > tol) continue;
    if (!best || p.height > best.height) best = p;
  }
  return best;
}

/** The separators of the cards' line, as Coast & Contour set them ("56.8° N  ·  4.2° W   ·   BEN NEVIS 1,345 m"). */
export const CARD_SEP1 = "  ·  ";
export const CARD_SEP2 = "   ·   ";

/**
 * The base's details line, worded as the island cards are: where the puzzle's middle is (a tenth of a degree), then its
 * highest summit by name and height in capitals — "56.8° N  ·  4.2° W   ·   BEN NEVIS 1,345 m" — or, with no named summit,
 * "HIGHEST POINT" and the highest ground.
 */
export function cardDetails(lat: number, lon: number, peak: { name: string; height: number } | null, high: number): string {
  const deg = (x: number, pos: string, neg: string) => `${Math.abs(x).toFixed(1)}° ${x >= 0 ? pos : neg}`;
  const name = (peak ? peak.name : "Highest point").toLocaleUpperCase("en-GB");
  const h = Math.round(peak ? peak.height : high).toLocaleString("en-GB");
  return `${deg(lat, "N", "S")}${CARD_SEP1}${deg(lon, "E", "W")}${CARD_SEP2}${name} ${h} m`;
}

/** The details line for a puzzle whose south-west corner is `sw` (grid m), `width` × `height` m, highest ground `high`. */
export function puzzleCardDetails(sw: GridPoint, width: number, height: number, high: number, more: NamedPeak[] = []): string {
  const mid = gridToLatLon({ e: sw.e + width / 2, n: sw.n + height / 2 });
  return cardDetails(mid.lat, mid.lon, highestNamedPeak(sw, width, height, high, more), high);
}
