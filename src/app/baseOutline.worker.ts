/**
 * Works out a puzzle base's window outline (terrain/baseOutline.ts) off the page's own thread: tracing every piece at the
 * base fit gap and pushing them together takes up to a second on a big island.
 */
import { baseOutline, type BaseOutline } from "../terrain/baseOutline";
import type { PieceCells } from "../terrain/islandPuzzle";

export interface BaseJob {
  id: number;
  cells: PieceCells;
  fit: number;
  shaped: boolean;
}

export type BaseReply = { id: number; base: BaseOutline | null } | { id: number; error: string };

const ctx = self as unknown as {
  postMessage(message: BaseReply): void;
  onmessage: ((e: MessageEvent<BaseJob>) => void) | null;
};

ctx.onmessage = (e) => {
  const { id, cells, fit, shaped } = e.data;
  try {
    ctx.postMessage({ id, base: baseOutline(cells, fit, shaped) });
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
