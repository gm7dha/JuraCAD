/**
 * A picture file (PNG or JPEG) made ready for a drawing sheet in the
 * extension: a JPEG kept as it is; a PNG read (Node's zlib), laid on white,
 * shrunk to at most MOST_IMAGE_PIXELS a side and written again as a plain RGB
 * PNG — the kind drawing PDFs carry directly (see drawing/sheetImage.ts).
 */
import { deflateSync, inflateSync } from "node:zlib";
import { InputError } from "./args";
import { bytesBase64, jpegInfo, MOST_IMAGE_PIXELS, onWhite, pngFile, pngParts, pngRows, shrunkSize } from "../drawing/sheetImage";

export function pictureForSheet(bytes: Uint8Array, name: string): { src: string; px: [number, number] } {
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const info = jpegInfo(bytes);
    if (!info) throw new InputError(`"${name}" doesn't read as a JPEG picture.`);
    if (bytes.length > 3 * 1024 * 1024) throw new InputError(`"${name}" is a big JPEG (over 3 MB). Save a smaller copy (about ${MOST_IMAGE_PIXELS} pixels across is plenty) and try again.`);
    return { src: `data:image/jpeg;base64,${bytesBase64(bytes)}`, px: [info.width, info.height] };
  }
  const p = pngParts(bytes);
  if (!p) throw new InputError(`"${name}" isn't a PNG or JPEG picture.`);
  if (p.interlace !== 0 || (p.depth !== 8 && !(p.depth < 8 && (p.colour === 0 || p.colour === 3)))) throw new InputError(`"${name}" is a kind of PNG JuraCAD can't read (16-bit or interlaced). Save it as an ordinary PNG or a JPEG.`);
  const channels = p.colour === 0 ? 1 : p.colour === 2 ? 3 : p.colour === 3 ? 1 : p.colour === 4 ? 2 : p.colour === 6 ? 4 : 0;
  if (!channels) throw new InputError(`"${name}" isn't a PNG JuraCAD can read.`);
  const raw = new Uint8Array(inflateSync(p.data));
  const bits = channels * p.depth;
  const rowBytes = Math.ceil((p.width * bits) / 8);
  const bpp = Math.max(1, Math.ceil(bits / 8));
  const rows = new Uint8Array(rowBytes * p.height);
  // Undo each row's filter.
  for (let y = 0; y < p.height; y++) {
    const f = raw[y * (rowBytes + 1)];
    const src = raw.subarray(y * (rowBytes + 1) + 1, (y + 1) * (rowBytes + 1));
    const out = rows.subarray(y * rowBytes, (y + 1) * rowBytes);
    const up = y ? rows.subarray((y - 1) * rowBytes, y * rowBytes) : new Uint8Array(rowBytes);
    for (let i = 0; i < rowBytes; i++) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = up[i];
      const c = i >= bpp ? up[i - bpp] : 0;
      let v = src[i];
      if (f === 1) v += a;
      else if (f === 2) v += b;
      else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) {
        const pa = Math.abs(b - c);
        const pb = Math.abs(a - c);
        const pc = Math.abs(a + b - 2 * c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[i] = v & 0xff;
    }
  }
  // Every pixel as RGBA.
  const rgba = new Uint8Array(p.width * p.height * 4);
  const sample = (y: number, x: number, k: number): number => {
    if (p.depth === 8) return rows[y * rowBytes + x * channels + k];
    const bit = x * p.depth;
    const byte = rows[y * rowBytes + (bit >> 3)];
    const v = (byte >> (8 - p.depth - (bit & 7))) & ((1 << p.depth) - 1);
    return p.colour === 3 ? v : Math.round((v * 255) / ((1 << p.depth) - 1));
  };
  for (let y = 0; y < p.height; y++)
    for (let x = 0; x < p.width; x++) {
      const o = (y * p.width + x) * 4;
      if (p.colour === 3) {
        const i = sample(y, x, 0) * 3;
        rgba.set([p.palette?.[i] ?? 0, p.palette?.[i + 1] ?? 0, p.palette?.[i + 2] ?? 0, 255], o);
      } else if (channels <= 2) {
        const g = sample(y, x, 0);
        rgba.set([g, g, g, channels === 2 ? sample(y, x, 1) : 255], o);
      } else rgba.set([sample(y, x, 0), sample(y, x, 1), sample(y, x, 2), channels === 4 ? sample(y, x, 3) : 255], o);
    }
  const rgb = onWhite(rgba);
  // Shrunk (each new pixel the average of those it covers).
  const [w, h] = shrunkSize(p.width, p.height);
  let out = rgb;
  if (w !== p.width || h !== p.height) {
    out = new Uint8Array(w * h * 3);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++) {
        const x0 = Math.floor((x * p.width) / w);
        const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * p.width) / w));
        const y0 = Math.floor((y * p.height) / h);
        const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * p.height) / h));
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) sum += rgb[(yy * p.width + xx) * 3 + c];
          out[(y * w + x) * 3 + c] = Math.round(sum / ((x1 - x0) * (y1 - y0)));
        }
      }
  }
  return { src: `data:image/png;base64,${bytesBase64(pngFile(w, h, new Uint8Array(deflateSync(pngRows(w, h, out)))))}`, px: [w, h] };
}
