/**
 * A border of sea round an island puzzle's coast (pure): every cell that isn't land within `margin` mm of the kept land —
 * following the coast's shape, filling a strait narrower than twice the margin and the inlets — is printed too, as flat
 * sea level with the land's base (or a step below it, `IslandSpec.seaStep`). Land is never turned to sea; land left out (other islands, the mainland) inside the
 * border is printed as sea. Also the nearby small islands a list island may take in (`withNearby`).
 */
import { distanceTransform, type IslandOnly } from "./islandPuzzle";
import type { MapFeatures } from "./osm";

type XY = [number, number];

/** The usual border of sea round the coast in the window (mm on the puzzle). */
export const SEA_MARGIN = 10;
/**
 * How far (mm) the border's sea sits at least below the land's base at the coast: a clear step, so the coastline reads in
 * one colour too (half a millimetre, as a loch's, was hardly there on low coasts — the owner's Isle of Man).
 */
export const SEA_BELOW = 1;
/** The widest border allowed (mm). */
export const MOST_SEA_MARGIN = 30;

/**
 * The sea band (1 = printed sea): cells not land whose middle is within `margin` mm of a land cell's edge (so the band is
 * at least `margin` wide from the coast), plus `alsoSea` (closed-in sea kept as sea: a sea loch, whatever its size).
 */
export function seaBand(isLand: Uint8Array, nx: number, ny: number, cell: number, margin: number, alsoSea?: Uint8Array): Uint8Array {
  const N = nx * ny;
  const band = new Uint8Array(N);
  if (!(margin > 0)) return band;
  const d2 = distanceTransform(isLand, nx, ny);
  const r = margin / cell + 0.5;
  for (let c = 0; c < N; c++) if (!isLand[c] && (d2[c] <= r * r || alsoSea?.[c])) band[c] = 1;
  // Sea the border closes in (a bay wider inside than at its mouth) is sea too, never a hole in a piece: only what can be
  // reached from the area's edge, diagonal steps too, is left out.
  const open = new Uint8Array(N);
  const stack: number[] = [];
  for (let i = 0; i < nx; i++) stack.push(i, (ny - 1) * nx + i);
  for (let j = 0; j < ny; j++) stack.push(j * nx, j * nx + nx - 1);
  while (stack.length) {
    const c = stack.pop()!;
    if (open[c] || isLand[c] || band[c]) continue;
    open[c] = 1;
    const [i, j] = [c % nx, Math.floor(c / nx)];
    for (let b = Math.max(0, j - 1); b <= Math.min(ny - 1, j + 1); b++)
      for (let a = Math.max(0, i - 1); a <= Math.min(nx - 1, i + 1); a++) if (!open[b * nx + a]) stack.push(b * nx + a);
  }
  for (let c = 0; c < N; c++) if (!isLand[c] && !band[c] && !open[c]) band[c] = 1;
  return band;
}

/**
 * The outline of a mask's cells as closed rings along the cells' edges (grid corners (i, j) → `at(i, j)`), straight runs
 * joined. Every edge is between a cell in the mask and one that isn't, so an even–odd fill of all the rings together is the
 * mask exactly, outlines and holes alike.
 */
export function maskRings(mask: Uint8Array, nx: number, ny: number, at: (i: number, j: number) => XY): XY[][] {
  const W = nx + 1;
  const inMask = (i: number, j: number) => i >= 0 && j >= 0 && i < nx && j < ny && mask[j * nx + i] === 1;
  // Each edge goes anticlockwise round its cell (the mask on its left): from corner key a to b.
  const out = new Map<number, number[]>();
  let edges = 0;
  const add = (ai: number, aj: number, bi: number, bj: number) => {
    const a = aj * W + ai;
    const list = out.get(a);
    if (list) list.push(bj * W + bi);
    else out.set(a, [bj * W + bi]);
    edges++;
  };
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!inMask(i, j)) continue;
      if (!inMask(i, j - 1)) add(i, j, i + 1, j);
      if (!inMask(i + 1, j)) add(i + 1, j, i + 1, j + 1);
      if (!inMask(i, j + 1)) add(i + 1, j + 1, i, j + 1);
      if (!inMask(i - 1, j)) add(i, j + 1, i, j);
    }
  const rings: XY[][] = [];
  while (edges > 0) {
    let start = -1;
    for (const [k, l] of out)
      if (l.length) {
        start = k;
        break;
      }
    if (start < 0) break;
    const keys: number[] = [start];
    let cur = start;
    for (;;) {
      const l = out.get(cur)!;
      const next = l.pop()!;
      edges--;
      if (next === start) break;
      keys.push(next);
      cur = next;
      if (!out.get(cur)?.length) break;
    }
    // Only the corners where the way turns.
    const pts: XY[] = [];
    const n = keys.length;
    for (let q = 0; q < n; q++) {
      const [p, c, d] = [keys[(q + n - 1) % n], keys[q], keys[(q + 1) % n]];
      const [pi, pj, ci, cj, di, dj] = [p % W, Math.floor(p / W), c % W, Math.floor(c / W), d % W, Math.floor(d / W)];
      if ((ci - pi) * (dj - cj) - (cj - pj) * (di - ci) !== 0 || (ci - pi) * (di - ci) + (cj - pj) * (dj - cj) < 0) pts.push(at(ci, cj));
    }
    if (pts.length >= 3) rings.push(pts);
  }
  return rings;
}

/** Colours (sRGB 0–1) for the plain 3D preview: land as the puzzle's usual rock colour, the sea as the top view's blue. */
const LAND_RGB: [number, number, number] = [0x9b / 255, 0x8f / 255, 0x7c / 255];
const SEA_RGB: [number, number, number] = [0x4f / 255, 0x7f / 255, 0xae / 255];

/**
 * A plain puzzle's pieces for the 3D preview with the sea blue: every upward face lying flat at the sea's level (`level`,
 * mm) — the sea's top — and the land as usual.
 */
export function seaPreview(bodies: { vertices: ArrayLike<number>; triangles: ArrayLike<number> }[], level: number): { pos: Float32Array; col: Float32Array } {
  let n = 0;
  for (const b of bodies) n += b.triangles.length;
  const pos = new Float32Array(n * 3);
  const col = new Float32Array(n * 3);
  let at = 0;
  for (const b of bodies) {
    const v = b.vertices;
    for (let t = 0; t < b.triangles.length; t += 3) {
      const [i, j, k] = [b.triangles[t], b.triangles[t + 1], b.triangles[t + 2]];
      const sea = [i, j, k].every((q) => Math.abs(v[q * 3 + 2] - level) < 1e-6);
      const c = sea ? SEA_RGB : LAND_RGB;
      for (const q of [i, j, k]) {
        pos.set([v[q * 3], v[q * 3 + 1], v[q * 3 + 2]], at * 3);
        col.set(c, at * 3);
        at++;
      }
    }
  }
  return { pos, col };
}

/**
 * A list island's `only` with the nearby small islands chosen taken in: their points kept (no longer apart), and any sea
 * points of theirs added (a bay between them and the island that the height data can close in). None chosen: the very
 * same object.
 */
export function withNearby(only: IslandOnly | undefined, chosen: ReadonlySet<string>): IslandOnly | undefined {
  if (!only?.nearby?.length || !chosen.size) return only;
  const picked = only.nearby.filter((n) => chosen.has(n.id));
  if (!picked.length) return only;
  const taken = new Set(picked.flatMap((n) => n.apart ?? []));
  const apart = (only.apart ?? []).filter((_, i) => !taken.has(i));
  const keep = [...only.keep, ...picked.flatMap((n) => [...(n.apart ?? []).map((i) => only.apart![i]).filter(Boolean), ...(n.keep ?? [])])];
  const sea = [...(only.sea ?? []), ...picked.flatMap((n) => n.sea ?? [])];
  const freed = new Set(picked.flatMap((n) => n.leaveOut ?? []));
  const leaveOut = (only.leaveOut ?? []).filter((_, i) => !freed.has(i));
  return { ...only, keep, apart, ...(sea.length ? { sea } : {}), ...(only.leaveOut ? { leaveOut } : {}) };
}

/** The nearby small islands ticked when a list island is first chosen (`NearbyIsland.ticked`). */
export function nearbyAtFirst(only: IslandOnly | undefined): Set<string> {
  return new Set((only?.nearby ?? []).filter((n) => n.ticked).map((n) => n.id));
}

/** Map features with the border of sea added as water (rings on the OS grid), for colouring; none: the same object. */
export function withSea(f: MapFeatures, sea: XY[][] | undefined): MapFeatures {
  return sea?.length ? { ...f, shapes: [...f.shapes, { kind: "water", rings: sea }] } : f;
}
