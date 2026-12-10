/**
 * Saved presets for the map puzzle windows (pure): the window's choices under a name, kept in this browser
 * (localStorage `juracad.islandPresets`, `juracad.mountainPresets`, `juracad.photoPresets`) and in .json files so they can
 * move to another computer. Every value is checked when read: a bad or missing one falls back to the window's usual one,
 * unknown keys are ignored, so an old or hand-edited file never breaks the window. Nothing to do with the Map puzzles
 * lock is ever kept here. Map files and pictures aren't kept: a preset only remembers that the area came from one.
 */
import { BOUNDARY_LEVELS, ISLANDS } from "./islands";
import { ISLAND_DEFAULTS, LEAST_PIECE_SIZE, type IslandLand } from "./islandPuzzle";
import { LEAST_BASE_ROOM, MOST_BASE_ROOM } from "./baseOutline";
import { MOST_SEA_MARGIN, SEA_MARGIN } from "./islandSea";
import { TIDY_MARKS, type MarkChoice } from "./mapMarks";
import { MOST_TRIM, NO_TRIM, type Trim } from "./mountainCrop";
import { MOUNTAIN_DEFAULTS } from "./mountainPuzzle";
import { LAYER_HEIGHTS, type PrintWay } from "./mountainInPlace";
import type { OsmDetail } from "./osm";
import { PEAKS } from "./peaks";
import type { ColourBand, ColourMode, ColourSpec } from "./colour";
import { MATERIAL_CHOICES, USUAL_MATERIAL } from "./puzzleMaterial";

/** The windows that keep presets: the Island puzzle, the Mountain puzzle and the Photo relief puzzle. */
export type PresetWindow = "island" | "mountain" | "photo";

/** Where each window's presets are kept in this browser. */
export const PRESET_KEYS: Record<PresetWindow, string> = { island: "juracad.islandPresets", mountain: "juracad.mountainPresets", photo: "juracad.photoPresets" };
/** The kind of file "Save to file…" writes. */
export const PRESET_FORMAT = "juracad-puzzle-presets";
export const PRESET_VERSION = 1;
/** The longest name, and the most presets one window keeps. */
export const MOST_NAME = 60;
export const MOST_PRESETS = 100;
/** The most paths/roads left off by hand that a preset keeps (way ids). */
export const MOST_DROPPED = 20_000;

// ---- checking values ----------------------------------------------------------------------------------------------

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : null);
const num = (v: unknown, usual: number, least: number, most: number, whole = false): number =>
  typeof v === "number" && Number.isFinite(v) && v >= least && v <= most && (!whole || Number.isInteger(v)) ? v : usual;
const bool = (v: unknown, usual: boolean): boolean => (typeof v === "boolean" ? v : usual);
const str = (v: unknown, usual: string, most = 200): string => (typeof v === "string" && v.length <= most ? v : usual);
const oneOf = <T extends string>(v: unknown, choices: readonly T[], usual: T): T => (typeof v === "string" && (choices as readonly string[]).includes(v) ? (v as T) : usual);
const strings = (v: unknown, most: number): string[] => (Array.isArray(v) ? [...new Set(v.filter((s): s is string => typeof s === "string" && s.length > 0 && s.length <= 100))].slice(0, most) : []);
const HEX = /^#[0-9a-f]{6}$/i;
const hex = (v: unknown): string | null => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : null);
const hexOrNull = (v: unknown, usual: string | null): string | null => (v === null ? null : hex(v) ?? usual);
/** One of a drop-down's numbers (as the window offers them), else the usual one. */
const numOneOf = (v: unknown, choices: readonly number[], usual: number): number => (typeof v === "number" && choices.includes(v) ? v : usual);
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function readTrim(v: unknown): Trim {
  const r = rec(v);
  if (!r) return NO_TRIM;
  const t = { n: num(r.n, 0, 0, MOST_TRIM), e: num(r.e, 0, 0, MOST_TRIM), s: num(r.s, 0, 0, MOST_TRIM), w: num(r.w, 0, 0, MOST_TRIM) };
  return !t.n && !t.e && !t.s && !t.w ? NO_TRIM : t;
}

function readKm(v: unknown, usual: [number, number], most: number): [number, number] {
  return Array.isArray(v) && v.length === 2 ? [num(v[0], usual[0], 0.2, most), num(v[1], usual[1], 0.2, most)] : usual;
}

function readMarks(v: unknown): MarkChoice {
  const r = rec(v);
  if (!r) return TIDY_MARKS;
  return {
    water: oneOf(r.water, ["standing", "all"] as const, TIDY_MARKS.water),
    paths: oneOf(r.paths, ["none", "hills", "all"] as const, TIDY_MARKS.paths),
    roads: oneOf(r.roads, ["none", "trunk", "main", "all"] as const, TIDY_MARKS.roads),
  };
}

const DETAILS = ["area", "water", "all"] as const;

/** The filament line, when it's one the windows offer; else the usual PLA. */
const readMaterial = (v: unknown): string => (typeof v === "string" && (v === USUAL_MATERIAL || MATERIAL_CHOICES.some((g) => g.lines.includes(v))) ? v : USUAL_MATERIAL);

/**
 * A preset's colours, checked: null when there are none worth keeping (the window then keeps its usual colours). Bad
 * bands are dropped; fewer than two good ones = none.
 */
export function readColour(v: unknown): ColourSpec | null {
  const r = rec(v);
  if (!r) return null;
  const mode = oneOf<ColourMode>(r.mode, ["plain", "bands", "full"], "bands");
  const bands: ColourBand[] = [];
  if (Array.isArray(r.bands))
    for (const b of r.bands.slice(0, 8)) {
      const o = rec(b);
      const colour = hex(o?.colour);
      if (!o || !colour) continue;
      bands.push({ name: str(o.name, `Band ${bands.length + 1}`, 60), colour, from: num(o.from, 0, -1000, 10000), ...(o.snow === true ? { snow: true } : {}) });
    }
  if (bands.length < 2 && mode !== "plain") return null;
  // Plain with a lone band: none (the colour panel fills in its usual bands when colours are switched on).
  if (bands.length < 2) bands.length = 0;
  const spools: Record<string, string> = {};
  const sp = rec(r.spools);
  if (sp) for (const [k, code] of Object.entries(sp)) if (hex(k) && typeof code === "string" && code.length <= 40) spools[k.toLowerCase()] = code;
  const out: ColourSpec = {
    mode,
    bands,
    base: hexOrNull(r.base, null),
    water: hexOrNull(r.water, null),
    paths: hexOrNull(r.paths, null),
    roads: hexOrNull(r.roads, null),
    layer: num(r.layer, 0.2, 0.04, 1),
    ...(Object.keys(spools).length ? { spools } : {}),
  };
  if (r.firstLayer !== undefined) {
    const f = num(r.firstLayer, NaN, 0.04, 1);
    if (Number.isFinite(f)) out.firstLayer = f;
  }
  return out;
}

/** What's kept of a window's colours: the choices, not the "printed stacked" flag the window works out itself. */
export function colourToKeep(c: ColourSpec): ColourSpec {
  const { stacked: _stacked, ...rest } = c;
  void _stacked;
  return rest;
}

// ---- the Island puzzle --------------------------------------------------------------------------------------------

export interface IslandPresetValues {
  /** Where the island comes from: the list, round a grid reference, or a map file (chosen again when the preset is loaded). */
  source: "island" | "ref" | "osm";
  islandId: string;
  ref: string;
  km: [number, number];
  trim: Trim;
  cutBy: "pieces" | "boundaries" | "one";
  /** The boundaries' level (when cut along boundaries). */
  level: number;
  /** "As many pieces as will print well". */
  most: boolean;
  scale: number;
  piece: number;
  base: number;
  relief: number;
  fit: number;
  seed: number;
  /** Height (m) below which it's sea. */
  sea: number;
  land: IslandLand;
  inPlace: boolean;
  seaOn: boolean;
  seaMm: number;
  /** A rectangle of sea (the whole area printed) instead of a border; missing: no. */
  seaFill?: boolean;
  /** The sea's top at this height (mm) to sit flush in a base board (missing: off). */
  seaTop?: number;
  /** The sea a step this far (mm) below the coast (missing: flush with it, the usual since the owner asked). */
  seaStep?: number;
  /** The room (mm) left round the puzzle in a base's window (missing: the one kept in the browser, else the usual). An older
   *  preset's `baseFit` (v0.149–v0.152's "base fit gap") means something else and is left out. */
  baseRoom?: number;
  /** The name typed for the base's engraving (missing: the window's suggestion). */
  baseName?: string;
  /** The details line typed for the base's engraving (missing: the window's suggestion). */
  baseDetails?: string;
  /** A list island's nearby small islands taken in. */
  nearby: string[];
  /**
   * Its nearby islands ticked at first (the Calf of Man) that were unticked. Missing (a preset saved before the island had
   * them): those are taken in, as they always were.
   */
  nearbyOff?: string[];
  detail: OsmDetail;
  marks: MarkChoice;
  /** Paths and roads clicked off on the top view (the map's way ids). */
  dropped: string[];
  towerOff: boolean;
  /** The filament line ("PLA" = the usual). */
  material: string;
  /** The colours; null = the window's usual ones. */
  colour: ColourSpec | null;
  /** The list island the preset was saved with, when this JuraCAD's list no longer has it (`islandId` is then the usual one). */
  gone?: string;
}

/** The longest name and details line typed for a base's engraving (characters; JuraCUT's own boxes take 60 and 160). */
export const BASE_NAME_MOST = 60;
export const BASE_DETAILS_MOST = 160;

/** The Island puzzle window's own starting choices. */
export const ISLAND_PRESET_USUAL: IslandPresetValues = {
  source: "island",
  islandId: "arran",
  ref: "NR 95 36",
  km: [30, 40],
  trim: NO_TRIM,
  cutBy: "pieces",
  level: 6,
  most: false,
  scale: ISLAND_DEFAULTS.scale,
  piece: ISLAND_DEFAULTS.piece,
  base: ISLAND_DEFAULTS.base,
  relief: ISLAND_DEFAULTS.relief,
  fit: ISLAND_DEFAULTS.fit,
  seed: ISLAND_DEFAULTS.seed,
  sea: ISLAND_DEFAULTS.sea,
  land: ISLAND_DEFAULTS.land,
  inPlace: false,
  seaOn: true,
  seaMm: SEA_MARGIN,
  nearby: [],
  detail: "area",
  marks: TIDY_MARKS,
  dropped: [],
  towerOff: false,
  material: "PLA",
  colour: null,
};

/**
 * The nearby islands taken in: those saved, plus the island's ones ticked at first that weren't unticked (`off`; null = a
 * preset from before they were offered, which always had them).
 */
function withFirstNearby(saved: string[], islandId: string, off: string[] | null): string[] {
  const first = (ISLANDS.find((i) => i.id === islandId)?.only?.nearby ?? []).filter((n) => n.ticked).map((n) => n.id);
  const add = first.filter((id) => !saved.includes(id) && !(off ?? []).includes(id));
  return add.length ? [...saved, ...add] : saved;
}

export function readIslandValues(v: unknown): IslandPresetValues {
  const r = rec(v) ?? {};
  const u = ISLAND_PRESET_USUAL;
  const islandId = typeof r.islandId === "string" && ISLANDS.some((i) => i.id === r.islandId) ? r.islandId : u.islandId;
  // An island the list no longer has: said when the preset is loaded (kept through the browser's copy until saved again).
  const gone = typeof r.islandId === "string" && r.islandId !== islandId && r.islandId.length <= 100 ? r.islandId : typeof r.gone === "string" && r.gone.length <= 100 ? r.gone : undefined;
  const nearbyKnown = new Set((ISLANDS.find((i) => i.id === islandId)?.only?.nearby ?? []).map((n) => n.id));
  return {
    source: oneOf(r.source, ["island", "ref", "osm"] as const, u.source),
    islandId,
    ref: str(r.ref, u.ref, 40),
    km: readKm(r.km, u.km, 1300),
    trim: readTrim(r.trim),
    cutBy: oneOf(r.cutBy, ["pieces", "boundaries", "one"] as const, u.cutBy),
    level: typeof r.level === "number" && BOUNDARY_LEVELS.some(([l]) => l === r.level) ? r.level : u.level,
    most: bool(r.most, u.most),
    scale: num(r.scale, u.scale, 0.2, 10),
    piece: num(r.piece, u.piece, LEAST_PIECE_SIZE, 150),
    base: num(r.base, u.base, 1.5, 30),
    relief: num(r.relief, u.relief, 0, 150),
    fit: num(r.fit, u.fit, 0, 0.5),
    seed: num(r.seed, u.seed, 1, 999999, true),
    sea: num(r.sea, u.sea, -100, 1000),
    land: oneOf<IslandLand>(r.land, ["islands", "biggest", "all"], u.land),
    inPlace: bool(r.inPlace, u.inPlace),
    seaOn: bool(r.seaOn, u.seaOn),
    seaMm: num(r.seaMm, u.seaMm, 0, MOST_SEA_MARGIN),
    ...(r.seaFill === true ? { seaFill: true } : {}),
    ...(typeof r.seaTop === "number" && r.seaTop >= 1.5 && r.seaTop <= 25 ? { seaTop: r.seaTop } : {}),
    ...(typeof r.seaStep === "number" && r.seaStep >= 0.2 && r.seaStep <= 5 ? { seaStep: r.seaStep } : {}),
    ...(typeof r.baseRoom === "number" && r.baseRoom >= LEAST_BASE_ROOM && r.baseRoom <= MOST_BASE_ROOM ? { baseRoom: r.baseRoom } : {}),
    ...(typeof r.baseName === "string" && r.baseName.length <= BASE_NAME_MOST ? { baseName: r.baseName } : {}),
    ...(typeof r.baseDetails === "string" && r.baseDetails.length <= BASE_DETAILS_MOST ? { baseDetails: r.baseDetails } : {}),
    nearby: withFirstNearby(strings(r.nearby, 50).filter((id) => nearbyKnown.has(id)), islandId, Array.isArray(r.nearbyOff) ? strings(r.nearbyOff, 50) : null),
    ...(Array.isArray(r.nearbyOff) ? { nearbyOff: strings(r.nearbyOff, 50).filter((id) => nearbyKnown.has(id)) } : {}),
    detail: oneOf(r.detail, DETAILS, u.detail),
    marks: readMarks(r.marks),
    dropped: strings(r.dropped, MOST_DROPPED),
    towerOff: bool(r.towerOff, u.towerOff),
    material: readMaterial(r.material),
    colour: readColour(r.colour),
    ...(gone ? { gone } : {}),
  };
}

// ---- the Mountain and Photo relief puzzles ------------------------------------------------------------------------

export interface MountainPresetValues {
  source: "peak" | "ref" | "picture" | "osm";
  peakId: string;
  ref: string;
  km: [number, number];
  /** A map picture's corners (grid references); the picture itself is chosen again. */
  corners: [string, string];
  trim: Trim;
  detail: OsmDetail;
  marks: MarkChoice;
  dropped: string[];
  scale: number;
  cube: number;
  exaggeration: number;
  base: number;
  fit: number;
  seed: number;
  onePiece: boolean;
  most: boolean;
  printWay: PrintWay;
  layerHeight: number;
  /** The breakaway layers' filament slot (null = the next one free). */
  breakChoice: number | null;
  /** The breakaway layers on the second nozzle (null = the printer's usual). */
  secondOn: boolean | null;
  towerOff: boolean;
  snowOn: boolean;
  /** Where the snow starts (m); null = worked out from the heights when they load. */
  snowline: number | null;
  borderOn: boolean;
  /** The border's words; null = the usual ones for the mountain. */
  borderText: string | null;
  /** Photo relief: how high the picture stands, light or dark high, smoothing. */
  relief: number;
  invert: boolean;
  smooth: number;
  material: string;
  colour: ColourSpec | null;
}

/** The Photo relief window's Smoothing choices. */
const SMOOTHING = [0, 1, 2, 4] as const;

export const MOUNTAIN_PRESET_USUAL: MountainPresetValues = {
  source: "peak",
  peakId: PEAKS[0].id,
  ref: "NN 166 712",
  km: [5, 4],
  corners: ["", ""],
  trim: NO_TRIM,
  detail: "water",
  marks: TIDY_MARKS,
  dropped: [],
  scale: MOUNTAIN_DEFAULTS.scale,
  cube: MOUNTAIN_DEFAULTS.cube,
  exaggeration: MOUNTAIN_DEFAULTS.exaggeration,
  base: MOUNTAIN_DEFAULTS.base,
  fit: MOUNTAIN_DEFAULTS.fit,
  seed: MOUNTAIN_DEFAULTS.seed,
  onePiece: false,
  most: false,
  printWay: "apart",
  layerHeight: 0.2,
  breakChoice: null,
  secondOn: null,
  towerOff: false,
  snowOn: true,
  snowline: null,
  borderOn: false,
  borderText: null,
  relief: 20,
  invert: false,
  smooth: 1,
  material: "PLA",
  colour: null,
};

export function readMountainValues(v: unknown): MountainPresetValues {
  const r = rec(v) ?? {};
  const u = MOUNTAIN_PRESET_USUAL;
  return {
    source: oneOf(r.source, ["peak", "ref", "picture", "osm"] as const, u.source),
    peakId: typeof r.peakId === "string" && PEAKS.some((p) => p.id === r.peakId) ? r.peakId : u.peakId,
    ref: str(r.ref, u.ref, 40),
    km: readKm(r.km, u.km, 40),
    corners: Array.isArray(r.corners) && r.corners.length === 2 ? [str(r.corners[0], "", 40), str(r.corners[1], "", 40)] : u.corners,
    trim: readTrim(r.trim),
    detail: oneOf(r.detail, DETAILS, u.detail),
    marks: readMarks(r.marks),
    dropped: strings(r.dropped, MOST_DROPPED),
    scale: num(r.scale, u.scale, 0.2, 10),
    cube: num(r.cube, u.cube, 10, 100),
    exaggeration: num(r.exaggeration, u.exaggeration, 0.25, 5),
    base: num(r.base, u.base, 1, 60),
    fit: num(r.fit, u.fit, 0, 0.5),
    seed: num(r.seed, u.seed, 1, 999999, true),
    onePiece: bool(r.onePiece, u.onePiece),
    most: bool(r.most, u.most),
    printWay: oneOf<PrintWay>(r.printWay, ["apart", "layers", "together"], u.printWay),
    layerHeight: numOneOf(r.layerHeight, LAYER_HEIGHTS, u.layerHeight),
    breakChoice: r.breakChoice === null ? null : num(r.breakChoice, NaN, 1, 16, true) || null,
    secondOn: r.secondOn === null || typeof r.secondOn !== "boolean" ? null : r.secondOn,
    towerOff: bool(r.towerOff, u.towerOff),
    snowOn: bool(r.snowOn, u.snowOn),
    snowline: r.snowline === null ? null : (() => {
      const s = num(r.snowline, NaN, 0, 1400);
      return Number.isFinite(s) ? s : null;
    })(),
    borderOn: bool(r.borderOn, u.borderOn),
    borderText: typeof r.borderText === "string" && r.borderText.length <= 300 ? r.borderText : null,
    relief: num(r.relief, u.relief, 2, 150),
    invert: bool(r.invert, u.invert),
    smooth: numOneOf(r.smooth, SMOOTHING, u.smooth),
    material: readMaterial(r.material),
    colour: readColour(r.colour),
  };
}

// ---- lists of presets ---------------------------------------------------------------------------------------------

export type PresetValues<W extends PresetWindow> = W extends "island" ? IslandPresetValues : MountainPresetValues;

export interface Preset<V> {
  name: string;
  values: V;
}

/** A window's presets, and the one it starts with (by name; null = none). */
export interface PresetList<V> {
  presets: Preset<V>[];
  startWith: string | null;
}

export const readValues = <W extends PresetWindow>(w: W, v: unknown): PresetValues<W> =>
  (w === "island" ? readIslandValues(v) : readMountainValues(v)) as PresetValues<W>;

/** A name tidied (spaces trimmed and run together, ≤ MOST_NAME characters); "" when there's nothing left. */
export const tidyName = (name: string) => name.replace(/\s+/g, " ").trim().slice(0, MOST_NAME);
const sameName = (a: string, b: string) => tidyName(a).toLowerCase() === tidyName(b).toLowerCase();

/** The preset of that name (names are matched ignoring capitals and spaces at the ends). */
export const findPreset = <V>(list: PresetList<V>, name: string): Preset<V> | undefined => list.presets.find((p) => sameName(p.name, name));

/** The list read back: every preset checked, nameless and same-named ones dropped (the first kept). */
export function readPresetList<W extends PresetWindow>(w: W, v: unknown): PresetList<PresetValues<W>> {
  const r = rec(v);
  const presets: Preset<PresetValues<W>>[] = [];
  if (r && Array.isArray(r.presets))
    for (const p of r.presets) {
      const o = rec(p);
      const name = o && typeof o.name === "string" ? tidyName(o.name) : "";
      if (!o || !name || presets.some((q) => sameName(q.name, name))) continue;
      presets.push({ name, values: readValues(w, o.values) });
      if (presets.length >= MOST_PRESETS) break;
    }
  const startWith = r && typeof r.startWith === "string" && presets.some((p) => sameName(p.name, r.startWith as string)) ? presets.find((p) => sameName(p.name, r.startWith as string))!.name : null;
  return { presets, startWith };
}

export const NO_PRESETS: PresetList<never> = { presets: [], startWith: null };

/** The list with this preset added, or put in place of the one with the same name (which keeps its place). */
export function withPreset<V>(list: PresetList<V>, preset: Preset<V>): PresetList<V> {
  const name = tidyName(preset.name);
  if (!name) return list;
  const i = list.presets.findIndex((p) => sameName(p.name, name));
  const p = { name, values: preset.values };
  if (i >= 0) {
    const presets = list.presets.slice();
    presets[i] = p;
    return { presets, startWith: list.startWith && sameName(list.startWith, name) ? name : list.startWith };
  }
  if (list.presets.length >= MOST_PRESETS) return list;
  return { presets: [...list.presets, p], startWith: list.startWith };
}

/** The list without the preset of that name (it's no longer the one the window starts with either). */
export function withoutPreset<V>(list: PresetList<V>, name: string): PresetList<V> {
  return { presets: list.presets.filter((p) => !sameName(p.name, name)), startWith: list.startWith && sameName(list.startWith, name) ? null : list.startWith };
}

/** The window starts with this preset (null: with its usual choices). */
export function startingWith<V>(list: PresetList<V>, name: string | null): PresetList<V> {
  const p = name ? findPreset(list, name) : undefined;
  return { presets: list.presets, startWith: p ? p.name : null };
}

/** Why a name can't be used, in plain words, or null. */
export function nameProblem(name: string): string | null {
  return tidyName(name) ? null : "Type a name for the preset.";
}

/** A name not yet in the list: the name itself, else "name (2)", "name (3)"… */
export function freePresetName<V>(list: PresetList<V>, name: string): string {
  const base = tidyName(name) || "Preset";
  if (!findPreset(list, base)) return base;
  for (let k = 2; ; k++) {
    const suffix = ` (${k})`;
    const n = base.slice(0, MOST_NAME - suffix.length) + suffix;
    if (!findPreset(list, n)) return n;
  }
}

/** Presets from a file added to the list, renamed where a name is taken. How many came in is `added`. */
export function addPresets<V>(list: PresetList<V>, incoming: Preset<V>[]): { list: PresetList<V>; added: number } {
  let out = list;
  let added = 0;
  for (const p of incoming) {
    const next = withPreset(out, { name: freePresetName(out, p.name), values: p.values });
    if (next !== out) added++;
    out = next;
  }
  return { list: out, added };
}

// ---- kept in this browser -----------------------------------------------------------------------------------------

/** The little of localStorage presets need (so tests can pass their own). */
export interface PresetStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function browserStorage(): PresetStorage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** A window's presets as kept in this browser (none when nothing is kept, it can't be read, or storage is off). */
export function readPresets<W extends PresetWindow>(w: W, store: PresetStorage | null = browserStorage()): PresetList<PresetValues<W>> {
  try {
    const raw = store?.getItem(PRESET_KEYS[w]);
    return raw ? readPresetList(w, JSON.parse(raw)) : { presets: [], startWith: null };
  } catch {
    return { presets: [], startWith: null };
  }
}

/** Keeps a window's presets in this browser; false when they couldn't be kept (a private window, storage full). */
export function writePresets<W extends PresetWindow>(w: W, list: PresetList<PresetValues<W>>, store: PresetStorage | null = browserStorage()): boolean {
  try {
    if (!store) return false;
    store.setItem(PRESET_KEYS[w], JSON.stringify({ version: PRESET_VERSION, presets: list.presets, startWith: list.startWith }));
    return true;
  } catch {
    return false;
  }
}

// ---- files --------------------------------------------------------------------------------------------------------

const WINDOW_NAMES: Record<PresetWindow, string> = { island: "Island puzzle", mountain: "Mountain puzzle", photo: "Photo relief puzzle" };

/** A .json file of presets (all of a window's, or just one). */
export function presetsFile<V>(w: PresetWindow, presets: Preset<V>[]): string {
  return JSON.stringify({ format: PRESET_FORMAT, version: PRESET_VERSION, window: w, presets }, null, 2);
}

/** The presets in a file, checked — or why it can't be used, in plain words. */
export function readPresetsFile<W extends PresetWindow>(w: W, text: string): Preset<PresetValues<W>>[] | string {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return "That file isn't a presets file (it couldn't be read).";
  }
  const r = rec(data);
  if (!r || r.format !== PRESET_FORMAT) return "That file isn't a JuraCAD puzzle presets file.";
  if (typeof r.version === "number" && r.version > PRESET_VERSION) return "Those presets were saved by a newer JuraCAD — reload the page to update it, then try again.";
  if (r.window !== w) {
    const other = typeof r.window === "string" && own(WINDOW_NAMES, r.window) ? `the ${WINDOW_NAMES[r.window as PresetWindow]}` : "another window";
    return `Those presets are for ${other}, not the ${WINDOW_NAMES[w]}.`;
  }
  const list = readPresetList(w, { presets: r.presets });
  return list.presets.length ? list.presets : "There are no presets in that file.";
}
