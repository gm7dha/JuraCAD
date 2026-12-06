/**
 * A put-together puzzle's size when its pieces are pushed together (pure): a base board stands tilted on a stand, the
 * pieces slide down and close every gap between them, and the whole puzzle comes out several mm shorter than as built
 * (each join has a gap of about 2 × the fit gap, and the dovetails some play). The board's window is cut to the pieces
 * pushed together, so no gap gathers at its top.
 *
 * Each piece is its outline from above (its underside loops, exact). Pushing is simulated as gravity: every piece falls until
 * it rests on the lowest point the puzzle had (the frame's edge) or on a piece resting below it — dovetail knobs stop
 * against their sockets' walls as they would. Then the same to the left, and again both ways until nothing moves: the
 * puzzle pushed into one corner, as small as it gets both ways.
 */
import type { Body } from "./mountainPuzzle";
import { undersideLoops } from "./topOutline";
import { simplifyRing, ringArea, FOOTPRINT_TOL } from "./footprint";

type XY = [number, number];

/** A piece's outline: loops of x, y pairs (mm). */
export type PieceLoops = Float64Array[];

/** How far (mm) a move must be to count: smaller ones are rounding. */
const STILL = 1e-4;
/** Pieces whose boxes come within this (mm) can touch while settling (they move a few mm at most relative to each other). */
const NEAR = 3;
/** Width (mm) of the bins edges are filed under, by x. */
const BIN = 1;
/** At most this many rounds of down-then-left. */
const MOST_ROUNDS = 12;
/** A round that moves nothing further than this (mm) is the last. */
const SETTLED = 0.005;

/** Every body's underside loops (mm, puzzle coordinates). */
export function pieceLoops(bodies: readonly Body[]): PieceLoops {
  const out: Float64Array[] = [];
  for (const b of bodies) out.push(...undersideLoops(b));
  return out;
}

/**
 * A piece's edges, (x0, y0, x1, y1) with x0 < x1 (upright ones left out), filed by x: `under` = its edges with the piece
 * above them (the ones that meet what's below), `over` = with the piece below them.
 */
interface Edges {
  under: Float64Array;
  over: Float64Array;
  bins: Map<number, number[]>;
  box: [number, number, number, number];
}

/** `swap`: x and y exchanged, so pushing left is pushing "down" in the swapped plane. */
function edgesOf(loops: PieceLoops, swap: boolean): Edges {
  const under: number[] = [];
  const over: number[] = [];
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  // Outsides run anticlockwise (inside on the left) — unless the loops come the other way round, as an underside's may.
  let biggest = 0;
  for (const l of loops) {
    let a = 0;
    const n = l.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      a += l[i * 2] * l[j * 2 + 1] - l[j * 2] * l[i * 2 + 1];
    }
    if (Math.abs(a) > Math.abs(biggest)) biggest = a;
  }
  // Swapping x and y mirrors the plane, which turns every loop round.
  const leftInside = (biggest >= 0) !== swap;
  for (const l of loops) {
    const n = l.length / 2;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      let [ax, ay, bx, by] = [l[i * 2], l[i * 2 + 1], l[j * 2], l[j * 2 + 1]];
      if (swap) [ax, ay, bx, by] = [ay, ax, by, bx];
      x0 = Math.min(x0, ax);
      x1 = Math.max(x1, ax);
      y0 = Math.min(y0, ay);
      y1 = Math.max(y1, ay);
      if (ax === bx) continue;
      // Going +x with the inside on the left = the piece is above the edge.
      const above = ax < bx === leftInside;
      (above ? under : over).push(...(ax < bx ? [ax, ay, bx, by] : [bx, by, ax, ay]));
    }
  }
  const bins = new Map<number, number[]>();
  for (let k = 0; k < over.length; k += 4)
    for (let b = Math.floor(over[k] / BIN); b <= Math.floor(over[k + 2] / BIN); b++) {
      const list = bins.get(b);
      if (list) list.push(k);
      else bins.set(b, [k]);
    }
  return { under: Float64Array.from(under), over: Float64Array.from(over), bins, box: [x0, y0, x1, y1] };
}

/** Two edges' x-ranges must overlap by more than this (mm) to touch: corners merely sliding past each other don't. */
const OVERLAP = 1e-6;

/**
 * How far piece `a` (moved by `oa`) can go down before it touches `b` (moved by `ob`): every edge of a against every edge
 * of b under it (a's undersides against b's tops) along a stretch of x (straight edges' gap is least at the stretch's ends). Edges that only meet at a point
 * of x — two pieces side by side sliding past each other — never stop it. Never below 0.
 */
function roomDown(a: Edges, oa: XY, b: Edges, ob: XY): number {
  const [dx, dy] = [oa[0] - ob[0], oa[1] - ob[1]];
  if (a.box[0] + dx > b.box[2] || a.box[2] + dx < b.box[0] || a.box[3] + dy < b.box[1]) return Infinity;
  let room = Infinity;
  for (let k = 0; k < a.under.length; k += 4) {
    const [ax, ay, bx, by] = [a.under[k] + dx, a.under[k + 1] + dy, a.under[k + 2] + dx, a.under[k + 3] + dy];
    if (bx < b.box[0] || ax > b.box[2] || Math.max(ay, by) < b.box[1]) continue;
    for (let bin = Math.floor(ax / BIN); bin <= Math.floor(bx / BIN); bin++) {
      const list = b.bins.get(bin);
      if (!list) continue;
      for (const m of list) {
        const [cx, cy, ex, ey] = [b.over[m], b.over[m + 1], b.over[m + 2], b.over[m + 3]];
        const lo = Math.max(ax, cx);
        const hi = Math.min(bx, ex);
        if (hi - lo <= OVERLAP) continue;
        const ya = (x: number) => ay + ((by - ay) * (x - ax)) / (bx - ax);
        const yb = (x: number) => cy + ((ey - cy) * (x - cx)) / (ex - cx);
        const [d0, d1] = [ya(lo) - yb(lo), ya(hi) - yb(hi)];
        if (d0 < -STILL || d1 < -STILL) continue;
        room = Math.min(room, d0, d1);
      }
    }
  }
  return Math.max(0, room);
}

/**
 * Lets every piece fall (in the plane `swap` chose) until it rests on the floor or on pieces resting: all pieces not yet
 * resting fall together, as they would, until one more comes to rest, and again until all are. A pair's room only changes by
 * how much one fell more than the other, so it's worked out once. Adds to `moves` (in that plane); returns the most any fell.
 */
function pushDown(es: Edges[], near: number[][], moves: XY[]): number {
  const n = es.length;
  const floor = Math.min(...es.map((p, i) => p.box[1] + moves[i][1]));
  const fell = new Float64Array(n);
  const floorRoom = es.map((p, i) => p.box[1] + moves[i][1] - floor);
  // under[i]: the pieces i can come to rest on, with the room to each.
  const under: { j: number; room: number }[][] = es.map((_, i) =>
    near[i].map((j) => ({ j, room: roomDown(es[i], moves[i], es[j], moves[j]) })).filter((r) => r.room < Infinity),
  );
  const resting = new Uint8Array(n);
  const settle = () => {
    // Pieces on the floor, then any touching a resting piece below them, rest.
    let more = true;
    while (more) {
      more = false;
      for (let i = 0; i < n; i++) {
        if (resting[i]) continue;
        if (floorRoom[i] - fell[i] <= STILL || under[i].some((r) => resting[r.j] && r.room - (fell[i] - fell[r.j]) <= STILL)) {
          resting[i] = 1;
          more = true;
        }
      }
    }
  };
  settle();
  for (let round = 0; round < n + 1; round++) {
    let d = Infinity;
    for (let i = 0; i < n; i++) {
      if (resting[i]) continue;
      d = Math.min(d, floorRoom[i] - fell[i]);
      for (const r of under[i]) if (resting[r.j]) d = Math.min(d, r.room - (fell[i] - fell[r.j]));
    }
    if (d === Infinity) break;
    d = Math.max(0, d);
    for (let i = 0; i < n; i++) if (!resting[i]) fell[i] += d;
    settle();
  }
  let most = 0;
  for (let i = 0; i < n; i++) {
    moves[i][1] -= fell[i];
    most = Math.max(most, fell[i]);
  }
  return most;
}

export interface Settled {
  /** How far each piece moved (mm). */
  moves: XY[];
  /** The pieces' box as built and pushed together [x0, y0, x1, y1] (mm). */
  built: [number, number, number, number];
  box: [number, number, number, number];
}

/**
 * Pushes the pieces into the lower-left corner: down, then left, then again, until nothing moves. Pieces are their
 * outlines from above; null when there are none.
 */
export function settlePieces(pieces: readonly PieceLoops[]): Settled | null {
  const live = pieces.map((p) => p.filter((l) => l.length >= 6));
  const idx = live.map((p, i) => (p.length ? i : -1)).filter((i) => i >= 0);
  if (!idx.length) return null;
  const planes = [false, true].map((swap) => idx.map((i) => edgesOf(live[i], swap)));
  const [ey] = planes;
  const near: number[][] = idx.map(() => []);
  for (let a = 0; a < idx.length; a++)
    for (let b = a + 1; b < idx.length; b++) {
      const [p, q] = [ey[a].box, ey[b].box];
      if (p[0] - NEAR > q[2] || q[0] - NEAR > p[2] || p[1] - NEAR > q[3] || q[1] - NEAR > p[3]) continue;
      near[a].push(b);
      near[b].push(a);
    }
  // Moves kept in the ordinary plane; the swapped plane works on swapped copies.
  const moves: XY[] = idx.map(() => [0, 0]);
  for (let round = 0; round < MOST_ROUNDS; round++) {
    const down = pushDown(planes[0], near, moves);
    const sw: XY[] = moves.map(([x, y]) => [y, x]);
    const left = pushDown(planes[1], near, sw);
    sw.forEach(([y, x], i) => (moves[i] = [x, y]));
    if (Math.max(down, left) <= SETTLED) break;
  }
  const all: XY[] = live.map(() => [0, 0]);
  idx.forEach((i, k) => (all[i] = moves[k]));
  const boxOf = (m: (k: number) => XY): [number, number, number, number] => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    ey.forEach((e, k) => {
      const [dx, dy] = m(k);
      x0 = Math.min(x0, e.box[0] + dx);
      y0 = Math.min(y0, e.box[1] + dy);
      x1 = Math.max(x1, e.box[2] + dx);
      y1 = Math.max(y1, e.box[3] + dy);
    });
    return [x0, y0, x1, y1];
  };
  return { moves: all, built: boxOf(() => [0, 0]), box: boxOf((k) => moves[k]) };
}

/** The nearest piece's index to p (by distance to its outline's edges), or -1. */
function nearestPiece(p: XY, pieces: readonly PieceLoops[], boxes: [number, number, number, number][]): number {
  let best = -1;
  let bd = Infinity;
  pieces.forEach((loops, i) => {
    const b = boxes[i];
    const out = Math.max(b[0] - p[0], p[0] - b[2], b[1] - p[1], p[1] - b[3], 0);
    if (out >= bd) return;
    for (const l of loops) {
      const n = l.length / 2;
      for (let k = 0; k < n; k++) {
        const m = (k + 1) % n;
        const [ax, ay, bx, by] = [l[k * 2], l[k * 2 + 1], l[m * 2], l[m * 2 + 1]];
        const [dx, dy] = [bx - ax, by - ay];
        const L = dx * dx + dy * dy;
        const t = L ? Math.max(0, Math.min(1, ((p[0] - ax) * dx + (p[1] - ay) * dy) / L)) : 0;
        const d = Math.hypot(p[0] - ax - t * dx, p[1] - ay - t * dy);
        if (d < bd) {
          bd = d;
          best = i;
        }
      }
    }
  });
  return best;
}

/**
 * The puzzle's outline from above (its `footprint`) with the pieces pushed together: each corner goes with the piece it
 * lies on (the nearest). Simplified again; loops that fold to nothing are dropped.
 */
export function settledFootprint(footprint: readonly XY[][], pieces: readonly PieceLoops[], s: Settled): XY[][] {
  const boxes = pieces.map((loops): [number, number, number, number] => {
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const l of loops)
      for (let k = 0; k < l.length; k += 2) {
        x0 = Math.min(x0, l[k]);
        x1 = Math.max(x1, l[k]);
        y0 = Math.min(y0, l[k + 1]);
        y1 = Math.max(y1, l[k + 1]);
      }
    return [x0, y0, x1, y1];
  });
  const out: XY[][] = [];
  for (const ring of footprint) {
    const moved = ring.map((p): XY => {
      const i = nearestPiece(p, pieces, boxes);
      const [dx, dy] = i >= 0 ? s.moves[i] : [0, 0];
      return [p[0] + dx, p[1] + dy];
    });
    const r = simplifyRing(moved, FOOTPRINT_TOL).map(([x, y]): XY => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
    if (r.length >= 3 && ringArea(r) > 0.5) out.push(r);
  }
  return out;
}

/** What a puzzle base needs of a puzzle pushed together: its size, how much smaller than as built, and its outline. */
export interface PushedTogether {
  width: number;
  height: number;
  /** How much narrower and shorter (mm) than its pieces as built. */
  smaller: [number, number];
  /** The footprint pushed together (when the puzzle has one). */
  footprint?: XY[][];
}

/** A puzzle's pieces pushed together (see the top of this file); null with no pieces. */
export function pushedTogether(pieces: readonly { bodies: Body[] }[], footprint?: readonly XY[][]): PushedTogether | null {
  const loops = pieces.map((p) => pieceLoops(p.bodies));
  const s = settlePieces(loops);
  if (!s) return null;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  const [w, h] = [s.box[2] - s.box[0], s.box[3] - s.box[1]];
  const out: PushedTogether = { width: r2(w), height: r2(h), smaller: [r2(s.built[2] - s.built[0] - w), r2(s.built[3] - s.built[1] - h)] };
  if (footprint?.length) {
    const f = settledFootprint(footprint, loops, s);
    if (f.length) out.footprint = f;
  }
  return out;
}
