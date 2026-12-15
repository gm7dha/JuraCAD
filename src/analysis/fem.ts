/**
 * The strength check's solver: linear elastic bricks on a voxel grid (hexElement.ts), K·u = f solved by conjugate
 * gradients with a geometric multigrid V-cycle as the preconditioner — plain Jacobi would need thousands of steps on a
 * slender part, the V-cycle a few dozen.
 *
 * Levels: level 0 is the voxels; each coarser level merges 2 × 2 × 2 cells into one, whose stiffness is the brick of twice
 * the size scaled by how full it is (`factor` = Σ children's factors / 4, as a cube's stiffness grows with its side). A
 * coarse node is held when any fine node it passes movement to is held (so a small support never vanishes). Fine nodes take
 * the coarse movement by trilinear interpolation (P); the residual goes down by Pᵀ. Damped Jacobi smooths before and after
 * (the same number of times, so the V-cycle is symmetric, as CG needs); the coarsest level is solved exactly (dense
 * Cholesky) when it's small enough. Level 0's product uses a 27-point stencil per node (the bricks round it are all the
 * same, so one stencil per pattern of neighbouring bricks), coarse levels go brick by brick.
 *
 * Everything is pure: no DOM, no worker; `solveVoxels` takes a stop check and a progress callback.
 */
import { brickStiffness, cornerStrains, elasticity, vonMises } from "./hexElement";

/** A voxel model: `solid[i + nx·(j + ny·k)]` = the brick at origin + (i, j, k)·size is material. */
export interface VoxelGrid {
  origin: [number, number, number];
  /** Each brick's sides (mm): about the same each way, set so the part's box is a whole number of bricks. */
  size: [number, number, number];
  nx: number;
  ny: number;
  nz: number;
  solid: Uint8Array;
  /** How full each material cube is (0…1; missing = all full): cubes on the surface take that share of the stiffness. */
  fill?: Float32Array;
}

export interface SolveInput {
  grid: VoxelGrid;
  /** Young's modulus (N/mm² = MPa) and Poisson's ratio. */
  E: number;
  nu: number;
  /** Grid node index → held (all three directions). Node index = i + (nx+1)·(j + (ny+1)·k). */
  fixedNodes: Set<number> | number[];
  /** Grid node index → force (N), x/y/z. */
  loads: Map<number, [number, number, number]>;
  /** Stop when the residual has fallen this far (relative). */
  tolerance?: number;
  maxIterations?: number;
}

export interface SolveProgress {
  stage: "setup" | "solve" | "stress";
  iteration?: number;
  /** 0…1, roughly. */
  share: number;
}

export interface SolveResult {
  /** Active nodes' grid indices (compact order). */
  nodes: Int32Array;
  /** Movement per active node (mm), x/y/z. */
  u: Float64Array;
  /** Von Mises stress per active node (MPa), averaged from the bricks round it. */
  nodeStress: Float64Array;
  /** Active cells' grid indices and each one's von Mises stress (mean of its corners). */
  cells: Int32Array;
  cellStress: Float64Array;
  iterations: number;
  residual: number;
  converged: boolean;
}

export class Stopped extends Error {
  constructor() {
    super("Stopped");
  }
}

/** One multigrid level. */
interface Level {
  nx: number;
  ny: number;
  nz: number;
  /** Compact node count. */
  N: number;
  /** Grid node index → compact (-1 = none). */
  nodeOf: Int32Array;
  /** Compact → grid node index. */
  nodes: Int32Array;
  /** Active cells (grid cell index) and their 8 compact nodes. */
  cells: Int32Array;
  cellNodes: Int32Array;
  /** Level 0: each brick's stiffness = factor × the unit cube's. */
  factor: Float64Array;
  /** Coarser levels: each brick's own 24 × 24 stiffness (Galerkin: Pᵀ K P of its children), shared between full bricks. */
  mats?: Float64Array[];
  matOf?: Int32Array;
  fixed: Uint8Array;
  diagInv: Float64Array;
  /** Each node's 3 × 3 diagonal block, inverted (0 where held): the smoother. */
  blockInv: Float64Array;
  omega: number;
  /** Level 0 only: 27 neighbours per node (-1 = none), the pattern of bricks round each node, the shared factor. */
  nb?: Int32Array;
  mask?: Uint8Array;
  fineFactor?: number;
  /** Level 0: bricks not quite full (their factor differs from fineFactor), put right after the stencil. */
  partial?: Int32Array;
  /** Movement passed down from the next coarser level: 8 parents per node (index, weight). */
  pIdx?: Int32Array;
  pW?: Float64Array;
  /** Coarsest: Cholesky factor of the free unknowns. */
  chol?: { L: Float64Array; n: number; free: Int32Array };
}

const MOST_DENSE = 2400;

const stencils = new WeakMap<Float64Array, Float64Array[]>();
/** 27 × 9 stencils (3 × 3 blocks, row-major), by the pattern of bricks round a node (bit x + 2y + 4z), for brick matrix K. */
function stencilTable(K: Float64Array): Float64Array[] {
  const hit = stencils.get(K);
  if (hit) return hit;
  const table: Float64Array[] = [];
  for (let mask = 0; mask < 256; mask++) {
    const S = new Float64Array(27 * 9);
    for (let bit = 0; bit < 8; bit++) {
      if (!(mask & (1 << bit))) continue;
      const dx = bit & 1, dy = (bit >> 1) & 1, dz = (bit >> 2) & 1;
      const l = 1 - dx + 2 * (1 - dy) + 4 * (1 - dz);
      for (let m = 0; m < 8; m++) {
        const a = m & 1, b = (m >> 1) & 1, c = (m >> 2) & 1;
        const o = dx + a + 3 * (dy + b) + 9 * (dz + c);
        for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) S[o * 9 + i * 3 + j] += K[(3 * l + i) * 24 + 3 * m + j];
      }
    }
    table.push(S);
  }
  stencils.set(K, table);
  return table;
}

/** A brick's stiffness: a matrix and the number it's scaled by. */
function brick(L: Level, c: number, K: Float64Array): [Float64Array, number] {
  return L.mats ? [L.mats[L.matOf![c]], 1] : [K, L.factor[c]];
}

/** y += f · M · u_e for brick c. */
function addBrick(L: Level, c: number, M: Float64Array, f: number, x: Float64Array, y: Float64Array, ue: Float64Array): void {
  for (let a = 0; a < 8; a++) {
    const m = L.cellNodes[c * 8 + a];
    ue[3 * a] = x[3 * m];
    ue[3 * a + 1] = x[3 * m + 1];
    ue[3 * a + 2] = x[3 * m + 2];
  }
  for (let r = 0; r < 24; r++) {
    let s = 0;
    const row = r * 24;
    for (let k = 0; k < 24; k++) s += M[row + k] * ue[k];
    y[3 * L.cellNodes[c * 8 + ((r / 3) | 0)] + (r % 3)] += f * s;
  }
}

/** y = A·x on a level (held rows set to 0; x must be 0 there). */
function apply(L: Level, K: Float64Array, x: Float64Array, y: Float64Array): void {
  const ue = new Float64Array(24);
  if (L.nb) {
    // Every brick as if full (one stencil per pattern of bricks round a node), then the part-full ones put right.
    const nb = L.nb, mask = L.mask!, f = L.fineFactor!;
    const table = stencilTable(K);
    for (let n = 0; n < L.N; n++) {
      const S = table[mask[n]];
      let s0 = 0, s1 = 0, s2 = 0;
      const base = n * 27;
      for (let o = 0; o < 27; o++) {
        const m = nb[base + o];
        if (m < 0) continue;
        const x0 = x[3 * m], x1 = x[3 * m + 1], x2 = x[3 * m + 2];
        if (x0 === 0 && x1 === 0 && x2 === 0) continue;
        const k = o * 9;
        s0 += S[k] * x0 + S[k + 1] * x1 + S[k + 2] * x2;
        s1 += S[k + 3] * x0 + S[k + 4] * x1 + S[k + 5] * x2;
        s2 += S[k + 6] * x0 + S[k + 7] * x1 + S[k + 8] * x2;
      }
      y[3 * n] = f * s0;
      y[3 * n + 1] = f * s1;
      y[3 * n + 2] = f * s2;
    }
    const part = L.partial!;
    for (let q = 0; q < part.length; q++) {
      const c = part[q];
      addBrick(L, c, K, L.factor[c] - f, x, y, ue);
    }
  } else {
    y.fill(0);
    for (let c = 0; c < L.cells.length; c++) {
      const [M, f] = brick(L, c, K);
      addBrick(L, c, M, f, x, y, ue);
    }
  }
  for (let n = 0; n < L.N; n++) if (L.fixed[n]) y[3 * n] = y[3 * n + 1] = y[3 * n + 2] = 0;
}

/** Build a level's node numbering and brick list from its cells and factors. */
function makeLevel(nx: number, ny: number, nz: number, cellList: number[], factors: number[]): Level {
  const gx = nx + 1, gy = ny + 1;
  const nodeOf = new Int32Array(gx * gy * (nz + 1)).fill(-1);
  const nodes: number[] = [];
  const cellNodes = new Int32Array(cellList.length * 8);
  cellList.forEach((cell, c) => {
    const i = cell % nx, j = Math.floor(cell / nx) % ny, k = Math.floor(cell / (nx * ny));
    for (let a = 0; a < 8; a++) {
      const g = i + (a & 1) + gx * (j + ((a >> 1) & 1) + gy * (k + ((a >> 2) & 1)));
      if (nodeOf[g] < 0) {
        nodeOf[g] = nodes.length;
        nodes.push(g);
      }
      cellNodes[c * 8 + a] = nodeOf[g];
    }
  });
  const N = nodes.length;
  return {
    nx,
    ny,
    nz,
    N,
    nodeOf,
    nodes: Int32Array.from(nodes),
    cells: Int32Array.from(cellList),
    cellNodes,
    factor: Float64Array.from(factors),
    fixed: new Uint8Array(N),
    diagInv: new Float64Array(3 * N),
    blockInv: new Float64Array(9 * N),
    omega: 0.6,
  };
}

/** Each unknown's 1 / diagonal (0 where held), for the smoother. */
function setDiagonal(L: Level, K: Float64Array): void {
  const d = new Float64Array(3 * L.N);
  for (let c = 0; c < L.cells.length; c++) {
    const [M, f] = brick(L, c, K);
    for (let r = 0; r < 24; r++) d[3 * L.cellNodes[c * 8 + ((r / 3) | 0)] + (r % 3)] += f * M[r * 25];
  }
  for (let i = 0; i < d.length; i++) L.diagInv[i] = L.fixed[(i / 3) | 0] || !(d[i] > 0) ? 0 : 1 / d[i];
  const blk = new Float64Array(9 * L.N);
  for (let c = 0; c < L.cells.length; c++) {
    const [M, f] = brick(L, c, K);
    for (let a = 0; a < 8; a++) {
      const n = L.cellNodes[c * 8 + a];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) blk[9 * n + 3 * i + j] += f * M[(3 * a + i) * 24 + 3 * a + j];
    }
  }
  for (let n = 0; n < L.N; n++) {
    if (L.fixed[n]) continue;
    const b = blk.subarray(9 * n, 9 * n + 9);
    const [a0, a1, a2, b0, b1, b2, c0, c1, c2] = b;
    const det = a0 * (b1 * c2 - b2 * c1) - a1 * (b0 * c2 - b2 * c0) + a2 * (b0 * c1 - b1 * c0);
    if (!(Math.abs(det) > 0)) continue;
    const o = L.blockInv;
    o[9 * n] = (b1 * c2 - b2 * c1) / det;
    o[9 * n + 1] = (a2 * c1 - a1 * c2) / det;
    o[9 * n + 2] = (a1 * b2 - a2 * b1) / det;
    o[9 * n + 3] = (b2 * c0 - b0 * c2) / det;
    o[9 * n + 4] = (a0 * c2 - a2 * c0) / det;
    o[9 * n + 5] = (a2 * b0 - a0 * b2) / det;
    o[9 * n + 6] = (b0 * c1 - b1 * c0) / det;
    o[9 * n + 7] = (a1 * c0 - a0 * c1) / det;
    o[9 * n + 8] = (a0 * b1 - a1 * b0) / det;
  }
}

/** z (+)= ω·B⁻¹·r, B = the nodes' 3 × 3 diagonal blocks. */
function blockSmooth(L: Level, r: Float64Array, z: Float64Array, w: number, add: boolean): void {
  const B = L.blockInv;
  for (let n = 0; n < L.N; n++) {
    const r0 = r[3 * n], r1 = r[3 * n + 1], r2 = r[3 * n + 2];
    const k = 9 * n;
    const a = w * (B[k] * r0 + B[k + 1] * r1 + B[k + 2] * r2);
    const b = w * (B[k + 3] * r0 + B[k + 4] * r1 + B[k + 5] * r2);
    const c = w * (B[k + 6] * r0 + B[k + 7] * r1 + B[k + 8] * r2);
    if (add) {
      z[3 * n] += a;
      z[3 * n + 1] += b;
      z[3 * n + 2] += c;
    } else {
      z[3 * n] = a;
      z[3 * n + 1] = b;
      z[3 * n + 2] = c;
    }
  }
}

/** The largest eigenvalue of D⁻¹A, by a few power steps, for the smoother's damping. */
function smootherDamping(L: Level, K: Float64Array): number {
  const n = 3 * L.N;
  let x = new Float64Array(n);
  let seed = 12345;
  for (let i = 0; i < n; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    x[i] = L.diagInv[i] ? seed / 0x7fffffff - 0.5 : 0;
  }
  const y = new Float64Array(n);
  let lambda = 2;
  for (let it = 0; it < 12; it++) {
    let norm = 0;
    for (let i = 0; i < n; i++) norm += x[i] * x[i];
    norm = Math.sqrt(norm);
    if (!(norm > 0)) break;
    for (let i = 0; i < n; i++) x[i] /= norm;
    apply(L, K, x, y);
    let s = 0;
    const by = y.slice();
    blockSmooth(L, by, y, 1, false);
    for (let i = 0; i < n; i++) s += x[i] * y[i];
    lambda = s;
    const t = x;
    x = y.slice();
    t.fill(0);
  }
  return 1.5 / Math.max(lambda * 1.05, 1e-30);
}

/** Dense Cholesky of the coarsest level (null when it's too big). A pivot that comes out ~0 holds that unknown still. */
function denseCholesky(L: Level, K: Float64Array): Level["chol"] {
  const free: number[] = [];
  const at = new Int32Array(3 * L.N).fill(-1);
  for (let n = 0; n < L.N; n++)
    if (!L.fixed[n])
      for (let d = 0; d < 3; d++) {
        at[3 * n + d] = free.length;
        free.push(3 * n + d);
      }
  const n = free.length;
  if (n > MOST_DENSE || n === 0) return n === 0 ? { L: new Float64Array(0), n: 0, free: new Int32Array(0) } : undefined;
  const A = new Float64Array(n * n);
  for (let c = 0; c < L.cells.length; c++) {
    const [M, f] = brick(L, c, K);
    for (let r = 0; r < 24; r++) {
      const gr = at[3 * L.cellNodes[c * 8 + ((r / 3) | 0)] + (r % 3)];
      if (gr < 0) continue;
      for (let k = 0; k < 24; k++) {
        const gk = at[3 * L.cellNodes[c * 8 + ((k / 3) | 0)] + (k % 3)];
        if (gk >= 0) A[gr * n + gk] += f * M[r * 24 + k];
      }
    }
  }
  let biggest = 0;
  for (let i = 0; i < n; i++) biggest = Math.max(biggest, A[i * n + i]);
  for (let j = 0; j < n; j++) {
    let d = A[j * n + j];
    for (let k = 0; k < j; k++) d -= A[j * n + k] * A[j * n + k];
    if (!(d > biggest * 1e-11)) {
      // A loose unknown (nothing holds it here): keep it still.
      for (let k = 0; k < j; k++) A[j * n + k] = 0;
      A[j * n + j] = 1;
      for (let i = j + 1; i < n; i++) A[i * n + j] = 0;
      continue;
    }
    const djj = Math.sqrt(d);
    A[j * n + j] = djj;
    for (let i = j + 1; i < n; i++) {
      let s = A[i * n + j];
      for (let k = 0; k < j; k++) s -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = s / djj;
    }
  }
  return { L: A, n, free: Int32Array.from(free) };
}

function choleskySolve(ch: NonNullable<Level["chol"]>, r: Float64Array, z: Float64Array): void {
  const { L, n, free } = ch;
  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = r[free[i]];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
    y[i] = s / L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * y[k];
    y[i] = s / L[i * n + i];
  }
  z.fill(0);
  for (let i = 0; i < n; i++) z[free[i]] = y[i];
}

/** Shares of a coarse brick's corner m at the corners a of its child at place b, for halving by `s` each way. */
const shareCache = new Map<string, Float64Array>();
export function shareTable(s: number[]): Float64Array {
  const key = s.join();
  const hit = shareCache.get(key);
  if (hit) return hit;
  const places = s[0] * s[1] * s[2];
  const w = new Float64Array(places * 64);
  for (let b = 0; b < places; b++) {
    const off = [b % s[0], Math.floor(b / s[0]) % s[1], Math.floor(b / (s[0] * s[1]))];
    for (let a = 0; a < 8; a++)
      for (let m = 0; m < 8; m++) {
        let v = 1;
        for (let d = 0; d < 3; d++) {
          const t = (off[d] + ((a >> d) & 1)) / s[d];
          v *= (m >> d) & 1 ? t : 1 - t;
        }
        w[(b * 8 + a) * 8 + m] = v;
      }
  }
  shareCache.set(key, w);
  return w;
}

/** Which ways (x, y, z) to halve a level: every way it's more than one brick across. (Halving only the thick ways was
 * tried: a thin plate's coarse bricks then grow flat and the smoother copes far worse.) */
function coarsening(L: Level): number[] {
  return [L.nx, L.ny, L.nz].map((d) => (d >= 2 ? 2 : 1));
}

/** M += f · Pᵀ·Mc·P for a child brick at place b (P maps the coarse brick's 24 unknowns to the child's). */
export function galerkinAdd(M: Float64Array, Mc: Float64Array, f: number, share: Float64Array, b: number): void {
  // T = Mc·P (24 × 24), then M += Pᵀ·T.
  const T = new Float64Array(576);
  for (let r = 0; r < 24; r++)
    for (let a = 0; a < 8; a++) {
      const base = r * 24 + 3 * a;
      const v0 = Mc[base], v1 = Mc[base + 1], v2 = Mc[base + 2];
      if (v0 === 0 && v1 === 0 && v2 === 0) continue;
      for (let m = 0; m < 8; m++) {
        const w = share[(b * 8 + a) * 8 + m];
        if (!w) continue;
        T[r * 24 + 3 * m] += w * v0;
        T[r * 24 + 3 * m + 1] += w * v1;
        T[r * 24 + 3 * m + 2] += w * v2;
      }
    }
  for (let a = 0; a < 8; a++)
    for (let m = 0; m < 8; m++) {
      const w = share[(b * 8 + a) * 8 + m] * f;
      if (!w) continue;
      for (let i = 0; i < 3; i++) {
        const src = (3 * a + i) * 24, dst = (3 * m + i) * 24;
        for (let c = 0; c < 24; c++) M[dst + c] += w * T[src + c];
      }
    }
}

/** The levels: voxels, then coarser and coarser until small or a single brick across. */
function buildLevels(input: SolveInput, report: (p: SolveProgress) => void): Level[] {
  const { grid, E, nu } = input;
  const { nx, ny, nz } = grid;
  const K = brickStiffness(nu, grid.size);
  const cellList: number[] = [];
  for (let c = 0; c < grid.solid.length; c++) if (grid.solid[c]) cellList.push(c);
  const fine = makeLevel(nx, ny, nz, cellList, cellList.map((c) => E * (grid.fill ? Math.min(1, grid.fill[c]) : 1)));
  const fixedList = Array.isArray(input.fixedNodes) ? input.fixedNodes : [...input.fixedNodes];
  for (const g of fixedList) {
    const n = fine.nodeOf[g];
    if (n >= 0) fine.fixed[n] = 1;
  }
  // Level 0's stencil: neighbours and the bricks round each node.
  const gx = nx + 1, gy = ny + 1, gz = nz + 1;
  const nb = new Int32Array(fine.N * 27).fill(-1);
  const mask = new Uint8Array(fine.N);
  for (let n = 0; n < fine.N; n++) {
    const g = fine.nodes[n];
    const i = g % gx, j = Math.floor(g / gx) % gy, k = Math.floor(g / (gx * gy));
    for (let o = 0; o < 27; o++) {
      const ii = i + (o % 3) - 1, jj = j + (Math.floor(o / 3) % 3) - 1, kk = k + Math.floor(o / 9) - 1;
      if (ii < 0 || jj < 0 || kk < 0 || ii >= gx || jj >= gy || kk >= gz) continue;
      nb[n * 27 + o] = fine.nodeOf[ii + gx * (jj + gy * kk)];
    }
    let m = 0;
    for (let bit = 0; bit < 8; bit++) {
      const ci = i - 1 + (bit & 1), cj = j - 1 + ((bit >> 1) & 1), ck = k - 1 + ((bit >> 2) & 1);
      if (ci < 0 || cj < 0 || ck < 0 || ci >= nx || cj >= ny || ck >= nz) continue;
      if (grid.solid[ci + nx * (cj + ny * ck)]) m |= 1 << bit;
    }
    mask[n] = m;
  }
  fine.nb = nb;
  fine.mask = mask;
  fine.fineFactor = E;
  const partial: number[] = [];
  for (let c = 0; c < fine.cells.length; c++) if (fine.factor[c] !== E) partial.push(c);
  fine.partial = Int32Array.from(partial);
  const levels = [fine];
  // Full bricks share one matrix per level (level 0's is E·K, id -1), the rest each have their own.
  let fullBefore: { id: number; M: Float64Array } = { id: -1, M: K.map((v) => v * E) };
  report({ stage: "setup", share: 0.02 });
  for (let depth = 0; depth < 12; depth++) {
    const L = levels[levels.length - 1];
    if (3 * L.N <= MOST_DENSE * 0.6 || (L.nx === 1 && L.ny === 1 && L.nz === 1)) break;
    // Halve each way the part is thick, but not across thin walls (a plate 3 cubes thick stays 3 thick): bricks one
    // cube thick can't bend well, so a coarse level that halved the wall would be a poor guide.
    const sc = coarsening(L);
    const [sx, sy, sz] = sc;
    const cx = Math.ceil(L.nx / sx), cy = Math.ceil(L.ny / sy), cz = Math.ceil(L.nz / sz);
    const places = sx * sy * sz;
    // Each coarse brick's children, by their place in it (x + sx·(y + sy·z)).
    const children = new Map<number, number[]>();
    for (let c = 0; c < L.cells.length; c++) {
      const cell = L.cells[c];
      const i = cell % L.nx, j = Math.floor(cell / L.nx) % L.ny, k = Math.floor(cell / (L.nx * L.ny));
      const cc = Math.floor(i / sx) + cx * (Math.floor(j / sy) + cy * Math.floor(k / sz));
      let list = children.get(cc);
      if (!list) children.set(cc, (list = new Array<number>(places).fill(-1)));
      list[(i % sx) + sx * ((j % sy) + sy * (k % sz))] = c;
    }
    const keys = [...children.keys()].sort((p, q) => p - q);
    const C = makeLevel(cx, cy, cz, keys, keys.map(() => 1));
    const share = shareTable(sc);
    // Galerkin: a coarse brick's stiffness = Σ Pᵀ K_child P over its children (P = its trilinear share to their corners).
    const mats: Float64Array[] = [];
    const matOf = new Int32Array(keys.length);
    const fullId = (c: number) => (L.mats ? (L.mats[L.matOf![c]] === fullBefore.M ? fullBefore.id : -2) : L.factor[c] === E ? -1 : -2);
    let fullNow: Float64Array | null = null;
    keys.forEach((key, q) => {
      const list = children.get(key)!;
      const allFull = list.every((c) => c >= 0 && fullId(c) === fullBefore.id);
      if (allFull && fullNow) {
        matOf[q] = -1;
        return;
      }
      const M = new Float64Array(576);
      list.forEach((c, b) => {
        if (c < 0) return;
        const [Mc, f] = brick(L, c, K);
        galerkinAdd(M, Mc, f, share, b);
      });
      if (allFull) {
        fullNow = M;
        matOf[q] = -1;
        return;
      }
      matOf[q] = mats.length;
      mats.push(M);
    });
    // The shared full brick goes last; -1 points at it.
    if (fullNow) {
      for (let q = 0; q < matOf.length; q++) if (matOf[q] < 0) matOf[q] = mats.length;
      mats.push(fullNow);
    }
    C.mats = mats;
    C.matOf = matOf;
    fullBefore = { id: 0, M: fullNow ?? new Float64Array(0) };
    // Movement from C to L: trilinear (or straight across, along a way not halved).
    const lgx = L.nx + 1, lgy = L.ny + 1, cgx = cx + 1, cgy = cy + 1;
    const pIdx = new Int32Array(L.N * 8);
    const pW = new Float64Array(L.N * 8);
    const per = (v: number, s: number): [number, number][] =>
      s === 1 ? [[v, 1]] : v % 2 === 0 ? [[v / 2, 1]] : [[(v - 1) / 2, 0.5], [(v + 1) / 2, 0.5]];
    for (let n = 0; n < L.N; n++) {
      const g = L.nodes[n];
      const i = g % lgx, j = Math.floor(g / lgx) % lgy, k = Math.floor(g / (lgx * lgy));
      let s = 0;
      for (const [a, wa] of per(i, sx))
        for (const [b, wb] of per(j, sy))
          for (const [c, wc] of per(k, sz)) {
            const m = C.nodeOf[a + cgx * (b + cgy * c)];
            if (m < 0) continue;
            pIdx[n * 8 + s] = m;
            pW[n * 8 + s] = wa * wb * wc;
            if (L.fixed[n]) C.fixed[m] = 1;
            s++;
          }
    }
    L.pIdx = pIdx;
    L.pW = pW;
    levels.push(C);
  }
  for (const L of levels) {
    setDiagonal(L, K);
    L.omega = smootherDamping(L, K);
  }
  const last = levels[levels.length - 1];
  last.chol = denseCholesky(last, K);
  report({ stage: "setup", share: 0.08 });
  return levels;
}

/** One V-cycle from level `l`: z ≈ A⁻¹ r. */
function vcycle(levels: Level[], l: number, K: Float64Array, r: Float64Array, z: Float64Array, work: Float64Array[][]): void {
  const L = levels[l];
  if (l === levels.length - 1 && L.chol) {
    choleskySolve(L.chol, r, z);
    return;
  }
  const [t, res, rc, zc] = work[l];
  const sweeps = l === levels.length - 1 ? 30 : SWEEPS;
  z.fill(0);
  const smooth = () => {
    apply(L, K, z, t);
    for (let i = 0; i < z.length; i++) t[i] = r[i] - t[i];
    blockSmooth(L, t, z, L.omega, true);
  };
  // First sweep from z = 0 needs no product.
  blockSmooth(L, r, z, L.omega, false);
  for (let s = 1; s < sweeps; s++) smooth();
  if (l === levels.length - 1) {
    for (let s = 0; s < sweeps; s++) smooth();
    return;
  }
  apply(L, K, z, t);
  for (let i = 0; i < z.length; i++) res[i] = r[i] - t[i];
  const C = levels[l + 1];
  rc.fill(0);
  const pIdx = L.pIdx!, pW = L.pW!;
  for (let n = 0; n < L.N; n++) {
    for (let s = 0; s < 8; s++) {
      const w = pW[n * 8 + s];
      if (!w) continue;
      const m = pIdx[n * 8 + s];
      rc[3 * m] += w * res[3 * n];
      rc[3 * m + 1] += w * res[3 * n + 1];
      rc[3 * m + 2] += w * res[3 * n + 2];
    }
  }
  for (let m = 0; m < C.N; m++) if (C.fixed[m]) rc[3 * m] = rc[3 * m + 1] = rc[3 * m + 2] = 0;
  vcycle(levels, l + 1, K, rc, zc, work);
  if (GAMMA > 1 && l + 1 < levels.length - 1) {
    // W-cycle: once more on the coarse level, on what's left.
    const [t2, , , ] = work[l + 1];
    const extra = work[l][4], left = work[l][5];
    apply(C, K, zc, t2);
    for (let i = 0; i < rc.length; i++) left[i] = rc[i] - t2[i];
    vcycle(levels, l + 1, K, left, extra, work);
    for (let i = 0; i < zc.length; i++) zc[i] += extra[i];
  }
  for (let n = 0; n < L.N; n++) {
    if (L.fixed[n]) continue;
    for (let s = 0; s < 8; s++) {
      const w = pW[n * 8 + s];
      if (!w) continue;
      const m = pIdx[n * 8 + s];
      z[3 * n] += w * zc[3 * m];
      z[3 * n + 1] += w * zc[3 * m + 1];
      z[3 * n + 2] += w * zc[3 * m + 2];
    }
  }
  for (let s = 0; s < sweeps; s++) smooth();
}

/** Smoothing sweeps before and after each coarse correction; coarse levels are visited twice (a W-cycle), which keeps
 * thin plates — where a coarse brick can't bend as the fine ones do — to a few dozen steps. */
const SWEEPS = 1;
const GAMMA = 2;

const dot = (a: Float64Array, b: Float64Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Solve and work out the stresses. Throws `Stopped` when `stop()` says so. */
export function solveVoxels(input: SolveInput, report: (p: SolveProgress) => void = () => {}, stop: () => boolean = () => false): SolveResult {
  const { grid, E, nu } = input;
  const K = brickStiffness(nu, grid.size);
  const levels = buildLevels(input, report);
  const L = levels[0];
  const n3 = 3 * L.N;
  const f = new Float64Array(n3);
  for (const [g, F] of input.loads) {
    const n = L.nodeOf[g];
    if (n < 0 || L.fixed[n]) continue;
    f[3 * n] += F[0];
    f[3 * n + 1] += F[1];
    f[3 * n + 2] += F[2];
  }
  const work = levels.map((lv, li) => [0, 1, 2, 3, 4, 5].map((q) => new Float64Array(q < 2 ? 3 * lv.N : 3 * (levels[li + 1]?.N ?? 0))));
  const u = new Float64Array(n3);
  const r = f.slice();
  const z = new Float64Array(n3);
  const Ap = new Float64Array(n3);
  const fNorm = Math.sqrt(dot(f, f));
  const tol = input.tolerance ?? 1e-5;
  const most = input.maxIterations ?? 400;
  let iterations = 0;
  let residual = fNorm > 0 ? 1 : 0;
  if (fNorm > 0) {
    vcycle(levels, 0, K, r, z, work);
    const p = z.slice();
    let rz = dot(r, z);
    const startLog = Math.log10(1);
    const goalLog = Math.log10(tol);
    for (iterations = 1; iterations <= most; iterations++) {
      if (stop()) throw new Stopped();
      apply(L, K, p, Ap);
      const pAp = dot(p, Ap);
      if (!(pAp > 0)) break;
      const alpha = rz / pAp;
      for (let i = 0; i < n3; i++) {
        u[i] += alpha * p[i];
        r[i] -= alpha * Ap[i];
      }
      residual = Math.sqrt(dot(r, r)) / fNorm;
      report({ stage: "solve", iteration: iterations, share: 0.1 + 0.8 * Math.min(1, Math.max(0, (Math.log10(residual) - startLog) / (goalLog - startLog))) });
      if (residual < tol) break;
      vcycle(levels, 0, K, r, z, work);
      const rzNew = dot(r, z);
      const beta = rzNew / rz;
      rz = rzNew;
      for (let i = 0; i < n3; i++) p[i] = z[i] + beta * p[i];
    }
  }
  report({ stage: "stress", share: 0.92 });
  const D = elasticity(nu);
  const sum = new Float64Array(L.N);
  const count = new Uint8Array(L.N);
  const cellStress = new Float64Array(L.cells.length);
  const ue = new Float64Array(24);
  const eps = new Float64Array(6);
  const sig = new Float64Array(6);
  const scale = E;
  const CORNER_B = cornerStrains(grid.size);
  for (let c = 0; c < L.cells.length; c++) {
    for (let a = 0; a < 8; a++) {
      const m = L.cellNodes[c * 8 + a];
      ue[3 * a] = u[3 * m];
      ue[3 * a + 1] = u[3 * m + 1];
      ue[3 * a + 2] = u[3 * m + 2];
    }
    let mean = 0;
    for (let a = 0; a < 8; a++) {
      const B = CORNER_B[a];
      for (let i = 0; i < 6; i++) {
        let s = 0;
        for (let k = 0; k < 24; k++) s += B[i * 24 + k] * ue[k];
        eps[i] = s;
      }
      for (let i = 0; i < 6; i++) {
        let s = 0;
        for (let k = 0; k < 6; k++) s += D[i * 6 + k] * eps[k];
        sig[i] = s * scale;
      }
      const vm = vonMises(sig);
      mean += vm / 8;
      const m = L.cellNodes[c * 8 + a];
      sum[m] += vm;
      count[m]++;
    }
    cellStress[c] = mean;
  }
  const nodeStress = new Float64Array(L.N);
  for (let n = 0; n < L.N; n++) nodeStress[n] = count[n] ? sum[n] / count[n] : 0;
  report({ stage: "stress", share: 1 });
  return { nodes: L.nodes, u, nodeStress, cells: L.cells, cellStress, iterations, residual, converged: residual < tol * 10 };
}
