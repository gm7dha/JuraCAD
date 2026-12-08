/**
 * Made-up islands shaped like the owner's (for base-window tests): heights on the OS grid, sea at −5 m.
 *  - Jura-like: 45 × 13 km, long and thin, leaning 30° east of north, with Loch Tarbert — a narrow sea inlet from the
 *    west coast about half way up, ending in a bulb.
 *  - Arran-like: about 32 × 19 km, a lumpy oval.
 */
import { gridFrom, type HeightGrid } from "../../src/terrain/elevation";

export interface TestIsland {
  grid: HeightGrid;
  sw: { e: number; n: number };
  width: number;
  height: number;
}

const SW = { e: 300000, n: 700000 };

/** Loch Tarbert's channel width (m) on the Jura-like island; its length and bulb are fixed. */
export function juraLike(channel = 350, spacing = 25): TestIsland {
  const [W, H] = [36000, 47000];
  const [cx, cy] = [W / 2, H / 2];
  const a = (30 * Math.PI) / 180;
  const [L, B] = [22500, 6500];
  const grid = gridFrom(SW, W, H, spacing, (e, n) => {
    const [x, y] = [e - SW.e - cx, n - SW.n - cy];
    // Along the island (u, north-north-east) and across it (v, east-south-east is +).
    const u = x * Math.sin(a) + y * Math.cos(a);
    const v = x * Math.cos(a) - y * Math.sin(a);
    const t = u / L;
    if (Math.abs(t) >= 1) return -5;
    const half = B * Math.sqrt(1 - t * t) * (0.85 + 0.15 * Math.sin(t * 7 + 1)) + 180 * Math.sin(u / 900) + 90 * Math.sin(u / 310 + 2);
    const d = Math.abs(v) / half;
    if (d >= 1) return -5;
    // Loch Tarbert: in from the west coast (v < 0) at u ≈ 1 km, a channel then a bulb.
    const mouthV = -half;
    const inV = v - mouthV; // metres in from the west coast
    const bulbAt = 3800;
    if (Math.abs(u - 1000) < channel / 2 && inV >= 0 && inV < bulbAt) return -5;
    if (Math.hypot(u - 1000, inV - bulbAt) < 800) return -5;
    return 20 + 400 * (1 - d) + 40 * Math.sin(u / 700) * (1 - d);
  });
  return { grid, sw: SW, width: W, height: H };
}

export function arranLike(spacing = 25): TestIsland {
  const [W, H] = [26000, 38000];
  const [cx, cy] = [W / 2, H / 2];
  const grid = gridFrom(SW, W, H, spacing, (e, n) => {
    const [x, y] = [e - SW.e - cx, n - SW.n - cy];
    const th = Math.atan2(y / 16000, x / 9500);
    const r = Math.hypot(x / 9500, y / 16000) * (1 + 0.06 * Math.sin(th * 5) + 0.03 * Math.sin(th * 13 + 1) + 0.015 * Math.sin(th * 31));
    if (r >= 1) return -5;
    return 20 + 800 * (1 - r) * (0.8 + 0.2 * Math.sin(x / 1500));
  });
  return { grid, sw: SW, width: W, height: H };
}

/**
 * A line straight across the Jura-like island's Loch Tarbert channel, `into` metres in from the west coast (puzzle mm, for
 * a puzzle whose (0, 0) is `origin` at `k` mm per metre), 3 km long, starting on land south of the channel.
 */
export function tarbertLine(isl: TestIsland, p: { origin: { e: number; n: number }; k: number }, into: number): [[number, number], [number, number]] {
  const a = (30 * Math.PI) / 180;
  const [cx, cy] = [isl.width / 2, isl.height / 2];
  const [L, B, u] = [22500, 6500, 1000];
  const t = u / L;
  const half = B * Math.sqrt(1 - t * t) * (0.85 + 0.15 * Math.sin(t * 7 + 1)) + 180 * Math.sin(u / 900) + 90 * Math.sin(u / 310 + 2);
  const v = -half + into;
  const at = (uu: number): [number, number] => {
    const x = uu * Math.sin(a) + v * Math.cos(a) + cx;
    const y = uu * Math.cos(a) - v * Math.sin(a) + cy;
    return [(isl.sw.e + x - p.origin.e) * p.k, (isl.sw.n + y - p.origin.n) * p.k];
  };
  return [at(u - 1500), at(u + 1500)];
}

/** Where a line from A to B crosses the rings (mm along it, in order). */
export function crossingsAlong(rings: [number, number][][], A: [number, number], B: [number, number]): number[] {
  const out: number[] = [];
  const d1 = [B[0] - A[0], B[1] - A[1]];
  for (const r of rings)
    for (let i = 0; i < r.length; i++) {
      const [P, Q] = [r[i], r[(i + 1) % r.length]];
      const d2 = [Q[0] - P[0], Q[1] - P[1]];
      const den = d1[0] * d2[1] - d1[1] * d2[0];
      if (Math.abs(den) < 1e-12) continue;
      const s = ((P[0] - A[0]) * d2[1] - (P[1] - A[1]) * d2[0]) / den;
      const tt = ((P[0] - A[0]) * d1[1] - (P[1] - A[1]) * d1[0]) / den;
      if (s >= 0 && s <= 1 && tt >= 0 && tt < 1) out.push(s * Math.hypot(d1[0], d1[1]));
    }
  return out.sort((x, y) => x - y);
}
