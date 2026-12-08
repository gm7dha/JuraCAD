/**
 * An island (or any land) as a flat jigsaw of 3D printed pieces (pure, mm, z up): the coast is the puzzle's edge,
 * pieces are cut along real boundaries (counties, from an OpenStreetMap file) or into irregular pieces of about a chosen
 * size, neighbouring pieces lock together with a dovetail, and each piece's top is the ground, its relief raised.
 *
 * How: the land is drawn on a fine grid (`cell` mm). Each grid cell gets a piece number: sea is −1; land goes to the
 * boundary it's in, or to the nearest of a scatter of seeded points (Voronoi cells). Pieces split by the sea become
 * pieces of their own; pieces too small to pick up join a neighbour. Then a dovetail is painted across each long
 * enough border, into one side or the other. Each piece's outline is traced from a signed distance to its edge (a
 * Euclidean distance transform), `fit` inside its own cells, so neighbours have a gap of 2 × fit; marching squares give a
 * watertight mesh: the ground on top, flat underneath, walls round every edge.
 *
 * Map marks (paths, rivers, lochs, roads, buildings from OpenStreetMap) are pressed into the ground with the Mountain
 * puzzle's `groundMarks`, on one height field shared by every piece (so a river crossing a join lines up across the
 * gap). Only land is meshed, so rivers end at the coast and the sea stays as it is; grooves fade out over thin parts
 * (dovetails, narrow strips) and never leave the ground thinner than `LEAST_BASE`.
 */
import { outsideLoops, traceField } from "./footprint";
import { heightAt, type HeightGrid } from "./elevation";
import { coastAgrees, coastMask, LEFT_OUT_BELOW } from "./coastline";
import { BUILDING_LEAST, groundMarks, onPrintLayer, PRINT_LAYER, type GroundMarks, type PrintLayers } from "./groundMarks";
import { cutGrooves, type GrooveIndex } from "./grooveCut";
import { smoothedFeatures } from "./smoothLines";
import { maskRings, MOST_SEA_MARGIN, seaBand } from "./islandSea";
import type { Body, PuzzlePiece } from "./mountainPuzzle";
import { NO_FEATURES, type MapFeatures, type OsmLineKind } from "./osm";
import { bestRoom, centredRooms, platesInPlace, roomScale, towerCorner, towerSpot, type BedRect } from "./puzzle3mf";

type XY = [number, number];

/** Which land to keep: every island (land running off the area's edge is left out), the biggest only, or all of it. */
export type IslandLand = "islands" | "biggest" | "all";

export interface IslandSpec {
  bed: [number, number, number];
  /** The print layers lochs' flat tops go on (the colour panel's; missing: 0.2 mm). Only given when there's water. */
  printLayer?: PrintLayers;
  /** 1 = the puzzle fills the bed. */
  scale: number;
  /** About how big pieces are (mm) when they're cut into cells. */
  piece: number;
  /** Solid under the coast (mm). */
  base: number;
  /** How far the highest ground stands above the coast (mm). */
  relief: number;
  /** Gap each side between pieces (mm). */
  fit: number;
  seed: number;
  /** Height (m) below which it's sea. */
  sea: number;
  land: IslandLand;
  /**
   * Printed put together, every piece where it sits in the finished puzzle, on one plate: 100% then fits the island's
   * land (not the whole area, sea and all) to the bed less its margins, and the scale can't go past 100%.
   */
  inPlace?: boolean;
  /** Put together: parts of the bed it must keep clear of (the printer's no-print corners). */
  keepOut?: BedRect[];
  /** Put together in several filaments: leave a spot for Bambu Studio's prime tower. */
  tower?: boolean;
  /** One island only (a list entry's): only its land is kept, whatever `land` says, and parted from land it's joined to. */
  only?: IslandOnly;
  /**
   * In one piece: a solid model, not a puzzle — each separate bit of land kept is one piece (no cuts, dovetails or fit
   * gap; `piece`, `fit` and `seed` are not used). Missing: the jigsaw.
   */
  onePiece?: boolean;
  /**
   * A border of sea round the coast (mm on the puzzle; missing or 0: none, the puzzle is the land alone): every cell that
   * isn't land within this of the kept land is printed as flat sea level with the coast (or `seaStep` below it), cut into pieces with the land.
   */
  seaMargin?: number;
  /**
   * A rectangle of sea (missing: as before): the whole area is printed — the land kept as usual, everything else flat sea
   * at the border's level — so every island in it is held in one rectangular puzzle. `seaMargin` is then not used, and
   * printed put together the whole area (not just the land) fills the bed.
   */
  seaFill?: boolean;
  /**
   * The sea's top this high above the bed (mm; with a border or a rectangle of sea), so the puzzle sits flush in a base
   * board of that thickness (JuraCUT's "Base for a printed puzzle"): the sea goes on the print layer boundary nearest it
   * (`seaTopOn`) whatever the base, which must stand at least a layer above it (with `seaStep`) or as high (flush). Missing: as before.
   */
  seaTop?: number;
  /**
   * The sea a step below the coast (mm; with a border or a rectangle of sea): its top at least this far — and at least a
   * print layer — under the land's base, so a low coast shows in one colour (v0.137–v0.141's way, `SEA_BELOW`). Missing:
   * the sea is flush with the coast — its top the print layer at or just under the base, the land at 0 m `FLUSH_RISE` above it.
   */
  seaStep?: number;
}

/**
 * Just one island's land (points on the OS grid, metres): the land holding a `keep` point (or the nearest land, within
 * `KEEP_REACH`) is kept and everything else dropped. Where the height data joins it to other land — a bridge, or narrows
 * too fine for the data — it's parted at the narrowest neck between them: from land holding an `apart` point and from
 * land on the area's edge (the island itself has sea round it, so land there is something else).
 */
export interface IslandOnly {
  keep: { e: number; n: number }[];
  apart?: { e: number; n: number }[];
  /**
   * Points in sea lochs that stay sea even when the height data closes their mouths (Mull's Loch Spelve and Loch Don):
   * a closed-in patch holding one is never filled in. Used with no keep points too (a trimmed area, decided already).
   */
  sea?: { e: number; n: number }[];
  /**
   * Small islands nearby that may be taken in (the window's ticks; none by default but those `ticked`): each by its points in `apart`
   * (indexes) and/or keep points of its own, and sea points of its own (a bay between it and the island). See `withNearby`.
   */
  nearby?: NearbyIsland[];
  /**
   * Land never kept, whatever the Land choice: outlines (OS grid points, metres) round land that can't be left out by the
   * area's edge alone (France, which a rectangle round Britain and Ireland can't help taking in). Land with its middle
   * inside one is left out (printed as sea in a rectangle of sea).
   */
  leaveOut?: { e: number; n: number }[][];
  /**
   * Keep every island, not just this one (a rectangle of sea): only land holding an `apart` point — parted from the
   * island first where it's joined to it — and land running off the area's own edges are left out.
   */
  keepOthers?: true;
}

export interface NearbyIsland {
  id: string;
  name: string;
  apart?: number[];
  keep?: { e: number; n: number }[];
  sea?: { e: number; n: number }[];
  /** Outlines of `leaveOut` (indexes) it lies in: taken in, they're no longer left out. */
  leaveOut?: number[];
  /** Ticked at first in the window (`nearbyAtFirst`). */
  ticked?: true;
  /**
   * Where the area's sides come in to when it's left out (OS grid, metres; `placeArea` in islands.ts): Scotland without
   * Shetland ends just north of Orkney, so the rest prints bigger. Missing: the area stays as it is.
   */
  edges?: { n?: number; e?: number; s?: number; w?: number };
}

/** Land (m², or share of what's kept) the cut may give to the other side, beyond its own shaved coast, before saying so. */
export const MOST_HANDED = 2_000_000;
export const MOST_HANDED_SHARE = 0.03;

/** How far (m) a keep or apart point looks for land when it falls on sea, and the widest neck (m, half of it) parted. */
export const KEEP_REACH = 2000;
/** How far (m) an apart point looks for land when it falls on sea: not far, so a point on an islet the data hasn't got never lands on the island itself. */
export const APART_REACH = 600;
/** How far (m) a sea point (`IslandOnly.sea`) looks for sea when the grid reads its own spot as land. */
export const SEA_REACH = 300;
export const WIDEST_NECK = 1500;
/** Heights (m) of low ground tried as shore, in turn, when an island can't be cut free from other land by shape alone. */
export const LOW_JOINS = [2, 5, 10, 20];

export const ISLAND_DEFAULTS: Omit<IslandSpec, "bed"> = { scale: 1, piece: 35, base: 3, relief: 8, fit: 0.1, seed: 1, sea: 0.5, land: "islands" };

/**
 * The fit gap each side when the puzzle is printed put together — the usual one. The meshes' outlines sit `fit` inside
 * each piece's cells and the marching squares cut corners a little more, so at 0.1 the narrowest gap between neighbouring
 * pieces measures about 0.3 mm (0.4 at 0.15): the clearance print-in-place joints use on a 0.4 mm nozzle.
 */
export const IN_PLACE_FIT = 0.1;

/**
 * In one piece the outline sits this far (mm) inside the land's cells: not 0, where the coast's top edge lands exactly on
 * the base's height and colour bands cut there come out open.
 */
export const ONE_PIECE_FIT = 0.05;
/**
 * In one piece the ground never comes within this (mm) of the base's top: the coast runs all round at the base's height,
 * so a colour band cut there (the base's own top is a print layer) would graze it everywhere and come out open.
 */
export const ONE_PIECE_RISE = 0.02;

/** Lines to cut along (boundaries, on the OS grid, metres) and names for the areas between them. */
export interface IslandCuts {
  lines: XY[][];
  names: { text: string; at: XY }[];
}

export interface IslandPiece extends PuzzlePiece {
  /** The area it's from, when cut along boundaries that have names. */
  region?: string;
  area: number;
  /** Dovetails holding it to its neighbours, and how many neighbours it has. */
  joints: number;
  neighbours: number;
}

/** The map marks on the puzzle (mm, x east, y north), for the preview: lines clipped to the land, shapes as they are. */
export interface IslandMarks {
  /** `ids`: the map's ways the line came from (pickMarks.ts), so the top view can tell which paths are on the land. */
  lines: { kind: OsmLineKind; pts: XY[]; thin?: true; ids?: string[] }[];
  shapes: { kind: "water" | "building"; rings: XY[][] }[];
  /** Lines and shapes on the land, and how many were too small to show at this scale. */
  shown: number;
  tooSmall: number;
}

export const NO_MARKS: IslandMarks = { lines: [], shapes: [], shown: 0, tooSmall: 0 };

export interface IslandPuzzle {
  width: number;
  height: number;
  /** The grid point (m) at the puzzle's (0, 0): the area's south-west corner, or the land's when printed put together. */
  origin: { e: number; n: number };
  /** Put together: the rectangle, centred on the bed, it was sized for (and goes in). */
  room?: BedRect;
  /**
   * Put together with a prime tower: where its front-left corner can go (mm on the bed, null if nowhere), and whether the
   * puzzle had to be made smaller to leave the back-left corner free for it.
   */
  tower?: { at: [number, number] | null; shrunk: boolean };
  /** mm per metre across. */
  k: number;
  /** The highest ground (m). */
  high: number;
  pieces: IslandPiece[];
  /** Cut along the map's boundaries. */
  alongBoundaries: boolean;
  /** Dovetails made, and borders too short or crowded for one. */
  joins: number;
  unjoined: number;
  /** Pieces with nothing to join to (islets on their own). */
  loose: number;
  warnings: string[];
  marks: IslandMarks;
  /** Every dovetail. */
  tabs: IslandTab[];
  /** Land and sea came from OpenStreetMap's coastline (missing: from the heights). */
  coastline?: true;
  /** The border of sea round the coast (missing: none): its rings on the OS grid (m), and its flat top's height (mm). */
  sea?: [number, number][][];
  seaLevel?: number;
  /** Dovetails left out as too thin at the neck to hold (missing: none). */
  droppedTabs?: number;
  /**
   * The puzzle's outside edge from above, put together (mm, puzzle coordinates; outside loops only, anticlockwise,
   * simplified to FOOTPRINT_TOL): what a base board's window follows when it isn't a rectangle of sea (`puzzleFootprint`).
   * Missing: a rectangle of sea.
   */
  footprint?: [number, number][][];
  /**
   * Which piece owns each cell of the puzzle's grid (missing: a puzzle in one piece) — kept so a base's window can be traced
   * at another fit gap without building again (baseOutline.ts).
   */
  cells?: PieceCells;
  /** The ground's height (mm) at x, y — the one field every piece's top is drawn from, marks and all. */
  groundAt(x: number, y: number): number;
}

/** The puzzle's grid of cells: `piece[j * nx + i]` = the piece owning cell (i, j) (−1 = none), cells `cell` mm square from (0, 0). */
export interface PieceCells {
  piece: Int32Array;
  nx: number;
  ny: number;
  cell: number;
  /** The fit gap the pieces were built with (mm). */
  fit: number;
}

/** A puzzle as sent back from a worker: everything but the `groundAt` function. */
export type IslandBuilt = Omit<IslandPuzzle, "groundAt">;

/** The smallest piece kept on its own (mm²); smaller ones join a neighbour. */
export const smallestPiece = (piece: number) => Math.max(60, (0.4 * piece) ** 2);

/** The thinnest base allowed (mm): map marks never take the ground below it either. */
export const LEAST_BASE = 1.5;
/** The thinnest base with a border of sea (mm): the sea's top then fits a print layer below the coast and still on LEAST_BASE or more. */
export const SEA_LEAST_BASE = 2;
/** Shortest line (mm on the puzzle) and smallest loch (mm²) worth pressing in; smaller ones would be dimples. */
export const LEAST_MARK_LINE = 3;
export const LEAST_MARK_WATER = 4;
/** Grooves fade to nothing over this far (mm) towards a dovetail's neck, and stay off it and this much round it. */
export const MARK_FADE = 1;
export const NECK_ROOM = 0.5;

/** The smallest piece size made (mm): below about 12 mm pieces get too small for two dovetails and join up (mostPieces.ts). */
export const LEAST_PIECE_SIZE = 10;

export function islandChecks(spec: IslandSpec): string[] {
  const out: string[] = [];
  if (!spec.onePiece && !(spec.piece >= LEAST_PIECE_SIZE && spec.piece <= 150)) out.push(`Pieces should be between ${LEAST_PIECE_SIZE} and 150 mm.`);
  if (!(spec.base >= LEAST_BASE && spec.base <= 30)) out.push("The base should be between 1.5 and 30 mm.");
  if (!(spec.relief >= 0 && spec.relief <= 150)) out.push("The highest ground should be between 0 and 150 mm above the base.");
  if (!spec.onePiece && !(spec.fit >= 0 && spec.fit <= 0.5)) out.push("The fit gap should be between 0 and 0.5 mm.");
  if (spec.seaMargin !== undefined && !(spec.seaMargin >= 0 && spec.seaMargin <= MOST_SEA_MARGIN)) out.push(`The border of sea should be between 0 and ${MOST_SEA_MARGIN} mm.`);
  const stepped = spec.seaStep !== undefined;
  if (stepped && !(spec.seaStep! >= 0.2 && spec.seaStep! <= MOST_SEA_STEP)) out.push(`The sea's step below the coast should be between 0.2 and ${MOST_SEA_STEP} mm.`);
  if (stepped && (spec.seaMargin || spec.seaFill) && spec.base < SEA_LEAST_BASE) out.push(`With a border of sea, the base should be at least ${SEA_LEAST_BASE} mm thick, so the sea can sit a layer below the coast.`);
  if (spec.seaTop !== undefined) {
    if (!spec.seaMargin && !spec.seaFill) out.push("The sea's height is for a puzzle with sea round it: choose a border of sea or fill the whole rectangle.");
    else if (!(spec.seaTop >= LEAST_BASE && spec.seaTop <= 25)) out.push(`The sea's height should be between ${LEAST_BASE} and 25 mm.`);
    else {
      const top = seaTopOn(spec.seaTop, spec.printLayer);
      if (!stepped) {
        if (spec.base < top - 1e-9) out.push(`With the sea ${round2(top)} mm high, the base should be at least ${round2(top)} mm thick, so the coast is level with the sea.`);
      } else if (spec.base < top + (spec.printLayer?.layer ?? PRINT_LAYER) - 1e-9) out.push(`With the sea ${round2(top)} mm high, the base should be at least ${round2(top + (spec.printLayer?.layer ?? PRINT_LAYER))} mm thick, so the coast stands above the sea.`);
    }
  }
  if (spec.inPlace && !(spec.scale <= 1 + 1e-9)) out.push("Printed put together, the whole island has to fit on the bed — the scale can be at most 100%.");
  return out;
}

const round2 = (v: number) => Math.round(v * 100) / 100;

/** Where the sea's top goes for `seaTop` (mm): the print layer boundary nearest it (the colour panel's layers, else 0.2 mm). */
export function seaTopOn(seaTop: number, layers?: PrintLayers): number {
  return Math.round(onPrintLayer(seaTop, 0, layers?.layer, layers?.first ?? layers?.layer) * 1e6) / 1e6;
}

/**
 * The base that puts the sea `seaTop` high with the coast `step` above it (mm): 0 = flush (the usual), the sea level with
 * the land at 0 m; else the step a border of sea is asked to keep below the coast (`IslandSpec.seaStep`).
 */
export function baseForSeaTop(seaTop: number, layers?: PrintLayers, step = 0): number {
  return Math.round((seaTopOn(seaTop, layers) + step) * 1e6) / 1e6;
}

/** The step below the coast when the sea's is ticked (mm): `SEA_BELOW`, as v0.137 made it; at most this much. */
export const MOST_SEA_STEP = 5;
/**
 * With the sea flush with the coast, the land at 0 m (and the lowest ground) stands this far (mm) above the sea's top: far
 * less than a print layer, so the slicer prints both on the same layer, but the sea's flat top is never one surface with
 * flat land at the base's height (colour bands would take that land into the water's part, and the preview paint it blue).
 */
export const FLUSH_RISE = 0.02;

/** The sea's top flush with a base `base` mm thick: the print layer boundary at or just under it (never above the coast). */
export function flushSeaTop(base: number, layers?: PrintLayers): number {
  const layer = layers?.layer ?? PRINT_LAYER;
  const first = layers?.first ?? layer;
  let z = onPrintLayer(base, 0, layer, first);
  if (z > base + 1e-9 && z - layer >= first - 1e-9) z -= layer;
  return Math.round(z * 1e6) / 1e6;
}

/** A small seeded random number maker (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Squared distance to the nearest `true` cell (in cells), Felzenszwalb–Huttenlocher, separable. */
export function distanceTransform(mask: Uint8Array, nx: number, ny: number): Float64Array {
  const INF = 1e20;
  const d = new Float64Array(nx * ny);
  for (let i = 0; i < nx * ny; i++) d[i] = mask[i] ? 0 : INF;
  const n = Math.max(nx, ny);
  const f = new Float64Array(n);
  const z = new Float64Array(n + 1);
  const v = new Int32Array(n);
  const out = new Float64Array(n);
  const pass = (len: number, get: (k: number) => number, set: (k: number, x: number) => void) => {
    for (let q = 0; q < len; q++) f[q] = get(q);
    let k = 0;
    v[0] = 0;
    z[0] = -INF;
    z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) {
        k--;
        s = (f[q] + q * q - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      }
      k++;
      v[k] = q;
      z[k] = s;
      z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (z[k + 1] < q) k++;
      out[q] = (q - v[k]) ** 2 + f[v[k]];
    }
    for (let q = 0; q < len; q++) set(q, out[q]);
  };
  for (let y = 0; y < ny; y++) pass(nx, (x) => d[y * nx + x], (x, val) => (d[y * nx + x] = val));
  for (let x = 0; x < nx; x++) pass(ny, (y) => d[y * nx + x], (y, val) => (d[y * nx + x] = val));
  return d;
}

const STEPS: XY[] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

/** Number each 4-connected stretch of cells where `ok` holds (−1 elsewhere); returns the numbers and how many. */
function stretches(nx: number, ny: number, ok: (c: number) => boolean, same: (a: number, b: number) => boolean = () => true): { id: Int32Array; count: number } {
  const id = new Int32Array(nx * ny).fill(-1);
  let count = 0;
  for (let c0 = 0; c0 < nx * ny; c0++) {
    if (!ok(c0) || id[c0] >= 0) continue;
    const n = count++;
    id[c0] = n;
    const stack = [c0];
    while (stack.length) {
      const c = stack.pop()!;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (const [di, dj] of STEPS) {
        const [a, b] = [i + di, j + dj];
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const d = b * nx + a;
        if (id[d] < 0 && ok(d) && same(c0, d)) {
          id[d] = n;
          stack.push(d);
        }
      }
    }
  }
  return { id, count };
}

/** Give unowned land cells (owner −1, land true) the owner of the nearest owned cell, spreading out step by step. */
function spreadOwners(owner: Int32Array, nx: number, ny: number, land: (c: number) => boolean) {
  let frontier: number[] = [];
  for (let c = 0; c < owner.length; c++) if (owner[c] >= 0) frontier.push(c);
  while (frontier.length) {
    const next: number[] = [];
    for (const c of frontier) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (const [di, dj] of STEPS) {
        const [a, b] = [i + di, j + dj];
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const d = b * nx + a;
        if (land(d) && owner[d] < 0) {
          owner[d] = owner[c];
          next.push(d);
        }
      }
    }
    frontier = next;
  }
}

/**
 * Keep only the land asked for (`isLand` changed in place): every island (land touching the area's edge dropped), the
 * biggest, or all of it. Throws when there's no land at all.
 */
export function keepLand(isLand: Uint8Array, nx: number, ny: number, land: IslandLand, warnings: string[], only?: OnlyCells, heightOf?: (c: number) => number) {
  const N = nx * ny;
  const spec = { land };
  // Land that's never kept (France beside Britain): gone before anything else is decided.
  if (only?.leaveOut?.length) leaveOutLand(isLand, nx, ny, only.leaveOut, warnings);
  const masses = stretches(nx, ny, (c) => isLand[c] === 1);
  if (!masses.count) throw new Error("There's no land in this area — it's all sea.");
  if (only && only.keep.length && keepOnly(isLand, nx, ny, only, warnings, heightOf)) return;
  if (spec.land !== "all") {
    const size = new Int32Array(masses.count);
    const edge = new Uint8Array(masses.count);
    for (let c = 0; c < N; c++) {
      const m = masses.id[c];
      if (m < 0) continue;
      size[m]++;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      if (i === 0 || j === 0 || i === nx - 1 || j === ny - 1) edge[m] = 1;
    }
    let keep: (m: number) => boolean;
    if (spec.land === "biggest") {
      const big = size.indexOf(Math.max(...size));
      keep = (m) => m === big;
    } else if (edge.some((e, m) => !e && size[m] > 0) ) {
      keep = (m) => !edge[m];
      if (edge.some(Boolean)) warnings.push("Land running off the edge of the area (the mainland, say) is left out.");
    } else {
      keep = () => true;
      warnings.push("All the land runs off the edge of the area, so all of it is used — make the area bigger to take in a whole island.");
    }
    for (let c = 0; c < N; c++) if (isLand[c] && !keep(masses.id[c])) isLand[c] = 0;
  }
}

/** An `IslandOnly` on one grid: its points in cells (fractional, from the grid's south-west corner) and distances in cells. */
export interface OnlyCells {
  keep: XY[];
  apart: XY[];
  reach: number;
  /** How far an apart point looks (cells; missing: `reach`). */
  apartReach?: number;
  widest: number;
  /** m² per cell (missing: only the share of the island counts). */
  cellArea?: number;
  /**
   * Which sides of the grid are the area's own edges, where land is other land (missing: all). A side cut inside the
   * area (the area cut down to the island, put together) isn't: land there is the island's, or what was cut off it.
   */
  edges?: Sides;
  /** Outlines (cells) whose land is never kept (`IslandOnly.leaveOut`). */
  leaveOut?: XY[][];
  /** Every island kept, not just the keep points' (`IslandOnly.keepOthers`). */
  keepOthers?: boolean;
}

/** Land with its middle inside any outline (cells) left out (`isLand` changed in place); said when there was any. */
export function leaveOutLand(isLand: Uint8Array, nx: number, ny: number, outlines: XY[][], warnings: string[]) {
  let gone = 0;
  for (const r of outlines) {
    if (r.length < 3) continue;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of r) [x0, y0, x1, y1] = [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)];
    const [i0, i1] = [Math.max(0, Math.floor(x0)), Math.min(nx - 1, Math.ceil(x1))];
    const [j0, j1] = [Math.max(0, Math.floor(y0)), Math.min(ny - 1, Math.ceil(y1))];
    for (let j = j0; j <= j1; j++) {
      // Where the outline crosses this row's middle (even–odd).
      const y = j + 0.5;
      const xs: number[] = [];
      for (let a = 0, b = r.length - 1; a < r.length; b = a++) {
        const [p, q] = [r[a], r[b]];
        if (p[1] > y !== q[1] > y) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
      }
      xs.sort((u, v) => u - v);
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let i = Math.max(i0, Math.ceil(xs[k] - 0.5)); i <= Math.min(i1, Math.floor(xs[k + 1] - 0.5)); i++)
          if (isLand[j * nx + i]) {
            isLand[j * nx + i] = 0;
            gone++;
          }
    }
  }
  if (gone) warnings.push("Land this map leaves out (a neighbouring country's coast, or islands left unticked) is printed as sea or left off.");
}

export interface Sides {
  w: boolean;
  e: boolean;
  s: boolean;
  n: boolean;
}

/** `only` on a grid of `cellM`-metre cells whose south-west corner is `sw`. */
export function onlyCells(only: IslandOnly, sw: { e: number; n: number }, cellM: number, edges?: Sides): OnlyCells {
  const at = (p: { e: number; n: number }): XY => [(p.e - sw.e) / cellM, (p.n - sw.n) / cellM];
  return {
    keep: only.keep.map(at),
    apart: (only.apart ?? []).map(at),
    reach: KEEP_REACH / cellM,
    apartReach: APART_REACH / cellM,
    widest: WIDEST_NECK / cellM,
    cellArea: cellM * cellM,
    ...(edges ? { edges } : {}),
    ...(only.leaveOut?.length ? { leaveOut: only.leaveOut.map((r) => r.map(at)) } : {}),
    ...(only.keepOthers ? { keepOthers: true } : {}),
  };
}

/**
 * The land cell nearest a point (cells), within `reach` cells; −1 when the point is off the grid or there's none.
 * `want` 0: the nearest sea cell instead.
 */
function landNear(isLand: Uint8Array, nx: number, ny: number, p: XY, reach: number, want = 1): number {
  const [i0, j0] = [Math.floor(p[0]), Math.floor(p[1])];
  if (i0 < 0 || j0 < 0 || i0 >= nx || j0 >= ny) return -1;
  if ((isLand[j0 * nx + i0] ? 1 : 0) === want) return j0 * nx + i0;
  const r = Math.ceil(reach);
  let [best, bd] = [-1, Infinity];
  for (let j = Math.max(0, j0 - r); j <= Math.min(ny - 1, j0 + r); j++)
    for (let i = Math.max(0, i0 - r); i <= Math.min(nx - 1, i0 + r); i++) {
      if ((isLand[j * nx + i] ? 1 : 0) !== want) continue;
      const d = (i + 0.5 - p[0]) ** 2 + (j + 0.5 - p[1]) ** 2;
      if (d < bd && d <= reach * reach) [bd, best] = [d, j * nx + i];
    }
  return best;
}

/**
 * Keep just the land holding `only`'s keep points (`isLand` changed in place), parted first from other land it's
 * joined to (see `IslandOnly`). False (nothing changed) when no keep point finds land.
 */
export function keepOnly(
  isLand: Uint8Array,
  nx: number,
  ny: number,
  only: OnlyCells,
  warnings: string[],
  /** Each cell's height (m): when the land is too broadly joined to cut free by shape alone, low ground is tried too. */
  heightOf?: (c: number) => number,
): boolean {
  const N = nx * ny;
  const keep = only.keep.map((p) => landNear(isLand, nx, ny, p, only.reach)).filter((c) => c >= 0);
  if (!keep.length) {
    warnings.push("The island wasn't found where it should be in the height data, so the usual Land choice (hidden for this island) was used instead: the puzzle may hold other land too.");
    return false;
  }
  const points = only.apart.map((p) => landNear(isLand, nx, ny, p, only.apartReach ?? only.reach)).filter((c) => c >= 0);
  let masses = stretches(nx, ny, (c) => isLand[c] === 1);
  const keepMasses = new Set(keep.map((c) => masses.id[c]));
  let parted = false;
  let joined = false;
  let handedAway = false;
  let throughLow = 0;
  for (const m of keepMasses) {
    // Other land in this mass: apart points, and its cells on the area's edge.
    const others = points.filter((c) => masses.id[c] === m);
    for (let i = 0; i < nx; i++) for (const j of ny > 1 ? [0, ny - 1] : [0]) if (masses.id[j * nx + i] === m) others.push(j * nx + i);
    for (let j = 1; j < ny - 1; j++) for (const i of nx > 1 ? [0, nx - 1] : [0]) if (masses.id[j * nx + i] === m) others.push(j * nx + i);
    // Land met only on sides cut inside the area (put together): what was left of a join already cut free on a coarser
    // grid, so when it can't be parted again it's kept without a word.
    const ed = only.edges;
    const real = (c: number) => {
      if (!ed) return true;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      return (j === 0 && ed.s) || (j === ny - 1 && ed.n) || (i === 0 && ed.w) || (i === nx - 1 && ed.e);
    };
    const onlyCutSides = !others.some((c) => real(c)) && !points.some((c) => masses.id[c] === m);
    if (!others.length) continue;
    const mine = keep.filter((c) => masses.id[c] === m);
    // The thinnest shaving (cells) at which what's left of the island no longer joins what's left of the other land,
    // shaving from the coast (`low`: and from ground no higher than that, m).
    const findSplit = (low?: number) => {
      const outside = new Uint8Array(N);
      for (let c = 0; c < N; c++) outside[c] = masses.id[c] === m && (low === undefined || heightOf!(c) > low) ? 0 : 1;
      const d2 = distanceTransform(outside, nx, ny);
      for (let t = 1; t <= only.widest; t++) {
        // Points too near the coast to be left in the shaved land stop counting; with none left on a side, it can't be parted.
        if (!mine.some((c) => d2[c] > t * t)) break;
        const core = stretches(nx, ny, (c) => masses.id[c] === m && d2[c] > t * t).id;
        const otherCores = new Set(others.filter((c) => d2[c] > t * t).map((c) => core[c]));
        if (!otherCores.size) break;
        const mineCores = new Set(mine.filter((c) => d2[c] > t * t).map((c) => core[c]));
        if ([...mineCores].some((q) => otherCores.has(q))) continue;
        return { core, mineCores, otherCores, t };
      }
      return null;
    };
    // Both sides grow back over the land shaved off, step by step; whatever the other side reaches first goes.
    const growBack = (split: { core: Int32Array; mineCores: Set<number>; otherCores: Set<number> }) => {
      const side = new Uint8Array(N);
      let frontier: number[] = [];
      for (let c = 0; c < N; c++) {
        const q = split.core[c];
        if (q < 0) continue;
        if (split.mineCores.has(q)) side[c] = 1;
        else if (split.otherCores.has(q)) side[c] = 2;
        else continue;
        frontier.push(c);
      }
      // Thick land that was neither side's (a lobe of the island with a waist narrower than the join) and went to the other
      // side is counted, so a cut that took a real part of the island says so. Thin strips (the join itself) aren't.
      let handed = 0;
      while (frontier.length) {
        const next: number[] = [];
        for (const c of frontier) {
          const [i, j] = [c % nx, Math.floor(c / nx)];
          for (const [di, dj] of STEPS) {
            const [a, b] = [i + di, j + dj];
            if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
            const d = b * nx + a;
            if (!side[d] && masses.id[d] === m) {
              side[d] = side[c];
              next.push(d);
              if (side[d] === 2 && split.core[d] >= 0) handed++;
            }
          }
        }
        frontier = next;
      }
      return { side, handed };
    };
    // Parted by shape first; joined too broadly by shape, the height data may read a shallow strait or bay as low land
    // (the sea's depths blended over the coast), so try again with ever more of the lowest ground counted as shore. A
    // parting that would give away land holding a keep point is never used.
    let cut: { side: Uint8Array; handed: number } | null = null;
    let low: number | undefined;
    for (const tryLow of heightOf ? [undefined, ...LOW_JOINS] : [undefined]) {
      const split = findSplit(tryLow);
      if (!split) continue;
      const grown = growBack(split);
      if (mine.some((c) => grown.side[c] !== 1)) continue;
      cut = grown;
      low = tryLow;
      break;
    }
    if (!cut) {
      if (!onlyCutSides) joined = true;
      continue;
    }
    if (low !== undefined) throughLow = Math.max(throughLow, low);
    const { side, handed } = cut;
    let mineCount = 0;
    for (let c = 0; c < N; c++) if (side[c] === 1) mineCount++;
    if ((only.cellArea !== undefined && handed * only.cellArea > MOST_HANDED) || handed > MOST_HANDED_SHARE * mineCount) handedAway = true;
    for (let c = 0; c < N; c++) if (side[c] === 2) isLand[c] = 0;
    parted = true;
  }
  if (parted) warnings.push("The island is joined to other land in the height data (at a bridge or narrow strait), so it was cut free there.");
  if (handedAway)
    warnings.push("Cutting it free also took away a sizeable piece of land beside the cut — check the island hasn't lost part of itself (a narrow headland, say).");
  if (throughLow)
    warnings.push(`The cut went through low ground (up to ${throughLow} m) that the height data may have read from shallow sea — check the shore near the cut: a bit of bay may be left as land, or a bit of low shore taken.`);
  if (joined) warnings.push("The island is joined to other land too broadly to cut it free, so that land is kept too.");
  if (parted) masses = stretches(nx, ny, (c) => isLand[c] === 1);
  const kept = new Set(keep.map((c) => masses.id[c]));
  if (only.keepOthers) {
    // Every island kept (a rectangle of sea): only land holding an apart point, and land on the area's own edges, goes.
    const gone = new Set<number>();
    for (const c of points) if (isLand[c] && !kept.has(masses.id[c])) gone.add(masses.id[c]);
    const ed = only.edges;
    const onEdge = (i: number, j: number) =>
      (j === 0 && (!ed || ed.s)) || (j === ny - 1 && (!ed || ed.n)) || (i === 0 && (!ed || ed.w)) || (i === nx - 1 && (!ed || ed.e));
    for (let c = 0; c < N; c++) {
      const m = masses.id[c];
      if (m >= 0 && !kept.has(m) && onEdge(c % nx, Math.floor(c / nx))) gone.add(m);
    }
    for (let c = 0; c < N; c++) if (isLand[c] && gone.has(masses.id[c])) isLand[c] = 0;
    if (gone.size) warnings.push("Land running off the edge of the area, and land the island's list leaves out, is printed as sea.");
    return true;
  }
  let dropped = false;
  for (let c = 0; c < N; c++)
    if (isLand[c] && !kept.has(masses.id[c])) {
      isLand[c] = 0;
      dropped = true;
    }
  if (dropped || parted) warnings.push("Only the island itself is kept: other land in the area is left out.");
  return true;
}

/** Coastline ways on the OS grid (m), each with the land on its left (OpenStreetMap's rule). */
export type Coast = [number, number][][];

/** The coastline as a build gets it: its ways, and whether it was found to fit the heights over the whole area. */
interface CoastUse {
  lines: Coast;
  fits: boolean;
}

export const COAST_UNUSED = "The coastline from OpenStreetMap couldn't be used here (it has a gap, or doesn't match the heights), so the heights decide where the sea is.";

/**
 * Land cells by the coastline (1 land): the coastline's land, less land a trim left out (lowered far below the sea, see
 * trimmedIsland). Null when the coastline can't say or doesn't agree with the heights (`heightOf` a cell, m).
 */
export function landByCoast(
  coast: Coast,
  sw: { e: number; n: number },
  cellM: number,
  nx: number,
  ny: number,
  heightOf: (c: number) => number,
  /** Already found to agree with the heights over the whole area (`coastFits`): not judged again on this box. */
  trusted = false,
): Uint8Array | null {
  const mask = coastMask(coast, sw, cellM, nx, ny);
  if (!mask || (!trusted && !coastAgrees(mask, heightOf, { nx, ny, cellM }))) return null;
  for (let c = 0; c < mask.length; c++) if (mask[c] && heightOf(c) < LEFT_OUT_BELOW) mask[c] = 0;
  return mask;
}

/**
 * Can the coastline decide land and sea over this area: does it say something here, and agree with the heights? Judged
 * once on the WHOLE area (about a thousand cells a side), so a put-together build (the area cut down to the island) or a
 * trim never judges it again on its smaller box — where the share of high ground the coastline calls sea can come out
 * differently, and the island would go back to the heights' shape.
 */
export function coastFits(grid: HeightGrid, sw: { e: number; n: number }, areaWidth: number, areaHeight: number, coast: Coast): boolean {
  const cell = Math.max(areaWidth, areaHeight) / 1000;
  const nx = Math.max(1, Math.ceil(areaWidth / cell));
  const ny = Math.max(1, Math.ceil(areaHeight / cell));
  const heightOf = (c: number) => heightAt(grid, sw.e + ((c % nx) + 0.5) * cell, sw.n + (Math.floor(c / nx) + 0.5) * cell);
  return landByCoast(coast, sw, cell, nx, ny, heightOf) !== null;
}

/**
 * A lone islet smaller than this (mm² on the puzzle, about 2 × 2 mm) is left out, said in a warning: it couldn't print.
 * Anything bigger is kept, however small, as a loose piece (it was 20 mm² — a real island like the Calf of Man could go).
 */
export const LEAST_ISLET = 4;

/** Sea closed in by the coastline's land is filled in when no bigger than this (mm² on the puzzle): a pinhole won't print. */
export const COAST_SPECK = 4;

/** A patch at sea level bigger than this (mm² on the puzzle) and not a loch on the map is taken to be the sea (a sea loch). */
export const SMALL_HOLE = 100;

/** Is (x, y) inside the ring (even–odd)? */
function inRing(r: XY[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [a, b] = [r[i], r[j]];
    if (a[1] > y !== b[1] > y && x < a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1])) inside = !inside;
  }
  return inside;
}

/** Low patches inside the land, filled in: each cell's patch (−1 elsewhere), how many, and each patch's level (m). */
export interface FilledHoles {
  patch: Int32Array;
  count: number;
  level: Float64Array;
  /** Patches left as sea (`fill` said no). */
  kept: number;
  /** Their cells (1), so nothing fills them later. */
  keptCells: Uint8Array;
}

/**
 * Fill in every patch of non-land the land closes round (`isLand` changed in place): only what can be reached from the
 * area's edge through non-land — diagonal steps too, so a sea channel one cell wide still counts — stays sea. Each patch
 * gets the lowest height (`heightOf` a cell) of the land cells beside it: a loch's surface, or the shore round a gap.
 */
export function fillEnclosed(
  isLand: Uint8Array,
  nx: number,
  ny: number,
  heightOf: (c: number) => number,
  /** Fill this patch (its cells, its lowest height)? Missing: every one. */
  fill: (cells: number[], lowest: number) => boolean = () => true,
): FilledHoles {
  const N = nx * ny;
  const open = new Uint8Array(N);
  const stack: number[] = [];
  for (let i = 0; i < nx; i++) for (const j of [0, ny - 1]) stack.push(j * nx + i);
  for (let j = 0; j < ny; j++) for (const i of [0, nx - 1]) stack.push(j * nx + i);
  while (stack.length) {
    const c = stack.pop()!;
    if (open[c] || isLand[c]) continue;
    open[c] = 1;
    const [i, j] = [c % nx, Math.floor(c / nx)];
    for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++)
      for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
        const d = b * nx + a;
        if (!open[d] && !isLand[d]) stack.push(d);
      }
  }
  const found = stretches(nx, ny, (c) => !isLand[c] && !open[c]);
  // Which to fill: numbered again, the rest left as sea.
  const cellsOf: number[][] = Array.from({ length: found.count }, () => []);
  for (let c = 0; c < N; c++) if (found.id[c] >= 0) cellsOf[found.id[c]].push(c);
  const renumber = new Int32Array(found.count).fill(-1);
  let count = 0;
  for (let q = 0; q < found.count; q++) {
    let lowest = Infinity;
    for (const c of cellsOf[q]) lowest = Math.min(lowest, heightOf(c));
    if (fill(cellsOf[q], lowest)) renumber[q] = count++;
  }
  const patches = { id: new Int32Array(N).fill(-1), count };
  for (let c = 0; c < N; c++) if (found.id[c] >= 0) patches.id[c] = renumber[found.id[c]];
  const level = new Float64Array(patches.count).fill(Infinity);
  for (let c = 0; c < N; c++) {
    const p = patches.id[c];
    if (p < 0) continue;
    const [i, j] = [c % nx, Math.floor(c / nx)];
    for (const [di, dj] of STEPS) {
      const [a, b] = [i + di, j + dj];
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const d = b * nx + a;
      if (isLand[d] && patches.id[d] < 0) level[p] = Math.min(level[p], heightOf(d));
    }
  }
  for (let c = 0; c < N; c++) if (patches.id[c] >= 0) isLand[c] = 1;
  for (let p = 0; p < patches.count; p++) if (!Number.isFinite(level[p])) level[p] = 0;
  const keptCells = new Uint8Array(N);
  for (let c = 0; c < N; c++) if (found.id[c] >= 0 && renumber[found.id[c]] < 0) keptCells[c] = 1;
  return { patch: patches.id, count: patches.count, level, kept: found.count - count, keptCells };
}

/**
 * The ground over filled-in patches (m per cell, NaN elsewhere): smooth from the land round them, as a soap film is
 * from its wire (each cell the mean of its neighbours), never below a patch's lowest shore. The land within `grow`
 * cells of a patch is worked out too (and raised, never lowered, where it comes out higher): the height data runs down
 * into a gap over about its own spacing, and that slope shouldn't be what the patch is filled from.
 */
export function smoothFill(holes: FilledHoles, isLand: Uint8Array, nx: number, ny: number, heightOf: (c: number) => number, grow: number): Float32Array {
  const N = nx * ny;
  const fill = new Float32Array(N).fill(NaN);
  // The cells worked out: each patch and the land near it.
  const near = new Int32Array(N).fill(-1);
  let frontier: number[] = [];
  for (let c = 0; c < N; c++) if (holes.patch[c] >= 0) {
    near[c] = 0;
    frontier.push(c);
  }
  for (let step = 1; step <= grow && frontier.length; step++) {
    const next: number[] = [];
    for (const c of frontier) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++)
        for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
          const d = b * nx + a;
          if (near[d] < 0 && isLand[d]) {
            near[d] = step;
            next.push(d);
          }
        }
    }
    frontier = next;
  }
  const cells: number[] = [];
  const value = new Float64Array(N);
  for (let c = 0; c < N; c++) if (isLand[c]) value[c] = holes.patch[c] >= 0 ? NaN : heightOf(c);
  let start = 0;
  let n = 0;
  for (let c = 0; c < N; c++)
    if (near[c] >= 0) cells.push(c);
    else if (isLand[c] && Number.isFinite(value[c])) {
      // A fixed edge value beside the worked-out cells.
      const [i, j] = [c % nx, Math.floor(c / nx)];
      if ((i > 0 && near[c - 1] >= 0) || (i < nx - 1 && near[c + 1] >= 0) || (j > 0 && near[c - nx] >= 0) || (j < ny - 1 && near[c + nx] >= 0)) {
        start += value[c];
        n++;
      }
    }
  const first = n ? start / n : 0;
  for (const c of cells) value[c] = first;
  // Over-relaxed Gauss–Seidel: settles in about as many sweeps as the patch is cells across.
  let [i0, j0, i1, j1] = [nx, ny, 0, 0];
  for (const c of cells) {
    const [i, j] = [c % nx, Math.floor(c / nx)];
    [i0, j0, i1, j1] = [Math.min(i0, i), Math.min(j0, j), Math.max(i1, i), Math.max(j1, j)];
  }
  const sweeps = Math.min(4000, 50 + 3 * Math.max(i1 - i0, j1 - j0));
  for (let s = 0; s < sweeps; s++) {
    let most = 0;
    for (const c of cells) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      let [sum, k] = [0, 0];
      for (const d of [i > 0 ? c - 1 : -1, i < nx - 1 ? c + 1 : -1, j > 0 ? c - nx : -1, j < ny - 1 ? c + nx : -1])
        if (d >= 0 && isLand[d]) {
          sum += value[d];
          k++;
        }
      if (!k) continue;
      const v = value[c] + 1.8 * (sum / k - value[c]);
      most = Math.max(most, Math.abs(v - value[c]));
      value[c] = v;
    }
    if (most < 1e-3) break;
  }
  for (const c of cells) {
    const p = holes.patch[c];
    fill[c] = p >= 0 ? Math.max(value[c], holes.level[p]) : value[c];
  }
  return fill;
}

/** The ground with filled-in patches (and the land just round them) raised to the smooth fill. */
function filledGround(ground: (x: number, y: number) => number, fill: Float32Array, nx: number, ny: number, cell: number) {
  return (x: number, y: number): number => {
    const h = ground(x, y);
    const fx = x / cell - 0.5;
    const fy = y / cell - 0.5;
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    if (i < -1 || j < -1 || i >= nx || j >= ny) return h;
    const [u, v] = [fx - i, fy - j];
    let [sum, wt] = [0, 0];
    for (const [a, b, w] of [[i, j, (1 - u) * (1 - v)], [i + 1, j, u * (1 - v)], [i, j + 1, (1 - u) * v], [i + 1, j + 1, u * v]]) {
      if (a < 0 || b < 0 || a >= nx || b >= ny || w <= 0) continue;
      const f = fill[b * nx + a];
      if (Number.isNaN(f)) continue;
      sum += f * w;
      wt += w;
    }
    if (!wt) return h;
    // Inside a patch every corner is filled; at the patch's land edge only some are, and the land itself rules there.
    return Math.max(h, sum / wt);
  };
}

/**
 * The puzzle from heights over an area `areaWidth` × `areaHeight` m whose south-west corner is grid point `sw`. Cut
 * along `cuts`' lines when given (and they divide the land), else into pieces of about `spec.piece` mm.
 */
export function makeIslandPuzzle(
  grid: HeightGrid,
  sw: { e: number; n: number },
  areaWidth: number,
  areaHeight: number,
  spec: IslandSpec,
  cuts?: IslandCuts,
  features: MapFeatures = NO_FEATURES,
  /** The coastline (OpenStreetMap's, on the OS grid): where given and usable it decides land and sea, not the heights. */
  coast?: Coast,
  /**
   * Whether the coastline fits the heights, judged on the whole area loaded (`coastFits`; before a trim). Missing: judged
   * here, on this area. Laid out and put together then always use the same land.
   */
  coastOk?: boolean,
): IslandPuzzle {
  const problems = islandChecks(spec);
  if (problems.length) throw new Error(problems[0]);
  const fits = coast ? (coastOk ?? coastFits(grid, sw, areaWidth, areaHeight, coast)) : false;
  const usable: CoastUse | undefined = coast ? { lines: coast, fits } : undefined;
  if (!spec.inPlace) return buildIsland(grid, sw, areaWidth, areaHeight, spec, cuts, features, undefined, undefined, usable);
  // Put together: the area is cut down to the land kept (plus a little sea where the land doesn't reach the area's edge,
  // so "every island" still sees which land ran off it — never past the area, which has no heights there), and that —
  // not the whole area — is what fills the bed (or the best free part of it) at 100%.
  // A rectangle of sea: the whole area is the puzzle, so the whole area fills the bed (nothing is cut down to the land).
  const fill = !!spec.seaFill;
  const box = fill ? { x0: 0, y0: 0, w: areaWidth, h: areaHeight, cell: 0 } : landBox(grid, sw, areaWidth, areaHeight, spec.sea, spec.land, spec.only, fits ? coast : undefined, true);
  const bounds = (extra: number) => {
    if (fill) return { x0: 0, y0: 0, x1: areaWidth, y1: areaHeight };
    const pad = Math.max(box.w, box.h) * 0.01 + box.cell + extra;
    const x0 = box.x0 > 0 ? Math.max(0, box.x0 - pad) : 0;
    const y0 = box.y0 > 0 ? Math.max(0, box.y0 - pad) : 0;
    const x1 = box.x0 + box.w < areaWidth ? Math.min(areaWidth, box.x0 + box.w + pad) : areaWidth;
    const y1 = box.y0 + box.h < areaHeight ? Math.min(areaHeight, box.y0 + box.h + pad) : areaHeight;
    return { x0, y0, x1, y1 };
  };
  const margin = fill ? 0 : spec.seaMargin ?? 0;
  // Sized for the biggest rectangle centred on the bed (Bambu Studio centres it) clear of what must be kept free.
  const keepOut = spec.keepOut ?? [];
  const build = (clear: BedRect[]) => {
    const rooms = centredRooms(spec.bed, clear);
    const roomFor = (w: number, h: number) => bestRoom(rooms.length ? rooms : [[0, 0, spec.bed[0], spec.bed[1]]], w, h);
    // With a border of sea the box takes in the border too (mm on the puzzle, so metres once the size is known: settled
    // in a few rounds, a little over).
    let b = bounds(0);
    if (margin > 0)
      for (let round = 0; round < 6; round++) {
        const kk = roomScale(roomFor(b.x1 - b.x0, b.y1 - b.y0), b.x1 - b.x0, b.y1 - b.y0) * spec.scale;
        const next = bounds((margin / kk) * 1.05);
        const same = Math.abs(next.x1 - next.x0 - (b.x1 - b.x0)) + Math.abs(next.y1 - next.y0 - (b.y1 - b.y0)) < 1e-6;
        b = next;
        if (same) break;
      }
    const { x0, y0, x1, y1 } = b;
    const room = roomFor(x1 - x0, y1 - y0);
    const k = roomScale(room, x1 - x0, y1 - y0) * spec.scale;
    const edges = { w: x0 === 0, e: x1 === areaWidth, s: y0 === 0, n: y1 === areaHeight };
    const built = buildIsland(grid, { e: sw.e + x0, n: sw.n + y0 }, x1 - x0, y1 - y0, spec, cuts, features, k, edges, usable);
    // The border takes room on the bed, so the island is printed smaller than it would be without it: said, with how much.
    if (margin > 0) {
      const plain = bounds(0);
      const k0 = roomScale(roomFor(plain.x1 - plain.x0, plain.y1 - plain.y0), plain.x1 - plain.x0, plain.y1 - plain.y0) * spec.scale;
      const note = borderShrinkNote(k, k0, margin);
      if (note) built.warnings.push(note);
    }
    return { ...built, room };
  };
  const p = build(keepOut);
  if (!spec.tower) return p;
  // The prime tower: a free spot beside the island's real outline if there is one, else the island made smaller to leave
  // the back-left corner free.
  const spot = (q: IslandPuzzle) => {
    const plate = platesInPlace(q.pieces, spec.bed, q.room).plates[0];
    return plate ? towerSpot(plate, spec.bed, keepOut) : null;
  };
  const at = spot(p);
  if (at) return { ...p, tower: { at, shrunk: false } };
  const smaller = build([...keepOut, towerCorner(spec.bed)]);
  return { ...smaller, tower: { at: spot(smaller), shrunk: smaller.k < p.k * 0.999 } };
}

/**
 * What a border of sea costs the island's size put together (`k` with the border, `k0` without, mm per m): null when it
 * costs nothing worth saying (under 1%). The land is the same, only smaller: every detail of the coast is still there.
 */
export function borderShrinkNote(k: number, k0: number, margin: number): string | null {
  if (!(k0 > 0) || k >= k0 * 0.99) return null;
  const pct = Math.round((1 - k / k0) * 100);
  // 1:N with N rounded to a thousand (k mm per m: 1 m on the ground is k mm on the puzzle).
  const scale = (q: number) => `1:${String(Math.round(1 / q) * 1000).replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
  return `The ${margin} mm border of sea round the coast takes room on the bed, so the island is printed ${pct}% smaller than without it (${scale(k)} instead of ${scale(k0)}). For a bigger island, make the border narrower or untick it.`;
}

/** Where the land asked for lies in the area (m from its south-west corner), found on a grid of about 1500 a side. */
export function landBox(
  grid: HeightGrid,
  sw: { e: number; n: number },
  areaWidth: number,
  areaHeight: number,
  sea: number,
  land: IslandLand,
  only?: IslandOnly,
  coast?: Coast,
  /** The coastline already found to fit the heights (`coastFits`). */
  trusted = false,
) {
  const cell = Math.max(areaWidth, areaHeight) / 1500;
  const nx = Math.max(1, Math.ceil(areaWidth / cell));
  const ny = Math.max(1, Math.ceil(areaHeight / cell));
  const heightOf = (c: number) => heightAt(grid, sw.e + ((c % nx) + 0.5) * cell, sw.n + (Math.floor(c / nx) + 0.5) * cell);
  const byCoast = coast ? landByCoast(coast, sw, cell, nx, ny, heightOf, trusted) : null;
  const isLand = byCoast ?? new Uint8Array(nx * ny);
  if (!byCoast) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) isLand[j * nx + i] = heightAt(grid, sw.e + (i + 0.5) * cell, sw.n + (j + 0.5) * cell) > sea ? 1 : 0;
  keepLand(isLand, nx, ny, land, [], only && onlyCells(only, sw, cell), heightOf);
  let [i0, j0, i1, j1] = [nx, ny, -1, -1];
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      if (isLand[j * nx + i]) {
        i0 = Math.min(i0, i);
        i1 = Math.max(i1, i);
        j0 = Math.min(j0, j);
        j1 = Math.max(j1, j);
      }
  // A cell either side, so nothing on the coast is cut off.
  const x0 = Math.max(0, (i0 - 1) * cell);
  const y0 = Math.max(0, (j0 - 1) * cell);
  const x1 = Math.min(areaWidth, (i1 + 2) * cell);
  const y1 = Math.min(areaHeight, (j1 + 2) * cell);
  return { x0, y0, w: x1 - x0, h: y1 - y0, cell };
}

function buildIsland(
  grid: HeightGrid,
  sw: { e: number; n: number },
  areaWidth: number,
  areaHeight: number,
  spec: IslandSpec,
  cuts: IslandCuts | undefined,
  features: MapFeatures,
  /** mm per metre, when not the whole area fitted to the bed less 10 mm. */
  kGiven?: number,
  /** Which sides are the area's own edges (missing: all), when it's been cut down to the island. */
  edges?: Sides,
  coast?: CoastUse,
): IslandPuzzle {
  const k = kGiven ?? Math.min((spec.bed[0] - 10) / areaWidth, (spec.bed[1] - 10) / areaHeight) * spec.scale;
  const W = areaWidth * k;
  const H = areaHeight * k;
  // Paths and roads are cut into the meshes exactly (grooveCut.ts), so the cell is the same with or without them.
  const cell = Math.min(0.6, Math.max(0.25, Math.sqrt((W * H) / 700000)));
  const nx = Math.ceil(W / cell);
  const ny = Math.ceil(H / cell);
  const N = nx * ny;
  const heights = (x: number, y: number) => heightAt(grid, sw.e + x / k, sw.n + y / k);
  const warnings: string[] = [];

  // Land, then only the land asked for. By the coastline when there is one (and it agrees with the heights): the sea is
  // where it says, whatever the heights (they read narrow straits and loch mouths as low land), and its land is never
  // lower than the sea.
  const cellOf = (c: number) => heights(((c % nx) + 0.5) * cell, (Math.floor(c / nx) + 0.5) * cell);
  const byCoast = coast?.fits ? landByCoast(coast.lines, sw, cell / k, nx, ny, cellOf, true) : null;
  if (coast && !byCoast) warnings.push(COAST_UNUSED);
  const rawGround = byCoast ? (x: number, y: number) => Math.max(heights(x, y), spec.sea) : heights;
  const isLand = byCoast ?? new Uint8Array(N);
  if (!byCoast) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) isLand[j * nx + i] = rawGround((i + 0.5) * cell, (j + 0.5) * cell) > spec.sea ? 1 : 0;
  const cellHeight = (c: number) => rawGround(((c % nx) + 0.5) * cell, (Math.floor(c / nx) + 0.5) * cell);
  keepLand(isLand, nx, ny, spec.land, warnings, spec.only && onlyCells(spec.only, sw, cell / k, edges), cellHeight);
  // Low ground the land closes round (a loch whose height data sits at sea level, a gap in the data) is filled in as land,
  // smoothly from the ground round it, so it never prints as a hole right through the island.
  // Not a sea loch with a narrow mouth: a loch on the map, ground the tiles don't code as sea (above 0 m: low land, or a
  // gap they hold above 0), or small enough on the puzzle that it can only be a hole.
  const lochs = features.shapes.filter((f) => f.kind === "water").map((f) => f.rings[0]);
  const onMapWater = (c: number) => {
    const [e, n] = [sw.e + (((c % nx) + 0.5) * cell) / k, sw.n + ((Math.floor(c / nx) + 0.5) * cell) / k];
    return lochs.some((r) => inRing(r, e, n));
  };
  // Sea lochs the island's own list entry names stay sea, whatever closes them in.
  // A point the grid reads as land (a mudflat, an islet, the shore of a narrow loch) takes the nearest sea within `SEA_REACH`.
  const seaCells = new Set<number>();
  for (const p of spec.only?.sea ?? []) {
    const c = landNear(isLand, nx, ny, [((p.e - sw.e) * k) / cell, ((p.n - sw.n) * k) / cell], (SEA_REACH * k) / cell, 0);
    if (c >= 0) seaCells.add(c);
  }
  const fill = !!spec.seaFill;
  const margin = fill ? 0 : spec.seaMargin ?? 0;
  const holes = fillEnclosed(isLand, nx, ny, cellHeight, (cells, lowest) => {
    if (seaCells.size && cells.some((c) => seaCells.has(c))) return false;
    // By the coastline, what's left closed in is sea (a loch mouth too narrow for the grid) or land left out: kept, but
    // for specks too small to print as holes (a pool, or a creek's bits between cells the coastline calls land).
    if (byCoast) return cells.length * cell * cell <= COAST_SPECK;
    // With a border of sea, sea closed in by the land (the tiles code the sea at 0 m or below) prints as sea, so it's never
    // filled as land; only ground above the sea (low land, a gap in the data), a pinhole or a loch on the map is.
    if (margin > 0 || fill) {
      if (lowest > 0 || cells.length * cell * cell <= COAST_SPECK) return true;
      const step = Math.max(1, Math.floor(cells.length / 40));
      for (let q = 0; q < cells.length; q += step) if (onMapWater(cells[q])) return true;
      return false;
    }
    if (lowest > 0 || cells.length * cell * cell <= SMALL_HOLE) return true;
    const step = Math.max(1, Math.floor(cells.length / 40));
    for (let q = 0; q < cells.length; q += step) if (onMapWater(cells[q])) return true;
    return false;
  });
  const ground = holes.count
    ? filledGround(rawGround, smoothFill(holes, isLand, nx, ny, cellHeight, Math.min(40, Math.ceil((grid.spacing * k) / cell) + 1)), nx, ny, cell)
    : rawGround;
  if (holes.count && byCoast)
    warnings.push(`${holes.count === 1 ? "A tiny bit of sea" : `${holes.count} tiny bits of sea`} closed in by the land ${holes.count === 1 ? "was" : "were"} filled in, as ${holes.count === 1 ? "it" : "they"}'d only print as pinholes.`);
  else if (holes.count) warnings.push(`${holes.count === 1 ? "A low patch" : `${holes.count} low patches`} inside the land (a loch, or a gap in the height data) ${holes.count === 1 ? "was" : "were"} filled in, so there's no hole through the island.`);
  if (holes.kept && !byCoast)
    warnings.push(
      `${holes.kept === 1 ? "A big patch" : `${holes.kept} big patches`} at sea level closed in by the land (a sea loch whose mouth is too narrow to show at this size, perhaps) ${holes.kept === 1 ? "was" : "were"} kept as sea.`,
    );
  let high = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) if (isLand[j * nx + i]) high = Math.max(high, ground((i + 0.5) * cell, (j + 0.5) * cell));
  // A border of sea round the coast: printed too, cut into pieces with the land (the land itself stays as it is).
  // A rectangle of sea: everything that isn't land is sea.
  const band = fill ? isLand.map((v) => (v ? 0 : 1)) : margin > 0 ? seaBand(isLand, nx, ny, cell, margin, holes.keptCells) : null;
  const printed = band ? isLand.map((v, c) => (v || band[c] ? 1 : 0)) : isLand;
  const label = new Int32Array(N).fill(-1);
  for (let c = 0; c < N; c++) if (printed[c]) label[c] = 0;

  // Who owns each land cell: the area between boundaries it's in, or the nearest of a seeded scatter of points.
  const names: (string | undefined)[] = [];
  let alongBoundaries = false;
  // In one piece nothing is cut: every bit of land is a piece of its own.
  const one = !!spec.onePiece;
  if (cuts?.lines.length && !one) {
    const wall = new Uint8Array(N);
    const mark = (x: number, y: number) => {
      const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
      if (i >= 0 && j >= 0 && i < nx && j < ny) wall[j * nx + i] = 1;
    };
    for (const line of cuts.lines)
      for (let n = 0; n + 1 < line.length; n++) {
        const [p, q] = [line[n], line[n + 1]].map(([e, nn]): XY => [(e - sw.e) * k, (nn - sw.n) * k]);
        const steps = Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / (cell * 0.5)) + 1;
        for (let s = 0; s <= steps; s++) mark(p[0] + ((q[0] - p[0]) * s) / steps, p[1] + ((q[1] - p[1]) * s) / steps);
      }
    const areas = stretches(nx, ny, (c) => printed[c] === 1 && !wall[c]);
    // Specks between boundary lines that run close together don't count.
    const size = new Int32Array(areas.count);
    for (let c = 0; c < N; c++) if (areas.id[c] >= 0) size[areas.id[c]]++;
    const owner = new Int32Array(N).fill(-1);
    for (let c = 0; c < N; c++) if (areas.id[c] >= 0 && size[areas.id[c]] * cell * cell >= 4) owner[c] = areas.id[c];
    const real = new Set<number>();
    for (let c = 0; c < N; c++) if (owner[c] >= 0) real.add(owner[c]);
    // They divide the land if there are more areas than separate bits of land.
    const bits = stretches(nx, ny, (c) => printed[c] === 1);
    const bigBits = new Set<number>();
    for (let c = 0; c < N; c++) if (owner[c] >= 0) bigBits.add(bits.id[c]);
    if (real.size > bigBits.size) {
      alongBoundaries = true;
      spreadOwners(owner, nx, ny, (c) => printed[c] === 1);
      for (let c = 0; c < N; c++) if (printed[c]) label[c] = owner[c];
      for (const { text, at } of cuts.names) {
        const [i, j] = [Math.floor(((at[0] - sw.e) * k) / cell), Math.floor(((at[1] - sw.n) * k) / cell)];
        if (i < 0 || j < 0 || i >= nx || j >= ny) continue;
        const a = label[j * nx + i];
        if (a >= 0 && names[a] === undefined) names[a] = text;
      }
    } else warnings.push("The map's boundaries don't divide this land, so it's cut into pieces instead.");
  }
  if (!alongBoundaries && !one) {
    const rnd = seeded(spec.seed * 7919 + 3);
    const P = spec.piece;
    const [cx, cy] = [Math.ceil(W / P) + 1, Math.ceil(H / P) + 1];
    const pts: XY[] = [];
    for (let b = 0; b < cy; b++) for (let a = 0; a < cx; a++) pts.push([(a + 0.15 + 0.7 * rnd()) * P, (b + 0.15 + 0.7 * rnd()) * P]);
    for (let j = 0; j < ny; j++)
      for (let i = 0; i < nx; i++) {
        const c = j * nx + i;
        if (label[c] < 0) continue;
        const [x, y] = [(i + 0.5) * cell, (j + 0.5) * cell];
        const [ga, gb] = [Math.floor(x / P), Math.floor(y / P)];
        let best = 0;
        let bd = Infinity;
        for (let b = gb - 1; b <= gb + 1; b++)
          for (let a = ga - 1; a <= ga + 1; a++) {
            if (a < 0 || b < 0 || a >= cx || b >= cy) continue;
            const p = pts[b * cx + a];
            const d = (p[0] - x) ** 2 + (p[1] - y) ** 2;
            if (d < bd) [bd, best] = [d, b * cx + a];
          }
        label[c] = best;
      }
  }

  // Each connected stretch of one label is a piece of its own.
  const piece = new Int32Array(N).fill(-1);
  const pieceRegion: (string | undefined)[] = [];
  let count = 0;
  for (let c0 = 0; c0 < N; c0++) {
    if (label[c0] < 0 || piece[c0] >= 0) continue;
    const id = count++;
    pieceRegion.push(alongBoundaries ? names[label[c0]] : undefined);
    const stack = [c0];
    piece[c0] = id;
    while (stack.length) {
      const c = stack.pop()!;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [a, b] = [i + di, j + dj];
        if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
        const d = b * nx + a;
        if (piece[d] < 0 && label[d] === label[c0]) {
          piece[d] = id;
          stack.push(d);
        }
      }
    }
  }

  // Pieces too small to handle join the neighbour they share most border with; tiny lone islets are dropped.
  const least = smallestPiece(spec.piece) / (cell * cell);
  let dropped = 0;
  for (let pass = 0; pass < 6; pass++) {
    const size = new Int32Array(count);
    for (let c = 0; c < N; c++) if (piece[c] >= 0) size[piece[c]]++;
    const border = new Map<number, Map<number, number>>();
    for (let c = 0; c < N; c++) {
      const a = piece[c];
      if (a < 0 || size[a] >= least) continue;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const [x, y] = [i + di, j + dj];
        if (x < 0 || y < 0 || x >= nx || y >= ny) continue;
        const b = piece[y * nx + x];
        if (b < 0 || b === a) continue;
        const m = border.get(a) ?? new Map<number, number>();
        m.set(b, (m.get(b) ?? 0) + 1);
        border.set(a, m);
      }
    }
    const into = new Int32Array(count).map((_, i) => i);
    const root = (a: number): number => (into[a] === a || into[a] < 0 ? into[a] : root(into[a]));
    let changed = false;
    for (let a = 0; a < count; a++) {
      if (!size[a] || size[a] >= least) continue;
      const m = border.get(a);
      if (m?.size) {
        // Two small pieces side by side would each join the other, round and round: the second one stays.
        const b = [...m.entries()].sort((x, y) => y[1] - x[1])[0][0];
        if (root(b) === a) continue;
        into[a] = b;
        changed = true;
      } else if (size[a] * cell * cell < LEAST_ISLET) {
        into[a] = -1;
        changed = true;
      }
    }
    if (!changed) break;
    for (let c = 0; c < N; c++)
      if (piece[c] >= 0) {
        const r = root(piece[c]);
        if (r < 0) {
          piece[c] = -1;
          dropped++;
        } else piece[c] = r;
      }
  }
  if (dropped) warnings.push(`Some specks of land smaller than ${LEAST_ISLET} mm² at this size (too small to print) were left out.`);

  // Dovetails: every piece held by at least two (one, if it has just one neighbour), else it joins a neighbour and
  // the joins are made again. Pieces with no neighbour at all (an islet) are loose.
  const P = spec.piece;
  const neck = Math.min(12, Math.max(4, 0.26 * P));
  const before = piece.slice();
  let joined: Joined = one
    ? { joints: new Map<number, number>(), made: 0, unjoined: 0, weak: [], loose: 0, touching: new Map<number, Map<number, number>>(), tabs: [] }
    : joinPieces(piece, nx, ny, cell, neck, spec);
  for (let pass = 0; pass < MAX_JOIN_PASSES && joined.weak.length; pass++) {
    // Each weak piece joins the neighbour it shares most border with (before the tabs were painted).
    const into = new Map<number, number>();
    for (const a of joined.weak) {
      const best = [...(joined.touching.get(a) ?? new Map<number, number>()).entries()].sort((x, y) => y[1] - x[1] || x[0] - y[0])[0];
      if (best && !into.has(best[0])) into.set(a, best[0]);
    }
    if (!into.size) break;
    const root = (x: number): number => (into.has(x) ? root(into.get(x)!) : x);
    for (let c = 0; c < N; c++) if (before[c] >= 0) before[c] = root(before[c]);
    piece.set(before);
    joined = joinPieces(piece, nx, ny, cell, neck, spec);
  }
  // Bits of a piece too thin for its outline (between two boundary lines running close together, at a corner of a wiggly
  // one, beside a dovetail) would print as loose crumbs with a gap round them: they go to the piece beside them instead.
  // A knob already cut off from its piece (a loose plug in its socket) goes to the piece round it, and that dovetail is
  // dropped; others are left alone. Who touches whom, and the dovetails, are counted again.
  const crumbs = one ? { moved: false, dropped: [] as Joined["tabs"] } : giveAwayCrumbs(piece, nx, ny, cell, spec.fit, joined.tabs, holes.keptCells);
  if (crumbs.moved) joined.touching = touchingOf(piece, nx, ny);
  if (crumbs.dropped.length) {
    joined.tabs = joined.tabs.filter((tb) => !crumbs.dropped.includes(tb));
    joined.made = joined.tabs.length;
    joined.joints = new Map<number, number>();
    for (const tb of joined.tabs) for (const q of [tb.from, tb.into]) joined.joints.set(q, (joined.joints.get(q) ?? 0) + 1);
    warnings.push(`${crumbs.dropped.length} ${crumbs.dropped.length === 1 ? "dovetail was" : "dovetails were"} too thin at the neck to hold, so ${crumbs.dropped.length === 1 ? "it was" : "they were"} left out.`);
  }
  const { joints, made: joins, unjoined, loose } = joined;
  if (joined.weak.length) warnings.push(`${joined.weak.length} ${joined.weak.length === 1 ? "piece has" : "pieces have"} fewer than two dovetails — try another pattern number or piece size.`);
  if (loose) warnings.push(`${loose} small ${loose === 1 ? "islet is a loose piece" : "islets are loose pieces"}, with nothing to join to.`);

  // Each piece's mesh.
  const lift = spec.relief / Math.max(high, 1);
  // With sea flush with the coast, the lowest land stands a hair above it (`FLUSH_RISE`), as in one piece.
  const flushSea = !!band && spec.seaStep === undefined;
  const plainTop = one
    ? (x: number, y: number) => spec.base + Math.max(ONE_PIECE_RISE, Math.max(0, ground(x, y)) * lift)
    : flushSea
      ? (x: number, y: number) => spec.base + Math.max(FLUSH_RISE, Math.max(0, ground(x, y)) * lift)
      : (x: number, y: number) => spec.base + Math.max(0, ground(x, y)) * lift;
  let top = plainTop;
  let meshTop = plainTop;
  let fine: ((x: number, y: number) => number) | undefined;
  let channels: GrooveIndex | undefined;
  let marks = NO_MARKS;
  const used = featuresForIsland(features, k);
  // The border of sea: one flat "loch" over all of it (its rings along the cells' edges, OS grid metres), so it sits a
  // little below its lowest shore — the base at the coast — on a print layer, with no marks in it.
  // The corners are set a hair off the grid's (the marks' grid points fall on them, and which side a point exactly on an
  // edge lies would be down to rounding).
  const hair = cell * 1e-3;
  const seaRings = band ? maskRings(band, nx, ny, (i, j) => [sw.e + (i * cell + hair) / k, sw.n + (j * cell + hair) / k]) : [];
  const pressed: MapFeatures = seaRings.length ? { ...used.features, shapes: [...used.features.shapes, { kind: "water", rings: seaRings }] } : used.features;
  let seaLevel: number | undefined;
  if (pressed.lines.length || pressed.shapes.length) {
    const m = groundMarks(pressed, sw.e, sw.n, k, W, H, plainTop);
    // Each loch's flat top on a whole print layer (every piece stands on z = 0), never below the thinnest base.
    const pl = spec.printLayer;
    // Which of the water shapes is the border (snap goes through them in order): the one over its first cell.
    const first = band ? band.indexOf(1) : -1;
    const bandWater = first >= 0 && m.water ? m.water.at(((first % nx) + 0.5) * cell, (Math.floor(first / nx) + 0.5) * cell) : -1;
    let w = 0;
    m.water?.snap((level, x, y) => {
      const z = onPrintLayer(Math.max(level, LEAST_BASE), 0, pl?.layer, pl?.first ?? pl?.layer);
      const up = z < LEAST_BASE - 1e-9 ? z + (pl?.layer ?? PRINT_LAYER) : z;
      // The border of sea stays at least a print layer — and `seaStep`, when asked — below the land's base at the coast (rounding up
      // to the base's least height must never lift it level with the coast).
      const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
      const isBand = w++ === bandWater || (!!band && i >= 0 && j >= 0 && i < nx && j < ny && band[j * nx + i] === 1);
      if (!isBand) return up;
      // A sea height asked for: exactly there (the base was checked to stand above it).
      if (spec.seaTop !== undefined) return seaTopOn(spec.seaTop, pl);
      // Flush with the coast (the usual): the print layer at or just under the base, the land at 0 m a hair above it.
      if (spec.seaStep === undefined) return flushSeaTop(spec.base, pl);
      const below = spec.seaStep;
      const step = pl?.layer ?? PRINT_LAYER;
      let sea = up;
      // At least `seaStep` under it, so the coast stands clear of the sea as a real step in one colour too.
      // (Only the print layer is a must; the rest only down to the thinnest base.)
      while (sea > spec.base - step + 1e-9 && sea - step > 0) sea -= step;
      while (sea > spec.base - below + 1e-9 && sea - step >= LEAST_BASE - 1e-9) sea -= step;
      return sea;
    });
    if (band && m.water) {
      const c = band.indexOf(1);
      const w = m.water.at(((c % nx) + 0.5) * cell, (Math.floor(c / nx) + 0.5) * cell);
      if (w >= 0) seaLevel = m.water.levels[w];
    }
    if (!m.empty) {
      const fade = neckFade(joined.tabs, nx, ny, cell);
      // The border of sea follows the cells exactly: its water (looked up at the marks' nearest grid point) would reach
      // half a cell onto the land on its west and south sides, flattening that strip of coast to the sea's level, and
      // leave half a cell of sea at the coast's height on its north and east sides — a thin peninsula or islet lost most.
      const bandLevel = band && m.water && bandWater >= 0 ? m.water.levels[bandWater] : undefined;
      const bandCell = (x: number, y: number) => {
        const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
        return i >= 0 && j >= 0 && i < nx && j < ny ? j * nx + i : -1;
      };
      const lowered = (g: GroundMarks) => (x: number, y: number) => {
        const p = plainTop(x, y);
        if (bandLevel !== undefined) {
          const c = bandCell(x, y);
          if (c >= 0 && band![c]) return bandLevel;
          if (c >= 0 && isLand[c] && m.water!.at(x, y) === bandWater) return p;
        }
        let z = g.apply(x, y, p);
        // Water stays flat (a dovetail's neck under it is still as thick as the water, at least the base less WATER_DROP).
        if (z < p) z = m.water && m.water.at(x, y) >= 0 ? z : Math.max(LEAST_BASE, p + fade(x, y) * (z - p));
        return z;
      };
      top = lowered(m);
      // Paths and roads are cut into the meshes exactly afterwards; the meshes are made without them.
      channels = m.channels;
      meshTop = m.base ? (m.base.empty ? plainTop : lowered(m.base)) : top;
      if (meshTop !== plainTop) fine = plainTop;
    }
    marks = marksOnLand(used.features, used.tooSmall, sw, k, (x, y) => {
      const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
      return i >= 0 && j >= 0 && i < nx && j < ny && piece[j * nx + i] >= 0 && (!band || isLand[j * nx + i] === 1);
    });
    // The sea drawn blue on the top view too (not counted as a mark).
    if (seaRings.length) marks = { ...marks, shapes: [...marks.shapes, { kind: "water", rings: seaRings.map((r) => r.map(([e, n]): XY => [(e - sw.e) * k, (n - sw.n) * k])) }] };
  }
  const pieces: IslandPiece[] = [];
  const indexOf = new Map<number, number>();
  const order: { id: number; x: number; y: number; n: number }[] = [];
  const sums = new Map<number, [number, number, number]>();
  for (let c = 0; c < N; c++) {
    const p = piece[c];
    if (p < 0) continue;
    const s = sums.get(p) ?? [0, 0, 0];
    s[0] += c % nx;
    s[1] += Math.floor(c / nx);
    s[2]++;
    sums.set(p, s);
  }
  for (const [id, [sx, sy, n]] of sums) order.push({ id, x: (sx / n + 0.5) * cell, y: (sy / n + 0.5) * cell, n });
  // Numbered from the north-west, row by row.
  order.sort((p, q) => Math.round((q.y - p.y) / P) * 1e6 + (p.x - q.x) || q.y - p.y);
  order.forEach((o, n) => {
    let body = pieceMesh(piece, nx, ny, cell, o.id, one ? ONE_PIECE_FIT : spec.fit, meshTop, fine);
    if (!body) return;
    if (channels) {
      const cut = cutGrooves(body, channels, meshTop, top);
      if (cut) body = { part: body.part, vertices: cut.vertices, triangles: cut.triangles };
    }
    let [x0, y0, x1, y1, z1] = [Infinity, Infinity, -Infinity, -Infinity, 0];
    for (let i = 0; i < body.vertices.length; i += 3) {
      x0 = Math.min(x0, body.vertices[i]);
      x1 = Math.max(x1, body.vertices[i]);
      y0 = Math.min(y0, body.vertices[i + 1]);
      y1 = Math.max(y1, body.vertices[i + 1]);
      z1 = Math.max(z1, body.vertices[i + 2]);
    }
    const region = pieceRegion[o.id];
    indexOf.set(o.id, pieces.length);
    pieces.push({
      name: `${n + 1}${region ? ` ${region}` : ""}`,
      col: Math.round(o.x / P),
      row: Math.round(o.y / P),
      layer: 0,
      top: true,
      z0: 0,
      height: z1,
      outline: [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ],
      key: null,
      pocket: null,
      bodies: [body],
      region,
      area: o.n * cell * cell,
      joints: joints.get(o.id) ?? 0,
      neighbours: joined.touching.get(o.id)?.size ?? 0,
    });
  });
  if (one && pieces.length > 1)
    warnings.push(`${pieces.length - 1} other ${pieces.length === 2 ? "island is a piece" : "islands are pieces"} of ${pieces.length === 2 ? "its" : "their"} own beside the biggest.`);
  if (unjoined) warnings.push(`${unjoined} ${unjoined === 1 ? "border is" : "borders are"} too short or crowded for a dovetail; those pieces just sit side by side there.`);
  const tabs: IslandTab[] = joined.tabs
    .filter((tb) => indexOf.has(tb.from) && indexOf.has(tb.into))
    .map((tb) => ({ from: indexOf.get(tb.from)!, into: indexOf.get(tb.into)!, at: tb.at, dir: tb.dir, neck: tb.neck, reach: tb.reach }));
  return { width: W, height: H, origin: { e: sw.e, n: sw.n }, k, high, pieces, alongBoundaries, joins, unjoined, loose, warnings, marks, tabs, groundAt: top, ...(byCoast ? { coastline: true } : {}), ...(seaRings.length ? { sea: seaRings, ...(seaLevel !== undefined ? { seaLevel } : {}) } : {}), ...(crumbs.dropped.length ? { droppedTabs: crumbs.dropped.length } : {}), ...(!spec.seaFill && pieces.length ? { footprint: puzzleFootprint(piece, nx, ny, cell, one ? ONE_PIECE_FIT : spec.fit) } : {}), ...(!one && pieces.length > 1 ? { cells: { piece, nx, ny, cell, fit: spec.fit } } : {}) };
}

/**
 * The map's features worth pressing into an island at `k` mm per metre: lines at least `LEAST_MARK_LINE` long, lochs
 * at least `LEAST_MARK_WATER` mm², buildings at least half `BUILDING_LEAST` across (groundMarks draws those a little
 * bigger so they print; smaller ones at an island's scale would be specks) — or bigger, a feature's own `least` (hill
 * routes, lochs and reservoirs when only those are kept; smaller for a very big area's lochs, `LEAST_BIG_LOCH`).
 */
export function featuresForIsland(raw: MapFeatures, k: number): { features: MapFeatures; tooSmall: number } {
  // Paths, tracks and roads smoothed to what prints at this scale (smoothLines.ts).
  const f = smoothedFeatures(raw, k);
  let tooSmall = 0;
  const lines = f.lines.filter((l) => {
    let len = 0;
    for (let i = 1; i < l.pts.length; i++) len += Math.hypot(l.pts[i][0] - l.pts[i - 1][0], l.pts[i][1] - l.pts[i - 1][1]);
    const ok = len * k >= Math.max(LEAST_MARK_LINE, l.least ?? 0);
    if (!ok) tooSmall++;
    return ok;
  });
  const shapes = f.shapes.filter((s) => {
    const ring = s.rings[0];
    let ok: boolean;
    if (s.kind === "water") {
      let a = 0;
      for (let i = 0; i < ring.length; i++) {
        const [p, q] = [ring[i], ring[(i + 1) % ring.length]];
        a += p[0] * q[1] - q[0] * p[1];
      }
      // A loch's own `least` when it has one (bigger for tidy marks; smaller for the lochs of a very big area, lochTiles.ts).
      ok = (Math.abs(a) / 2) * k * k >= (s.least ?? LEAST_MARK_WATER);
    } else {
      const xs = ring.map((p) => p[0]);
      const ys = ring.map((p) => p[1]);
      ok = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * k >= BUILDING_LEAST / 2;
    }
    if (!ok) tooSmall++;
    return ok;
  });
  return { features: { lines, shapes, names: [] }, tooSmall };
}

/** The marks in puzzle mm, lines cut where they leave the land (`onLand`). */
function marksOnLand(f: MapFeatures, tooSmall: number, sw: { e: number; n: number }, k: number, onLand: (x: number, y: number) => boolean): IslandMarks {
  const at = ([e, n]: XY): XY => [(e - sw.e) * k, (n - sw.n) * k];
  const lines: IslandMarks["lines"] = [];
  let shown = 0;
  for (const line of f.lines) {
    const pts = line.pts.map(at);
    let run: XY[] = [];
    let any = false;
    const end = () => {
      if (run.length >= 2) {
        const out: IslandMarks["lines"][number] = line.thin ? { kind: line.kind, pts: run, thin: true } : { kind: line.kind, pts: run };
        if (line.ids?.length) out.ids = line.ids;
        lines.push(out);
        any = true;
      }
      run = [];
    };
    // Was the run's last point a sample part-way along the current segment (so the next one can replace it)?
    let mid = false;
    for (let s = 0; s + 1 < pts.length; s++) {
      const [a, b] = [pts[s], pts[s + 1]];
      const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.2));
      for (let t = s ? 1 : 0; t <= n; t++) {
        const p: XY = [a[0] + ((b[0] - a[0]) * t) / n, a[1] + ((b[1] - a[1]) * t) / n];
        if (onLand(p[0], p[1])) {
          // A straight stretch needs only its ends.
          if (mid && run.length >= 2) run[run.length - 1] = p;
          else run.push(p);
          mid = t < n;
        } else {
          end();
          mid = false;
        }
      }
      mid = false;
    }
    end();
    if (any) shown++;
  }
  const shapes: IslandMarks["shapes"] = [];
  for (const s of f.shapes) {
    const rings = s.rings.map((r) => r.map(at));
    if (rings[0].some(([x, y]) => onLand(x, y))) {
      shapes.push({ kind: s.kind, rings });
      shown++;
    }
  }
  return { lines, shapes, shown, tooSmall };
}

/**
 * How much of a mark's depth to keep at x, y (0–1): none over the necks of the dovetails (the narrow stem, where a
 * groove would weaken a piece most) and `NECK_ROOM` round them, rising to all of it `MARK_FADE` mm further away — a fixed
 * size, whatever the tab. One smooth field over the whole puzzle, so both sides of a join see the same.
 */
function neckFade(tabs: Joined["tabs"], nx: number, ny: number, cell: number): (x: number, y: number) => number {
  if (!tabs.length) return () => 1;
  const N = nx * ny;
  const neckCells = new Uint8Array(N);
  for (const tb of tabs) {
    const shape = tabShape(tb.neck);
    const t: XY = [tb.dir[1], -tb.dir[0]];
    const R = Math.ceil((tb.neck / 2 + shape.stem + 2 * NECK_ROOM) / cell) + 2;
    const [ci, cj] = [Math.floor(tb.at[0] / cell), Math.floor(tb.at[1] / cell)];
    for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
      for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
        const [x, y] = [(i + 0.5) * cell - tb.at[0], (j + 0.5) * cell - tb.at[1]];
        const [u, v] = [x * t[0] + y * t[1], x * tb.dir[0] + y * tb.dir[1]];
        // The neck: the narrow straight stem, from just behind the border to where the knob starts.
        if (Math.abs(u) <= tb.neck / 2 + NECK_ROOM && v >= -NECK_ROOM && v <= shape.stem) neckCells[j * nx + i] = 1;
      }
  }
  const d = distanceTransform(neckCells, nx, ny);
  const keep = new Float32Array(N);
  for (let c = 0; c < N; c++) keep[c] = Math.max(0, Math.min(1, (Math.sqrt(d[c]) * cell) / MARK_FADE));
  return (x, y) => {
    const fx = Math.max(0, Math.min(nx - 1.000001, x / cell - 0.5));
    const fy = Math.max(0, Math.min(ny - 1.000001, y / cell - 0.5));
    const [i, j] = [Math.floor(fx), Math.floor(fy)];
    const [u, v] = [fx - i, fy - j];
    const c = j * nx + i;
    return (keep[c] * (1 - u) + keep[c + 1] * u) * (1 - v) + (keep[c + nx] * (1 - u) + keep[c + nx + 1] * u) * v;
  };
}

/** The most a crumb's inside may be (mm²): bigger separate parts of a piece are left as they are. */
export const CRUMB_MOST = 3;

/** How many separate outlines piece `id`'s mesh has (within its box of cells [i0, j0, i1, j1]). */
export function meshPartCount(piece: Int32Array, nx: number, ny: number, cell: number, fit: number, id: number, box: number[]): number {
  const [i0, j0] = [box[0] - 2, box[1] - 2];
  const [w, h] = [box[2] - box[0] + 5, box[3] - box[1] + 5];
  const mine = new Uint8Array(w * h);
  const other = new Uint8Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [a, b] = [i + i0, j + j0];
      const m = a >= 0 && b >= 0 && a < nx && b < ny && piece[b * nx + a] === id;
      mine[j * w + i] = m ? 1 : 0;
      other[j * w + i] = m ? 0 : 1;
    }
  const dOut = distanceTransform(other, w, h);
  const dIn = distanceTransform(mine, w, h);
  const f = new Float64Array(w * h);
  const inside = new Uint8Array(w * h);
  for (let c = 0; c < w * h; c++) {
    f[c] = (mine[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
    inside[c] = f[c] > 0 ? 1 : 0;
  }
  return meshParts(inside, f, w, h).count;
}

/** Stretches of inside samples as marching squares joins them: side by side, or across a saddle square whose mean is > 0. */
function meshParts(inside: Uint8Array, f: Float64Array, w: number, h: number): { id: Int32Array; count: number } {
  const id = new Int32Array(w * h).fill(-1);
  let count = 0;
  for (let c0 = 0; c0 < w * h; c0++) {
    if (!inside[c0] || id[c0] >= 0) continue;
    const n = count++;
    id[c0] = n;
    const stack = [c0];
    while (stack.length) {
      const c = stack.pop()!;
      const [i, j] = [c % w, Math.floor(c / w)];
      const go = (a: number, b: number) => {
        if (a < 0 || b < 0 || a >= w || b >= h) return;
        const d = b * w + a;
        if (inside[d] && id[d] < 0) {
          id[d] = n;
          stack.push(d);
        }
      };
      go(i + 1, j);
      go(i - 1, j);
      go(i, j + 1);
      go(i, j - 1);
      for (const [di, dj] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const [a, b] = [i + di, j + dj];
        if (a < 0 || b < 0 || a >= w || b >= h) continue;
        const [p, q] = [j * w + a, b * w + i];
        if (inside[p] || inside[q]) continue;
        if (f[c] + f[b * w + a] + f[p] + f[q] > 0) go(a, b);
      }
    }
  }
  return { id, count };
}

/**
 * Cells near dovetails left alone (marked in `zone`): each tab's own knob and stem (`room` 0), or with `room` mm round them
 * — the cells `locks` reads — for tabs a move would stop catching.
 */
function markTabZone(zone: Uint8Array, nx: number, ny: number, cell: number, tabs: Joined["tabs"], room: number) {
  for (const tb of tabs) {
    const shape = tabShape(tb.neck);
    const t: XY = [tb.dir[1], -tb.dir[0]];
    const R = Math.ceil((shape.head + shape.reach + 2 * room) / cell) + 2;
    const [ci, cj] = [Math.floor(tb.at[0] / cell), Math.floor(tb.at[1] / cell)];
    for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
      for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
        const [x, y] = [(i + 0.5) * cell - tb.at[0], (j + 0.5) * cell - tb.at[1]];
        if (shape.inside(x * t[0] + y * t[1], x * tb.dir[0] + y * tb.dir[1], room)) zone[j * nx + i] = 1;
      }
  }
}

/** Does a dovetail still catch, pulled straight back and wiggled (the test `joinPieces` made it with)? */
function tabHolds(piece: Int32Array, nx: number, ny: number, cell: number, fit: number, tb: Joined["tabs"][number]): boolean {
  const shape = tabShape(tb.neck);
  const t: XY = [tb.dir[1], -tb.dir[0]];
  const at = (x: number, y: number) => {
    const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : piece[j * nx + i];
  };
  const cells: XY[] = [];
  const R = Math.ceil((shape.head + shape.reach) / cell) + 2;
  const [ci, cj] = [Math.floor(tb.at[0] / cell), Math.floor(tb.at[1] / cell)];
  for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
    for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
      if (piece[j * nx + i] !== tb.from) continue;
      const [x, y] = [(i + 0.5) * cell, (j + 0.5) * cell];
      const [u, v] = [(x - tb.at[0]) * t[0] + (y - tb.at[1]) * t[1], (x - tb.at[0]) * tb.dir[0] + (y - tb.at[1]) * tb.dir[1]];
      if (shape.inside(u, v)) cells.push([x, y]);
    }
  const pull = 2 * fit + 2 * cell + 0.3;
  const wiggle = 2 * fit + cell;
  return [-wiggle, 0, wiggle].every((e) => cells.some(([x, y]) => at(x - tb.dir[0] * pull + t[0] * e, y - tb.dir[1] * pull + t[1] * e) === tb.into));
}

/**
 * Crumbs a piece's mesh would print loose (changed in place): the mesh's outline runs `fit` inside the piece's cells, so
 * where a piece is only a cell or two wide — between boundary lines running close together, at a corner of a wiggly one —
 * a bit of it (at most `CRUMB_MOST` mm² inside) comes out as an outline of its own, or joined only corner to corner, with a
 * gap round it. Those bits, and the cells beside them nearer them than the piece's body, go to the piece beside them.
 * A dovetail's own knob and stem are never touched, and every dovetail must still catch afterwards: one that wouldn't has
 * the cells round it left alone, and it's tried again (else nothing moves). Returns whether anything moved. Pieces with
 * no crumbs are left exactly as they were.
 */
export function giveAwayCrumbs(
  piece: Int32Array,
  nx: number,
  ny: number,
  cell: number,
  fit: number,
  tabs: Joined["tabs"],
  /** Sea kept inside the land (never filled). */
  keptSea: Uint8Array = new Uint8Array(nx * ny),
): { moved: boolean; dropped: Joined["tabs"] } {
  // A knob already cut off from its own piece's body (it would print as a loose plug): its dovetail is dropped and its
  // cells are free to go.
  const dropped = tabs.filter((tb) => knobCutOff(piece, nx, ny, cell, fit, tb));
  const live = tabs.filter((tb) => !dropped.includes(tb));
  const zone = new Uint8Array(nx * ny);
  markTabZone(zone, nx, ny, cell, live, 0);
  const was = piece.slice();
  const partsWere = new Map<number, number>();
  for (let attempt = 0; attempt < 6; attempt++) {
    if (!crumbsAway(piece, nx, ny, cell, fit, zone, keptSea)) return { moved: false, dropped: [] };
    const broken = live.filter((tb) => !tabHolds(piece, nx, ny, cell, fit, tb));
    // No piece may come apart where it didn't before (cells taken from behind a knob's neck would cut it off).
    const split = changedPieces(was, piece).filter((q) => {
      if (!partsWere.has(q)) {
        const old = boxOf(was, nx, q);
        partsWere.set(q, old ? meshPartCount(was, nx, ny, cell, fit, q, old) : 0);
      }
      const box = boxOf(piece, nx, q);
      return box !== null && meshPartCount(piece, nx, ny, cell, fit, q, box) > partsWere.get(q)!;
    });
    if (!broken.length && !split.length) return { moved: true, dropped };
    const moved: number[] = [];
    for (let c = 0; c < piece.length; c++) if (piece[c] !== was[c] && (split.includes(was[c]) || split.includes(piece[c]))) moved.push(c);
    piece.set(was);
    markTabZone(zone, nx, ny, cell, broken, 2 * fit + 3 * cell + 0.6);
    // The cells whose move split a piece, and those round them, are left alone next time.
    for (const c of moved) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (let b = Math.max(0, j - 3); b <= Math.min(ny - 1, j + 3); b++) for (let a = Math.max(0, i - 3); a <= Math.min(nx - 1, i + 3); a++) zone[b * nx + a] = 1;
    }
  }
  return { moved: false, dropped: [] };
}

/** The pieces whose cells differ between two labellings. */
function changedPieces(a: Int32Array, b: Int32Array): number[] {
  const out = new Set<number>();
  for (let c = 0; c < a.length; c++) if (a[c] !== b[c]) for (const q of [a[c], b[c]]) if (q >= 0) out.add(q);
  return [...out];
}

/** Piece `id`'s box of cells [i0, j0, i1, j1], or null if it has none. */
function boxOf(piece: Int32Array, nx: number, id: number): number[] | null {
  let [i0, j0, i1, j1] = [Infinity, Infinity, -1, -1];
  for (let c = 0; c < piece.length; c++)
    if (piece[c] === id) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      [i0, j0, i1, j1] = [Math.min(i0, i), Math.min(j0, j), Math.max(i1, i), Math.max(j1, j)];
    }
  return i1 < 0 ? null : [i0, j0, i1, j1];
}

/** Is a dovetail's knob no longer part of its piece's main body in the mesh (a loose plug in the socket)? */
function knobCutOff(piece: Int32Array, nx: number, ny: number, cell: number, fit: number, tb: Joined["tabs"][number]): boolean {
  const box = boxOf(piece, nx, tb.from);
  if (!box) return true;
  const body = mainBody(piece, nx, ny, cell, fit, tb.from, box);
  const shape = tabShape(tb.neck);
  const t: XY = [tb.dir[1], -tb.dir[0]];
  // The knob: beyond the stem.
  let knob = 0;
  let inBody = 0;
  const R = Math.ceil((shape.head + shape.reach) / cell) + 2;
  const [ci, cj] = [Math.floor(tb.at[0] / cell), Math.floor(tb.at[1] / cell)];
  for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
    for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
      const c = j * nx + i;
      if (piece[c] !== tb.from) continue;
      const [x, y] = [(i + 0.5) * cell - tb.at[0], (j + 0.5) * cell - tb.at[1]];
      const [u, v] = [x * t[0] + y * t[1], x * tb.dir[0] + y * tb.dir[1]];
      if (v <= shape.stem || !shape.inside(u, v)) continue;
      if (body.core(c)) {
        knob++;
        if (body.main(c)) inBody++;
      }
    }
  return knob > 0 && inBody === 0;
}

/** Piece `id`'s mesh samples inside its outline, and which belong to its biggest separate part. */
function mainBody(piece: Int32Array, nx: number, ny: number, cell: number, fit: number, id: number, box: number[]) {
  const [i0, j0] = [box[0] - 2, box[1] - 2];
  const [w, h] = [box[2] - box[0] + 5, box[3] - box[1] + 5];
  const mine = new Uint8Array(w * h);
  const other = new Uint8Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const [a, b] = [i + i0, j + j0];
      const m = a >= 0 && b >= 0 && a < nx && b < ny && piece[b * nx + a] === id;
      mine[j * w + i] = m ? 1 : 0;
      other[j * w + i] = m ? 0 : 1;
    }
  const dOut = distanceTransform(other, w, h);
  const dIn = distanceTransform(mine, w, h);
  const f = new Float64Array(w * h);
  const inside = new Uint8Array(w * h);
  for (let c = 0; c < w * h; c++) {
    f[c] = (mine[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
    inside[c] = f[c] > 0 ? 1 : 0;
  }
  const parts = meshParts(inside, f, w, h);
  const size = new Int32Array(parts.count);
  for (let c = 0; c < w * h; c++) if (parts.id[c] >= 0) size[parts.id[c]]++;
  const main = parts.count ? size.indexOf(Math.max(...size)) : -1;
  const local = (g: number) => {
    const [i, j] = [(g % nx) - i0, Math.floor(g / nx) - j0];
    return i < 0 || j < 0 || i >= w || j >= h ? -1 : j * w + i;
  };
  return {
    core: (g: number) => {
      const c = local(g);
      return c >= 0 && inside[c] === 1;
    },
    main: (g: number) => {
      const c = local(g);
      return c >= 0 && parts.id[c] === main;
    },
  };
}

/** One go of `giveAwayCrumbs`, leaving `zone` alone: whether anything moved. */
function crumbsAway(piece: Int32Array, nx: number, ny: number, cell: number, fit: number, zone: Uint8Array, keptSea: Uint8Array): boolean {
  const N = nx * ny;
  const most = CRUMB_MOST / (cell * cell);
  let movedAny = false;
  for (let pass = 0; pass < 6; pass++) {
    const boxes = new Map<number, number[]>();
    for (let c = 0; c < N; c++) {
      const p = piece[c];
      if (p < 0) continue;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      const b = boxes.get(p);
      if (!b) boxes.set(p, [i, j, i, j]);
      else [b[0], b[1], b[2], b[3]] = [Math.min(b[0], i), Math.min(b[1], j), Math.max(b[2], i), Math.max(b[3], j)];
    }
    const lost = new Uint8Array(N);
    const gift = new Int32Array(N).fill(-1);
    const widen: [number, number][] = [];
    let any = false;
    for (const [id, b] of boxes) {
      const [i0, j0] = [b[0] - 2, b[1] - 2];
      const [w, h] = [b[2] - b[0] + 5, b[3] - b[1] + 5];
      const mine = new Uint8Array(w * h);
      const other = new Uint8Array(w * h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const [a, bb] = [i + i0, j + j0];
          const m = a >= 0 && bb >= 0 && a < nx && bb < ny && piece[bb * nx + a] === id;
          mine[j * w + i] = m ? 1 : 0;
          other[j * w + i] = m ? 0 : 1;
        }
      // The mesh's own samples (pieceMesh's f): > 0 inside the outline. Its separate outlines are the stretches of inside
      // samples, joined side by side, or corner to corner across a square whose other two corners are outside when that
      // square's mean is above 0 (marching squares' saddle rule, as pieceMesh draws it).
      const dOut = distanceTransform(other, w, h);
      const dIn = distanceTransform(mine, w, h);
      const f = new Float64Array(w * h);
      for (let c = 0; c < w * h; c++) f[c] = (mine[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
      const core = new Uint8Array(w * h);
      for (let c = 0; c < w * h; c++) core[c] = f[c] > 0 ? 1 : 0;
      const parts = meshParts(core, f, w, h);
      // Holes in its outline: outside samples the box's edge can't reach. Unless it's sea kept inside the land, or holds the
      // body of another piece (an islet piece), it's given to this piece: thin bits of other pieces poking in (which print
      // as nothing, leaving a slot right through), a bit of another piece cut off from its body (a loose plug), a pinhole.
      const reached = outsideFromEdge(core, f, w, h);
      const holes = stretches(w, h, (c) => !core[c] && !reached[c]);
      if (holes.count) {
        const holeCells: number[][] = Array.from({ length: holes.count }, () => []);
        for (let c = 0; c < w * h; c++) if (holes.id[c] >= 0) holeCells[holes.id[c]].push(c);
        const bodies = new Map<number, ReturnType<typeof mainBody>>();
        const bodyOf = (q: number) => {
          let b = bodies.get(q);
          if (!b) bodies.set(q, (b = mainBody(piece, nx, ny, cell, fit, q, boxOf(piece, nx, q)!)));
          return b;
        };
        for (const hole of holeCells) {
          const gifts: number[] = [];
          let keep = false;
          for (const c of hole) {
            const g = (Math.floor(c / w) + j0) * nx + (c % w) + i0;
            if (g < 0 || g >= N || (c % w) + i0 < 0 || (c % w) + i0 >= nx) {
              keep = true;
              continue;
            }
            const q = piece[g];
            if (q === id) continue;
            if (zone[g] || (q < 0 ? keptSea[g] === 1 : bodyOf(q).main(g))) keep = true;
            else gifts.push(g);
          }
          if (keep || !gifts.length) continue;
          for (const g of gifts) gift[g] = id;
          any = true;
        }
      }
      if (parts.count < 2) continue;
      const size = new Int32Array(parts.count);
      for (let c = 0; c < w * h; c++) if (parts.id[c] >= 0) size[parts.id[c]]++;
      const main = size.indexOf(Math.max(...size));
      // A bigger part joined to the body only by a strip too thin to print (a low, narrow neck of coast): the sea beside
      // the strip is made land, so it prints and holds them together.
      const narrowest = Math.ceil(2 * (fit / cell + 1)) + 2;
      const bodyOnly = new Uint8Array(w * h);
      for (let c = 0; c < w * h; c++) bodyOnly[c] = parts.id[c] === main ? 1 : 0;
      const dMain = distanceTransform(bodyOnly, w, h);
      let widened = false;
      for (let q = 0; q < parts.count; q++) {
        if (q === main || size[q] <= most) continue;
        const part = new Uint8Array(w * h);
        for (let c = 0; c < w * h; c++) part[c] = parts.id[c] === q ? 1 : 0;
        const dPart = distanceTransform(part, w, h);
        for (let j = 0; j < h; j++)
          for (let i = 0; i < w; i++) {
            const c = j * w + i;
            const [a, bb] = [i + i0, j + j0];
            if (a < 0 || bb < 0 || a >= nx || bb >= ny) continue;
            if (piece[bb * nx + a] !== -1 || dMain[c] > narrowest ** 2 || dPart[c] > narrowest ** 2) continue;
            if (Math.sqrt(dMain[c]) + Math.sqrt(dPart[c]) > narrowest * 1.5) continue;
            widen.push([bb * nx + a, id]);
            widened = true;
          }
      }
      if (widened) {
        any = true;
        continue;
      }
      const crumb = new Uint8Array(w * h);
      const body = new Uint8Array(w * h);
      let crumbs = false;
      for (let c = 0; c < w * h; c++) {
        const q = parts.id[c];
        if (q < 0) continue;
        if (q === main) body[c] = 1;
        else (crumb[c] = 1), (crumbs = true);
      }
      if (!crumbs) continue;
      const dBody = distanceTransform(body, w, h);
      const dCrumb = distanceTransform(crumb, w, h);
      for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
          const c = j * w + i;
          if (!mine[c] || !(crumb[c] || (dCrumb[c] < dBody[c] && dCrumb[c] <= 8))) continue;
          const g = (j + j0) * nx + i + i0;
          if (zone[g] || gift[g] >= 0) continue;
          lost[g] = 1;
          any = true;
        }
    }
    if (!any) break;
    let moved = false;
    for (const [c, id] of widen)
      if (piece[c] === -1) {
        piece[c] = id;
        moved = true;
      }
    for (let c = 0; c < N; c++)
      if (gift[c] >= 0 && piece[c] !== gift[c]) {
        piece[c] = gift[c];
        lost[c] = 0;
        moved = true;
      }
    // Each lost bit (cells touching side by side or corner to corner) goes whole to the piece beside it that's thickest
    // there, so it joins that piece's body rather than making a crumb of it; with no other piece beside it, it stays.
    const runs = stretches8(lost, nx, ny);
    const cellsOf: number[][] = Array.from({ length: runs.count }, () => []);
    for (let c = 0; c < N; c++) if (runs.id[c] >= 0) cellsOf[runs.id[c]].push(c);
    for (const run of cellsOf) {
      const own = piece[run[0]];
      let [i0, j0, i1, j1] = [nx, ny, -1, -1];
      for (const c of run) {
        const [a, b] = [c % nx, Math.floor(c / nx)];
        [i0, j0, i1, j1] = [Math.min(i0, a), Math.min(j0, b), Math.max(i1, a), Math.max(j1, b)];
      }
      const R = 8;
      [i0, j0, i1, j1] = [Math.max(0, i0 - R), Math.max(0, j0 - R), Math.min(nx - 1, i1 + R), Math.min(ny - 1, j1 + R)];
      const [w, h] = [i1 - i0 + 1, j1 - j0 + 1];
      // The pieces beside it, and the cells of theirs it touches.
      const besides = new Map<number, number[]>();
      for (const c of run) {
        const [a, b] = [c % nx, Math.floor(c / nx)];
        for (let y = Math.max(0, b - 1); y <= Math.min(ny - 1, b + 1); y++)
          for (let x = Math.max(0, a - 1); x <= Math.min(nx - 1, a + 1); x++) {
            const d = y * nx + x;
            const q = piece[d];
            if (q < 0 || q === own || lost[d]) continue;
            const list = besides.get(q) ?? [];
            list.push(d);
            besides.set(q, list);
          }
      }
      let best = -1;
      let thick = -1;
      for (const [q, touched] of besides) {
        const notQ = new Uint8Array(w * h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) notQ[y * w + x] = piece[(y + j0) * nx + x + i0] === q ? 0 : 1;
        const d = distanceTransform(notQ, w, h);
        let most = 0;
        for (const c of touched) most = Math.max(most, d[(Math.floor(c / nx) - j0) * w + (c % nx) - i0]);
        if (most > thick || (most === thick && q < best)) [best, thick] = [q, most];
      }
      if (best < 0) continue;
      for (const c of run) piece[c] = best;
      moved = true;
    }
    if (!moved) break;
    movedAny = true;
  }
  return movedAny;
}

/** Outside samples reached from the box's edge, joined as marching squares joins them (corner to corner across a saddle whose mean is ≤ 0). */
function outsideFromEdge(inside: Uint8Array, f: Float64Array, w: number, h: number): Uint8Array {
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  const push = (c: number) => {
    if (!inside[c] && !seen[c]) (seen[c] = 1), stack.push(c);
  };
  for (let i = 0; i < w; i++) push(i), push((h - 1) * w + i);
  for (let j = 0; j < h; j++) push(j * w), push(j * w + w - 1);
  while (stack.length) {
    const c = stack.pop()!;
    const [i, j] = [c % w, Math.floor(c / w)];
    if (i > 0) push(c - 1);
    if (i < w - 1) push(c + 1);
    if (j > 0) push(c - w);
    if (j < h - 1) push(c + w);
    for (const [di, dj] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      const [a, b] = [i + di, j + dj];
      if (a < 0 || b < 0 || a >= w || b >= h) continue;
      const [p, q] = [j * w + a, b * w + i];
      if (!inside[p] || !inside[q]) continue;
      if (f[c] + f[b * w + a] + f[p] + f[q] <= 0) push(b * w + a);
    }
  }
  return seen;
}

/** Stretches of marked cells, joined side by side or corner to corner. */
function stretches8(mark: Uint8Array, nx: number, ny: number): { id: Int32Array; count: number } {
  const id = new Int32Array(nx * ny).fill(-1);
  let count = 0;
  for (let c0 = 0; c0 < nx * ny; c0++) {
    if (!mark[c0] || id[c0] >= 0) continue;
    const n = count++;
    id[c0] = n;
    const stack = [c0];
    while (stack.length) {
      const c = stack.pop()!;
      const [i, j] = [c % nx, Math.floor(c / nx)];
      for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++)
        for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) {
          const d = b * nx + a;
          if (mark[d] && id[d] < 0) {
            id[d] = n;
            stack.push(d);
          }
        }
    }
  }
  return { id, count };
}

/** Border points between each pair of pieces ("a,b", a < b). */
function bordersOf(piece: Int32Array, nx: number, ny: number, cell: number): Map<string, XY[]> {
  const borders = new Map<string, XY[]>();
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = piece[j * nx + i];
      if (a < 0) continue;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        if (i + di >= nx || j + dj >= ny) continue;
        const b = piece[(j + dj) * nx + i + di];
        if (b < 0 || b === a) continue;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        const list = borders.get(key) ?? [];
        list.push([(i + 0.5 + di / 2) * cell, (j + 0.5 + dj / 2) * cell]);
        borders.set(key, list);
      }
    }
  return borders;
}

/** Cells of border each piece shares with each neighbour. */
function touchingFrom(borders: Map<string, XY[]>): Map<number, Map<number, number>> {
  const touching = new Map<number, Map<number, number>>();
  const touch = (a: number, b: number, n: number) => {
    const m = touching.get(a) ?? new Map<number, number>();
    m.set(b, n);
    touching.set(a, m);
  };
  for (const [key, pts] of borders) {
    const [a, b] = key.split(",").map(Number);
    touch(a, b, pts.length);
    touch(b, a, pts.length);
  }
  return touching;
}

const touchingOf = (piece: Int32Array, nx: number, ny: number) => touchingFrom(bordersOf(piece, nx, ny, 1));

/** Is piece `id` (within its box [i0, j0, i1, j1]) still one 4-connected stretch of cells? */
function wholePiece(piece: Int32Array, nx: number, ny: number, id: number, box: number[]): boolean {
  let start = -1;
  let total = 0;
  for (let j = box[1]; j <= box[3]; j++)
    for (let i = box[0]; i <= box[2]; i++)
      if (piece[j * nx + i] === id) {
        total++;
        if (start < 0) start = j * nx + i;
      }
  if (start < 0) return false;
  const seen = new Set<number>([start]);
  const stack = [start];
  let n = 0;
  while (stack.length) {
    const c = stack.pop()!;
    n++;
    const [i, j] = [c % nx, Math.floor(c / nx)];
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const [a, b] = [i + di, j + dj];
      if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
      const d = b * nx + a;
      if (!seen.has(d) && piece[d] === id) {
        seen.add(d);
        stack.push(d);
      }
    }
  }
  return n === total;
}

/**
 * One piece as a closed mesh: its outline `fit` inside its cells (marching squares on the signed distance to its edge,
 * sampled at cell centres), the ground on top (`top(x, y)`), flat at z = 0 underneath, walls round every edge.
 * The mesh is made of squares `S` cells across (~0.7 mm) where they're wholly inside the piece, and of single cells
 * wherever the outline passes (so the outline is traced at full resolution: interpolating across coarser squares cut
 * past it at tab corners, and neighbours could touch) — and, given `plain`, wherever the top differs from the plain
 * ground (map marks). A coarse square beside fine ones takes their points along the side it shares with them.
 */
/**
 * Every piece put together, as seen from above: the outside loops of all the cells pieces own, `fit` in from their edge —
 * traced from the same kind of signed field, squares and crossings as `pieceMesh`, so each piece lies inside it (where
 * pieces meet the outline runs on across the gap between them). For JuraCUT's base board (a window shaped to the coast).
 */
export function puzzleFootprint(piece: Int32Array, nx: number, ny: number, cell: number, fit: number): [number, number][][] {
  const pad = 2 + Math.ceil(fit / cell);
  const [w, h] = [nx + 2 * pad, ny + 2 * pad];
  const inMask = new Uint8Array(w * h);
  const outMask = new Uint8Array(w * h).fill(1);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++)
      if (piece[j * nx + i] >= 0) {
        const c = (j + pad) * w + i + pad;
        inMask[c] = 1;
        outMask[c] = 0;
      }
  const dIn = distanceTransform(inMask, w, h);
  const dOut = distanceTransform(outMask, w, h);
  const f = new Float64Array(w * h);
  for (let c = 0; c < w * h; c++) f[c] = (inMask[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
  const X = (i: number) => (i - pad + 0.5) * cell;
  return outsideLoops(traceField(f, w, h, X, X));
}

export function pieceMesh(piece: Int32Array, nx: number, ny: number, cell: number, id: number, fit: number, top: (x: number, y: number) => number, plain?: (x: number, y: number) => number): Body | null {
  // The piece's box, with room round it.
  let [i0, j0, i1, j1] = [nx, ny, -1, -1];
  for (let c = 0; c < piece.length; c++)
    if (piece[c] === id) {
      const [i, j] = [c % nx, Math.floor(c / nx)];
      i0 = Math.min(i0, i);
      j0 = Math.min(j0, j);
      i1 = Math.max(i1, i);
      j1 = Math.max(j1, j);
    }
  if (i1 < 0) return null;
  const pad = 2 + Math.ceil(fit / cell);
  [i0, j0, i1, j1] = [i0 - pad, j0 - pad, i1 + pad, j1 + pad];
  const [w, h] = [i1 - i0 + 1, j1 - j0 + 1];
  const mine = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && piece[j * nx + i] === id;
  const inMask = new Uint8Array(w * h);
  const outMask = new Uint8Array(w * h);
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const m = mine(i + i0, j + j0);
      inMask[j * w + i] = m ? 1 : 0;
      outMask[j * w + i] = m ? 0 : 1;
    }
  const dIn = distanceTransform(inMask, w, h);
  const dOut = distanceTransform(outMask, w, h);
  // Signed distance (mm) less the fit: > 0 inside the piece's outline. Inside, from the cell's middle to the nearest
  // other cell's middle less half a diagonal: never more than the real distance to its edge.
  const f = new Float64Array(w * h);
  for (let c = 0; c < w * h; c++) f[c] = (inMask[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
  const S = Math.max(1, Math.round(0.7 / cell));
  const X = (i: number) => (i + i0 + 0.5) * cell;
  const Y = (j: number) => (j + j0 + 0.5) * cell;
  const val = (i: number, j: number) => (i < 0 || j < 0 || i >= w || j >= h ? -1 : f[j * w + i]);
  const [CW, CH] = [Math.ceil(w / S), Math.ceil(h / S)];

  const v: number[] = [];
  const t: number[] = [];
  const topIds = new Map<string, number>();
  const botIds = new Map<string, number>();
  const vert = (key: string, x: number, y: number, up: boolean) => {
    const m = up ? topIds : botIds;
    let n = m.get(key);
    if (n === undefined) {
      n = v.length / 3;
      v.push(x, y, up ? top(x, y) : 0);
      m.set(key, n);
    }
    return n;
  };
  // Each coarse square: 0 outside, 1 wholly inside (drawn as one square), 2 the outline passes: drawn cell by cell.
  // A wholly inside square with marks on it (3) has its top drawn cell by cell, its underside as one square.
  const kinds = new Map<number, number>();
  const kind = (I: number, J: number): number => {
    if (I < -1 || J < -1 || I > CW || J > CH) return 0;
    const key = (J + 1) * (CW + 3) + I + 1;
    let k = kinds.get(key);
    if (k === undefined) {
      let [any, all] = [false, true];
      for (let b = 0; b <= S; b++)
        for (let a = 0; a <= S; a++) {
          const inside = val(I * S + a, J * S + b) > 0;
          any ||= inside;
          all &&= inside;
        }
      k = !any ? 0 : !all ? 2 : 1;
      if (k === 1 && plain)
        for (let b = 0; b <= S && k === 1; b++)
          for (let a = 0; a <= S && k === 1; a++) {
            const [x, y] = [X(I * S + a), Y(J * S + b)];
            if (Math.abs(top(x, y) - plain(x, y)) > 1e-9) k = 3;
          }
      kinds.set(key, k);
    }
    return k;
  };
  const corner = (i: number, j: number) => ({ key: `n${i},${j}`, x: X(i), y: Y(j), cross: false });
  const ACROSS: XY[] = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];

  /** One cell's square (corner samples i, j … i + 1, j + 1) by marching squares. */
  const cellSquare = (i: number, j: number) => {
    const cs: [number, number][] = [
      [i, j],
      [i + 1, j],
      [i + 1, j + 1],
      [i, j + 1],
    ];
    const fv = cs.map(([a, b]) => val(a, b));
    const ins = fv.map((x) => x > 0);
    if (!ins.some(Boolean)) return;
    type Pt = { key: string; x: number; y: number; cross: boolean };
    const crossing = (n: number): Pt => {
      const m = (n + 1) % 4;
      const [a, b] = [cs[n], cs[m]];
      const s = fv[n] / (fv[n] - fv[m]);
      // The same key from either square that shares the side.
      const key = a[0] === b[0] ? `v${a[0]},${Math.min(a[1], b[1])}` : `h${Math.min(a[0], b[0])},${a[1]}`;
      return { key, x: X(a[0]) + (X(b[0]) - X(a[0])) * s, y: Y(a[1]) + (Y(b[1]) - Y(a[1])) * s, cross: true };
    };
    // Each bit of the square inside the outline, its corners anticlockwise (always convex).
    const polys: Pt[][] = [];
    const saddle = ins[0] === ins[2] && ins[1] === ins[3] && ins[0] !== ins[1];
    if (saddle && (fv[0] + fv[1] + fv[2] + fv[3]) / 4 <= 0) {
      for (const n of ins[0] ? [0, 2] : [1, 3]) polys.push([corner(...cs[n]), crossing(n), crossing((n + 3) % 4)]);
    } else {
      const p: Pt[] = [];
      for (let n = 0; n < 4; n++) {
        if (ins[n]) p.push(corner(...cs[n]));
        if (ins[n] !== ins[(n + 1) % 4]) p.push(crossing(n));
      }
      polys.push(p);
    }
    for (const p of polys) {
      const T = p.map((q) => vert(q.key, q.x, q.y, true));
      const B = p.map((q) => vert(q.key, q.x, q.y, false));
      for (let n = 1; n + 1 < p.length; n++) {
        t.push(T[0], T[n], T[n + 1]);
        t.push(B[0], B[n + 1], B[n]);
      }
      // An edge between two crossings is the outline: a wall, facing out (the piece is on its left).
      for (let n = 0; n < p.length; n++) {
        const m = (n + 1) % p.length;
        if (p[n].cross && p[m].cross) t.push(B[n], B[m], T[m], B[n], T[m], T[n]);
      }
    }
  };

  for (let J = -1; J <= CH; J++)
    for (let I = -1; I <= CW; I++) {
      const k = kind(I, J);
      if (!k) continue;
      if (k === 2) {
        for (let j = J * S; j < (J + 1) * S; j++) for (let i = I * S; i < (I + 1) * S; i++) cellSquare(i, j);
        continue;
      }
      // Wholly inside: one square, or a fan from its middle round the points of the fine squares beside it — on top,
      // where the square or its neighbour is drawn finely there (outline or marks); underneath, only by the outline.
      const cs: [number, number][] = [
        [I * S, J * S],
        [(I + 1) * S, J * S],
        [(I + 1) * S, (J + 1) * S],
        [I * S, (J + 1) * S],
      ];
      const square = (split: boolean[], up: boolean) => {
        if (!split.some(Boolean)) {
          const Q = cs.map(([a, b]) => vert(`n${a},${b}`, X(a), Y(b), up));
          if (up) t.push(Q[0], Q[1], Q[2], Q[0], Q[2], Q[3]);
          else t.push(Q[0], Q[2], Q[1], Q[0], Q[3], Q[2]);
          return;
        }
        const ring: [number, number][] = [];
        for (let n = 0; n < 4; n++) {
          const [a0, b0] = cs[n];
          const [a1, b1] = cs[(n + 1) % 4];
          ring.push([a0, b0]);
          if (split[n]) for (let q = 1; q < S; q++) ring.push([a0 + ((a1 - a0) / S) * q, b0 + ((b1 - b0) / S) * q]);
        }
        const [cx, cy] = [(X(cs[0][0]) + X(cs[2][0])) / 2, (Y(cs[0][1]) + Y(cs[2][1])) / 2];
        const C = vert(`c${I},${J}`, cx, cy, up);
        const Q = ring.map(([a, b]) => vert(`n${a},${b}`, X(a), Y(b), up));
        for (let n = 0; n < ring.length; n++) {
          const m = (n + 1) % ring.length;
          if (up) t.push(C, Q[n], Q[m]);
          else t.push(C, Q[m], Q[n]);
        }
      };
      const across = ACROSS.map(([a, b]) => kind(I + a, J + b));
      if (k === 3) {
        // Marks: the top cell by cell.
        for (let j = J * S; j < (J + 1) * S; j++)
          for (let i = I * S; i < (I + 1) * S; i++) {
            const Q = [vert(`n${i},${j}`, X(i), Y(j), true), vert(`n${i + 1},${j}`, X(i + 1), Y(j), true), vert(`n${i + 1},${j + 1}`, X(i + 1), Y(j + 1), true), vert(`n${i},${j + 1}`, X(i), Y(j + 1), true)];
            t.push(Q[0], Q[1], Q[2], Q[0], Q[2], Q[3]);
          }
      } else square(across.map((a) => a >= 2), true);
      square(across.map((a) => a === 2), false);
    }
  return v.length ? { part: "rock", vertices: v, triangles: t } : null;
}

/** Joins wanted at least per piece, and how many times weak pieces are merged and the joins made again. */
export const MIN_JOINTS = 2;
const MAX_JOIN_PASSES = 8;
/** The narrowest dovetail neck made (mm): smaller ones would snap. Short borders get smaller tabs down to this. */
export const LEAST_NECK = 3.5;
/** How far the knob stands out past the neck each side (mm, at least): what catches when pulled. */
export const LEAST_UNDERCUT = 1.2;

/**
 * A dovetail's shape for a neck `neck` mm wide (tab coordinates: u along the border, v into the other piece): a short
 * straight stem, then a round-ended knob (an ellipse) at least `LEAST_UNDERCUT` wider than the stem each side, whose
 * shoulders face back towards the stem — so it catches as soon as it's pulled, not only after sliding along a 16° flare.
 */
export function tabShape(neck: number) {
  const undercut = Math.max(LEAST_UNDERCUT, 0.2 * neck);
  const a = neck / 2 + undercut;
  const b = 0.65 * a;
  const stem = Math.max(0.8, 0.15 * neck);
  const vc = stem + b;
  /** Inside the tab grown by m all round (m = 0: the tab itself). */
  const inside = (u: number, v: number, m = 0) =>
    v >= -m && ((Math.abs(u) <= neck / 2 + m && v <= vc) || (u / (a + m)) ** 2 + ((v - vc) / (b + m)) ** 2 <= 1);
  return { neck, head: 2 * a, reach: vc + b, a, b, vc, stem, inside };
}

/** A dovetail as made: from the piece it belongs to into the other (piece indexes in `IslandPuzzle.pieces`). */
export interface IslandTab {
  from: number;
  into: number;
  /** Where its neck meets the border, the way it points (into `into`), its neck and how far it reaches (mm). */
  at: XY;
  dir: XY;
  neck: number;
  reach: number;
}

interface Joined {
  /** Dovetails per piece. */
  joints: Map<number, number>;
  made: number;
  unjoined: number;
  /** Pieces held by fewer than they should be (and that have a neighbour to join). */
  weak: number[];
  /** Pieces with no neighbour at all. */
  loose: number;
  /** Cells of border each piece shares with each neighbour. */
  touching: Map<number, Map<number, number>>;
  /** Every dovetail (piece ids). */
  tabs: { from: number; into: number; at: XY; dir: XY; neck: number; reach: number }[];
}

/**
 * Paint dovetails across the borders between pieces (changes `piece`): one per border, the biggest that fits — from
 * the size for the piece size down to `LEAST_NECK` — and a second on the only border of a piece with one neighbour.
 */
function joinPieces(piece: Int32Array, nx: number, ny: number, cell: number, fullNeck: number, spec: IslandSpec): Joined {
  const N = nx * ny;
  const margin = 1.6 + spec.fit;
  const borders = new Map<string, XY[]>();
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      const a = piece[j * nx + i];
      if (a < 0) continue;
      for (const [di, dj] of [[1, 0], [0, 1]]) {
        if (i + di >= nx || j + dj >= ny) continue;
        const b = piece[(j + dj) * nx + i + di];
        if (b < 0 || b === a) continue;
        const key = a < b ? `${a},${b}` : `${b},${a}`;
        const list = borders.get(key) ?? [];
        list.push([(i + 0.5 + di / 2) * cell, (j + 0.5 + dj / 2) * cell]);
        borders.set(key, list);
      }
    }
  const touching = touchingFrom(borders);
  // Each piece's box of cells, kept up to date as tabs move cells between pieces.
  const boxes = new Map<number, number[]>();
  const pieces = new Set<number>();
  for (let c = 0; c < N; c++) {
    const p = piece[c];
    if (p < 0) continue;
    pieces.add(p);
    const [i, j] = [c % nx, Math.floor(c / nx)];
    const b = boxes.get(p);
    if (!b) boxes.set(p, [i, j, i, j]);
    else [b[0], b[1], b[2], b[3]] = [Math.min(b[0], i), Math.min(b[1], j), Math.max(b[2], i), Math.max(b[3], j)];
  }
  // How many separate outlines each piece's mesh has (worked out before a tab is painted, kept up to date as tabs go in).
  const shellCount = new Map<number, number>();
  const shells = (id: number) => {
    let n = shellCount.get(id);
    if (n === undefined) shellCount.set(id, (n = meshPartCount(piece, nx, ny, cell, spec.fit, id, boxes.get(id)!)));
    return n;
  };
  const rnd = seeded(spec.seed * 31 + 17);
  const at = (x: number, y: number) => {
    const [i, j] = [Math.floor(x / cell), Math.floor(y / cell)];
    return i < 0 || j < 0 || i >= nx || j >= ny ? -1 : piece[j * nx + i];
  };
  // Neck sizes tried, biggest first.
  const necks: number[] = [];
  for (let n = fullNeck; n >= LEAST_NECK - 1e-9; n *= 0.8) necks.push(n);
  if (necks[necks.length - 1] > LEAST_NECK + 1e-9) necks.push(LEAST_NECK);

  /** One dovetail across the border a–b at a spot at least `apart` mm from every point in `away`; where it went, or null. */
  const tabs: Joined["tabs"] = [];
  const tryJoin = (a: number, b: number, pts: XY[], away: XY[], apart: number): XY | null => {
    const mx = pts.reduce((s, p) => s + p[0], 0) / pts.length;
    const my = pts.reduce((s, p) => s + p[1], 0) / pts.length;
    // Spots along the border, nearest its middle first (or, for a second tab, furthest from the first).
    const far = (p: XY) => Math.min(...away.map((q) => Math.hypot(p[0] - q[0], p[1] - q[1])));
    const spots = away.length
      ? pts.filter((p) => far(p) >= apart).sort((p, q) => far(q) - far(p))
      : [...pts].sort((p, q) => (p[0] - mx) ** 2 + (p[1] - my) ** 2 - ((q[0] - mx) ** 2 + (q[1] - my) ** 2));
    for (const neck of necks) {
      const shape = tabShape(neck);
      const { head, reach } = shape;
      if (pts.length * cell < 1.6 * head) continue;
      for (let s = 0; s < spots.length && s < 120; s += 2) {
        const o = spots[s];
        // The border's direction there: the spread of nearby border points.
        const near = pts.filter((p) => (p[0] - o[0]) ** 2 + (p[1] - o[1]) ** 2 < head * head);
        let [sxx, sxy, syy] = [0, 0, 0];
        for (const p of near) {
          const [dx, dy] = [p[0] - o[0], p[1] - o[1]];
          sxx += dx * dx;
          sxy += dx * dy;
          syy += dy * dy;
        }
        const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
        const t: XY = [Math.cos(ang), Math.sin(ang)];
        const owners = rnd() < 0.5 ? [a, b] : [b, a];
        for (const [from, into] of [owners, [owners[1], owners[0]]]) {
          // Normal pointing into `into`.
          let nrm: XY = [-t[1], t[0]];
          if (at(o[0] + nrm[0] * reach * 0.5, o[1] + nrm[1] * reach * 0.5) !== into) nrm = [-nrm[0], -nrm[1]];
          if (at(o[0] + nrm[0] * reach * 0.5, o[1] + nrm[1] * reach * 0.5) !== into) continue;
          const local = (u: number, v: number): XY => [o[0] + t[0] * u + nrm[0] * v, o[1] + t[1] * u + nrm[1] * v];
          // Every cell the tab covers, and a margin round it, must be the other piece's; its neck's base meets ours.
          const inTab = (u: number, v: number) => shape.inside(u, v);
          const ok = (() => {
            const R = head / 2 + margin;
            for (let v = -margin; v <= reach + margin; v += cell / 2)
              for (let u = -R; u <= R; u += cell / 2) {
                if (!shape.inside(u, v, margin)) continue;
                const [x, y] = local(u, v);
                const p = at(x, y);
                if (v > margin * 0.6 && p !== into) return false;
                if (v <= margin * 0.6 && p !== into && p !== from) return false;
              }
            return true;
          })();
          if (!ok) continue;
          const shellsBefore = [shells(from), shells(into)];
          // Paint it, then make sure the piece it went into is still one piece.
          const changed: number[] = [];
          const R = Math.ceil((head + reach) / cell) + 2;
          const [ci, cj] = [Math.floor(o[0] / cell), Math.floor(o[1] / cell)];
          // (painted below; `locks` then checks it really catches)
          for (let j = Math.max(0, cj - R); j <= Math.min(ny - 1, cj + R); j++)
            for (let i = Math.max(0, ci - R); i <= Math.min(nx - 1, ci + R); i++) {
              const c = j * nx + i;
              if (piece[c] !== into) continue;
              const [x, y] = [(i + 0.5) * cell - o[0], (j + 0.5) * cell - o[1]];
              const [u, v] = [x * t[0] + y * t[1], x * nrm[0] + y * nrm[1]];
              if (inTab(u, v)) {
                piece[c] = from;
                changed.push(c);
              }
            }
          // Pulled straight back by a little more than the gap, wiggled either way by the gap, the knob must hit the other
          // piece's cells: else it would slide out.
          const locks = () => {
            const pull = 2 * spec.fit + 2 * cell + 0.3;
            const wiggle = 2 * spec.fit + cell;
            return [-wiggle, 0, wiggle].every((e) =>
              changed.some((c) => {
                const [x, y] = [((c % nx) + 0.5) * cell - nrm[0] * pull + t[0] * e, (Math.floor(c / nx) + 0.5) * cell - nrm[1] * pull + t[1] * e];
                return at(x, y) === into;
              }),
            );
          };
          // Neither piece's mesh may come apart: a knob joined to its piece only through a strip too thin to print would
          // fall out (leaving a keyhole), and a socket can cut a thin piece in two.
          const tabBox = (b: number[]) => {
            const out = [...b];
            for (const c of changed) {
              const [i, j] = [c % nx, Math.floor(c / nx)];
              [out[0], out[1], out[2], out[3]] = [Math.min(out[0], i), Math.min(out[1], j), Math.max(out[2], i), Math.max(out[3], j)];
            }
            return out;
          };
          const apart = () => {
            const now = [meshPartCount(piece, nx, ny, cell, spec.fit, from, tabBox(boxes.get(from)!)), meshPartCount(piece, nx, ny, cell, spec.fit, into, boxes.get(into)!)];
            if (now[0] > shellsBefore[0] || now[1] > shellsBefore[1]) return true;
            shellCount.set(from, now[0]);
            shellCount.set(into, now[1]);
            return false;
          };
          if (!changed.length || !wholePiece(piece, nx, ny, into, boxes.get(into)!) || !locks() || apart()) {
            for (const c of changed) piece[c] = into;
            continue;
          }
          const fb = boxes.get(from)!;
          for (const c of changed) {
            const [i, j] = [c % nx, Math.floor(c / nx)];
            [fb[0], fb[1], fb[2], fb[3]] = [Math.min(fb[0], i), Math.min(fb[1], j), Math.max(fb[2], i), Math.max(fb[3], j)];
          }
          tabs.push({ from, into, at: o, dir: nrm, neck, reach });
          return o;
        }
      }
    }
    return null;
  };

  const joints = new Map<number, number>();
  const add = (p: number) => joints.set(p, (joints.get(p) ?? 0) + 1);
  const placed = new Map<string, XY[]>();
  let made = 0;
  let unjoined = 0;
  for (const [key, pts] of borders) {
    const [a, b] = key.split(",").map(Number);
    const o = tryJoin(a, b, pts, [], 0);
    if (o) {
      made++;
      add(a);
      add(b);
      placed.set(key, [o]);
    } else unjoined++;
  }
  // A piece with one neighbour gets a second tab on that border, as far from the first as it'll go.
  for (const p of pieces) {
    const m = touching.get(p);
    if (!m || m.size !== 1) continue;
    const q = [...m.keys()][0];
    const key = p < q ? `${p},${q}` : `${q},${p}`;
    const first = placed.get(key);
    if (!first || first.length > 1) continue;
    const o = tryJoin(p, q, borders.get(key)!, first, 2.2 * tabShape(LEAST_NECK).head);
    if (o) {
      made++;
      add(p);
      add(q);
      first.push(o);
    }
  }
  const weak: number[] = [];
  let loose = 0;
  for (const p of pieces) {
    const n = touching.get(p)?.size ?? 0;
    if (!n) loose++;
    else if ((joints.get(p) ?? 0) < MIN_JOINTS) weak.push(p);
  }
  return { joints, made, unjoined, weak, loose, touching, tabs };
}
