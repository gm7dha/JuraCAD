/**
 * The owner's own Jura puzzle and the base window it really fits (pure): the puzzle as printed (put together at a 0.1 mm fit
 * gap, a 5 mm border of sea, on an X2D — each piece's outline from the printed 3MF's undersides, simplified to 0.02 mm; its outline as built = them joined across the gaps between pieces) and
 * the window the owner trimmed until it fitted exactly in their laser-cut base (their SVG). The window worked out by
 * baseOutline.ts — the pieces pushed together, with the usual room round them — must match it all the way round.
 *
 * Measured (the true window moved and turned onto it as well as it goes): the pieces pushed together with no room sit 0.20 mm
 * inside the window all round (N 0.20, S 0.18, E 0.20, W 0.20; 80% within 0.15–0.25); with the usual 0.2 mm of room the
 * window matches to −0.002 on average (N −0.007, S −0.007, E 0.002, W 0; 80% within ±0.05). Making the window "as if printed with a smaller fit gap" instead grows it with the
 * number of pieces across (at 0.02 mm: 3.2 mm too long, 0.6 mm too wide).
 */
import { readFileSync } from "fs";
import { gunzipSync } from "zlib";
import { describe, expect, it } from "vitest";
import { BASE_ROOM, windowOutline } from "../src/terrain/baseOutline";
import { loopsBox } from "../src/terrain/footprint";

type XY = [number, number];

const data = JSON.parse(gunzipSync(readFileSync(new URL("./support/juraBase.json.gz", import.meta.url))).toString("utf8")) as {
  pieces: number[][];
  footprint: number[];
  window: number[];
};
const mm = (a: number[]): XY[] => {
  const out: XY[] = [];
  for (let k = 0; k < a.length; k += 2) out.push([a[k] / 100, a[k + 1] / 100]);
  return out;
};
const pieces = data.pieces.map((p) => [Float64Array.from(p.map((v) => v / 100))]);
const footprint = [mm(data.footprint)];
const truth = mm(data.window);

function nearestOn(p: XY, ring: readonly XY[]): [number, XY] {
  let best: [number, XY] = [Infinity, p];
  for (let i = 0; i < ring.length; i++) {
    const [s, e] = [ring[i], ring[(i + 1) % ring.length]];
    const [dx, dy] = [e[0] - s[0], e[1] - s[1]];
    const L = dx * dx + dy * dy;
    const t = L ? Math.max(0, Math.min(1, ((p[0] - s[0]) * dx + (p[1] - s[1]) * dy) / L)) : 0;
    const q: XY = [s[0] + t * dx, s[1] + t * dy];
    const d = Math.hypot(p[0] - q[0], p[1] - q[1]);
    if (d < best[0]) best = [d, q];
  }
  return best;
}
function inside(p: XY, ring: readonly XY[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [a, b] = [ring[i], ring[j]];
    if (a[1] > p[1] !== b[1] > p[1] && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) c = !c;
  }
  return c;
}
function along(ring: readonly XY[], step: number): XY[] {
  const out: XY[] = [];
  for (let i = 0; i < ring.length; i++) {
    const [a, b] = [ring[i], ring[(i + 1) % ring.length]];
    const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / step));
    for (let k = 0; k < n; k++) out.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  return out;
}

/** The true window moved and turned onto `ring` as well as it goes (closest points, both ways). */
function fitted(ring: readonly XY[]): XY[] {
  const box = loopsBox([ring as XY[]])!;
  const tb = loopsBox([truth])!;
  let w: XY[] = truth.map(([x, y]) => [x + (box[0] + box[2] - tb[0] - tb[2]) / 2, y + (box[1] + box[3] - tb[1] - tb[3]) / 2]);
  const own = along(ring, 1);
  for (let round = 0; round < 10; round++) {
    const A: XY[] = [];
    const B: XY[] = [];
    for (const p of along(w, 0.5)) {
      A.push(p);
      B.push(nearestOn(p, ring)[1]);
    }
    for (const p of own) {
      A.push(nearestOn(p, w)[1]);
      B.push(p);
    }
    const n = A.length;
    const ca: XY = [A.reduce((s, p) => s + p[0], 0) / n, A.reduce((s, p) => s + p[1], 0) / n];
    const cb: XY = [B.reduce((s, p) => s + p[0], 0) / n, B.reduce((s, p) => s + p[1], 0) / n];
    let [c, s] = [0, 0];
    for (let k = 0; k < n; k++) {
      const [u, v, p, q] = [A[k][0] - ca[0], A[k][1] - ca[1], B[k][0] - cb[0], B[k][1] - cb[1]];
      c += u * p + v * q;
      s += u * q - v * p;
    }
    const th = Math.atan2(s, c);
    w = w.map(([x, y]) => {
      const [u, v] = [x - ca[0], y - ca[1]];
      return [cb[0] + Math.cos(th) * u - Math.sin(th) * v, cb[1] + Math.sin(th) * u + Math.cos(th) * v];
    });
  }
  return w;
}

/** How far the true window lies outside `ring` (mm; < 0 = inside it, the window too small there), every 0.2 mm round it. */
function misfit(ring: readonly XY[]) {
  const w = fitted(ring);
  const d = along(w, 0.2).map((p) => (inside(p, ring) ? -1 : 1) * nearestOn(p, ring)[0]);
  const sorted = [...d].sort((a, b) => a - b);
  const q = (f: number) => sorted[Math.floor(f * (sorted.length - 1))];
  return { mean: d.reduce((a, b) => a + b, 0) / d.length, p05: q(0.05), p95: q(0.95), min: sorted[0], max: sorted[sorted.length - 1] };
}

describe("the owner's Jura base", () => {
  const size = (r: XY[][]) => {
    const b = loopsBox(r)!;
    return [b[2] - b[0], b[3] - b[1]];
  };
  it("the window worked out with the usual room fits the one that really fits, all the way round", () => {
    expect(pieces.length).toBe(78);
    const base = windowOutline(pieces, footprint, BASE_ROOM)!;
    expect(base.pushed!.length).toBe(1);
    const [w, h] = size(base.pushed!);
    const [tw, th] = size([truth]);
    // 169.46 × 235.25 mm.
    expect(Math.abs(w - tw)).toBeLessThan(0.15);
    expect(Math.abs(h - th)).toBeLessThan(0.15);
    const m = misfit(base.pushed![0]);
    expect(Math.abs(m.mean)).toBeLessThan(0.03);
    expect(m.p05).toBeGreaterThan(-0.1);
    expect(m.p95).toBeLessThan(0.1);
    expect(m.min).toBeGreaterThan(-0.25);
    expect(m.max).toBeLessThan(0.35);
  });

  it("with no room the pieces pushed together sit about 0.2 mm inside the true window all round", () => {
    const base = windowOutline(pieces, footprint, 0)!;
    const m = misfit(base.pushed![0]);
    expect(m.mean).toBeGreaterThan(0.17);
    expect(m.mean).toBeLessThan(0.23);
    expect(m.p05).toBeGreaterThan(0.1);
    expect(m.p95).toBeLessThan(0.3);
  });
});
