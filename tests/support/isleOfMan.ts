/**
 * The real Isle of Man for tests (see isleOfMan/README.md): its heights grid, read through readHeights exactly as the
 * Island puzzle window reads the terrain tiles, and OpenStreetMap's coastline, as the window gets it.
 */
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { readHeights, type HeightGrid, type TilePixels } from "../../src/terrain/elevation";
import { ISLANDS } from "../../src/terrain/islands";
import type { Coast } from "../../src/terrain/islandPuzzle";
import { latLonToGrid } from "../../src/terrain/osGrid";

const DIR = "tests/support/isleOfMan/";
/** The pixels kept: a box of the zoom-11 world, tile (996, 652)'s pixel (X0, Y0) at its top-left. */
const [X0, Y0, RW, RH, TX, TY] = [41, 161, 998, 1388, 996, 652];

/** Unsigned and zigzag-signed varints. */
function reader(d: Uint8Array) {
  let p = 0;
  const vu = () => {
    let n = 0;
    let s = 1;
    for (;;) {
      const b = d[p++];
      n += (b & 127) * s;
      s *= 128;
      if (b < 128) return n;
    }
  };
  const vs = () => {
    const n = vu();
    return n % 2 ? -(n + 1) / 2 : n / 2;
  };
  return { vu, vs, done: () => p >= d.length };
}

function pixels(): Float32Array {
  const r = reader(gunzipSync(readFileSync(DIR + "heights.bin.gz")));
  const amb = readFileSync(DIR + "amb.bin");
  const N = RW * RH;
  // Which pixels are kept: runs, starting with "not kept".
  const kept = new Uint8Array(N);
  for (let pos = 0, cur = 0; pos < N; cur ^= 1) {
    const run = r.vu();
    if (cur) kept.fill(1, pos, pos + run);
    pos += run;
  }
  // Whole metres, each from its neighbours (the median of left, above and left + above − above-left).
  const m = new Int32Array(N);
  for (let j = 0; j < RH; j++)
    for (let i = 0; i < RW; i++) {
      const k = j * RW + i;
      if (!kept[k]) continue;
      const a = i > 0 ? m[k - 1] : 0;
      const b = j > 0 ? m[k - RW] : 0;
      const c = i > 0 && j > 0 ? m[k - RW - 1] : 0;
      let pr = a + b - c;
      if (c >= Math.max(a, b)) pr = Math.min(a, b);
      else if (c <= Math.min(a, b)) pr = Math.max(a, b);
      m[k] = r.vs() + pr;
    }
  // Below 3 m exactly (1/256 m): which ±3 m ones are below 3 m is told by `amb`.
  const out = new Float32Array(N).fill(-100);
  let ai = 0;
  for (let k = 0; k < N; k++) {
    if (!kept[k]) continue;
    const v = m[k];
    let exact = Math.abs(v) <= 2;
    if (Math.abs(v) === 3) exact = ((amb[ai >> 3] >> (7 - (ai++ & 7))) & 1) === 1;
    out[k] = exact ? (v * 256 + r.vs()) / 256 : v;
  }
  if (!r.done()) throw new Error("Isle of Man heights: data left over");
  return out;
}

function coastline(): Coast {
  const r = reader(gunzipSync(readFileSync(DIR + "coast.bin.gz")));
  const nodes: [number, number][] = [];
  let [la, lo] = [0, 0];
  for (let n = r.vu(); n > 0; n--) {
    la += r.vs();
    lo += r.vs();
    nodes.push([la / 1e7, lo / 1e7]);
  }
  const ways: Coast = [];
  for (let w = r.vu(); w > 0; w--) {
    const way: [number, number][] = [];
    let ref = 0;
    for (let n = r.vu(); n > 0; n--) {
      ref += r.vs();
      const g = latLonToGrid({ lat: nodes[ref][0], lon: nodes[ref][1] });
      way.push([g.e, g.n]);
    }
    ways.push(way);
  }
  return ways;
}

export const ISLE_OF_MAN = ISLANDS.find((i) => i.id === "man")!;

let cached: Promise<{ grid: HeightGrid; coast: Coast }> | null = null;

/** The heights (as the window reads them: zoom 11, 60 m apart) and the coastline (OS grid m). */
export function isleOfMan(): Promise<{ grid: HeightGrid; coast: Coast }> {
  cached ??= (async () => {
    const px = pixels();
    const load = async (_z: number, x: number, y: number): Promise<TilePixels> => {
      const data = new Uint8ClampedArray(256 * 256 * 4);
      for (let j = 0; j < 256; j++)
        for (let i = 0; i < 256; i++) {
          const [gi, gj] = [(x - TX) * 256 + i - X0, (y - TY) * 256 + j - Y0];
          const v = gi >= 0 && gj >= 0 && gi < RW && gj < RH ? px[gj * RW + gi] : -100;
          const q = Math.round((v + 32768) * 256);
          const k = (j * 256 + i) * 4;
          [data[k], data[k + 1], data[k + 2], data[k + 3]] = [q >> 16, (q >> 8) & 255, q & 255, 255];
        }
      return { width: 256, height: 256, data };
    };
    const a = ISLE_OF_MAN;
    const grid = await readHeights(load, a.sw, a.width, a.height, Math.max(15, Math.max(a.width, a.height) / 1000), 11);
    return { grid, coast: coastline() };
  })();
  return cached;
}
