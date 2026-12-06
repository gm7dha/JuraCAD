/**
 * A puzzle's outline from above (pure), for JuraCUT's base board to follow the coast: the outside edge of every piece put
 * together, traced from a signed field (> 0 inside) sampled on a grid by marching squares — the same squares, crossings and
 * saddle rule the pieces' own meshes use (islandPuzzle.ts `pieceMesh`), so the outline is where the pieces' sides are.
 */

type XY = [number, number];

/** How far (mm) the sent outline may stray from the traced one: a quarter of a 0.2 mm laser beam, keeping the file small. */
export const FOOTPRINT_TOL = 0.05;

/** The signed area (mm², + anticlockwise). */
export function ringArea(r: readonly XY[]): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [p, q] = [r[i], r[(i + 1) % r.length]];
    a += p[0] * q[1] - q[0] * p[1];
  }
  return a / 2;
}

/**
 * Every loop where the field `f` (w × h samples, sample (i, j) at (X(i), Y(j)); outside the grid counts as outside) crosses
 * 0, walked with the inside on its left: outsides anticlockwise, holes clockwise.
 */
export function traceField(f: Float64Array, w: number, h: number, X: (i: number) => number, Y: (j: number) => number): XY[][] {
  const val = (i: number, j: number) => (i < 0 || j < 0 || i >= w || j >= h ? -1 : f[j * w + i]);
  // A crossing's key: the grid side it's on (2 per sample: the side to its right, the side above it).
  const W1 = w + 2;
  const sideKey = (a: XY, b: XY) => (a[0] === b[0] ? ((Math.min(a[1], b[1]) + 1) * W1 + a[0] + 1) * 2 + 1 : ((a[1] + 1) * W1 + Math.min(a[0], b[0]) + 1) * 2);
  const at = new Map<number, XY>();
  const next = new Map<number, number>();
  for (let j = -1; j < h; j++)
    for (let i = -1; i < w; i++) {
      const cs: XY[] = [
        [i, j],
        [i + 1, j],
        [i + 1, j + 1],
        [i, j + 1],
      ];
      const fv = cs.map(([a, b]) => val(a, b));
      const ins = fv.map((x) => x > 0);
      if (!ins.some(Boolean) || ins.every(Boolean)) continue;
      type P = { key: number; cross: boolean };
      const crossing = (n: number): P => {
        const m = (n + 1) % 4;
        const [a, b] = [cs[n], cs[m]];
        const key = sideKey(a, b);
        if (!at.has(key)) {
          const s = fv[n] / (fv[n] - fv[m]);
          at.set(key, [X(a[0]) + (X(b[0]) - X(a[0])) * s, Y(a[1]) + (Y(b[1]) - Y(a[1])) * s]);
        }
        return { key, cross: true };
      };
      const corner: P = { key: -1, cross: false };
      const polys: P[][] = [];
      const saddle = ins[0] === ins[2] && ins[1] === ins[3] && ins[0] !== ins[1];
      if (saddle && (fv[0] + fv[1] + fv[2] + fv[3]) / 4 <= 0) {
        for (const n of ins[0] ? [0, 2] : [1, 3]) polys.push([corner, crossing(n), crossing((n + 3) % 4)]);
      } else {
        const p: P[] = [];
        for (let n = 0; n < 4; n++) {
          if (ins[n]) p.push(corner);
          if (ins[n] !== ins[(n + 1) % 4]) p.push(crossing(n));
        }
        polys.push(p);
      }
      for (const p of polys)
        for (let n = 0; n < p.length; n++) {
          const m = (n + 1) % p.length;
          if (p[n].cross && p[m].cross) next.set(p[n].key, p[m].key);
        }
    }
  const loops: XY[][] = [];
  const done = new Set<number>();
  for (const start of next.keys()) {
    if (done.has(start)) continue;
    const loop: XY[] = [];
    let k: number | undefined = start;
    while (k !== undefined && !done.has(k)) {
      done.add(k);
      loop.push(at.get(k)!);
      k = next.get(k);
    }
    if (k === start && loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** A closed ring with points nearer than `tol` to the line between their kept neighbours dropped (Douglas–Peucker). */
export function simplifyRing(r: XY[], tol: number): XY[] {
  if (r.length < 4) return r;
  let far = 0;
  let fd = -1;
  for (let i = 1; i < r.length; i++) {
    const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2;
    if (d > fd) [fd, far] = [d, i];
  }
  const keep = new Uint8Array(r.length);
  keep[0] = keep[far] = 1;
  const pt = (i: number) => r[i % r.length];
  const stack: [number, number][] = [
    [0, far],
    [far, r.length],
  ];
  const t2 = tol * tol;
  while (stack.length) {
    const [a, b] = stack.pop()!;
    if (b - a < 2) continue;
    const [A, B] = [pt(a), pt(b)];
    const [dx, dy] = [B[0] - A[0], B[1] - A[1]];
    const L2 = dx * dx + dy * dy;
    let best = -1;
    let bd = t2;
    for (let i = a + 1; i < b; i++) {
      const P = r[i];
      let d: number;
      if (L2 === 0) d = (P[0] - A[0]) ** 2 + (P[1] - A[1]) ** 2;
      else {
        const c = (P[0] - A[0]) * dy - (P[1] - A[1]) * dx;
        d = (c * c) / L2;
      }
      if (d > bd) [bd, best] = [d, i];
    }
    if (best < 0) continue;
    keep[best] = 1;
    stack.push([a, best], [best, b]);
  }
  return r.filter((_, i) => keep[i]);
}

/** The outside loops (anticlockwise) of traced loops, simplified to `tol` and rounded to 0.001 mm; specks under 0.5 mm² dropped. */
export function outsideLoops(loops: XY[][], tol = FOOTPRINT_TOL): XY[][] {
  const out: XY[][] = [];
  for (const l of loops) {
    if (ringArea(l) <= 0.5) continue;
    const s = simplifyRing(l, tol).map(([x, y]): XY => [Math.round(x * 1000) / 1000, Math.round(y * 1000) / 1000]);
    if (s.length >= 3 && ringArea(s) > 0.5) out.push(s);
  }
  return out;
}

/** The loops' box [x0, y0, x1, y1] (null when there are none). */
export function loopsBox(loops: readonly XY[][]): [number, number, number, number] | null {
  let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const l of loops)
    for (const [x, y] of l) {
      x0 = Math.min(x0, x);
      y0 = Math.min(y0, y);
      x1 = Math.max(x1, x);
      y1 = Math.max(y1, y);
    }
  return x1 >= x0 ? [x0, y0, x1, y1] : null;
}
