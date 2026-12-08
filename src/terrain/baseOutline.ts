/**
 * The outline a puzzle's base board is cut to (pure), at a fit gap of the owner's choosing — the "base fit gap" — rather
 * than the fit gap the puzzle was printed with. The owner's rule: puzzles are printed at 0.1 mm, but the base's window is
 * made as if they'd been printed at 0.02 mm (a little bigger all round, and closing up less when pushed together), which
 * sits halfway between v0.62's too-loose window and v0.67's too-tight one.
 *
 * Nothing is built again: the fit gap only sets how far each piece's sides sit inside its cells (`pieceMesh`: the signed
 * distance to the piece's edge less the fit), so the same cells traced at the base fit gap give exactly the outlines a build
 * at that fit gap would have (the cells themselves are the same — except where a dovetail or crumb would come out otherwise,
 * which moves cells between pieces, never the puzzle's outside). Then the pieces are pushed together (settle.ts) as before.
 */
import { distanceTransform, type PieceCells } from "./islandPuzzle";
import { outsideLoops, traceField, loopsBox } from "./footprint";
import { settledFootprint, settlePieces, type PieceLoops } from "./settle";

type XY = [number, number];

/** The usual base fit gap (mm): the owner's choice, about halfway between v0.62's window and v0.67's. */
export const BASE_FIT = 0.02;
/** The base fit gaps offered (mm). */
export const LEAST_BASE_FIT = 0;
export const MOST_BASE_FIT = 0.3;
/** Where the base fit gap chosen last is kept (localStorage). */
export const BASE_FIT_KEY = "juracad.baseFit";

/** A kept base fit gap (as stored), or the usual one when there's none or it's odd. */
export function readBaseFit(stored: string | null | undefined): number {
  const v = stored === null || stored === undefined || stored.trim() === "" ? NaN : Number(stored);
  return Number.isFinite(v) && v >= LEAST_BASE_FIT && v <= MOST_BASE_FIT ? Math.round(v * 1000) / 1000 : BASE_FIT;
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

/** What a base's window is cut to, at one base fit gap. */
export interface BaseOutline {
  /** The base fit gap (mm) it was worked out for. */
  fit: number;
  /** The puzzle's size as built at that fit gap (mm): its outline's box, or the pieces' box for a rectangle. */
  width: number;
  height: number;
  /** Pushed together (mm). */
  pushedWidth: number;
  pushedHeight: number;
  /** The outline as built and pushed together (outside loops, puzzle coordinates), when the window follows the puzzle's shape. */
  built?: XY[][];
  pushed?: XY[][];
}

/**
 * The window's outline at base fit gap `fit`: the puzzle's pieces traced at that fit gap, pushed together; `shaped` = the
 * puzzle's own outline (the coast, or a border of sea's edge), else a rectangle (the pieces' box). Null with no pieces.
 */
export function baseOutline(cells: PieceCells, fit: number, shaped: boolean): BaseOutline | null {
  const loops = pieceOutlines(cells, fit);
  const s = settlePieces(loops);
  if (!s) return null;
  const r2 = (v: number) => Math.round(v * 100) / 100;
  if (!shaped)
    return { fit, width: r2(s.built[2] - s.built[0]), height: r2(s.built[3] - s.built[1]), pushedWidth: r2(s.box[2] - s.box[0]), pushedHeight: r2(s.box[3] - s.box[1]) };
  const footprint = puzzleOutline(cells, fit);
  const built = loopsBox(footprint);
  const pushed = settledFootprint(footprint, loops, s);
  const box = loopsBox(pushed);
  if (!built || !box) return null;
  return { fit, width: r2(built[2] - built[0]), height: r2(built[3] - built[1]), pushedWidth: r2(box[2] - box[0]), pushedHeight: r2(box[3] - box[1]), built: footprint, pushed };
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
