/**
 * Claude's add_drawing_note "lines", "hatch_at" and "image" (src/mcp/drawingExtras.ts), with the real OpenCascade engine.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DesignFolder } from "../src/mcp/files";
import { Session } from "../src/mcp/session";
import { callTool, type ToolResult } from "../src/mcp/tools";
import { pictureForSheet } from "../src/mcp/sheetPictureFile";
import { pdfImage } from "../src/drawing/sheetImage";

beforeAll(async () => {
  setOC(await opencascade());
});

const dirs: string[] = [];
const sessions: Session[] = [];
afterEach(() => {
  sessions.splice(0).forEach((s) => s.dispose());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});

function newSession() {
  const dir = mkdtempSync(join(tmpdir(), "juracad-mcp-drwsketch-"));
  dirs.push(dir);
  const s = new Session(new DesignFolder(join(dir, "JuraCAD")));
  sessions.push(s);
  return s;
}

const textOf = (r: ToolResult) => r.content.map((c) => (c.type === "text" ? c.text : `[${c.mimeType}]`)).join("\n");
async function ok(s: Session, name: string, args: unknown = {}) {
  const r = await callTool(s, name, args);
  if (r.isError) throw new Error(`${name} failed: ${textOf(r)}`);
  return textOf(r);
}
async function fails(s: Session, name: string, args: unknown = {}) {
  const r = await callTool(s, name, args);
  expect(r.isError).toBe(true);
  return textOf(r);
}

/** An RGBA PNG with a see-through half (the extension lays it on white). */
function rgbaPng(w: number, h: number): Uint8Array {
  const crcT = new Uint32Array(256).map((_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Uint8Array) => {
    let c = 0xffffffff;
    for (const v of b) c = crcT[(c ^ v) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc(out.subarray(4, 8 + data.length)));
    return out;
  };
  const head = new Uint8Array(13);
  const hv = new DataView(head.buffer);
  hv.setUint32(0, w);
  hv.setUint32(4, h);
  head[8] = 8;
  head[9] = 6;
  const raw = new Uint8Array((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = y % 2 ? 1 : 0; // a Sub filter on odd rows
    for (let x = 0; x < w; x++) {
      const px = [200, 0, 0, x < w / 2 ? 255 : 0];
      for (let c = 0; c < 4; c++) {
        const left = y % 2 && x > 0 ? [200, 0, 0, x - 1 < w / 2 ? 255 : 0][c] : 0;
        raw[y * (w * 4 + 1) + 1 + x * 4 + c] = (px[c] - left) & 0xff;
      }
    }
  }
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", head), chunk("IDAT", new Uint8Array(deflateSync(raw))), chunk("IEND", new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

describe("sheet sketches and pictures for Claude", () => {
  it("reads a see-through PNG onto white, as a plain RGB PNG the PDF carries", () => {
    const pic = pictureForSheet(rgbaPng(8, 4), "logo.png");
    expect(pic.px).toEqual([8, 4]);
    expect(pdfImage(pic.src)?.dict).toContain("/Colors 3");
    expect(() => pictureForSheet(new Uint8Array([1, 2, 3]), "x.png")).toThrow(/isn't a PNG or JPEG/);
  });

  it("draws lines, hatches a view and puts a logo on the sheet", async () => {
    const s = newSession();
    await ok(s, "new_design", { name: "Plate" });
    await ok(s, "add_feature", { type: "box", width: 40, depth: 20, height: 10 });
    await ok(s, "create_drawing", { views: ["front", "top"] });
    expect(await ok(s, "add_drawing_note", { lines: [[[20, 20], [60, 20]], [[20, 30], [40, 30], [40, 40]]], weight: 0.5, dashed: true })).toMatch(/Added 2 lines/);
    const notes = () => s.doc.drawings![0].notes ?? [];
    expect(notes().map((n) => n.sketch?.kind)).toEqual(["line", "polyline"]);
    expect(notes()[0].sketch).toMatchObject({ weight: 0.5, dashed: true });
    expect(await fails(s, "add_drawing_note", { lines: [[[20, 20], [20, 20]]] })).toMatch(/no length/);
    expect(await fails(s, "add_drawing_note", { lines: [[[20, 20], [60, 20]]], text: "x" })).toMatch(/on their own/);

    // The front view's middle (describe_drawing gives its place).
    const described = await ok(s, "describe_drawing");
    expect(described).toMatch(/sketch line \(20, 20\) to \(60, 20\), 0.5 mm, dashed/);
    const desc = await ok(s, "add_drawing_note", { lines: [[[100, 100], [140, 100], [140, 130], [100, 130]]], closed: true });
    expect(desc).toMatch(/1 line/);
    expect(await ok(s, "add_drawing_note", { hatch_at: [120, 115] })).toMatch(/a hatched area/);
    expect(notes().at(-1)?.sketch?.kind).toBe("hatch");
    expect(await fails(s, "add_drawing_note", { hatch_at: [5, 5] })).toMatch(/isn't inside a closed area/);

    writeFileSync(join(s.folder!.root, "logo.png"), rgbaPng(40, 20));
    expect(await ok(s, "add_drawing_note", { image: "logo", width: 30, at: [200, 40] })).toMatch(/a picture 30 × 15 mm/);
    expect(notes().at(-1)?.image?.src.startsWith("data:image/png;base64,")).toBe(true);
    expect(await fails(s, "add_drawing_note", { image: "nothere" })).toMatch(/no file/);
    const pdf = await ok(s, "export_drawing", { format: "pdf", filename: "plate" });
    expect(pdf).toMatch(/plate/);
  });
});
