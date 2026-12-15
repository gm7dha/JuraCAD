/**
 * The strength check's worker: one job at a time; a new one or Cancel ends the worker (the next job starts a fresh one).
 */
import type { StrengthInput, StrengthResult } from "../analysis/strength";
import type { StrengthJob, StrengthReply } from "./strength.worker";

let worker: Worker | null = null;
let next = 1;
let waiting: ((r: StrengthResult) => void) | null = null;

/** The answer a stopped check resolves with. */
export const STOPPED = "Stopped.";

export function stopStrength(): void {
  worker?.terminate();
  worker = null;
  const w = waiting;
  waiting = null;
  w?.({ ok: false, error: STOPPED });
}

/** Run a check; `progress` hears how far it's got. Resolves with the result (or a plain failure). */
export function runStrength(input: StrengthInput, progress: (share: number, words: string) => void): Promise<StrengthResult> {
  stopStrength();
  const w = new Worker(new URL("./strength.worker.ts", import.meta.url), { type: "module", name: "juracad-strength" });
  worker = w;
  const id = next++;
  return new Promise((done) => {
    const resolve = (r: StrengthResult) => {
      if (waiting === done) waiting = null;
      done(r);
    };
    waiting = done;
    w.onmessage = (e: MessageEvent<StrengthReply>) => {
      const r = e.data;
      if (r.id !== id) return;
      if (r.kind === "progress") progress(r.share, r.words);
      else {
        if (worker === w) {
          w.terminate();
          worker = null;
        }
        resolve(r.kind === "done" ? r.result : { ok: false, error: r.error });
      }
    };
    w.onerror = (e) => {
      e.preventDefault();
      if (worker === w) stopStrength();
      resolve({ ok: false, error: "The strength check stopped unexpectedly (the part may be too big for this computer — try Quick)." });
    };
    // Copies, so the part's own mesh stays with the page.
    const job: StrengthJob = {
      id,
      input: { ...input, vertices: input.vertices.slice(), normals: input.normals?.slice(), triangles: input.triangles.slice() },
    };
    w.postMessage(job, [job.input.vertices.buffer, job.input.triangles.buffer, ...(job.input.normals ? [job.input.normals.buffer] : [])]);
  });
}
