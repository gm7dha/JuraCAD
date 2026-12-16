/**
 * The strength check (a simple, friendly cousin of Onshape's Simulation, for 3D printed parts): a part's display mesh is
 * turned into voxels (voxelise.ts), held still where faces are picked to be fixed, pushed where faces carry a force, and
 * solved as a linear elastic solid (fem.ts). Out come how far it bends, the highest stress against the material's
 * strength as a safety factor in plain words, colours for the view (stress, and the bent shape) on the mesh's own
 * vertices, and a hint where it's weakest. Pure: the app runs it in a worker (src/app/strength.worker.ts).
 *
 * Held nodes: the grid nodes within `HOLD_REACH`·h of points spread over the fixed faces (every h/3), on cubes that are
 * material — the layer of nodes on the face, not one cube deeper. Loads: each such point carries its share of the force
 * (by area) to the nearest material node. Pushing/pulling goes along each triangle's normal (a pressure); X/Y/Z push the
 * same way everywhere.
 */
import { solveVoxels, type SolveProgress, type VoxelGrid } from "./fem";
import { strengthMaterialOf, verdictFor, type Verdict } from "./strengthMaterials";
import { cellSizeFor, DETAIL_CELLS, meshSize, voxelise, voxelPieces, type Detail } from "./voxelise";

export type LoadDirection = "push" | "pull" | "+x" | "-x" | "+y" | "-y" | "+z" | "-z";

export interface StrengthInput {
  vertices: Float32Array;
  normals?: Float32Array;
  triangles: Uint32Array;
  /** Index ranges into `triangles` per face, as PartMesh.faceGroups. */
  faceGroups: { start: number; count: number }[];
  fixedFaces: number[];
  loadFaces: number[];
  /** Newtons (all of it, spread over the load faces). */
  force: number;
  direction: LoadDirection;
  material: string;
  detail?: Detail;
  /** Instead of `detail`: the cube size (mm). */
  cell?: number;
}

export interface StrengthOk {
  ok: true;
  cells: number;
  cell: number;
  /** mm, and where. */
  maxDeflection: number;
  deflectionAt: [number, number, number];
  /** MPa, and where. */
  maxStress: number;
  stressAt: [number, number, number];
  strength: number;
  safety: number;
  verdict: Verdict;
  hint: string;
  notes: string[];
  iterations: number;
  converged: boolean;
  /** Per mesh vertex: von Mises stress (MPa) and movement (mm, x/y/z). */
  vertexStress: Float32Array;
  vertexMove: Float32Array;
  /** The mesh cut into triangles about the size of the cubes, with stress and movement at each corner (for colouring). */
  overlay: { positions: Float32Array; triangles: Uint32Array; stress: Float32Array; move: Float32Array };
  /** The part's size (longest side), for scaling the bent view. */
  size: number;
}

export type StrengthResult = StrengthOk | { ok: false; error: string };

export const HOLD_REACH = 0.8;
/** Cubes from a held node within which stress isn't counted for the highest (see strengthCheck). */
export const HOLD_SKIP = 2.5;
const LOAD_REACH = 1.8;

export const DIRECTION_LABELS: Record<LoadDirection, string> = {
  push: "Pushing on the face",
  pull: "Pulling the face out",
  "-z": "Down (−Z)",
  "+z": "Up (+Z)",
  "+x": "+X",
  "-x": "−X",
  "+y": "+Y",
  "-y": "−Y",
};

const AXES: Record<string, [number, number, number]> = {
  "+x": [1, 0, 0],
  "-x": [-1, 0, 0],
  "+y": [0, 1, 0],
  "-y": [0, -1, 0],
  "+z": [0, 0, 1],
  "-z": [0, 0, -1],
};

/** Points spread over a face's triangles (about every `step`), each with its area and its triangle's outward normal. */
export function facePoints(inp: Pick<StrengthInput, "vertices" | "triangles" | "faceGroups" | "normals">, faces: number[], step: number): { p: [number, number, number]; area: number; n: [number, number, number] }[] {
  const v = inp.vertices, t = inp.triangles, nm = inp.normals;
  const out: { p: [number, number, number]; area: number; n: [number, number, number] }[] = [];
  for (const f of faces) {
    const g = inp.faceGroups[f];
    if (!g) continue;
    for (let i = g.start; i + 2 < g.start + g.count; i += 3) {
      const a = 3 * t[i], b = 3 * t[i + 1], c = 3 * t[i + 2];
      const A = [v[a], v[a + 1], v[a + 2]], B = [v[b], v[b + 1], v[b + 2]], C = [v[c], v[c + 1], v[c + 2]];
      const u = [B[0] - A[0], B[1] - A[1], B[2] - A[2]], w = [C[0] - A[0], C[1] - A[1], C[2] - A[2]];
      let n: [number, number, number] = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const len = Math.hypot(...n);
      if (!(len > 0)) continue;
      n = [n[0] / len, n[1] / len, n[2] / len];
      if (nm && nm.length === v.length) {
        const sx = nm[a] + nm[b] + nm[c], sy = nm[a + 1] + nm[b + 1] + nm[c + 1], sz = nm[a + 2] + nm[b + 2] + nm[c + 2];
        if (sx * n[0] + sy * n[1] + sz * n[2] < 0) n = [-n[0], -n[1], -n[2]];
      }
      const area = len / 2;
      const longest = Math.max(Math.hypot(...u), Math.hypot(...w), Math.hypot(C[0] - B[0], C[1] - B[1], C[2] - B[2]));
      const s = Math.max(1, Math.min(200, Math.ceil(longest / step)));
      const each = area / (s * s);
      // s² small triangles: their middles.
      for (let r = 0; r < s; r++)
        for (let q = 0; q < s - r; q++) {
          const put = (x: number, y: number) =>
            out.push({ p: [A[0] + x * u[0] + y * w[0], A[1] + x * u[1] + y * w[1], A[2] + x * u[2] + y * w[2]], area: each, n });
          put((q + 1 / 3) / s, (r + 1 / 3) / s);
          if (q + r < s - 1) put((q + 2 / 3) / s, (r + 2 / 3) / s);
        }
    }
  }
  return out;
}

/** Grid node index of (i, j, k). */
const nodeIndex = (g: VoxelGrid, i: number, j: number, k: number) => i + (g.nx + 1) * (j + (g.ny + 1) * k);

/** Material nodes (on cubes that are material) near a point, with their distance. */
function nodesNear(g: VoxelGrid, used: Uint8Array, p: [number, number, number], reach: number): { node: number; d: number }[] {
  const out: { node: number; d: number }[] = [];
  const s = g.size, step = Math.max(s[0], s[1], s[2]);
  const lo = [0, 1, 2].map((d) => Math.floor((p[d] - g.origin[d] - reach * step) / s[d]));
  const hi = [0, 1, 2].map((d) => Math.ceil((p[d] - g.origin[d] + reach * step) / s[d]));
  for (let k = Math.max(0, lo[2]); k <= Math.min(g.nz, hi[2]); k++)
    for (let j = Math.max(0, lo[1]); j <= Math.min(g.ny, hi[1]); j++)
      for (let i = Math.max(0, lo[0]); i <= Math.min(g.nx, hi[0]); i++) {
        const n = nodeIndex(g, i, j, k);
        if (!used[n]) continue;
        const d = Math.hypot(g.origin[0] + i * s[0] - p[0], g.origin[1] + j * s[1] - p[1], g.origin[2] + k * s[2] - p[2]);
        if (d <= reach * step) out.push({ node: n, d });
      }
  return out;
}

/** Nodes of material cubes (1 = used). */
function usedNodes(g: VoxelGrid): Uint8Array {
  const used = new Uint8Array((g.nx + 1) * (g.ny + 1) * (g.nz + 1));
  for (let c = 0; c < g.solid.length; c++) {
    if (!g.solid[c]) continue;
    const i = c % g.nx, j = Math.floor(c / g.nx) % g.ny, k = Math.floor(c / (g.nx * g.ny));
    for (let a = 0; a < 8; a++) used[nodeIndex(g, i + (a & 1), j + ((a >> 1) & 1), k + ((a >> 2) & 1))] = 1;
  }
  return used;
}

const fmt = (x: number) => (x >= 100 ? String(Math.round(x)) : x >= 10 ? x.toFixed(1) : x.toFixed(2));

/** Run the check. `progress` gets 0…1 with words; `stop` throws fem's Stopped when true. */
export function strengthCheck(inp: StrengthInput, progress: (share: number, words: string) => void = () => {}, stop: () => boolean = () => false): StrengthResult {
  if (!inp.fixedFaces.length) return { ok: false, error: "Pick at least one face to hold still (where it's screwed or clamped)." };
  if (!inp.loadFaces.length) return { ok: false, error: "Pick the face or faces the force pushes on." };
  if (!(inp.force > 0)) return { ok: false, error: "Type a force bigger than 0." };
  const mat = strengthMaterialOf(inp.material);
  const mesh = { vertices: inp.vertices, triangles: inp.triangles };
  const h = inp.cell ?? cellSizeFor(mesh, DETAIL_CELLS[inp.detail ?? "usual"]);
  if (!(h > 0)) return { ok: false, error: "This part has no inside to check (is it a surface?)." };
  progress(0.01, "Filling the part with little cubes…");
  let grid = voxelise(mesh, h);
  const [sx, sy, sz] = grid.size;
  const notes: string[] = [];
  let used = usedNodes(grid);

  // Held nodes, then keep only pieces that are held.
  const fixedPts = facePoints(inp, inp.fixedFaces, h / 3);
  const fixedNodes = new Set<number>();
  for (const s of fixedPts) for (const { node } of nodesNear(grid, used, s.p, HOLD_REACH)) fixedNodes.add(node);
  const { piece, count } = voxelPieces(grid);
  if (count > 1 || fixedNodes.size) {
    const held = new Map<number, number>();
    for (let c = 0; c < grid.solid.length; c++) {
      if (piece[c] < 0) continue;
      const i = c % grid.nx, j = Math.floor(c / grid.nx) % grid.ny, k = Math.floor(c / (grid.nx * grid.ny));
      let n = 0;
      for (let a = 0; a < 8; a++) if (fixedNodes.has(nodeIndex(grid, i + (a & 1), j + ((a >> 1) & 1), k + ((a >> 2) & 1)))) n++;
      if (n) held.set(piece[c], (held.get(piece[c]) ?? 0) + n);
    }
    const keep = new Set([...held].filter(([, n]) => n >= 4).map(([p]) => p));
    if (!keep.size) return { ok: false, error: "The faces picked to hold it still don't hold the part — pick a face of this part to hold." };
    if (keep.size < count) {
      const solid = grid.solid.slice();
      let dropped = 0;
      for (let c = 0; c < solid.length; c++)
        if (solid[c] && !keep.has(piece[c])) {
          solid[c] = 0;
          dropped++;
        }
      grid = { ...grid, solid };
      if (dropped) notes.push("Part of it isn't joined to the held faces (or is thinner than the cubes used), so it was left out.");
      used = usedNodes(grid);
      for (const n of [...fixedNodes]) if (!used[n]) fixedNodes.delete(n);
    }
  }
  let cells = 0;
  for (let c = 0; c < grid.solid.length; c++) cells += grid.solid[c];
  if (!cells) return { ok: false, error: "The part is too thin to check at this size." };

  // Loads.
  const loadPts = facePoints(inp, inp.loadFaces, h / 3);
  const total = loadPts.reduce((s, q) => s + q.area, 0);
  if (!(total > 0)) return { ok: false, error: "The load faces have no area." };
  const axis = AXES[inp.direction];
  const loads = new Map<number, [number, number, number]>();
  let lost = 0;
  for (const s of loadPts) {
    const share = (inp.force * s.area) / total;
    const dir: [number, number, number] = axis ?? (inp.direction === "push" ? [-s.n[0], -s.n[1], -s.n[2]] : s.n);
    const near = nodesNear(grid, used, s.p, LOAD_REACH);
    if (!near.length) {
      lost += share;
      continue;
    }
    let best = near[0];
    for (const q of near) if (q.d < best.d) best = q;
    const F = loads.get(best.node) ?? [0, 0, 0];
    loads.set(best.node, [F[0] + share * dir[0], F[1] + share * dir[1], F[2] + share * dir[2]]);
  }
  let free = 0;
  for (const n of loads.keys()) if (!fixedNodes.has(n)) free++;
  if (!free) return { ok: false, error: "The force is all on faces that are held still — pick a face that isn't held." };
  if (lost > inp.force * 0.05) notes.push("Some of the load faces aren't on the part that's checked, so part of the force was left out.");

  progress(0.05, `Working it out with ${cells.toLocaleString("en-GB")} cubes…`);
  const report = (p: SolveProgress) =>
    progress(0.05 + 0.9 * p.share, p.stage === "solve" ? `Working it out (step ${p.iteration})…` : p.stage === "stress" ? "Working out the stresses…" : "Setting up…");
  const sol = solveVoxels({ grid, E: mat.E, nu: mat.nu, fixedNodes, loads }, report, stop);

  // Results.
  const gx = grid.nx + 1, gy = grid.ny + 1;
  const at = (g: number): [number, number, number] => [
    grid.origin[0] + (g % gx) * sx,
    grid.origin[1] + (Math.floor(g / gx) % gy) * sy,
    grid.origin[2] + Math.floor(g / (gx * gy)) * sz,
  ];
  // Right by a held face the stress runs up against the (perfectly rigid) hold, which no real wall is — and the finer the
  // cubes, the higher it goes there. Nodes within HOLD_SKIP cubes of a held node aren't counted for the highest stress.
  const nearHeld = new Uint8Array(gx * gy * (grid.nz + 1));
  const reach = Math.floor(HOLD_SKIP);
  for (const g of fixedNodes) {
    const i = g % gx, j = Math.floor(g / gx) % gy, k = Math.floor(g / (gx * gy));
    for (let dk = -reach; dk <= reach; dk++)
      for (let dj = -reach; dj <= reach; dj++)
        for (let di = -reach; di <= reach; di++) {
          const ii = i + di, jj = j + dj, kk = k + dk;
          if (ii < 0 || jj < 0 || kk < 0 || ii >= gx || jj >= gy || kk > grid.nz) continue;
          if (di * di + dj * dj + dk * dk <= HOLD_SKIP * HOLD_SKIP) nearHeld[ii + gx * (jj + gy * kk)] = 1;
        }
  }
  let maxD = 0, dAt = 0, maxS = 0, sAt = -1, maxAll = 0, allAt = 0;
  for (let n = 0; n < sol.nodes.length; n++) {
    if (sol.nodeStress[n] > maxAll) {
      maxAll = sol.nodeStress[n];
      allAt = n;
    }
    const d = Math.hypot(sol.u[3 * n], sol.u[3 * n + 1], sol.u[3 * n + 2]);
    if (d > maxD) {
      maxD = d;
      dAt = n;
    }
    if (sol.nodeStress[n] > maxS && !nearHeld[sol.nodes[n]]) {
      maxS = sol.nodeStress[n];
      sAt = n;
    }
  }
  // A part so short that every node is near a hold: take the highest anywhere.
  if (sAt < 0) {
    maxS = maxAll;
    sAt = allAt;
  }
  const safety = maxS > 0 ? mat.strength / maxS : Infinity;
  const verdict = verdictFor(safety, mat);
  const { min, max } = meshSize(mesh);
  const size = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2]);

  // Stress and movement anywhere: trilinear from the material nodes round the point (else the nearest one close by).
  const compact = new Int32Array(gx * gy * (grid.nz + 1)).fill(-1);
  sol.nodes.forEach((g, n) => (compact[g] = n));
  const sample = (x: number, y: number, z: number, stress: Float32Array, move: Float32Array, q: number) => {
    const fx = (x - grid.origin[0]) / sx, fy = (y - grid.origin[1]) / sy, fz = (z - grid.origin[2]) / sz;
    const i0 = Math.floor(fx), j0 = Math.floor(fy), k0 = Math.floor(fz);
    let wsum = 0, s = 0, mx = 0, my = 0, mz = 0;
    for (let a = 0; a < 8; a++) {
      const i = i0 + (a & 1), j = j0 + ((a >> 1) & 1), k = k0 + ((a >> 2) & 1);
      if (i < 0 || j < 0 || k < 0 || i > grid.nx || j > grid.ny || k > grid.nz) continue;
      const n = compact[i + gx * (j + gy * k)];
      if (n < 0) continue;
      const w = (a & 1 ? fx - i0 : 1 - (fx - i0)) * ((a >> 1) & 1 ? fy - j0 : 1 - (fy - j0)) * ((a >> 2) & 1 ? fz - k0 : 1 - (fz - k0)) + 1e-9;
      wsum += w;
      s += w * sol.nodeStress[n];
      mx += w * sol.u[3 * n];
      my += w * sol.u[3 * n + 1];
      mz += w * sol.u[3 * n + 2];
    }
    if (!wsum) {
      // Nearest material node a little further off (a thin corner the cubes missed).
      let best = -1, bd = Infinity;
      for (let k = Math.max(0, k0 - 2); k <= Math.min(grid.nz, k0 + 3); k++)
        for (let j = Math.max(0, j0 - 2); j <= Math.min(grid.ny, j0 + 3); j++)
          for (let i = Math.max(0, i0 - 2); i <= Math.min(grid.nx, i0 + 3); i++) {
            const n = compact[i + gx * (j + gy * k)];
            if (n < 0) continue;
            const d = (i - fx) ** 2 + (j - fy) ** 2 + (k - fz) ** 2;
            if (d < bd) {
              bd = d;
              best = n;
            }
          }
      if (best < 0) return;
      wsum = 1;
      s = sol.nodeStress[best];
      mx = sol.u[3 * best];
      my = sol.u[3 * best + 1];
      mz = sol.u[3 * best + 2];
    }
    stress[q] = s / wsum;
    move[3 * q] = mx / wsum;
    move[3 * q + 1] = my / wsum;
    move[3 * q + 2] = mz / wsum;
  };
  const nv = inp.vertices.length / 3;
  const vertexStress = new Float32Array(nv);
  const vertexMove = new Float32Array(3 * nv);
  for (let q = 0; q < nv; q++) sample(inp.vertices[3 * q], inp.vertices[3 * q + 1], inp.vertices[3 * q + 2], vertexStress, vertexMove, q);
  // For colouring: the mesh cut into small triangles (big flat faces are only a few triangles).
  const fine = refineMesh(inp.vertices, inp.triangles, 1.5 * Math.max(sx, sy, sz));
  const fineStress = new Float32Array(fine.positions.length / 3);
  const fineMove = new Float32Array(fine.positions.length);
  for (let q = 0; q < fineStress.length; q++) sample(fine.positions[3 * q], fine.positions[3 * q + 1], fine.positions[3 * q + 2], fineStress, fineMove, q);

  // Where it's weakest, in words.
  const hot = at(sol.nodes[sAt]);
  let nearHold = Infinity;
  for (const g of fixedNodes) {
    const p = at(g);
    nearHold = Math.min(nearHold, Math.hypot(p[0] - hot[0], p[1] - hot[1], p[2] - hot[2]));
  }
  const hint = strongerHint({ nearHold, cell: h, size, maxDeflection: maxD, safety, printed: mat.printed });
  if (mat.printed)
    notes.push(
      "This treats the part as solid plastic. Real prints are weaker between their layers (often about half as strong pulled across them) and with less infill, so leave plenty of room.",
    );
  if (mat.rubbery) notes.push("TPU is rubbery: it stretches a long way before it breaks, so take the bending as a rough guide.");
  if (mat.grain) notes.push("Wood is much weaker across its grain; this uses its strength along the grain.");
  if (!sol.converged) notes.push("The sums didn't fully settle — try Quick or check that the held faces really hold the part.");
  if (maxD > size * 0.05) notes.push(`It bends a long way for its size (${fmt(maxD)} mm), so the real part may behave differently from this straight-line estimate.`);
  return {
    ok: true,
    cells,
    cell: h,
    maxDeflection: maxD,
    deflectionAt: at(sol.nodes[dAt]),
    maxStress: maxS,
    stressAt: hot,
    strength: mat.strength,
    safety,
    verdict,
    hint,
    notes,
    iterations: sol.iterations,
    converged: sol.converged,
    vertexStress,
    vertexMove,
    overlay: { positions: fine.positions, triangles: fine.triangles, stress: fineStress, move: fineMove },
    size,
  };
}

/** Most triangles the colouring mesh may have. */
export const MOST_OVERLAY_TRIANGLES = 400_000;

/**
 * A mesh with every triangle cut into n × n smaller ones (n from its longest side ÷ `step`; step grown when there'd be
 * more than MOST_OVERLAY_TRIANGLES). Corners aren't shared between triangles (it's only for colours).
 */
export function refineMesh(vertices: ArrayLike<number>, triangles: ArrayLike<number>, step: number): { positions: Float32Array; triangles: Uint32Array } {
  const nt = Math.floor(triangles.length / 3);
  const longest = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * triangles[3 * t], b = 3 * triangles[3 * t + 1], c = 3 * triangles[3 * t + 2];
    const d = (p: number, q: number) => Math.hypot(vertices[p] - vertices[q], vertices[p + 1] - vertices[q + 1], vertices[p + 2] - vertices[q + 2]);
    longest[t] = Math.max(d(a, b), d(b, c), d(c, a));
  }
  let s = Math.max(step, 1e-9);
  const count = (st: number) => {
    let n = 0;
    for (let t = 0; t < nt; t++) n += Math.max(1, Math.ceil(longest[t] / st)) ** 2;
    return n;
  };
  while (count(s) > MOST_OVERLAY_TRIANGLES) s *= 1.3;
  const total = count(s);
  const positions = new Float32Array(total * 9);
  const out = new Uint32Array(total * 3);
  let k = 0;
  for (let t = 0; t < nt; t++) {
    const a = 3 * triangles[3 * t], b = 3 * triangles[3 * t + 1], c = 3 * triangles[3 * t + 2];
    const n = Math.max(1, Math.ceil(longest[t] / s));
    const put = (i: number, j: number) => {
      // Barycentric (1 − (i + j)/n, i/n, j/n).
      const u = i / n, v = j / n, w = 1 - u - v;
      for (let d = 0; d < 3; d++) positions[3 * k + d] = w * vertices[a + d] + u * vertices[b + d] + v * vertices[c + d];
      out[k] = k;
      k++;
    };
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n - j; i++) {
        put(i, j);
        put(i + 1, j);
        put(i, j + 1);
        if (i + j < n - 1) {
          put(i + 1, j);
          put(i + 1, j + 1);
          put(i, j + 1);
        }
      }
  }
  return { positions, triangles: out };
}

/** "Make it stronger": where the stress is highest and what helps there. */
export function strongerHint(o: { nearHold: number; cell: number; size: number; maxDeflection: number; safety: number; printed: boolean }): string {
  const parts: string[] = [];
  if (o.safety > 10) parts.push("It has strength to spare — you could make it thinner or use less infill.");
  else if (o.nearHold <= (HOLD_SKIP + 2.5) * o.cell + o.size * 0.03)
    parts.push(
      "The highest stress (red) is next to where it's held. Make it thicker there, or round off the inside corner where it meets what holds it (a fillet spreads the load).",
    );
  else
    parts.push(
      `The highest stress (red) is about ${fmt(o.nearHold)} mm from where it's held. Make it thicker there — making it twice as deep in the direction it bends makes it about 4 times as strong and 8 times as stiff.`,
    );
  if (o.printed && o.safety <= 10) parts.push("Print it so the layers run along the part where it bends, not across it.");
  return parts.join(" ");
}
