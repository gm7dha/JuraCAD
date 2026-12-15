/**
 * Turning a part's display mesh into voxels for the strength check: a regular grid of cubes, a cube being material when
 * its middle is inside the mesh (rays along +X through each row of cube middles, counting crossings — the rows are set
 * a hair off the grid so they never run exactly along a triangle's edge). Pure.
 */
import type { VoxelGrid } from "./fem";

export interface MeshData {
  vertices: ArrayLike<number>;
  /** Vertex indices, three per triangle. */
  triangles: ArrayLike<number>;
}

/** The mesh's volume (mm³, from the signed tetrahedra) and surface area (mm²). */
export function meshSize(m: MeshData): { volume: number; area: number; min: [number, number, number]; max: [number, number, number] } {
  const v = m.vertices, t = m.triangles;
  let volume = 0, area = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < v.length; i += 3)
    for (let d = 0; d < 3; d++) {
      min[d] = Math.min(min[d], v[i + d]);
      max[d] = Math.max(max[d], v[i + d]);
    }
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = 3 * t[i], b = 3 * t[i + 1], c = 3 * t[i + 2];
    const ax = v[a], ay = v[a + 1], az = v[a + 2];
    const ux = v[b] - ax, uy = v[b + 1] - ay, uz = v[b + 2] - az;
    const wx = v[c] - ax, wy = v[c + 1] - ay, wz = v[c + 2] - az;
    const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    area += Math.hypot(nx, ny, nz) / 2;
    volume += (ax * nx + ay * ny + az * nz) / 6;
  }
  return { volume: Math.abs(volume), area, min, max };
}

/** How fine the voxels are: "quick", "usual" or "fine" (about this many cubes in the part). */
export const DETAIL_CELLS = { quick: 12_000, usual: 40_000, fine: 100_000 } as const;
export type Detail = keyof typeof DETAIL_CELLS;

/** At most this many cubes, however thin the part; and at most this many in the box round it. */
export const MOST_CELLS = 120_000;
export const MOST_GRID = 6_000_000;
/** Cubes wanted across a wall (thickness ≈ 2 × volume / area). */
const ACROSS = 3;

/** The cube size for a part: about `target` cubes, finer for thin parts (within MOST_CELLS). */
export function cellSizeFor(m: MeshData, target: number = DETAIL_CELLS.usual): number {
  const { volume, area, min, max } = meshSize(m);
  if (!(volume > 0)) return 0;
  const even = Math.cbrt(volume / target);
  const thin = area > 0 ? (2 * volume) / area / ACROSS : even;
  let h = Math.min(even, thin);
  h = Math.max(h, Math.cbrt(volume / MOST_CELLS));
  const box = (max[0] - min[0]) * (max[1] - min[1]) * (max[2] - min[2]);
  if (box / h ** 3 > MOST_GRID) h = Math.cbrt(box / MOST_GRID);
  return h;
}

/** Rows of rays per cube side (so 2 × 2 per cube): how full a cube on the surface is. */
const SUB = 2;
/** Cubes less full than this are left out. */
export const LEAST_FILL = 0.12;

/**
 * The voxels of a closed mesh with bricks of about side h (exactly so many across the part's box each way): rays along +X, SUB × SUB of them through each row of cubes, give the
 * exact stretch of each ray inside the mesh, so each cube gets how full it is (`fill`); cubes at least LEAST_FILL full
 * are material. A plate 2.3 cubes thick then bends as 2.3 cubes, not 2 or 3.
 */
export function voxelise(m: MeshData, h: number): VoxelGrid {
  const { min, max } = meshSize(m);
  // A whole number of bricks each way, so a box-shaped part (or a plate 2.3 mm thick) is exactly its size.
  const n = [0, 1, 2].map((d) => Math.max(1, Math.round((max[d] - min[d]) / h)));
  const [nx, ny, nz] = n;
  const size = [0, 1, 2].map((d) => (max[d] - min[d]) / n[d] || h) as [number, number, number];
  const origin: [number, number, number] = [min[0], min[1], min[2]];
  const ry = ny * SUB, rz = nz * SUB, hy = size[1] / SUB, hz = size[2] / SUB;
  const rows: number[][] = Array.from({ length: ry * rz }, () => []);
  const dy = hy * 2.37e-4, dz = hz * 4.71e-4;
  const v = m.vertices, t = m.triangles;
  for (let i = 0; i + 2 < t.length; i += 3) {
    const a = 3 * t[i], b = 3 * t[i + 1], c = 3 * t[i + 2];
    const y0 = v[a + 1], z0 = v[a + 2], y1 = v[b + 1], z1 = v[b + 2], y2 = v[c + 1], z2 = v[c + 2];
    const det = (y1 - y0) * (z2 - z0) - (y2 - y0) * (z1 - z0);
    if (Math.abs(det) < 1e-18) continue;
    const jLo = Math.max(0, Math.ceil((Math.min(y0, y1, y2) - origin[1] - dy) / hy - 0.5));
    const jHi = Math.min(ry - 1, Math.floor((Math.max(y0, y1, y2) - origin[1] - dy) / hy - 0.5));
    const kLo = Math.max(0, Math.ceil((Math.min(z0, z1, z2) - origin[2] - dz) / hz - 0.5));
    const kHi = Math.min(rz - 1, Math.floor((Math.max(z0, z1, z2) - origin[2] - dz) / hz - 0.5));
    for (let k = kLo; k <= kHi; k++) {
      const pz = origin[2] + (k + 0.5) * hz + dz;
      for (let j = jLo; j <= jHi; j++) {
        const py = origin[1] + (j + 0.5) * hy + dy;
        // Barycentric in the y-z plane.
        const s = ((py - y0) * (z2 - z0) - (y2 - y0) * (pz - z0)) / det;
        const w = ((y1 - y0) * (pz - z0) - (py - y0) * (z1 - z0)) / det;
        if (s < 0 || w < 0 || s + w > 1) continue;
        rows[j + ry * k].push(v[a] + s * (v[b] - v[a]) + w * (v[c] - v[a]));
      }
    }
  }
  const fill = new Float32Array(nx * ny * nz);
  const sx = size[0];
  const share = 1 / (SUB * SUB);
  for (let r = 0; r < rows.length; r++) {
    const xs = rows[r];
    if (xs.length < 2) continue;
    xs.sort((p, q) => p - q);
    // Shared edges can be crossed twice in one place: count one.
    const u: number[] = [];
    for (const x of xs) if (!u.length || x - u[u.length - 1] > sx * 1e-7) u.push(x);
    const j = Math.floor((r % ry) / SUB), k = Math.floor(Math.floor(r / ry) / SUB);
    for (let q = 0; q + 1 < u.length; q += 2) {
      const x0 = (u[q] - origin[0]) / sx, x1 = (u[q + 1] - origin[0]) / sx;
      for (let i = Math.max(0, Math.floor(x0)); i <= Math.min(nx - 1, Math.floor(x1)); i++) {
        const len = Math.min(x1, i + 1) - Math.max(x0, i);
        if (len > 0) fill[i + nx * (j + ny * k)] += len * share;
      }
    }
  }
  const solid = new Uint8Array(nx * ny * nz);
  for (let c = 0; c < fill.length; c++) {
    if (fill[c] > 1) fill[c] = 1;
    if (fill[c] >= LEAST_FILL) solid[c] = 1;
    else fill[c] = 0;
  }
  return { origin, size, nx, ny, nz, solid, fill };
}

/** Face-connected pieces of the voxels: a piece number per cell (-1 = empty) and how many pieces. */
export function voxelPieces(g: VoxelGrid): { piece: Int32Array; count: number } {
  const { nx, ny, nz, solid } = g;
  const piece = new Int32Array(solid.length).fill(-1);
  let count = 0;
  const stack: number[] = [];
  for (let start = 0; start < solid.length; start++) {
    if (!solid[start] || piece[start] >= 0) continue;
    piece[start] = count;
    stack.push(start);
    while (stack.length) {
      const c = stack.pop()!;
      const i = c % nx, j = Math.floor(c / nx) % ny, k = Math.floor(c / (nx * ny));
      const look = (ii: number, jj: number, kk: number) => {
        if (ii < 0 || jj < 0 || kk < 0 || ii >= nx || jj >= ny || kk >= nz) return;
        const q = ii + nx * (jj + ny * kk);
        if (solid[q] && piece[q] < 0) {
          piece[q] = count;
          stack.push(q);
        }
      };
      look(i - 1, j, k);
      look(i + 1, j, k);
      look(i, j - 1, k);
      look(i, j + 1, k);
      look(i, j, k - 1);
      look(i, j, k + 1);
    }
    count++;
  }
  return { piece, count };
}
