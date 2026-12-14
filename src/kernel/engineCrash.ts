/**
 * When the geometry engine (the worker running OpenCascade) has stopped for good: the worker itself died (an error
 * event, often out of memory after a long session), or OpenCascade crashed inside a request (a WebAssembly trap
 * leaves its memory in a state nothing later can trust). Pure, so tests can check it.
 */

/** Said over the view when the engine stopped part-way through a session. */
export const STOPPED_MESSAGE = "The geometry engine stopped (it may have run out of memory). Your design is safe.";

/** Said to any call made while the engine is stopped. */
export const STOPPED_CALL = "The geometry engine has stopped. Restart it from the message over the 3D view.";

const CRASH_WORDS = /memory access out of bounds|Aborted\(|out of memory|Array buffer allocation failed|table index is out of bounds|null function or function signature mismatch/i;

/** Whether something thrown inside the worker means OpenCascade itself has crashed (not an ordinary refusal). */
export function isEngineCrash(e: unknown): boolean {
  const Wasm = (globalThis as { WebAssembly?: { RuntimeError?: new (...a: never[]) => unknown } }).WebAssembly;
  if (Wasm?.RuntimeError && e instanceof Wasm.RuntimeError) return true;
  const message = e instanceof Error ? e.message : typeof e === "string" ? e : "";
  return !!message && CRASH_WORDS.test(message);
}

/** A rebuild running this long may be stuck: the app then offers a restart (it never restarts by itself). */
export const SLOW_REBUILD_MS = 120_000;

/** Whether a rebuild busy since `since` (ms, or null when idle) has run long enough to offer a restart at `now`. */
export function seemsStuck(since: number | null, now: number, limit = SLOW_REBUILD_MS): boolean {
  return since !== null && now - since >= limit;
}
