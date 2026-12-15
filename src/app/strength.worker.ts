/**
 * Runs the strength check (analysis/strength.ts) off the page's own thread, saying how far it's got every so often.
 * Stopping is done by ending the worker (strengthRunner.ts), so a long solve never holds the page up.
 */
import { strengthCheck, type StrengthInput, type StrengthResult } from "../analysis/strength";

export interface StrengthJob {
  id: number;
  input: StrengthInput;
}

export type StrengthReply =
  | { id: number; kind: "progress"; share: number; words: string }
  | { id: number; kind: "done"; result: StrengthResult }
  | { id: number; kind: "failed"; error: string };

const ctx = self as unknown as {
  postMessage(message: StrengthReply, transfer?: Transferable[]): void;
  onmessage: ((e: MessageEvent<StrengthJob>) => void) | null;
};

ctx.onmessage = (e) => {
  const { id, input } = e.data;
  let last = 0;
  try {
    const result = strengthCheck(input, (share, words) => {
      const now = Date.now();
      if (now - last < 120 && share < 1) return;
      last = now;
      ctx.postMessage({ id, kind: "progress", share, words });
    });
    ctx.postMessage({ id, kind: "done", result }, result.ok
        ? [result.vertexStress.buffer, result.vertexMove.buffer, result.overlay.positions.buffer, result.overlay.triangles.buffer, result.overlay.stress.buffer, result.overlay.move.buffer]
        : []);
  } catch (err) {
    ctx.postMessage({ id, kind: "failed", error: err instanceof Error ? err.message : String(err) });
  }
};
