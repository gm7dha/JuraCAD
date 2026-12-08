/**
 * The base window's outline for the Island puzzle on show, worked out in a worker whenever the puzzle or the room round it
 * changes (a moment after the last change, so dragging the number doesn't queue work). A newer request stops one still
 * running.
 */
import { useEffect, useState } from "react";
import type { BaseOutline } from "../terrain/baseOutline";
import type { PieceCells } from "../terrain/islandPuzzle";
import type { BaseJob, BaseReply } from "./baseOutline.worker";

class BaseOutlineRunner {
  private worker: Worker | null = null;
  private busy = false;
  private next = 1;
  run(job: Omit<BaseJob, "id">, done: (reply: BaseReply) => void) {
    if (this.busy) this.stop();
    if (!this.worker) this.worker = new Worker(new URL("./baseOutline.worker.ts", import.meta.url), { type: "module", name: "juracad-base-outline" });
    const id = this.next++;
    this.busy = true;
    this.worker.onmessage = (e: MessageEvent<BaseReply>) => {
      if (e.data.id !== id) return;
      this.busy = false;
      done(e.data);
    };
    this.worker.onerror = (e) => {
      e.preventDefault();
      this.stop();
      done({ id, error: "The base's window couldn't be worked out." });
    };
    this.worker.postMessage({ ...job, id } satisfies BaseJob);
  }
  stop() {
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
  }
}

/** The window's outline with `room` round the puzzle for the puzzle's `cells` (null until it's worked out, or with no puzzle). */
export function useBaseOutline(cells: PieceCells | undefined, room: number, shaped: boolean): { base: BaseOutline | null; working: boolean } {
  const [state, setState] = useState<{ base: BaseOutline | null; for: unknown[] }>({ base: null, for: [] });
  const [runner] = useState(() => new BaseOutlineRunner());
  useEffect(() => () => runner.stop(), [runner]);
  useEffect(() => {
    if (!cells || !(room >= 0)) return;
    const key = [cells, room, shaped];
    const t = setTimeout(() => runner.run({ cells, room, shaped }, (r) => setState({ base: "base" in r ? r.base : null, for: key })), 250);
    return () => clearTimeout(t);
  }, [cells, room, shaped, runner]);
  const current = state.for[0] === cells && state.for[1] === room && state.for[2] === shaped;
  return { base: current ? state.base : null, working: !!cells && !current };
}
