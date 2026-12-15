import { describe, expect, it } from "vitest";
import { arcPoints, circleThrough, hatchFill, hatchNote, hatchRegion, hatchSources, parseSketch, pathSnapPoints, sketchKeyPoints, sketchNote, sketchPrims, snapSketch, signedArea, type P2 } from "../src/drawing/sheetSketch";
import { imageNote, jpegInfo, onWhite, parseImage, pdfImage, pngFile, pngParts, pngRows, resizedImage, bytesBase64, shrunkSize } from "../src/drawing/sheetImage";
import { sheetDxf, sheetPdf, sheetSvg } from "../src/drawing/export";
import { parseDrawings } from "../src/drawing/drawing";
import { deflateSync } from "node:zlib";
import type { Prim } from "../src/drawing/sheet";

const square = (x: number, y: number, s: number): { pts: P2[]; closed: boolean } => ({ pts: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]], closed: true });
const area = (loops: P2[][]) => loops.reduce((a, l, i) => a + (i === 0 ? Math.abs(signedArea(l)) : -Math.abs(signedArea(l))), 0);

describe("sheet sketch shapes", () => {
  it("makes notes measured from their first point", () => {
    const n = sketchNote("a", "line", [[10, 20], [40, 20]])!;
    expect(n.at).toEqual([10, 20]);
    expect(n.sketch).toEqual({ kind: "line", pts: [[0, 0], [30, 0]] });
    expect(sketchNote("b", "line", [[1, 1], [1, 1]])).toBeNull();
    const c = sketchNote("c", "circle", [[50, 50], [53, 54]], { weight: 0.5, dashed: true })!;
    expect(c.sketch).toEqual({ kind: "circle", pts: [[0, 0]], r: 5, weight: 0.5, dashed: true });
    expect(sketchNote("d", "arc", [[0, 0], [1, 1], [2, 2]])).toBeNull();
    const p = sketchNote("e", "polyline", [[0, 0], [10, 0], [10, 0], [10, 10]], {}, true)!;
    expect(p.sketch?.pts.length).toBe(3);
    expect(p.sketch?.closed).toBe(true);
  });

  it("draws an arc through its middle point, the right way round", () => {
    const pts = arcPoints([10, 0], [0, 10], [-10, 0]);
    expect(pts[0]).toEqual([10, 0]);
    expect(pts[pts.length - 1]).toEqual([-10, 0]);
    expect(Math.max(...pts.map((p) => p[1]))).toBeCloseTo(10, 1);
    const below = arcPoints([10, 0], [0, -10], [-10, 0]);
    expect(Math.min(...below.map((p) => p[1]))).toBeCloseTo(-10, 1);
    expect(circleThrough([0, 0], [1, 1], [2, 2])).toBeNull();
  });

  it("gives prims with their weight, dashed as hidden lines", () => {
    const n = sketchNote("r", "rect", [[0, 0], [20, 10]], { weight: 0.7 })!;
    const d = sketchPrims(n.at, n.sketch!);
    expect(d.box).toEqual([0, 0, 20, 10]);
    const p = d.prims[0] as Extract<Prim, { kind: "path" }>;
    expect(p).toMatchObject({ style: "visible", width: 0.7, closed: true, from: "sketch" });
    const dash = sketchPrims([0, 0], { kind: "line", pts: [[0, 0], [5, 0]], dashed: true }).prims[0] as Extract<Prim, { kind: "path" }>;
    expect(dash.style).toBe("hidden");
    expect(sheetSvg(d.prims, [297, 210])).toContain('stroke-width="0.7"');
  });

  it("key points: ends, middles, centres", () => {
    expect(sketchKeyPoints({ kind: "line", pts: [[0, 0], [10, 0]] }, [5, 5])).toEqual([[5, 5], [15, 5], [10, 5]]);
    const c = sketchKeyPoints({ kind: "circle", pts: [[0, 0]], r: 3 }, [1, 1]);
    expect(c[0]).toEqual([1, 1]);
  });

  it("reads saved shapes carefully", () => {
    expect(parseSketch({ kind: "line", pts: [[0, 0], [1, 1]], weight: 0.5 })).toEqual({ kind: "line", pts: [[0, 0], [1, 1]], weight: 0.5 });
    expect(parseSketch({ kind: "line", pts: [[0, 0]] })).toBeNull();
    expect(parseSketch({ kind: "circle", pts: [], r: -1 })).toBeNull();
    expect(parseSketch({ kind: "blob" })).toBeNull();
    expect(parseSketch({ kind: "hatch", loops: [[[0, 0], [1, 0], [1, 1]]], spacing: 3 })).toMatchObject({ kind: "hatch", spacing: 3 });
    expect(parseSketch({ kind: "polyline", pts: [[0, 0], ["x", 1]] })).toBeNull();
  });
});

describe("snapping on the sheet", () => {
  const points: P2[] = [[10, 10], [30, 10]];
  it("snaps to the nearest point within reach", () => {
    expect(snapSketch([10.5, 10.4], points, 1, null)).toEqual({ at: [10, 10], kind: "point" });
    expect(snapSketch([12, 12], points, 1, null)).toEqual({ at: [12, 12], kind: null });
  });
  it("lines up level or upright with the last point, unless Shift", () => {
    expect(snapSketch([50, 50.5], [], 1, [0, 50])).toEqual({ at: [50, 50], kind: "horizontal" });
    expect(snapSketch([0.6, 30], [], 1, [0, 0])).toEqual({ at: [0, 30], kind: "vertical" });
    expect(snapSketch([20, 15], [], 1, [0, 0]).kind).toBeNull();
    expect(snapSketch([10.5, 10.4], points, 1, null, true)).toEqual({ at: [10.5, 10.4], kind: null });
  });
  it("takes ends and middles of the sheet's lines", () => {
    const pts = pathSnapPoints([{ points: [0, 0, 10, 0] }, { points: [0, 0, 1, 1, 2, 0, 3, 1, 4, 0, 5, 1, 6, 0] }]);
    expect(pts).toContainEqual([5, 0]);
    expect(pts).toContainEqual([6, 0]);
    expect(pts).not.toContainEqual([3, 1]);
  });
});

describe("hatch region", () => {
  it("finds the square round a click", () => {
    const r = hatchRegion([5, 5], [square(0, 0, 10)])!;
    expect(r).toHaveLength(1);
    expect(area(r)).toBeCloseTo(100);
    expect(hatchRegion([15, 5], [square(0, 0, 10)])).toBeNull();
  });

  it("finds an area closed by lines that cross and stick out", () => {
    // A # shape: the middle square is closed by four crossing lines.
    const lines: { pts: P2[]; closed: boolean }[] = [
      { pts: [[0, 10], [30, 10]], closed: false },
      { pts: [[0, 20], [30, 20]], closed: false },
      { pts: [[10, 0], [10, 30]], closed: false },
      { pts: [[20, 0], [20, 30]], closed: false },
    ];
    const r = hatchRegion([15, 15], lines)!;
    expect(area(r)).toBeCloseTo(100);
    expect(hatchRegion([5, 5], lines)).toBeNull();
  });

  it("joins a line ending on another (a T) and splits a box in two", () => {
    const r = hatchRegion([5, 5], [square(0, 0, 20), { pts: [[10, 0], [10, 20]], closed: false }])!;
    expect(area(r)).toBeCloseTo(200);
    // A sketch line drawn right along a view's edge doesn't spoil it.
    const twice = hatchRegion([5, 5], [square(0, 0, 20), { pts: [[0, 0], [20, 0]], closed: false }, { pts: [[10, 0], [10, 20]], closed: false }])!;
    expect(area(twice)).toBeCloseTo(200);
  });

  it("leaves holes (a view inside a frame) unhatched", () => {
    const r = hatchRegion([5, 5], [square(0, 0, 100), square(40, 40, 20), square(45, 45, 5)])!;
    expect(r).toHaveLength(2);
    expect(area(r)).toBeCloseTo(10000 - 400);
    const lines = hatchFill(r, 2.5, 45);
    expect(lines.length).toBeGreaterThan(50);
    // No hatch line runs through the hole's middle.
    for (const [a, b] of lines) {
      for (let t = 0.05; t < 1; t += 0.05) {
        const x = a[0] + (b[0] - a[0]) * t;
        const y = a[1] + (b[1] - a[1]) * t;
        expect(x > 40.2 && x < 59.8 && y > 40.2 && y < 59.8).toBe(false);
      }
    }
    const note = hatchNote("h", r);
    expect(sketchPrims(note.at, note.sketch!).prims.every((p) => p.kind === "path" && p.from === "hatch")).toBe(true);
  });

  it("closes small gaps where lines nearly meet", () => {
    const open = { pts: [[0, 0], [10, 0], [10, 10], [0, 10], [0, 0.01]] as P2[], closed: false };
    expect(hatchRegion([5, 5], [open], 0.02)).not.toBeNull();
  });

  it("looks at views' lines, the border and sketch lines only", () => {
    const prims: Prim[] = [
      { kind: "path", points: [0, 0, 1, 0], style: "visible" },
      { kind: "path", points: [0, 0, 1, 0], style: "thin" },
      { kind: "path", points: [0, 0, 1, 0], style: "thin", from: "sketch" },
      { kind: "path", points: [0, 0, 1, 0], style: "thin", from: "hatch" },
      { kind: "path", points: [0, 0, 1, 0], style: "border" },
      { kind: "path", points: [0, 0, 1, 0], style: "centre" },
    ];
    expect(hatchSources(prims)).toHaveLength(3);
  });
});

/** A tiny RGB PNG (like the ones JuraCAD stores). */
function tinyPng(w = 4, h = 3): string {
  const rgb = new Uint8Array(w * h * 3).map((_, i) => (i * 37) % 256);
  return `data:image/png;base64,${bytesBase64(pngFile(w, h, new Uint8Array(deflateSync(pngRows(w, h, rgb)))))}`;
}

describe("pictures on the sheet", () => {
  it("keep their proportions", () => {
    const n = imageNote("i", [20, 200], tinyPng(), [400, 100]);
    expect(n.image).toMatchObject({ w: 40, h: 10 });
    expect(resizedImage(n.image!, 80)).toMatchObject({ w: 80, h: 20 });
    expect(resizedImage(n.image!, 0.1).h).toBeGreaterThanOrEqual(2);
    expect(shrunkSize(3000, 1500)).toEqual([1200, 600]);
    expect(shrunkSize(30, 15)).toEqual([30, 15]);
  });

  it("are read carefully", () => {
    const src = tinyPng();
    expect(parseImage({ src, w: 10, h: 5, px: [4, 3] })).toEqual({ src, w: 10, h: 5, px: [4, 3] });
    expect(parseImage({ src: "data:text/html;base64,AAAA", w: 10, h: 5 })).toBeNull();
    expect(parseImage({ src: "javascript:alert(1)", w: 10, h: 5 })).toBeNull();
    expect(parseImage({ src, w: -1, h: 5 })).toBeNull();
    const [d] = parseDrawings([{ id: "d", name: "D", source: null, sheet: "A4", hiddenLines: true, views: [], title: {}, notes: [{ id: "n1", at: [1, 2], text: "", image: { src, w: 10, h: 5, px: [4, 3] } }, { id: "n2", at: [1, 2], text: "", image: { src: "bad", w: 1, h: 1 } }, { id: "n3", at: [0, 0], text: "", sketch: { kind: "line", pts: [[0, 0], [5, 5]] } }] }]);
    expect(d.notes?.map((n) => n.id)).toEqual(["n1", "n3"]);
  });

  it("go into the PDF as image objects (PNG with its predictor, JPEG as it is)", () => {
    const src = tinyPng();
    expect(pngParts(Uint8Array.from(atob(src.split(",")[1]), (c) => c.charCodeAt(0)))).toMatchObject({ width: 4, height: 3, colour: 2 });
    expect(pdfImage(src)?.dict).toContain("/Predictor 15 /Colors 3");
    const prims: Prim[] = [{ kind: "image", x: 10, y: 20, w: 40, h: 30, src }, { kind: "image", x: 100, y: 20, w: 40, h: 30, src }];
    const text = new TextDecoder("latin1").decode(sheetPdf(prims, [297, 210]));
    expect(text).toContain("/Subtype /Image /Width 4 /Height 3");
    expect(text).toContain("/XObject << /Im1");
    expect(text).toContain("/Im1 Do");
    // (Written once, drawn twice.)
    expect(text.split("/Subtype /Image").length).toBe(2);
    expect(text.split("/Im1 Do").length).toBe(3);
    // The xref offsets still point at the objects.
    const start = Number(/startxref\n(\d+)/.exec(text)![1]);
    expect(text.slice(start, start + 4)).toBe("xref");
    const offs = text.slice(start).split("\n").slice(3).filter((l) => / n $/.test(l)).map((l) => Number(l.slice(0, 10)));
    offs.forEach((o, i) => expect(text.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    // SVG has it; DXF its frame.
    expect(sheetSvg(prims, [297, 210])).toContain(`<image x="10" y="160" width="40" height="30"`);
    expect(sheetDxf(prims).split("LINE").length - 1).toBeGreaterThanOrEqual(8);
    // A picture the PDF can't carry (a see-through PNG) is drawn as its frame.
    const odd = new TextDecoder("latin1").decode(sheetPdf([{ kind: "image", x: 1, y: 1, w: 2, h: 2, src: "data:image/png;base64,AAAA" }], [100, 100]));
    expect(odd).toContain(" re S");
  });

  it("reads a JPEG's size", () => {
    const sof = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 20, 0, 30, 3, 1, 0x11, 0];
    expect(jpegInfo(new Uint8Array(sof))).toEqual({ width: 30, height: 20, channels: 3 });
    const src = `data:image/jpeg;base64,${bytesBase64(new Uint8Array([...sof, 0xff, 0xd9]))}`;
    expect(pdfImage(src)?.dict).toContain("/DCTDecode");
  });

  it("lays see-through pixels on white", () => {
    expect(Array.from(onWhite(new Uint8Array([0, 0, 0, 0, 0, 0, 0, 255])))).toEqual([255, 255, 255, 0, 0, 0]);
  });
});

import { layoutSheet } from "../src/drawing/sheet";
import { addDrawing, putNote } from "../src/drawing/drawing";
import { applyTemplate, parseTemplates, serializeTemplates, templateFrom } from "../src/drawing/templates";
import { emptyDocument } from "../src/model/document";
import type { ViewKind } from "../src/model/types";
import type { ViewProjection } from "../src/kernel/protocol";

const rectView = (kind: ViewKind, w: number, h: number): ViewProjection => ({ kind, visible: [[0, 0, w, 0, w, h, 0, h, 0, 0]], hidden: [], circles: [], points: [], bounds: [0, 0, w, h] });
const blocks = { front: rectView("front", 40, 20), top: rectView("top", 40, 30), right: rectView("right", 30, 20), iso: rectView("iso", 50, 45) };
const info = { designName: "Design", subject: "Bracket", date: "14/10/2026" };

describe("sketches and pictures on a laid-out sheet", () => {
  const plain = addDrawing(emptyDocument(), "d1", { kind: "part", id: "f1" }).drawings![0];

  it("draw through the sheet's prims (so PDF, SVG and DXF follow) and can be picked", () => {
    let d = putNote(plain, sketchNote("s1", "line", [[20, 20], [60, 20]], { weight: 0.5 })!);
    d = putNote(d, imageNote("i1", [20, 190], tinyPng(), [4, 3], 40));
    const l = layoutSheet(d, blocks, info);
    expect(l.prims.some((p) => p.kind === "path" && p.from === "sketch" && p.width === 0.5)).toBe(true);
    expect(l.prims.some((p) => p.kind === "image" && p.w === 40 && p.h === 30 && p.y === 160)).toBe(true);
    expect(l.notes.find((n) => n.id === "s1")?.lines).toEqual([[20, 20, 60, 20]]);
    expect(l.notes.find((n) => n.id === "i1")?.box).toEqual([20, 160, 60, 190]);
    expect(new TextDecoder("latin1").decode(sheetPdf(l.prims, l.size))).toContain("/Im1 Do");
  });

  it("hatch a view's outline from the laid-out sheet", () => {
    const l = layoutSheet(plain, blocks, info);
    const front = l.views.find((v) => v.key === "front")!;
    const mid: P2 = [(front.box[0] + front.box[2]) / 2, (front.box[1] + front.box[3]) / 2];
    const r = hatchRegion(mid, hatchSources(l.prims))!;
    const w = front.box[2] - front.box[0];
    const h = front.box[3] - front.box[1];
    expect(area(r)).toBeCloseTo(w * h, 1);
  });

  it("a template carries its pictures to new drawings, once", () => {
    const d = putNote(plain, imageNote("logo", [200, 30], tinyPng(), [4, 3], 20));
    const [t] = parseTemplates(JSON.parse(serializeTemplates([templateFrom(d, "t1", "Mine")])));
    expect(t.images?.[0].image?.w).toBe(20);
    const applied = applyTemplate(plain, t);
    expect(applied.notes?.map((n) => n.id)).toEqual(["logo"]);
    expect(applyTemplate(applied, t).notes).toHaveLength(1);
  });
});
