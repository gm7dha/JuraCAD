/**
 * The strength check's colours: blue (nothing) → cyan → green → yellow → red (the highest), as Onshape's and most
 * simulation tools' stress plots. Pure.
 */
export const STRESS_STOPS: [number, number, number][] = [
  [0.15, 0.3, 0.85],
  [0.1, 0.75, 0.9],
  [0.2, 0.75, 0.3],
  [0.95, 0.85, 0.15],
  [0.9, 0.15, 0.1],
];

/** The colour (r, g, b in 0…1) for a share 0…1 of the highest value. */
export function stressColour(t: number): [number, number, number] {
  const x = Math.min(1, Math.max(0, Number.isFinite(t) ? t : 0)) * (STRESS_STOPS.length - 1);
  const i = Math.min(STRESS_STOPS.length - 2, Math.floor(x));
  const f = x - i;
  const a = STRESS_STOPS[i], b = STRESS_STOPS[i + 1];
  return [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f];
}

/** Vertex colours (3 per value) for values scaled to `top` (the highest shown red). */
export function vertexColours(values: ArrayLike<number>, top: number): Float32Array {
  const out = new Float32Array(values.length * 3);
  for (let i = 0; i < values.length; i++) {
    const c = stressColour(top > 0 ? values[i] / top : 0);
    out[3 * i] = c[0];
    out[3 * i + 1] = c[1];
    out[3 * i + 2] = c[2];
  }
  return out;
}

/** A CSS gradient of the colours (for the key). */
export function keyGradient(): string {
  const hex = (v: number) => Math.round(v * 255).toString(16).padStart(2, "0");
  return `linear-gradient(to right, ${STRESS_STOPS.map((c) => `#${hex(c[0])}${hex(c[1])}${hex(c[2])}`).join(", ")})`;
}

/**
 * How much to exaggerate the bend so it can be seen: the biggest movement shown as about a tenth of the part's size,
 * a round number (1, 2, 5, 10, 20…), never shrunk.
 */
export function bendScale(maxMove: number, size: number): number {
  if (!(maxMove > 0) || !(size > 0)) return 1;
  const want = (0.1 * size) / maxMove;
  if (want <= 1) return 1;
  const p = 10 ** Math.floor(Math.log10(want));
  const m = want / p;
  return (m >= 5 ? 5 : m >= 2 ? 2 : 1) * p;
}
