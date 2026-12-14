/**
 * Auto dimension: adds the dimensions a drawing usually needs, like Onshape's
 * auto-dimension —
 *  - each direction (left–right, front–back, up–down) is dimensioned once, in
 *    the first standard view that shows it, from one corner (baseline
 *    dimensioning): every step in the outline plus the overall size;
 *  - holes and round bosses: one diameter for each size, and their centres
 *    located from the same corner (in the view where they show as circles);
 *  - fillets (rounded corners): one radius for each size.
 * Points are the views' own corner and centre points, so the dimensions
 * follow the part when it changes. What's already dimensioned isn't repeated.
 * An assembly's views (`overall`) get only the overall sizes, one per direction:
 * every part's steps and holes from one corner are a jungle on an assembly drawing.
 */
import type { ViewHole, ViewProjection } from "../kernel/protocol";
import { holeAt, holeOfCircle, matchingHoles } from "./holeCallouts";
import type { Dimension, Drawing, ViewKind } from "../model/types";
import { viewKey } from "./sections";
import { keyIn, onSheet, partProjections, splitKey, viewParts } from "./viewParts";
import { dimPoint } from "./dimensions";
import type { Projections } from "./sheet";

type P2 = [number, number];
type Axis = "x" | "y" | "z";
type Dir = "h" | "v";

/** Which world direction (and which way round) each standard view shows across and up the paper. */
const VIEW_AXES: Partial<Record<ViewKind, Record<Dir, { axis: Axis; sign: 1 | -1 }>>> = {
  front: { h: { axis: "x", sign: 1 }, v: { axis: "z", sign: 1 } },
  top: { h: { axis: "x", sign: 1 }, v: { axis: "y", sign: 1 } },
  right: { h: { axis: "y", sign: 1 }, v: { axis: "z", sign: 1 } },
  left: { h: { axis: "y", sign: -1 }, v: { axis: "z", sign: 1 } },
  back: { h: { axis: "x", sign: -1 }, v: { axis: "z", sign: 1 } },
  bottom: { h: { axis: "x", sign: 1 }, v: { axis: "y", sign: -1 } },
};
/** Where each view's rows of dimensions go, clear of the views around it. */
const SIDES: Partial<Record<ViewKind, { h: "above" | "below"; v: "left" | "right" }>> = {
  front: { h: "above", v: "right" },
  top: { h: "below", v: "right" },
  bottom: { h: "above", v: "right" },
  right: { h: "below", v: "left" },
  left: { h: "below", v: "right" },
  back: { h: "below", v: "right" },
};
/** The same for third-angle layouts, where the top view sits above the front view and the right view to its right. */
const SIDES_THIRD: Partial<Record<ViewKind, { h: "above" | "below"; v: "left" | "right" }>> = {
  front: { h: "below", v: "left" },
  top: { h: "above", v: "right" },
  bottom: { h: "below", v: "right" },
  right: { h: "below", v: "right" },
  left: { h: "below", v: "left" },
  back: { h: "below", v: "right" },
};
/** The layout's grid (as in sheet.ts): the row through the front view, left to right, and its column, top to bottom. */
const GRID = {
  first: { row: ["right", "front", "left", "back"], col: ["bottom", "front", "top"] },
  third: { row: ["left", "front", "right", "back"], col: ["top", "front", "bottom"] },
};
const ORDER: ViewKind[] = ["front", "top", "right", "left", "back", "bottom"];

/** Gap between the view and the first dimension line, and between rows (paper mm). */
export const FIRST_ROW = 10;
export const ROW_STEP = 7;
/** Most dimensions from one corner in one direction (beyond this it gets cluttered). */
const MAX_PER_ROW = 10;

const EPS = 1e-4;
const key = (v: number) => Math.round(v / EPS) * EPS;
const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;

/** Corner and end points of the outline: snap points that aren't just where a rounded corner starts or ends. */
export function outlinePoints(p: ViewProjection): P2[] {
  const out: P2[] = [];
  const onCircle = (x: number, y: number) => p.circles.some((c) => Math.abs(Math.hypot(x - c.cx, y - c.cy) - c.r) < 1e-4);
  // Only ends of visible lines: hidden (dashed) edges are dimensioned in the view where they show.
  // Ends of straight edges are corners worth dimensioning; ends of curves (a thread's or coil's
  // turns, a spline) only where they reach the edge of the view, for its overall size.
  const [bx0, by0, bx1, by1] = p.bounds ?? [0, 0, 0, 0];
  const onEdge = (x: number, y: number) => Math.min(Math.abs(x - bx0), Math.abs(x - bx1), Math.abs(y - by0), Math.abs(y - by1)) < 1e-4;
  const ends: P2[] = [];
  const lines = sharpLines(p);
  for (const line of lines) {
    if (line.length < 4) continue;
    const straight = line.length === 4;
    for (const q of [[line[0], line[1]], [line[line.length - 2], line[line.length - 1]]] as P2[]) if (straight || onEdge(q[0], q[1])) ends.push(q);
  }
  const seen = (x: number, y: number) => ends.some((q) => Math.abs(q[0] - x) < 1e-4 && Math.abs(q[1] - y) < 1e-4) && !inThread(p, x, y) && !runsOn(lines, x, y);
  for (let i = 0; i + 1 < p.points.length; i += 2) {
    const [x, y] = [p.points[i], p.points[i + 1]];
    if (onCircle(x, y) || !seen(x, y)) continue;
    if (!out.some((q) => Math.abs(q[0] - x) < 1e-6 && Math.abs(q[1] - y) < 1e-6)) out.push([x, y]);
  }
  return out;
}

/** The view's visible lines less its tangent edges (where a round meets a flat face: no corner to measure to). */
function sharpLines(p: ViewProjection): number[][] {
  if (!p.tangent?.length) return p.visible;
  const sameLine = (a: number[], b: number[]) => a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  return p.visible.filter((l) => !p.tangent!.some((t) => sameLine(l, t)));
}

/**
 * Is (x, y) only where one edge carries straight on into another — exactly two lines end there, heading opposite
 * ways? A rounded corner seen from the side meets the flat side's edge like that: no corner, so not dimensioned.
 */
function runsOn(lines: number[][], x: number, y: number): boolean {
  // Each way out of the point, and whether it leaves along a curve (drawn as short chords, so its first chord is a
  // few degrees off the curve's own direction: a rounded edge seen end-on arriving smoothly at a flat side).
  const ways: { d: P2; curved: boolean }[] = [];
  for (const l of lines) {
    const n = l.length;
    if (n < 4) continue;
    for (const [i, j] of [[0, 2], [n - 2, n - 4]]) {
      if (Math.abs(l[i] - x) > 1e-4 || Math.abs(l[i + 1] - y) > 1e-4) continue;
      const d = Math.hypot(l[j] - l[i], l[j + 1] - l[i + 1]);
      if (d < 1e-9) return false;
      const way: P2 = [(l[j] - l[i]) / d, (l[j + 1] - l[i + 1]) / d];
      const curved = n > 4;
      // The same edge seen twice (a round's front and back edges drawn on top of each other) is one way.
      const twin = ways.find((w) => w.curved === curved && w.d[0] * way[0] + w.d[1] * way[1] > (curved ? SMOOTH : 1 - 1e-6));
      if (!twin) ways.push({ d: way, curved });
    }
  }
  if (ways.length !== 2) return false;
  const dot = ways[0].d[0] * ways[1].d[0] + ways[0].d[1] * ways[1].d[1];
  return dot < (ways[0].curved || ways[1].curved ? -SMOOTH : -1 + 1e-6);
}

/** Cosine of the most a curve's first chord may turn from the edge it carries on (12°) and still count as running on smoothly. */
const SMOOTH = Math.cos((12 * Math.PI) / 180);

/**
 * outlinePoints, plus where the outline reaches its edges across `i` (0 = left–right, 1 = up–down) when no corner
 * does: a rounded plate's top view has no corners at all (every straight edge ends where a rounded corner starts), so
 * its overall size went undimensioned. The ends of straight edges lying along the view's edge stand in for them.
 */
export function extentPoints(p: ViewProjection, i: 0 | 1): P2[] {
  const out = outlinePoints(p);
  if (!p.bounds) return out;
  const lines = sharpLines(p).filter((l) => l.length === 4);
  for (const edge of [p.bounds[i], p.bounds[i + 2]]) {
    // (Also beside a corner there: the end nearest the side a row goes on keeps its extension line short.)
    // Ends of straight edges running along that edge of the view.
    const along = lines.filter((l) => Math.abs(l[i] - edge) < 1e-4 && Math.abs(l[i + 2] - edge) < 1e-4);
    for (const l of along) {
      for (const q of [[l[0], l[1]], [l[2], l[3]]] as P2[]) if (!out.some((r) => Math.abs(r[0] - q[0]) < 1e-6 && Math.abs(r[1] - q[1]) < 1e-6)) out.push(q);
    }
  }
  return out;
}

/**
 * Is a point part of a modelled thread (its crests and roots), along the
 * length the view's thread marks cover? Those are drawn, but not dimensioned
 * one by one: the thread's size and length say it all.
 */
function inThread(p: ViewProjection, x: number, y: number): boolean {
  for (const m of p.threadMarks ?? []) {
    const l = m.line;
    if (l.length < 4) continue;
    const [ax, ay, bx, by] = [l[0], l[1], l[l.length - 2], l[l.length - 1]];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    const ux = (bx - ax) / len;
    const uy = (by - ay) / len;
    // Along the mark (strictly inside its length), and within a thread's depth of it either side.
    const along = (x - ax) * ux + (y - ay) * uy;
    const across = Math.abs((x - ax) * -uy + (y - ay) * ux);
    if (along > 1e-3 && along < len - 1e-3 && across < Math.max(1, len * 0.02) + 0.35 * markSpread(p)) return true;
  }
  return false;
}

/** The distance between a view's two outermost parallel thread marks (about a thread's minor diameter), or 0. */
function markSpread(p: ViewProjection): number {
  const mids = (p.threadMarks ?? []).filter((m) => m.line.length >= 4).map((m) => [(m.line[0] + m.line[m.line.length - 2]) / 2, (m.line[1] + m.line[m.line.length - 1]) / 2]);
  let best = 0;
  for (const a of mids) for (const b of mids) best = Math.max(best, Math.hypot(a[0] - b[0], a[1] - b[1]));
  return best;
}

interface Row {
  view: string;
  dir: Dir;
  /** Coordinates (in the view, along `dir`) to dimension from the corner. */
  values: number[];
}

/**
 * The dimensions to add to a drawing. `views` are the drawing's view keys,
 * `scale` the sheet scale (paper mm per model mm) — or each view's, for views drawn at their own — `newId` makes ids.
 */
export function autoDimensions(projections: Projections, views: string[], existing: Dimension[], scale: number | ((view: string) => number), newId: () => string, third = false, overall = false): Dimension[] {
  const out: Dimension[] = [];
  const standard = ORDER.filter((k) => views.includes(k) && projections[k]?.bounds);
  if (!standard.length) return out;

  // Each world direction goes in the first view that shows it.
  const owner = new Map<Axis, { view: ViewKind; dir: Dir }>();
  for (const k of standard) {
    for (const dir of ["h", "v"] as Dir[]) {
      const a = VIEW_AXES[k]![dir].axis;
      if (!owner.has(a)) owner.set(a, { view: k, dir });
    }
  }
  // When a view has views on both sides a row would go (e.g. the front with all six views shown),
  // give that direction to another view that shows it and has a free side.
  for (const [a, o] of owner) {
    if (!boxedIn(o.view, o.dir, third, views)) continue;
    for (const k of standard) {
      const dir = (["h", "v"] as Dir[]).find((d) => VIEW_AXES[k]![d].axis === a);
      if (k !== o.view && dir && !boxedIn(k, dir, third, views)) {
        owner.set(a, { view: k, dir });
        break;
      }
    }
  }

  // World coordinates already covered, per direction (so circle centres aren't repeated in another view).
  const covered = new Map<Axis, Set<number>>([
    ["x", new Set()],
    ["y", new Set()],
    ["z", new Set()],
  ]);
  const world = (k: ViewKind, dir: Dir, v: number) => key(v * VIEW_AXES[k]![dir].sign);
  const rows: Row[] = [];
  for (const [axis, { view, dir }] of owner) {
    const p = projections[view]!;
    const i = dir === "h" ? 0 : 1;
    const pts = extentPoints(p, i);
    const centres = overall ? [] : p.circles.filter((c) => c.full && !c.hidden).map((c): P2 => [c.cx, c.cy]);
    const all = [...new Set([...pts, ...centres].map((q) => key(q[i])))].sort((a, b) => a - b);
    // An assembly: only the overall size (its two ends).
    const values = overall && all.length > 2 ? [all[0], all[all.length - 1]] : all;
    rows.push({ view, dir, values });
    for (const v of values) covered.get(axis)!.add(world(view, dir, v));
  }
  // Circle centres in other views, along directions dimensioned elsewhere but not at this position.
  for (const k of overall ? [] : standard) {
    const p = projections[k]!;
    const centres = p.circles.filter((c) => c.full && !c.hidden);
    if (!centres.length) continue;
    for (const dir of ["h", "v"] as Dir[]) {
      const axis = VIEW_AXES[k]![dir].axis;
      const o = owner.get(axis)!;
      if (o.view === k && o.dir === dir) continue;
      const missing = centres.map((c) => key(dir === "h" ? c.cx : c.cy)).filter((v) => !covered.get(axis)!.has(world(k, dir, v)));
      if (!missing.length) continue;
      rows.push({ view: k, dir, values: [...new Set(missing)].sort((a, b) => a - b) });
      for (const v of missing) covered.get(axis)!.add(world(k, dir, v));
    }
  }

  for (const row of rows) out.push(...baseline(projections[row.view]!, row, existing, typeof scale === "function" ? scale(row.view) : scale, newId, third, views));
  if (!overall) out.push(...circleSizes(projections, standard, existing, newId, third, views));
  return out;
}

/**
 * Auto dimension for a whole sheet: the sheet's own part's views as
 * autoDimensions does, then each view of another part with the views projected
 * from it, each dimensioned on its own (see viewParts.ts).
 */
export function autoDimensionSheet(projections: Projections, d: Pick<Drawing, "views" | "source">, existing: Dimension[], scale: number | ((view: string) => number), newId: () => string, third = false): Dimension[] {
  const keys = d.views.map(viewKey);
  const out = autoDimensions(projections, keys, existing, scale, newId, third, d.source?.kind === "assembly");
  for (const { id: group, source } of viewParts(d)) {
    const mine = keys.filter((k) => splitKey(k).group === group).map((k) => splitKey(k).kind);
    const before = existing.filter((x) => splitKey(x.view).group === group).map((x) => ({ ...x, view: splitKey(x.view).kind }));
    const at = typeof scale === "function" ? (v: string) => scale(keyIn(v, group)) : scale;
    out.push(...onSheet(autoDimensions(partProjections(projections, group), mine, before, at, newId, third, source.kind === "assembly"), group));
  }
  return out;
}

export type Side = "above" | "below" | "left" | "right";

/** Which side of a view a row of across ("h") or up-and-down ("v") dimensions goes. */
/** Is there a view next to `view` on side `side` (in the layout's grid)? */
function hasNeighbour(view: string, side: Side, third: boolean, shown: readonly string[]): boolean {
  const g = GRID[third ? "third" : "first"];
  const line = side === "left" || side === "right" ? g.row : g.col;
  const i = line.indexOf(view);
  if (i < 0) return false;
  const before = side === "left" || side === "above";
  const others = before ? line.slice(0, i) : line.slice(i + 1);
  return others.some((k) => shown.includes(k));
}

/** Is a view boxed in for a row of `dir` dimensions: views beside it on both sides that row could go? */
function boxedIn(view: string, dir: Dir, third: boolean, shown: readonly string[]): boolean {
  return dir === "h" ? hasNeighbour(view, "above", third, shown) && hasNeighbour(view, "below", third, shown) : hasNeighbour(view, "left", third, shown) && hasNeighbour(view, "right", third, shown);
}

export function rowSide(view: string, dir: "h" | "v", third = false, shown?: readonly string[]): Side {
  // A view of another part: placed among that part's own views (see viewParts.ts).
  const { kind, group } = splitKey(view);
  if (group) return rowSide(kind, dir, third, shown?.filter((k) => splitKey(k).group === group).map((k) => splitKey(k).kind));
  const side = (third ? SIDES_THIRD : SIDES)[view as ViewKind] ?? { h: "below", v: "right" };
  const want = dir === "h" ? side.h : side.v;
  // When the usual side has a view next to it and the other side is free, use that.
  if (!shown) return want;
  const other: Side = want === "above" ? "below" : want === "below" ? "above" : want === "left" ? "right" : "left";
  return hasNeighbour(view, want, third, shown) && !hasNeighbour(view, other, third, shown) ? other : want;
}

/**
 * The offset that puts a dimension between view points a and b on row `row`
 * (0 = nearest) on one side of the view. Lengths are drawn `offset` beyond the
 * furthest point (positive) or before the nearest (negative); vertical
 * dimensions measure "across" leftwards, so for them positive is to the left.
 */
export function rowOffset(p: ViewProjection, side: Side, a: P2, b: P2, scale: number, row: number): number {
  const [x0, y0, x1, y1] = p.bounds ?? [0, 0, 0, 0];
  const gap = FIRST_ROW + row * ROW_STEP;
  if (side === "below") return -((Math.min(a[1], b[1]) - y0) * scale + gap);
  if (side === "above") return (y1 - Math.max(a[1], b[1])) * scale + gap;
  if (side === "left") return (Math.min(a[0], b[0]) - x0) * scale + gap;
  return -((x1 - Math.max(a[0], b[0])) * scale + gap);
}

/**
 * Which style suits a row of positions (distances from the corner, nearest first):
 *  - evenly spaced features (like a row of holes): a chain of the equal gaps, plus the overall size;
 *  - five or more positions: ordinate (one tidy row of numbers);
 *  - otherwise baseline (each from the corner; a single size is just an ordinary dimension).
 */
export function rowStyle(distances: number[]): "baseline" | "chain" | "ordinate" {
  const inner = distances.slice(0, -1);
  if (inner.length >= 3) {
    const gaps = inner.slice(1).map((d, k) => d - inner[k]);
    if (gaps.every((g) => Math.abs(g - gaps[0]) < 1e-3)) return "chain";
  }
  return distances.length >= 5 ? "ordinate" : "baseline";
}

/**
 * Do a chain's numbers fit in their links on paper? Each link (its gap × the scale) must be wider than its number
 * (about 0.55 × the text height a character, as dimensions.ts guesses before measuring) with a little room either side.
 */
export function chainFits(distances: number[], scale: number): boolean {
  const gap = distances.length > 1 ? distances[1] - distances[0] : distances[0] ?? 0;
  const label = String(Math.round(gap * 100) / 100).length * 0.55 * 3.5 + 2;
  return gap * scale >= label;
}

/** One direction's dimensions on a view, measured from its corner, in the style that reads best. */
function baseline(p: ViewProjection, row: Row, existing: Dimension[], scale: number, newId: () => string, third: boolean, shown: string[]): Dimension[] {
  const i = row.dir === "h" ? 0 : 1;
  const j = 1 - i;
  const centres = p.circles.filter((c) => c.full && !c.hidden).map((c): P2 => [c.cx, c.cy]);
  const outline = extentPoints(p, i as 0 | 1);
  const pts = [...outline, ...centres];
  if (!pts.length) return [];
  // The corner: furthest left (then lowest) for widths; lowest (then furthest left) for heights.
  const datum = [...outline].sort((a, b) => a[i] - b[i] || a[j] - b[j])[0] ?? pts[0];
  const type = row.dir === "h" ? "horizontal" : "vertical";
  // Dimensions already measuring this direction on this view (any style).
  const mine = existing.filter((d) => d.view === row.view && (d.type === type || (d.type === "ordinate" && (d.axis ?? "h") === row.dir)));
  const taken = (v: number) => mine.some((d) => d.b && (same(d.b.at[i], v) || same(d.a.at[i], v)));
  const fresh = row.values.filter((v) => Math.abs(v - datum[i]) > 1e-3 && !taken(v));
  // Keep the overall size if there are too many.
  const chosen = fresh.length > MAX_PER_ROW ? [...fresh.slice(0, MAX_PER_ROW - 1), fresh[fresh.length - 1]] : fresh;
  chosen.sort((a, b) => Math.abs(a - datum[i]) - Math.abs(b - datum[i]));
  if (!chosen.length) return [];
  // Which side the row goes on: away from the views next to this one (first-angle layout puts
  // the top view below the front view and the right view to its left; third-angle the other way).
  const where = rowSide(row.view, row.dir, third, shown);
  // The point at each position nearest that side, so extension lines are short.
  const pointAt = (v: number) =>
    pts.filter((q) => same(q[i], v)).sort((a, b) => (where === "below" ? a[1] - b[1] : where === "above" ? b[1] - a[1] : where === "left" ? a[0] - b[0] : b[0] - a[0]))[0];
  const targets = chosen.map(pointAt).filter((q): q is P2 => !!q);
  // Something already measured here: just add the rest from the corner, so styles don't get mixed up.
  const distances = targets.map((q) => Math.abs(q[i] - datum[i]));
  const rowKind = mine.length ? "baseline" : rowStyle(distances);
  // A chain whose links are too short for their numbers to sit side by side reads better as ordinates (spread apart).
  const style = rowKind === "chain" && !chainFits(distances, scale) ? "ordinate" : rowKind;
  const firstRow = mine.filter((d) => d.type !== "ordinate").length;
  const dim = (a: P2, b: P2, rowNo: number, kind: "length" | "ordinate" = "length"): Dimension => ({
    id: newId(),
    view: row.view,
    type: kind === "ordinate" ? "ordinate" : type,
    a: dimPoint(a, p),
    b: dimPoint(b, p),
    offset: rowOffset(p, where, a, b, scale, rowNo),
    ...(kind === "ordinate" ? { axis: row.dir } : {}),
  });
  if (style === "ordinate") {
    // Numbers closer than they can be read side by side are spread apart, each leader jogging across to its own.
    const all = [datum, ...targets];
    const at = all.map((q) => q[i] * scale);
    const spread = spreadLabels(at, ORDINATE_PITCH);
    return all.map((q, k) => {
      const jog = Math.round((spread[k] - at[k]) * 100) / 100;
      return { ...dim(datum, q, firstRow, "ordinate"), ...(Math.abs(jog) > 0.01 ? { textAlong: jog } : {}) };
    });
  }
  if (style === "chain") {
    const last = targets[targets.length - 1];
    const links = targets.slice(0, -1).map((q, k) => dim(k === 0 ? datum : targets[k - 1], q, firstRow));
    // The last gap follows from the overall size, so it isn't dimensioned twice.
    return [...links, dim(datum, last, firstRow + 1)];
  }
  // Baseline: shortest nearest the view, each from the corner.
  return targets.map((q, n) => dim(datum, q, firstRow + n));
}

/** Paper mm between neighbouring ordinate numbers: 1.3 × their text's height (dimensions.ts's TEXT_SIZE, 3.5 — not imported: the modules import each other). */
export const ORDINATE_PITCH = 4.55;

/**
 * Where to put labels wanted at `at` (paper mm along a row) so that none are closer than `pitch`: crowded ones are
 * spread evenly about where they'd be, groups merged until none overlap. Labels with room stay where they are. Pure.
 */
export function spreadLabels(at: number[], pitch: number): number[] {
  const order = at.map((_, k) => k).sort((a, b) => at[a] - at[b]);
  // Runs of labels, each centred on the mean of where its labels want to be.
  let groups = order.map((k) => ({ members: [k], centre: at[k] }));
  const start = (g: { members: number[]; centre: number }) => g.centre - ((g.members.length - 1) * pitch) / 2;
  for (let merged = true; merged; ) {
    merged = false;
    for (let g = 0; g + 1 < groups.length; g++) {
      const a = groups[g];
      const b = groups[g + 1];
      if (start(b) - (start(a) + (a.members.length - 1) * pitch) < pitch - 1e-9) {
        const members = [...a.members, ...b.members];
        groups = [...groups.slice(0, g), { members, centre: members.reduce((t, k) => t + at[k], 0) / members.length }, ...groups.slice(g + 2)];
        merged = true;
        break;
      }
    }
  }
  const out = [...at];
  for (const g of groups) if (g.members.length > 1) g.members.forEach((k, n) => (out[k] = start(g) + n * pitch));
  return out;
}

/** Is a callout already describing a hole just like this one (same sizes, so its "N×" covers it)? */
function sameHole(p: ViewProjection, d: Dimension, h: ViewHole): boolean {
  const other = holeAt(p, d.a.at);
  return !!other && matchingHoles(p, other) === matchingHoles(p, h) && same(other.d, h.d) && other.through === h.through && same(other.depth, h.depth) && same(other.cbore?.diameter ?? 0, h.cbore?.diameter ?? 0) && same(other.csk?.diameter ?? 0, h.csk?.diameter ?? 0);
}

/** Degrees between two size labels' leaders from one centre for their words not to meet. */
export const LEADER_APART = 35;

/**
 * A leader angle near `wanted` at least LEADER_APART from every angle already used at that centre (`taken`): turned
 * either way by 35°, 70°… (wanted first, then the nearer way round). Pure.
 */
export function clearAngle(wanted: number, taken: readonly number[]): number {
  const apart = (a: number, b: number) => Math.abs((((a - b) % 360) + 540) % 360 - 180);
  for (let step = 0; step <= 5; step++) {
    for (const sign of step ? [1, -1] : [1]) {
      const a = wanted + sign * step * LEADER_APART;
      if (taken.every((t) => apart(a, t) >= LEADER_APART - 1e-9)) return ((Math.round(a) + 540) % 360) - 180;
    }
  }
  return wanted;
}

/** One diameter for each hole / boss size, and one radius for each rounded-corner size. */
/** The leader of a size on a circle in a view's middle: the diagonal away from where the view's rows of sizes go. */
export function centredLeader(view: string, third = false, shown?: readonly string[]): number {
  const across = rowSide(view, "v", third, shown) === "right" ? -1 : 1;
  const up = rowSide(view, "h", third, shown) === "above" ? -1 : 1;
  return Math.round((Math.atan2(up, across) * 180) / Math.PI);
}

function circleSizes(projections: Projections, views: ViewKind[], existing: Dimension[], newId: () => string, third = false, shown: readonly string[] = views): Dimension[] {
  const out: Dimension[] = [];
  const has = (type: "diameter" | "radius", r: number) => [...existing, ...out].some((d) => d.type === type && d.r !== undefined && same(d.r, r));
  for (const k of views) {
    const p = projections[k]!;
    const [x0, y0, x1, y1] = p.bounds!;
    const mid: P2 = [(x0 + x1) / 2, (y0 + y1) / 2];
    for (const c of p.circles) {
      if (c.hidden) continue;
      const type = c.full ? "diameter" : "radius";
      // A drilled hole gets a callout (size, depth, counterbore… and how many) — its counterbore or countersink circle needs nothing more.
      const hole = c.full ? holeOfCircle(p, [c.cx, c.cy], c.r) : null;
      if (hole && !same(hole.d / 2, c.r)) continue;
      if (hole && [...existing, ...out].some((d) => d.callout && d.view === k && d.r !== undefined && same(d.r, c.r) && sameHole(p, d, hole))) continue;
      if (!hole && has(type, c.r)) continue;
      // Leader pointing away from the middle of the view, so it ends up outside the part.
      const away = Math.atan2(c.cy - mid[1], c.cx - mid[0]);
      // (A circle in the middle — a washer, a nut — leans away from the sides its view's rows of sizes go.)
      const wanted = Math.hypot(c.cx - mid[0], c.cy - mid[1]) < 1e-6 ? centredLeader(k, third, shown) : Math.round((away * 180) / Math.PI);
      // Two sizes at one centre (a counterbore's rings, a hole and the round on its rim) mustn't print on top of each other.
      const near = [...existing, ...out].filter((d) => d.view === k && (d.type === "radius" || d.type === "diameter") && Math.hypot(d.a.at[0] - c.cx, d.a.at[1] - c.cy) < 1e-3).map((d) => d.angle ?? 45);
      const angle = clearAngle(wanted, near);
      out.push({ id: newId(), view: k, type, a: dimPoint([c.cx, c.cy], p), r: c.r, offset: type === "diameter" ? 8 : 6, angle, ...(hole ? { callout: true } : {}) });
    }
  }
  return out;
}
