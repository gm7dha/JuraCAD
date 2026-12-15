/**
 * Sketching on a drawing sheet (Onshape's drawing Sketch): lines,
 * rectangles, circles, 3-point arcs and polylines in sheet millimetres
 * (y up), kept as notes (`DrawingNote.sketch`, points measured from the
 * note's `at`, so moving the note moves the shape), snapping to the views'
 * corners and middles and to each other, and "Hatch region": the closed area
 * round a click, made of sheet lines and the views' outlines, filled with
 * section hatching. Pure.
 */
import type { DrawingNote, SheetSketch } from "../model/types";
import type { Prim } from "./sheet";

export type P2 = [number, number];

/** Line weights offered (paper mm), and the one new shapes start with. */
export const SKETCH_WEIGHTS = [0.18, 0.25, 0.35, 0.5, 0.7] as const;
export const USUAL_WEIGHT = 0.35;
/** Hatching's usual spacing (mm) and angle (degrees). */
export const USUAL_HATCH_SPACING = 2.5;
export const USUAL_HATCH_ANGLE = 45;
/** Points a polyline or hatch outline may have. */
export const MOST_SKETCH_POINTS = 2000;
/** Lining up with the last point: within this many degrees of level or upright, the line is made exactly so. */
export const ORTHO_DEGREES = 4;

const SEGMENTS = 72;

// ---------------------------------------------------------------------------
// Shapes

/** The circle through three points (null when they lie in a line). */
export function circleThrough(a: P2, b: P2, c: P2): { c: P2; r: number } | null {
  const d = 2 * (a[0] * (b[1] - c[1]) + b[0] * (c[1] - a[1]) + c[0] * (a[1] - b[1]));
  const size = Math.max(Math.hypot(b[0] - a[0], b[1] - a[1]), Math.hypot(c[0] - a[0], c[1] - a[1]), 1e-9);
  if (Math.abs(d) < 1e-9 * size * size) return null;
  const a2 = a[0] * a[0] + a[1] * a[1];
  const b2 = b[0] * b[0] + b[1] * b[1];
  const c2 = c[0] * c[0] + c[1] * c[1];
  const x = (a2 * (b[1] - c[1]) + b2 * (c[1] - a[1]) + c2 * (a[1] - b[1])) / d;
  const y = (a2 * (c[0] - b[0]) + b2 * (a[0] - c[0]) + c2 * (b[0] - a[0])) / d;
  return { c: [x, y], r: Math.hypot(a[0] - x, a[1] - y) };
}

/** A 3-point arc (start, a point on it, end) as points along it; a straight line when they lie in a line. */
export function arcPoints(start: P2, through: P2, end: P2, segments = SEGMENTS): P2[] {
  const circ = circleThrough(start, through, end);
  if (!circ) return [start, end];
  const ang = (p: P2) => Math.atan2(p[1] - circ.c[1], p[0] - circ.c[0]);
  const a0 = ang(start);
  const turn = (p: P2) => {
    let t = ang(p) - a0;
    while (t < 0) t += 2 * Math.PI;
    return t;
  };
  // Anticlockwise from the start, unless the middle point says the other way round.
  let sweep = turn(end);
  if (turn(through) > sweep) sweep -= 2 * Math.PI;
  const n = Math.max(4, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * segments));
  const out: P2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = a0 + (sweep * i) / n;
    out.push([circ.c[0] + circ.r * Math.cos(t), circ.c[1] + circ.r * Math.sin(t)]);
  }
  out[0] = start;
  out[n] = end;
  return out;
}

/** The shape's lines on the sheet (sheet mm): each a run of points, closed or not. Hatching's outline isn't drawn (see hatchFill). */
export function sketchRuns(s: SheetSketch, at: P2): { pts: P2[]; closed: boolean }[] {
  const off = (p: P2): P2 => [at[0] + p[0], at[1] + p[1]];
  const pts = s.pts.map(off);
  switch (s.kind) {
    case "line":
      return pts.length >= 2 ? [{ pts: [pts[0], pts[1]], closed: false }] : [];
    case "rect": {
      if (pts.length < 2) return [];
      const [a, b] = pts;
      return [{ pts: [a, [b[0], a[1]], b, [a[0], b[1]]], closed: true }];
    }
    case "circle": {
      const r = s.r ?? 0;
      if (!(r > 0)) return [];
      const ring: P2[] = [];
      for (let i = 0; i < SEGMENTS; i++) ring.push([at[0] + r * Math.cos((2 * Math.PI * i) / SEGMENTS), at[1] + r * Math.sin((2 * Math.PI * i) / SEGMENTS)]);
      return [{ pts: ring, closed: true }];
    }
    case "arc":
      return pts.length >= 3 ? [{ pts: arcPoints(pts[0], pts[1], pts[2]), closed: false }] : [];
    case "polyline":
      return pts.length >= 2 ? [{ pts, closed: !!s.closed && pts.length >= 3 }] : [];
    case "hatch":
      return [];
  }
}

/** A hatched region's hatch lines (sheet mm): parallel lines `spacing` apart at `angle`, inside the outline and outside its holes (even–odd). */
export function hatchFill(loops: P2[][], spacing = USUAL_HATCH_SPACING, angle = USUAL_HATCH_ANGLE): [P2, P2][] {
  if (!(spacing > 0) || !loops.length) return [];
  const a = (angle * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const toU = (p: P2) => p[0] * c + p[1] * s;
  const toV = (p: P2) => -p[0] * s + p[1] * c;
  const edges: [number, number, number, number][] = [];
  let vMin = Infinity;
  let vMax = -Infinity;
  for (const loop of loops)
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i];
      const q = loop[(i + 1) % loop.length];
      const e: [number, number, number, number] = [toU(p), toV(p), toU(q), toV(q)];
      edges.push(e);
      vMin = Math.min(vMin, e[1]);
      vMax = Math.max(vMax, e[1]);
    }
  const first = Math.ceil(vMin / spacing);
  const last = Math.floor(vMax / spacing);
  if (last - first > 5000) return [];
  const out: [P2, P2][] = [];
  const back = (u: number, v: number): P2 => [u * c - v * s, u * s + v * c];
  for (let k = first; k <= last; k++) {
    const v = k * spacing;
    const us: number[] = [];
    for (const [u0, v0, u1, v1] of edges) if ((v0 <= v && v1 > v) || (v1 <= v && v0 > v)) us.push(u0 + ((v - v0) / (v1 - v0)) * (u1 - u0));
    us.sort((p, q) => p - q);
    for (let i = 0; i + 1 < us.length; i += 2) if (us[i + 1] - us[i] > 1e-6) out.push([back(us[i], v), back(us[i + 1], v)]);
  }
  return out;
}

/**
 * A sketch note's shapes on the sheet: its lines (solid ones at its weight —
 * "visible" from 0.5 mm, else "thin" —, dashed ones "hidden"), or a hatched
 * region's hatching (thin); its box and lines for picking.
 */
export function sketchPrims(at: P2, s: SheetSketch): { prims: Prim[]; box: [number, number, number, number]; lines: number[][] } {
  const prims: Prim[] = [];
  const lines: number[][] = [];
  if (s.kind === "hatch") {
    const loops = (s.loops ?? []).map((l) => l.map((p) => [at[0] + p[0], at[1] + p[1]] as P2));
    for (const [a, b] of hatchFill(loops, s.spacing, s.angle)) prims.push({ kind: "path", points: [a[0], a[1], b[0], b[1]], style: "thin", from: "hatch" });
    for (const l of loops) lines.push(l.flat());
  } else {
    const weight = weightOf(s);
    const style = s.dashed ? "hidden" : weight >= 0.5 ? "visible" : "thin";
    for (const run of sketchRuns(s, at)) {
      const points = run.pts.flat();
      prims.push({ kind: "path", points, ...(run.closed ? { closed: true } : {}), style, width: weight, from: "sketch" });
      lines.push(run.closed ? [...points, points[0], points[1]] : points);
    }
  }
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const l of lines)
    for (let i = 0; i + 1 < l.length; i += 2) {
      x0 = Math.min(x0, l[i]);
      x1 = Math.max(x1, l[i]);
      y0 = Math.min(y0, l[i + 1]);
      y1 = Math.max(y1, l[i + 1]);
    }
  if (!Number.isFinite(x0)) [x0, y0, x1, y1] = [at[0], at[1], at[0], at[1]];
  return { prims, box: [x0, y0, x1, y1], lines };
}

/**
 * What a Hatch region click looks for (sheet mm): the views' visible lines,
 * the border and title block, and the sheet's own sketch lines — not
 * dimensions, centre lines, hidden lines or other hatching.
 */
export function hatchSources(prims: readonly Prim[]): { pts: P2[]; closed: boolean }[] {
  const out: { pts: P2[]; closed: boolean }[] = [];
  for (const p of prims) {
    if (p.kind !== "path" || p.fill || p.from === "hatch") continue;
    if (!(p.from === "sketch" || p.style === "visible" || p.style === "border")) continue;
    const pts: P2[] = [];
    for (let i = 0; i + 1 < p.points.length; i += 2) pts.push([p.points[i], p.points[i + 1]]);
    out.push({ pts, closed: !!p.closed });
  }
  return out;
}

/** Where the shape snaps to (sheet mm): its ends, corners, middles and centre. */
export function sketchKeyPoints(s: SheetSketch, at: P2): P2[] {
  const off = (p: P2): P2 => [at[0] + p[0], at[1] + p[1]];
  const mid = (p: P2, q: P2): P2 => [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
  const pts = s.pts.map(off);
  switch (s.kind) {
    case "line":
      return pts.length >= 2 ? [pts[0], pts[1], mid(pts[0], pts[1])] : [];
    case "rect": {
      const runs = sketchRuns(s, at)[0]?.pts ?? [];
      return [...runs, ...runs.map((p, i) => mid(p, runs[(i + 1) % runs.length])), ...(runs.length ? [mid(runs[0], runs[2])] : [])];
    }
    case "circle": {
      const r = s.r ?? 0;
      return [at, [at[0] + r, at[1]], [at[0] - r, at[1]], [at[0], at[1] + r], [at[0], at[1] - r]];
    }
    case "arc": {
      if (pts.length < 3) return [];
      const circ = circleThrough(pts[0], pts[1], pts[2]);
      const run = arcPoints(pts[0], pts[1], pts[2]);
      return [pts[0], pts[2], run[Math.floor(run.length / 2)], ...(circ ? [circ.c] : [])];
    }
    case "polyline": {
      const out: P2[] = [...pts];
      for (let i = 0; i + 1 < pts.length; i++) out.push(mid(pts[i], pts[i + 1]));
      if (s.closed && pts.length >= 3) out.push(mid(pts[pts.length - 1], pts[0]));
      return out;
    }
    case "hatch":
      return [];
  }
}

/** A sketch shape's line width on paper (mm). */
export const weightOf = (s: Pick<SheetSketch, "weight">) => (s.weight !== undefined && s.weight > 0 ? s.weight : USUAL_WEIGHT);

/**
 * A new sketch note from points clicked on the sheet (sheet mm): the note's
 * `at` is the first point (a circle's centre), the shape's points measured
 * from it. Null when there's nothing to draw (a line of no length…).
 */
export function sketchNote(id: string, kind: Exclude<SheetSketch["kind"], "hatch">, clicked: P2[], style: Pick<SheetSketch, "weight" | "dashed"> = {}, closed = false): DrawingNote | null {
  const r1 = (v: number) => Math.round(v * 1000) / 1000;
  const pts = clicked.map((p) => [r1(p[0]), r1(p[1])] as P2);
  if (!pts.length) return null;
  const at = pts[0];
  const rel = pts.map((p) => [r1(p[0] - at[0]), r1(p[1] - at[1])] as P2);
  const far = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.05;
  const look = { ...(style.weight !== undefined && style.weight !== USUAL_WEIGHT ? { weight: style.weight } : {}), ...(style.dashed ? { dashed: true as const } : {}) };
  let sketch: SheetSketch | null = null;
  if (kind === "line" && pts.length >= 2 && far(pts[0], pts[1])) sketch = { kind, pts: rel.slice(0, 2) };
  if (kind === "rect" && pts.length >= 2 && Math.abs(pts[1][0] - pts[0][0]) > 0.05 && Math.abs(pts[1][1] - pts[0][1]) > 0.05) sketch = { kind, pts: rel.slice(0, 2) };
  if (kind === "circle" && pts.length >= 2 && far(pts[0], pts[1])) sketch = { kind, pts: [[0, 0]], r: r1(Math.hypot(pts[1][0] - at[0], pts[1][1] - at[1])) };
  if (kind === "arc" && pts.length >= 3 && far(pts[0], pts[2]) && circleThrough(pts[0], pts[1], pts[2])) sketch = { kind, pts: rel.slice(0, 3) };
  if (kind === "polyline") {
    const kept = rel.filter((p, i) => i === 0 || far(p, rel[i - 1])).slice(0, MOST_SKETCH_POINTS);
    if (kept.length >= 2) sketch = { kind, pts: kept, ...(closed && kept.length >= 3 ? { closed: true } : {}) };
  }
  return sketch ? { id, at, text: "", sketch: { ...sketch, ...look } } : null;
}

/** A hatch note for a region found by hatchRegion (its loops measured from the outline's first corner). */
export function hatchNote(id: string, loops: P2[][], spacing?: number, angle?: number): DrawingNote {
  const r1 = (v: number) => Math.round(v * 1000) / 1000;
  const at: P2 = [r1(loops[0][0][0]), r1(loops[0][0][1])];
  const rel = loops.map((l) => l.map((p) => [r1(p[0] - at[0]), r1(p[1] - at[1])] as P2));
  return {
    id,
    at,
    text: "",
    sketch: { kind: "hatch", pts: [], loops: rel, ...(spacing !== undefined && spacing !== USUAL_HATCH_SPACING ? { spacing } : {}), ...(angle !== undefined && angle !== USUAL_HATCH_ANGLE ? { angle } : {}) },
  };
}

// ---------------------------------------------------------------------------
// Reading from files

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pair = (v: unknown): P2 | null => (Array.isArray(v) && v.length === 2 && num(v[0]) && num(v[1]) && Math.abs(v[0]) < 1e5 && Math.abs(v[1]) < 1e5 ? [v[0], v[1]] : null);
const points = (v: unknown, most = MOST_SKETCH_POINTS): P2[] | null => {
  if (!Array.isArray(v)) return null;
  const out: P2[] = [];
  for (const p of v.slice(0, most)) {
    const q = pair(p);
    if (!q) return null;
    out.push(q);
  }
  return out;
};

/** A saved sketch shape (null if it isn't one). */
export function parseSketch(raw: unknown): SheetSketch | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind;
  if (kind !== "line" && kind !== "rect" && kind !== "circle" && kind !== "arc" && kind !== "polyline" && kind !== "hatch") return null;
  const pts = points(r.pts) ?? [];
  const need = kind === "line" || kind === "rect" ? 2 : kind === "arc" ? 3 : kind === "polyline" ? 2 : kind === "circle" ? 1 : 0;
  if (pts.length < need) return null;
  const look = {
    ...(num(r.weight) && r.weight > 0 && r.weight <= 5 ? { weight: r.weight } : {}),
    ...(r.dashed === true ? { dashed: true as const } : {}),
  };
  if (kind === "circle") return num(r.r) && r.r > 0 && r.r < 1e5 ? { kind, pts: [[0, 0]], r: r.r, ...look } : null;
  if (kind === "hatch") {
    const loops = (Array.isArray(r.loops) ? r.loops : []).slice(0, 200).map((l) => points(l));
    if (!loops.length || loops.some((l) => !l || l.length < 3)) return null;
    return {
      kind,
      pts: [],
      loops: loops as P2[][],
      ...(num(r.spacing) && r.spacing >= 0.2 && r.spacing <= 100 ? { spacing: r.spacing } : {}),
      ...(num(r.angle) ? { angle: ((r.angle % 180) + 180) % 180 } : {}),
    };
  }
  return { kind, pts: pts.slice(0, kind === "polyline" ? MOST_SKETCH_POINTS : need), ...(kind === "polyline" && r.closed === true && pts.length >= 3 ? { closed: true } : {}), ...look };
}

// ---------------------------------------------------------------------------
// Snapping

export interface SketchSnap {
  at: P2;
  /** What it snapped to: a point, lining up level or upright with the last point, or nothing. */
  kind: "point" | "horizontal" | "vertical" | null;
}

/**
 * Where a click (sheet mm) lands: on the nearest snap point within `tol`
 * (corners, line ends and middles, circle centres, other sketch shapes'
 * points), else lined up exactly level or upright with `from` (the last point
 * clicked) when within ORTHO_DEGREES of it — and on the snap point that lines
 * up with too, if there is one. `free` (Shift) = exactly where clicked.
 */
export function snapSketch(raw: P2, snapPoints: readonly P2[], tol: number, from: P2 | null, free = false): SketchSnap {
  if (free) return { at: raw, kind: null };
  let best: P2 | null = null;
  let bestD = tol;
  for (const p of snapPoints) {
    const d = Math.hypot(p[0] - raw[0], p[1] - raw[1]);
    if (d < bestD) {
      best = p;
      bestD = d;
    }
  }
  if (best) return { at: [best[0], best[1]], kind: "point" };
  if (from) {
    const dx = raw[0] - from[0];
    const dy = raw[1] - from[1];
    const len = Math.hypot(dx, dy);
    if (len > 1e-9) {
      const ang = (Math.atan2(Math.abs(dy), Math.abs(dx)) * 180) / Math.PI;
      if (ang <= ORTHO_DEGREES) return { at: [raw[0], from[1]], kind: "horizontal" };
      if (ang >= 90 - ORTHO_DEGREES) return { at: [from[0], raw[1]], kind: "vertical" };
    }
  }
  return { at: raw, kind: null };
}

/** Snap points of path prims (sheet mm): the ends of every run, and the middle of each straight two-point piece. */
export function pathSnapPoints(paths: readonly { points: number[]; closed?: boolean }[], most = 20000): P2[] {
  const out: P2[] = [];
  for (const p of paths) {
    const n = p.points.length / 2;
    if (n < 2) continue;
    const first: P2 = [p.points[0], p.points[1]];
    const last: P2 = [p.points[2 * n - 2], p.points[2 * n - 1]];
    if (n === 2) out.push(first, last, [(first[0] + last[0]) / 2, (first[1] + last[1]) / 2]);
    else if (n <= 5 || p.closed) {
      // (Rectangles and short runs: every corner; curves sampled finely only their ends.)
      if (n <= 5) for (let i = 0; i < n; i++) out.push([p.points[2 * i], p.points[2 * i + 1]]);
      else if (!p.closed) out.push(first, last);
    } else out.push(first, last);
    if (out.length > most) break;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Hatch region: the closed area round a point

/**
 * The closed area round `click` (sheet mm), made of the given polylines
 * (sheet lines and the views' outlines): its outline and any holes (shapes
 * standing on their own inside it), or null when the click isn't inside a
 * closed area. Lines that cross or meet within `tol` are joined (so a line
 * ending on another closes the area); the smallest area round the click wins.
 */
export function hatchRegion(click: P2, polylines: readonly { pts: P2[]; closed: boolean }[], tol = 0.02): P2[][] | null {
  // The pieces.
  const segs: [P2, P2][] = [];
  for (const l of polylines) {
    const n = l.pts.length;
    for (let i = 0; i + 1 < n; i++) segs.push([l.pts[i], l.pts[i + 1]]);
    if (l.closed && n >= 3) segs.push([l.pts[n - 1], l.pts[0]]);
  }
  const pieces = segs.filter(([a, b]) => Math.hypot(a[0] - b[0], a[1] - b[1]) > tol);
  if (!pieces.length || pieces.length > 200000) return null;
  // A grid of pieces, to find the ones near each other quickly.
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [a, b] of pieces) {
    x0 = Math.min(x0, a[0], b[0]);
    y0 = Math.min(y0, a[1], b[1]);
    x1 = Math.max(x1, a[0], b[0]);
    y1 = Math.max(y1, a[1], b[1]);
  }
  const cell = Math.max(tol * 4, Math.sqrt(((x1 - x0 + 1) * (y1 - y0 + 1)) / Math.max(1, pieces.length)) * 2);
  const cols = Math.max(1, Math.ceil((x1 - x0 + 2 * tol) / cell) + 1);
  const rows = Math.max(1, Math.ceil((y1 - y0 + 2 * tol) / cell) + 1);
  const grid = new Map<number, number[]>();
  const cellsOf = (a: P2, b: P2, pad: number, fn: (k: number) => void) => {
    const c0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - pad - x0) / cell));
    const c1 = Math.min(cols - 1, Math.floor((Math.max(a[0], b[0]) + pad - x0) / cell));
    const r0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - pad - y0) / cell));
    const r1 = Math.min(rows - 1, Math.floor((Math.max(a[1], b[1]) + pad - y0) / cell));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) fn(r * cols + c);
  };
  pieces.forEach(([a, b], i) =>
    cellsOf(a, b, tol, (k) => {
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    }),
  );
  // Where each piece is cut: by crossings, and by the ends of others lying on it (within tol).
  const cuts: number[][] = pieces.map(() => [0, 1]);
  const along = (p: P2, a: P2, b: P2) => {
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    const t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    const d = Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
    return { t, d, len: Math.sqrt(l2) };
  };
  for (let i = 0; i < pieces.length; i++) {
    const [a, b] = pieces[i];
    const seen = new Set<number>();
    cellsOf(a, b, tol, (k) => {
      for (const j of grid.get(k) ?? []) {
        if (j <= i || seen.has(j)) continue;
        seen.add(j);
        const [c, d] = pieces[j];
        // Ends lying on the other piece.
        for (const [p, on, q, list] of [
          [c, a, b, cuts[i]],
          [d, a, b, cuts[i]],
          [a, c, d, cuts[j]],
          [b, c, d, cuts[j]],
        ] as [P2, P2, P2, number[]][]) {
          const m = along(p, on, q);
          if (m.d <= tol && m.t * m.len > -tol && (m.t - 1) * m.len < tol) list.push(Math.max(0, Math.min(1, m.t)));
        }
        // A proper crossing.
        const rx = b[0] - a[0];
        const ry = b[1] - a[1];
        const sx = d[0] - c[0];
        const sy = d[1] - c[1];
        const den = rx * sy - ry * sx;
        if (Math.abs(den) < 1e-12) continue;
        const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / den;
        const u = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / den;
        if (t > 0 && t < 1 && u > 0 && u < 1) {
          cuts[i].push(t);
          cuts[j].push(u);
        }
      }
    });
  }
  // Corners, joined within tol.
  const verts: P2[] = [];
  const vgrid = new Map<string, number[]>();
  const vkey = (x: number, y: number) => `${Math.floor(x / (tol * 2))},${Math.floor(y / (tol * 2))}`;
  const vertex = (p: P2): number => {
    const gx = Math.floor(p[0] / (tol * 2));
    const gy = Math.floor(p[1] / (tol * 2));
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++)
        for (const v of vgrid.get(`${gx + dx},${gy + dy}`) ?? []) if (Math.hypot(verts[v][0] - p[0], verts[v][1] - p[1]) <= tol) return v;
    verts.push(p);
    const k = vkey(p[0], p[1]);
    const list = vgrid.get(k);
    if (list) list.push(verts.length - 1);
    else vgrid.set(k, [verts.length - 1]);
    return verts.length - 1;
  };
  const edgeSet = new Set<string>();
  const adj = new Map<number, number[]>();
  const link = (u: number, v: number) => {
    if (u === v) return;
    const k = u < v ? `${u},${v}` : `${v},${u}`;
    if (edgeSet.has(k)) return;
    edgeSet.add(k);
    (adj.get(u) ?? adj.set(u, []).get(u)!).push(v);
    (adj.get(v) ?? adj.set(v, []).get(v)!).push(u);
  };
  pieces.forEach(([a, b], i) => {
    const ts = [...new Set(cuts[i])].sort((p, q) => p - q);
    let prev = vertex(a);
    for (let k = 1; k < ts.length; k++) {
      const t = ts[k];
      const v = k === ts.length - 1 ? vertex(b) : vertex([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      link(prev, v);
      prev = v;
    }
  });
  // Lines that lead nowhere (loose ends) are taken off.
  const degree = new Map<number, number>();
  for (const [v, list] of adj) degree.set(v, list.length);
  const gone = new Set<string>();
  const stack = [...adj.keys()].filter((v) => degree.get(v) === 1);
  const ekey = (u: number, v: number) => (u < v ? `${u},${v}` : `${v},${u}`);
  while (stack.length) {
    const v = stack.pop()!;
    if ((degree.get(v) ?? 0) !== 1) continue;
    for (const w of adj.get(v) ?? []) {
      if (gone.has(ekey(v, w))) continue;
      gone.add(ekey(v, w));
      degree.set(v, 0);
      degree.set(w, (degree.get(w) ?? 1) - 1);
      if (degree.get(w) === 1) stack.push(w);
    }
  }
  // Each corner's lines, in order round it.
  const around = new Map<number, number[]>();
  for (const [v, list] of adj) {
    const kept = list.filter((w) => !gone.has(ekey(v, w)));
    if (!kept.length) continue;
    const p = verts[v];
    kept.sort((m, n) => Math.atan2(verts[m][1] - p[1], verts[m][0] - p[0]) - Math.atan2(verts[n][1] - p[1], verts[n][0] - p[0]));
    around.set(v, kept);
  }
  // Walk round every face, keeping it on the left.
  const used = new Set<string>();
  const faces: { loop: P2[]; area: number }[] = [];
  for (const [u, list] of around)
    for (const v0 of list) {
      if (used.has(`${u}>${v0}`)) continue;
      const loop: P2[] = [];
      let a = u;
      let b = v0;
      let steps = 0;
      while (!used.has(`${a}>${b}`) && steps++ < 1e6) {
        used.add(`${a}>${b}`);
        loop.push(verts[a]);
        const out = around.get(b)!;
        const i = out.indexOf(a);
        const next = out[(i - 1 + out.length) % out.length];
        a = b;
        b = next;
      }
      faces.push({ loop, area: signedArea(loop) });
    }
  // The smallest area round the click.
  let best: { loop: P2[]; area: number } | null = null;
  for (const f of faces) if (f.area > 1e-9 && (!best || f.area < best.area) && inside(click, f.loop)) best = f;
  if (!best) return null;
  // Holes: shapes on their own inside it (walked round the outside, they come out clockwise), not inside one another.
  const own = new Set(best.loop.map((p) => `${p[0]},${p[1]}`));
  const holes = faces.filter((f) => f.area < -1e-9 && -f.area < best!.area && !inside(click, f.loop) && f.loop.some((p) => !own.has(`${p[0]},${p[1]}`) && inside(p, best!.loop)));
  const outer = holes.filter((h) => !holes.some((g) => g !== h && -g.area > -h.area && inside(h.loop[0], g.loop)));
  return [best.loop, ...outer.map((h) => h.loop.slice().reverse())];
}

export function signedArea(loop: readonly P2[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const p = loop[i];
    const q = loop[(i + 1) % loop.length];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/** Even–odd point in polygon. */
export function inside(p: P2, loop: readonly P2[]): boolean {
  let hit = false;
  for (let i = 0, j = loop.length - 1; i < loop.length; j = i++) {
    const a = loop[i];
    const b = loop[j];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) hit = !hit;
  }
  return hit;
}
