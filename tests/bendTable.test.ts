import { describe, expect, it } from "vitest";

import { addDrawing, parseDrawings, toggleView } from "../src/drawing/drawing";
import { bendCells, bendRows, bendTableView, flatBendRows } from "../src/drawing/bendTable";
import { sheetDxf, sheetPdf, sheetSvg } from "../src/drawing/export";
import { bendTableShape, bottomReserve, layoutSheet, SHEETS, type Prim } from "../src/drawing/sheet";
import { flatProjection } from "../src/sheetmetal/flatExport";
import type { FlatPatternData } from "../src/kernel/protocol";
import { emptyDocument } from "../src/model/document";
import type { Drawing } from "../src/model/types";
import { setLengthUnit } from "../src/model/units";

const flat = (n = 2): FlatPatternData => ({
  outline: [
    [0, 0],
    [100, 0],
    [100, 40],
    [0, 40],
  ],
  holes: [],
  bendLines: Array.from({ length: n }, (_, i): [[number, number], [number, number]] => [[20 + i * 5, 0], [20 + i * 5, 40]]),
  bends: Array.from({ length: n }, (_, i) => ({ line: [[20 + i * 5, 0], [20 + i * 5, 40]] as [[number, number], [number, number]], angle: i % 2 ? 45 : 90, radius: 2, up: i % 2 === 0, allowance: 4.2 })),
  thickness: 1.5,
  radius: 2,
  k: 0.44,
  notShown: [],
});

const info = { designName: "D", subject: "S", date: "14/12/2026" };
const flatDrawing = (extra: Partial<Drawing> = {}): Drawing => {
  let d = addDrawing(emptyDocument(), "d1", { kind: "part", id: "sm" }).drawings![0];
  d = toggleView(d, "flat");
  return { ...d, views: d.views.filter((v) => v.kind === "flat"), ...extra };
};
const texts = (l: { prims: Prim[] }) => l.prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));

describe("bend table rows", () => {
  it("labels the bends B1, B2… with direction, angle, radius, K-factor and allowance", () => {
    const rows = flatBendRows(flat());
    expect(rows.map((r) => r.tag)).toEqual(["B1", "B2"]);
    expect(bendCells(rows[0], "mm")).toEqual(["B1", "UP", "90°", "R2", "0.44", "4.2"]);
    expect(bendCells(rows[1], "mm")).toEqual(["B2", "DOWN", "45°", "R2", "0.44", "4.2"]);
  });

  it("works out the allowance when the flat pattern doesn't carry it", () => {
    const f = flat(1);
    delete f.bends[0].allowance;
    expect(flatBendRows(f)[0].allowance).toBeCloseTo((Math.PI / 2) * (2 + 0.44 * 1.5), 9);
    // A view's bends from an older result: no K-factor or allowance known.
    expect(bendCells(bendRows([{ angle: 90, radius: 1, up: false }])[0], "mm")).toEqual(["B1", "DOWN", "90°", "R1", "-", "-"]);
  });

  it("shows lengths in inches for inch designs", () => {
    const r = flatBendRows({ ...flat(1), bends: [{ ...flat(1).bends[0], radius: 25.4, allowance: 50.8 }] })[0];
    expect(bendCells(r, "in")).toEqual(["B1", "UP", "90°", "R1", "0.44", "2"]);
  });

  it("describes the sheet's own flat view first, and only one with bends", () => {
    const d = flatDrawing();
    expect(bendTableView(d, { flat: flatProjection(flat()) })).toBe("flat");
    expect(bendTableView(d, { flat: flatProjection(flat(0)) })).toBeNull();
    expect(bendTableView({ views: [{ id: "t", kind: "top" }] }, {})).toBeNull();
  });
});

describe("bend table on the sheet", () => {
  it("is off unless asked for: the old list under the view stays", () => {
    const l = layoutSheet(flatDrawing(), { flat: flatProjection(flat()) }, info);
    expect(l.bendTable).toBeUndefined();
    expect(texts(l)).toContain("B1: UP 90°  R2");
  });

  it("puts a table above the title block, labels the bend lines and drops the list under the view", () => {
    const l = layoutSheet(flatDrawing({ bendTable: true }), { flat: flatProjection(flat()) }, info);
    const t = texts(l);
    expect(t).toEqual(expect.arrayContaining(["BEND", "DIRECTION", "ANGLE", "RADIUS", "K-FACTOR", "ALLOWANCE", "B1", "B2", "UP", "DOWN", "90°", "45°", "0.44", "4.2"]));
    expect(t).not.toContain("B1: UP 90°  R2");
    // Each bend's label on its line, and once in the table.
    expect(t.filter((x) => x === "B1")).toHaveLength(2);
    const box = l.bendTable!.box;
    expect(box[2] - box[0]).toBe(180);
    expect(box[3] - box[1]).toBe(3 * 6);
    // Right above the title block (no parts list or revisions), and the views keep clear of it.
    const [W] = SHEETS[flatDrawing().sheet];
    expect(box[2]).toBeCloseTo(W - 10, 6);
    const view = l.views.find((v) => v.key === "flat")!;
    expect(view.box[1]).toBeGreaterThan(box[3]);
  });

  it("goes where it was dragged, uses a decimal comma when asked, and survives saving", () => {
    const d = flatDrawing({ bendTable: true, bendTableAt: [20, 150], decimalComma: true });
    const l = layoutSheet(d, { flat: flatProjection(flat()) }, info);
    expect(l.bendTable!.box[0]).toBe(20);
    expect(l.bendTable!.box[3]).toBe(150);
    expect(texts(l)).toContain("0,44");
    const back = parseDrawings(JSON.parse(JSON.stringify([d])))[0];
    expect(back.bendTable).toBe(true);
    expect(back.bendTableAt).toEqual([20, 150]);
    // Room kept above the title block only when it isn't dragged away.
    expect(bottomReserve(d, undefined, 0, SHEETS.A4, 2)).toBe(bottomReserve(d, undefined, 0, SHEETS.A4, 0));
    expect(bottomReserve({ ...d, bendTableAt: undefined }, undefined, 0, SHEETS.A4, 2)).toBe(bottomReserve(d, undefined, 0, SHEETS.A4, 0) + 21);
  });

  it("wraps a long table into columns", () => {
    const shape = bendTableShape(40, SHEETS.A4);
    expect(shape.columns).toBeGreaterThan(1);
    expect(shape.w).toBe(shape.columns * 110);
    const l = layoutSheet(flatDrawing({ bendTable: true, sheet: "A4" }), { flat: flatProjection(flat(40)) }, info);
    expect(texts(l).filter((x) => x === "BEND")).toHaveLength(shape.columns);
    expect(texts(l)).toContain("B40");
  });

  it("is in the SVG, PDF and DXF", () => {
    const l = layoutSheet(flatDrawing({ bendTable: true }), { flat: flatProjection(flat()) }, info);
    expect(sheetSvg(l.prims, l.size)).toContain("ALLOWANCE");
    expect(sheetDxf(l.prims)).toContain("ALLOWANCE");
    const pdf = new TextDecoder("latin1").decode(sheetPdf(l.prims, l.size));
    expect(pdf).toContain("K-FACTOR");
  });

  it("gives inch designs' radii and allowances in inches", () => {
    setLengthUnit("in");
    try {
      const f = flat(1);
      f.bends[0] = { ...f.bends[0], radius: 25.4, allowance: 50.8 };
      const l = layoutSheet(flatDrawing({ bendTable: true }), { flat: flatProjection(f) }, info);
      expect(texts(l)).toEqual(expect.arrayContaining(["R1", "2"]));
    } finally {
      setLengthUnit("mm");
    }
  });
});
