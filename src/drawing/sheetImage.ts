/**
 * Pictures on a drawing sheet (Onshape's Insert image — a company logo in the
 * title block…): kept as a note (`DrawingNote.image`, `at` its top-left
 * corner) with a PNG or JPEG data URL shrunk to at most MOST_IMAGE_PIXELS a
 * side, and its size on paper. Pure: reading saved ones, sizes, a small PNG
 * writer (the caller deflates), and the PDF image object (JPEGs as they are,
 * PNGs without see-through parts straight from their data).
 */
import type { DrawingNote, SheetImage } from "../model/types";

/** The longest side a stored picture keeps (pixels). */
export const MOST_IMAGE_PIXELS = 1200;
/** The longest data URL kept (characters, about 3 MB of picture). */
export const MOST_IMAGE_TEXT = 4_000_000;
/** A new picture's width on paper (mm), unless the sheet is too small for it. */
export const NEW_IMAGE_WIDTH = 40;
/** The smallest a picture can be made (mm). */
export const LEAST_IMAGE_SIZE = 2;

const DATA = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+=*)$/;

/** A picture's pixel size shrunk to fit `most` a side (never grown). */
export function shrunkSize(w: number, h: number, most = MOST_IMAGE_PIXELS): [number, number] {
  const k = Math.min(1, most / Math.max(w, h, 1));
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

/** A new picture note: `at` its top-left corner, `width` mm across (the height keeps its proportions). */
export function imageNote(id: string, at: [number, number], src: string, px: [number, number], width = NEW_IMAGE_WIDTH): DrawingNote {
  const w = Math.round(width * 100) / 100;
  const h = Math.round(((width * px[1]) / Math.max(1, px[0])) * 100) / 100;
  return { id, at: [Math.round(at[0] * 10) / 10, Math.round(at[1] * 10) / 10], text: "", image: { src, w, h, px } };
}

/** The picture made `width` mm wide, keeping its proportions (at least LEAST_IMAGE_SIZE either way). */
export function resizedImage(img: SheetImage, width: number): SheetImage {
  const ratio = img.px[1] / Math.max(1, img.px[0]);
  const least = Math.max(LEAST_IMAGE_SIZE, ratio > 0 ? LEAST_IMAGE_SIZE / ratio : LEAST_IMAGE_SIZE);
  const w = Math.round(Math.max(least, Math.min(2000, width)) * 100) / 100;
  return { ...img, w, h: Math.round(w * ratio * 100) / 100 };
}

/** A saved picture (null if it isn't one). */
export function parseImage(raw: unknown): SheetImage | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.src !== "string" || r.src.length > MOST_IMAGE_TEXT || !DATA.test(r.src)) return null;
  const ok = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v > 0 && v <= 2000;
  if (!ok(r.w) || !ok(r.h)) return null;
  const px = Array.isArray(r.px) && r.px.length === 2 && r.px.every((v) => typeof v === "number" && Number.isInteger(v) && v > 0 && v <= 20000) ? (r.px as [number, number]) : null;
  return { src: r.src, w: r.w as number, h: r.h as number, px: px ?? [Math.round((r.w as number) * 10), Math.round((r.h as number) * 10)] };
}

// ---------------------------------------------------------------------------
// Bytes

export function base64Bytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/** A data URL's format and bytes (null if it isn't a PNG or JPEG one). */
export function imageBytes(src: string): { format: "png" | "jpeg"; bytes: Uint8Array } | null {
  const m = DATA.exec(src);
  if (!m) return null;
  try {
    return { format: m[1] as "png" | "jpeg", bytes: base64Bytes(m[2]) };
  } catch {
    return null;
  }
}

/** A JPEG's pixel size and colour channels (from its frame header), or null. */
export function jpegInfo(b: Uint8Array): { width: number; height: number; channels: number } | null {
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) {
      i++;
      continue;
    }
    const marker = b[i + 1];
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0xff) {
      i += marker === 0xff ? 1 : 2;
      continue;
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    // Start of frame (baseline, progressive…), not DHT/JPG/DAC.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      return { height: (b[i + 5] << 8) | b[i + 6], width: (b[i + 7] << 8) | b[i + 8], channels: b[i + 9] };
    }
    i += 2 + len;
  }
  return null;
}

interface PngParts {
  width: number;
  height: number;
  depth: number;
  colour: number;
  interlace: number;
  palette?: Uint8Array;
  data: Uint8Array;
}

/** A PNG's header, palette and joined image data (still compressed), or null. */
export function pngParts(b: Uint8Array): PngParts | null {
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  if (b.length < 33 || sig.some((v, i) => b[i] !== v)) return null;
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let i = 8;
  let head: Omit<PngParts, "data" | "palette"> | null = null;
  let palette: Uint8Array | undefined;
  const idat: Uint8Array[] = [];
  while (i + 8 <= b.length) {
    const len = view.getUint32(i);
    const type = String.fromCharCode(b[i + 4], b[i + 5], b[i + 6], b[i + 7]);
    const body = b.subarray(i + 8, i + 8 + len);
    if (type === "IHDR") head = { width: view.getUint32(i + 8), height: view.getUint32(i + 12), depth: b[i + 16], colour: b[i + 17], interlace: b[i + 20] };
    else if (type === "PLTE") palette = body;
    else if (type === "IDAT") idat.push(body);
    else if (type === "IEND") break;
    i += 12 + len;
  }
  if (!head || !idat.length) return null;
  const total = idat.reduce((n, p) => n + p.length, 0);
  const data = new Uint8Array(total);
  let at = 0;
  for (const p of idat) {
    data.set(p, at);
    at += p.length;
  }
  return { ...head, ...(palette ? { palette } : {}), data };
}

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}

/** The rows of an RGB picture as a PNG's raw data (a 0 filter byte before each row), ready to deflate. */
export function pngRows(width: number, height: number, rgb: Uint8Array): Uint8Array {
  const raw = new Uint8Array((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) raw.set(rgb.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  return raw;
}

/** A PNG file (RGB, 8 bits) from its deflated rows (zlib format, see pngRows). */
export function pngFile(width: number, height: number, zlibRows: Uint8Array): Uint8Array {
  const header = new Uint8Array(13);
  const hv = new DataView(header.buffer);
  hv.setUint32(0, width);
  hv.setUint32(4, height);
  header[8] = 8;
  header[9] = 2;
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", zlibRows), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** RGBA pixels laid on white paper (so see-through parts print white), as RGB. */
export function onWhite(rgba: Uint8Array | Uint8ClampedArray): Uint8Array {
  const n = rgba.length / 4;
  const out = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const a = rgba[4 * i + 3] / 255;
    for (let c = 0; c < 3; c++) out[3 * i + c] = Math.round(rgba[4 * i + c] * a + 255 * (1 - a));
  }
  return out;
}

/**
 * A picture as a PDF image: its dictionary (without /Length) and bytes. JPEGs
 * go in as they are; PNGs of 8-bit grey, colour or a palette, not
 * interlaced, straight from their compressed data. Null for anything else
 * (16-bit or see-through PNGs: JuraCAD itself always stores plain RGB).
 */
export function pdfImage(src: string): { dict: string; bytes: Uint8Array } | null {
  const got = imageBytes(src);
  if (!got) return null;
  if (got.format === "jpeg") {
    const info = jpegInfo(got.bytes);
    if (!info || !info.width || !info.height) return null;
    const space = info.channels === 1 ? "/DeviceGray" : info.channels === 4 ? "/DeviceCMYK" : "/DeviceRGB";
    const decode = info.channels === 4 ? " /Decode [1 0 1 0 1 0 1 0]" : "";
    return { dict: `/Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} /ColorSpace ${space} /BitsPerComponent 8${decode} /Filter /DCTDecode`, bytes: got.bytes };
  }
  const p = pngParts(got.bytes);
  if (!p || p.depth !== 8 || p.interlace !== 0) return null;
  let space: string;
  let colours: number;
  if (p.colour === 0) {
    space = "/DeviceGray";
    colours = 1;
  } else if (p.colour === 2) {
    space = "/DeviceRGB";
    colours = 3;
  } else if (p.colour === 3 && p.palette) {
    const hex = Array.from(p.palette, (v) => v.toString(16).padStart(2, "0")).join("");
    space = `[/Indexed /DeviceRGB ${p.palette.length / 3 - 1} <${hex}>]`;
    colours = 1;
  } else return null;
  return {
    dict: `/Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace ${space} /BitsPerComponent 8 /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors ${colours} /BitsPerComponent 8 /Columns ${p.width} >>`,
    bytes: p.data,
  };
}
