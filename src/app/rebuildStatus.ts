/**
 * What the status strip says about the last rebuild (pure). A rebuild under `SLOW_TO_SHOW` ms keeps the last words while it
 * runs (so quick ones don't flicker); a longer one shows "Rebuilding…" and a small spinner over the view. A rebuild
 * that rebuilt nothing (every Part Studio came out of the cache as it was) says "Up to date", not "Rebuilt in 0 ms".
 */
export const SLOW_TO_SHOW = 300;

export function rebuildStatusText(busy: boolean, slow: boolean, ms: number | null, rebuilt: number | null): string {
  if (busy && slow) return "Rebuilding…";
  if (ms === null) return "";
  if (rebuilt === 0) return "Up to date";
  return `Rebuilt in ${ms} ms`;
}
