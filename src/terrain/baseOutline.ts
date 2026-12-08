/**
 * The outline a puzzle's base board is cut to (pure): the puzzle's pieces as printed, pushed together (settle.ts — the
 * pieces close up when the base stands tilted on its stand), with a little room all round — the "room round the puzzle".
 *
 * Measured on the owner's own Jura puzzle (printed put together at a 0.1 mm fit gap, 5 mm border of sea) and the window that
 * fits it exactly in their laser-cut base: the window is the puzzle pushed together as settle.ts works it out, grown by
 * 0.2 mm all round (to within ±0.05 mm along 80% of the outline, the same on every side; tests/baseFitJura). Making the
 * window "as if printed with a smaller fit gap" (v0.149–v0.153's way) grows it with the number of pieces across instead, so
 * it comes out much too long on a tall puzzle (at 0.02 mm, about 3 mm too long on Jura).
 *
 * Nothing is built again: the pieces' sides are traced from the puzzle's cells exactly as `pieceMesh` makes them.
 */
import { distanceTransform, type PieceCells } from "./islandPuzzle";
import { outsideLoops, traceField, loopsBox } from "./footprint";
import { settledFootprint, settlePieces, type PieceLoops } from "./settle";

type XY = [number, number];

/** The usual room round the puzzle (mm): what the owner's Jura base fits with. */
export const BASE_ROOM = 0.2;
/** The rooms offered (mm). */
export const LEAST_BASE_ROOM = 0;
export const MOST_BASE_ROOM = 1;
/** Where the room chosen last is kept (localStorage). */
export const BASE_ROOM_KEY = "juracad.baseRoom";

/** A kept room (as stored), or the usual one when there's none or it's odd. */
export function readBaseRoom(stored: string | null | undefined): number {
  const v = stored === null || stored === undefined || stored.trim() === "" ? NaN : Number(stored);
  return Number.isFinite(v) && v >= LEAST_BASE_ROOM && v <= MOST_BASE_ROOM ? Math.round(v * 1000) / 1000 : BASE_ROOM;
}

/** Every piece's outline from above at fit gap `fit` (mm, puzzle coordinates): its traced loops, as settle.ts wants them. */
export function pieceOutlines(cells: PieceCells, fit: number): PieceLoops[] {
  const { piece, nx, ny, cell } = cells;
  const boxes = new Map<number, [number, number, number, number]>();
  for (let c = 0; c < piece.length; c++) {
    const id = piece[c];
    if (id < 0) continue;
    const [i, j] = [c % nx, Math.floor(c / nx)];
    const b = boxes.get(id);
    if (!b) boxes.set(id, [i, j, i, j]);
    else [b[0], b[1], b[2], b[3]] = [Math.min(b[0], i), Math.min(b[1], j), Math.max(b[2], i), Math.max(b[3], j)];
  }
  const pad = 2 + Math.ceil(fit / cell);
  const out: PieceLoops[] = [];
  for (const [id, [bi0, bj0, bi1, bj1]] of [...boxes].sort((a, b) => a[0] - b[0])) {
    const [i0, j0] = [bi0 - pad, bj0 - pad];
    const [w, h] = [bi1 - bi0 + 1 + 2 * pad, bj1 - bj0 + 1 + 2 * pad];
    const inMask = new Uint8Array(w * h);
    const outMask = new Uint8Array(w * h);
    for (let j = 0; j < h; j++)
      for (let i = 0; i < w; i++) {
        const [gi, gj] = [i + i0, j + j0];
        const m = gi >= 0 && gj >= 0 && gi < nx && gj < ny && piece[gj * nx + gi] === id;
        inMask[j * w + i] = m ? 1 : 0;
        outMask[j * w + i] = m ? 0 : 1;
      }
    const dIn = distanceTransform(inMask, w, h);
    const dOut = distanceTransform(outMask, w, h);
    // Exactly pieceMesh's field: the signed distance to the piece's edge less the fit, > 0 inside.
    const f = new Float64Array(w * h);
    for (let c = 0; c < w * h; c++) f[c] = (inMask[c] ? Math.sqrt(dOut[c]) - Math.SQRT1_2 : -(Math.sqrt(dIn[c]) - 0.5)) * cell - fit;
    const loops = traceField(
      f,
      w,
      h,
      (i) => (i + i0 + 0.5) * cell,
      (j) => (j + j0 + 0.5) * cell,
    );
    out.push(loops.map((l) => Float64Array.from(l.flat())));
  }
  return out;
}

/** What a base's window is cut to, with some room round the puzzle. */
export interface BaseOutline {
  /** The room (mm) round the puzzle it was worked out for. */
  room: number;
  /** The puzzle as built, with the room round it (mm): its outline's box, or the pieces' box for a rectangle. */
  width: number;
  height: number;
  /** Pushed together, with the room round it (mm). */
  pushedWidth: number;
  pushedHeight: number;
  /** The outlines as built and pushed together, each with the room round it (outside loops, puzzle coordinates), when the
   *  window follows the puzzle's shape. */
  built?: XY[][];
  pushed?: XY[][];
}

/**
 * The window's outline with `room` round the puzzle: its pieces as printed (traced from its cells at its own fit gap),
 * pushed together, grown by the room; `shaped` = the puzzle's own outline (the coast, or a border of sea's edge), else a
 * rectangle (the pieces' box). Null with no pieces.
 */
export function baseOutline(cells: PieceCells, room: number, shaped: boolean): BaseOutline | null {
  return windowOutline(pieceOutlines(cells, cells.fit), shaped ? puzzleOutline(cells, cells.fit) : null, room);
}

/**
 * The same from the pieces' outlines (`loops`, as printed) and the puzzle's outline as built (`footprint`; null = a
 * rectangle, the pieces' box): pushed together, grown by `room`. Null with no pieces.
 */
export function windowOutline(loops: PieceLoops[], footprint: XY[][] | null, room: number): BaseOutline | null {
  const s = settlePieces(loops);
  if (!s) return null;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  if (!footprint)
    return {
      room,
      width: r2(s.built[2] - s.built[0] + 2 * room),
      height: r2(s.built[3] - s.built[1] + 2 * room),
      pushedWidth: r2(s.box[2] - s.box[0] + 2 * room),
      pushedHeight: r2(s.box[3] - s.box[1] + 2 * room),
    };
  const built = grownRings(footprint, room);
  const pushed = grownRings(settledFootprint(footprint, loops, s), room);
  const bb = loopsBox(built);
  const box = loopsBox(pushed);
  if (!bb || !box) return null;
  return { room, width: r2(bb[2] - bb[0]), height: r2(bb[3] - bb[1]), pushedWidth: r2(box[2] - box[0]), pushedHeight: r2(box[3] - box[1]), built, pushed };
}

/** The grid step (mm) outlines are grown on: the distances are exact, so the step only sets how finely corners are rounded. */
const GROW_STEP = 0.1;

/**
 * Outside loops grown outwards by `d` (mm): the outline every point `d` from them (corners rounded, narrow inlets closing up
 * as they would). Exact distances to the sides near the outline, traced on a fine grid; holes inside are left out.
 */
export function grownRings(rings: readonly XY[][], d: number): XY[][] {
  if (!(d > 0) || !rings.length) return rings.map((r) => r.slice());
  const box = loopsBox(rings);
  if (!box) return [];
  const step = GROW_STEP;
  const pad = d + 3 * step;
  const [x0, y0] = [box[0] - pad, box[1] - pad];
  const [w, h] = [Math.ceil((box[2] + pad - x0) / step) + 1, Math.ceil((box[3] + pad - y0) / step) + 1];
  const X = (i: number) => x0 + i * step;
  const Y = (j: number) => y0 + j * step;
  // Inside or out (even–odd), row by row.
  const inside = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) {
    const y = Y(j);
    const xs: number[] = [];
    for (const r of rings)
      for (let k = 0; k < r.length; k++) {
        const [a, b] = [r[k], r[(k + 1) % r.length]];
        if (a[1] <= y !== b[1] <= y) xs.push(a[0] + ((y - a[1]) * (b[0] - a[0])) / (b[1] - a[1]));
      }
    xs.sort((p, q) => p - q);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let i = Math.max(0, Math.ceil((xs[k] - x0) / step)); i <= Math.min(w - 1, Math.floor((xs[k + 1] - x0) / step)); i++) inside[j * w + i] = 1;
  }
  // Exact distances to the sides, near them only.
  const reach = d + 2 * step;
  const dist = new Float64Array(w * h).fill(Infinity);
  for (const r of rings)
    for (let k = 0; k < r.length; k++) {
      const [a, b] = [r[k], r[(k + 1) % r.length]];
      const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
      const L = dx * dx + dy * dy;
      const i0 = Math.max(0, Math.floor((Math.min(a[0], b[0]) - reach - x0) / step));
      const i1 = Math.min(w - 1, Math.ceil((Math.max(a[0], b[0]) + reach - x0) / step));
      const j0 = Math.max(0, Math.floor((Math.min(a[1], b[1]) - reach - y0) / step));
      const j1 = Math.min(h - 1, Math.ceil((Math.max(a[1], b[1]) + reach - y0) / step));
      for (let j = j0; j <= j1; j++)
        for (let i = i0; i <= i1; i++) {
          const [px, py] = [X(i) - a[0], Y(j) - a[1]];
          const t = L ? Math.max(0, Math.min(1, (px * dx + py * dy) / L)) : 0;
          const e = Math.hypot(px - t * dx, py - t * dy);
          const c = j * w + i;
          if (e < dist[c]) dist[c] = e;
        }
    }
  // > 0 within d of the outline or inside it.
  const f = new Float64Array(w * h);
  for (let c = 0; c < w * h; c++) f[c] = inside[c] ? d + Math.min(dist[c], reach) : d - Math.min(dist[c], reach);
  return outsideLoops(traceField(f, w, h, X, Y));
}

/** Every piece put together, from above, at fit gap `fit` (islandPuzzle.ts `puzzleFootprint` at another fit). */
export function puzzleOutline(cells: PieceCells, fit: number): XY[][] {
  const { piece, nx, ny, cell } = cells;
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
