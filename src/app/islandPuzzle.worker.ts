/**
 * Builds the Island puzzle off the page's own thread, so the window doesn't freeze for the few seconds a big island
 * takes. The maths is src/terrain/islandPuzzle.ts, unchanged; `groundAt` (a function) stays behind.
 */
import type { HeightGrid } from "../terrain/elevation";
import { makeIslandPuzzle, type Coast, type IslandBuilt, type IslandCuts, type IslandSpec } from "../terrain/islandPuzzle";
import type { MapFeatures } from "../terrain/osm";
import { pushedTogether } from "../terrain/settle";

export interface IslandJob {
  id: number;
  grid: HeightGrid;
  sw: { e: number; n: number };
  width: number;
  height: number;
  spec: IslandSpec;
  cuts?: IslandCuts;
  features: MapFeatures;
  /** OpenStreetMap's coastline, when fetched: it decides land and sea. */
  coast?: Coast;
  /** Whether the coastline fits the heights over the whole area loaded (coastFits): the same land laid out or put together. */
  coastOk?: boolean;
}

export type IslandReply = { id: number; puzzle: IslandBuilt } | { id: number; error: string };

const ctx = self as unknown as {
  postMessage(message: IslandReply): void;
  onmessage: ((e: MessageEvent<IslandJob>) => void) | null;
};

ctx.onmessage = (e) => {
  const { id, grid, sw, width, height, spec, cuts, features, coast, coastOk } = e.data;
  try {
    // Everything but the function, which can't be sent back.
    const { groundAt: _ground, ...puzzle } = makeIslandPuzzle(grid, sw, width, height, spec, cuts, features, coast, coastOk);
    void _ground;
    // Its size with the pieces pushed together, for a base board's window (none for a puzzle in one piece).
    const pushed = !spec.onePiece && puzzle.pieces.length > 1 ? pushedTogether(puzzle.pieces, spec.seaFill ? undefined : puzzle.footprint) : null;
    ctx.postMessage({ id, puzzle: pushed ? { ...puzzle, pushed } : puzzle });
  } catch (err) {
    ctx.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
