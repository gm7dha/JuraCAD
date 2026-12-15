/**
 * The one element the strength check uses: an 8-node brick (trilinear hexahedron) that is a cube of side h, for a
 * linear elastic, isotropic material. Every voxel is the same cube, so one stiffness matrix serves them all: it's worked
 * out once for a cube of side 1 and E = 1 (`unitStiffness`), and a cube of side h with stiffness E is E·h times it.
 * 2 × 2 × 2 Gauss points integrate it exactly.
 *
 * Local nodes are numbered n = a + 2b + 4c for the corner at (a, b, c)·h, a, b, c ∈ {0, 1}; each node has 3 unknowns
 * (x, y, z movement), so the matrix is 24 × 24 (row 3n + d). Strains are [εxx, εyy, εzz, γxy, γyz, γzx].
 */

/** Gauss points in [0, 1]. */
export const GAUSS = [(1 - 1 / Math.sqrt(3)) / 2, (1 + 1 / Math.sqrt(3)) / 2];

/** The 8 Gauss points of the unit cube (ξ, η, ζ), in the order a + 2b + 4c. */
export const GAUSS_POINTS: [number, number, number][] = Array.from({ length: 8 }, (_, g) => [GAUSS[g & 1], GAUSS[(g >> 1) & 1], GAUSS[(g >> 2) & 1]]);

/** Isotropic elasticity matrix (6 × 6, row-major) for E = 1. */
export function elasticity(nu: number): Float64Array {
  const D = new Float64Array(36);
  const f = 1 / ((1 + nu) * (1 - 2 * nu));
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) D[i * 6 + j] = f * (i === j ? 1 - nu : nu);
  for (let i = 3; i < 6; i++) D[i * 6 + i] = f * (1 - 2 * nu) / 2;
  return D;
}

/** Shape function derivatives at (ξ, η, ζ) of a brick of these sides (default the unit cube): dN[n*3 + d]. */
function shapeDerivatives(x: number, y: number, z: number, size: readonly number[] = [1, 1, 1]): Float64Array {
  const dN = new Float64Array(24);
  for (let n = 0; n < 8; n++) {
    const a = n & 1, b = (n >> 1) & 1, c = (n >> 2) & 1;
    const fx = a ? x : 1 - x, fy = b ? y : 1 - y, fz = c ? z : 1 - z;
    const sx = a ? 1 : -1, sy = b ? 1 : -1, sz = c ? 1 : -1;
    dN[n * 3] = (sx * fy * fz) / size[0];
    dN[n * 3 + 1] = (fx * sy * fz) / size[1];
    dN[n * 3 + 2] = (fx * fy * sz) / size[2];
  }
  return dN;
}

/** The strain–movement matrix B (6 × 24, row-major) of the unit cube at a point: strain = B·u / h for a cube of side h. */
export function strainMatrix(x: number, y: number, z: number, size: readonly number[] = [1, 1, 1]): Float64Array {
  const dN = shapeDerivatives(x, y, z, size);
  const B = new Float64Array(6 * 24);
  for (let n = 0; n < 8; n++) {
    const nx = dN[n * 3], ny = dN[n * 3 + 1], nz = dN[n * 3 + 2];
    const c = n * 3;
    B[0 * 24 + c] = nx;
    B[1 * 24 + c + 1] = ny;
    B[2 * 24 + c + 2] = nz;
    B[3 * 24 + c] = ny;
    B[3 * 24 + c + 1] = nx;
    B[4 * 24 + c + 1] = nz;
    B[4 * 24 + c + 2] = ny;
    B[5 * 24 + c] = nz;
    B[5 * 24 + c + 2] = nx;
  }
  return B;
}

const cache = new Map<string, Float64Array>();

/**
 * The 24 × 24 stiffness (row-major) of a brick with these sides (mm) for E = 1 (multiply by E for the material). A brick
 * that's a cube of side h is h × the unit cube's (`unitStiffness`).
 */
export function brickStiffness(nu: number, size: readonly number[]): Float64Array {
  const key = `${nu}:${size.join()}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const D = elasticity(nu);
  const K = new Float64Array(576);
  const DB = new Float64Array(6 * 24);
  const volume = size[0] * size[1] * size[2];
  for (const [x, y, z] of GAUSS_POINTS) {
    const B = strainMatrix(x, y, z, size);
    DB.fill(0);
    for (let i = 0; i < 6; i++)
      for (let k = 0; k < 6; k++) {
        const d = D[i * 6 + k];
        if (!d) continue;
        for (let j = 0; j < 24; j++) DB[i * 24 + j] += d * B[k * 24 + j];
      }
    for (let r = 0; r < 24; r++)
      for (let c = 0; c < 24; c++) {
        let s = 0;
        for (let i = 0; i < 6; i++) s += B[i * 24 + r] * DB[i * 24 + c];
        K[r * 24 + c] += (s * volume) / 8;
      }
  }
  cache.set(key, K);
  return K;
}

/** The unit cube's stiffness for E = 1. */
export const unitStiffness = (nu: number) => brickStiffness(nu, [1, 1, 1]);

/** B (strain = B·u, in real units) at each corner of a brick with these sides, in local node order. */
const cornerCache = new Map<string, Float64Array[]>();
export function cornerStrains(size: readonly number[]): Float64Array[] {
  const key = size.join();
  const hit = cornerCache.get(key);
  if (hit) return hit;
  const out = Array.from({ length: 8 }, (_, n) => strainMatrix(n & 1, (n >> 1) & 1, (n >> 2) & 1, size));
  cornerCache.set(key, out);
  return out;
}

/** Von Mises stress of [σxx, σyy, σzz, τxy, τyz, τzx]. */
export function vonMises(s: ArrayLike<number>): number {
  const a = s[0] - s[1], b = s[1] - s[2], c = s[2] - s[0];
  return Math.sqrt(0.5 * (a * a + b * b + c * c) + 3 * (s[3] * s[3] + s[4] * s[4] + s[5] * s[5]));
}

