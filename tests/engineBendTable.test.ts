/**
 * The bend table against the real OpenCascade engine: a bracket bent up on
 * one side and down on the other — its flat pattern's bends (labels, angles,
 * inside radii, directions, allowances) and the table on a drawing.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import type { EdgeRef } from "../src/geometry/topoRef";
import { GeometryEngine } from "../src/kernel/engine";
import { addDrawing, toggleView } from "../src/drawing/drawing";
import { bendCells, bendTableLines, flatBendRows } from "../src/drawing/bendTable";
import { layoutSheet } from "../src/drawing/sheet";
import { flatProjection } from "../src/sheetmetal/flatExport";
import { emptyDocument } from "../src/model/document";
import type { Feature } from "../src/model/types";
import { addRectangle } from "../src/sketch/ops";
import { emptySketch } from "../src/sketch/types";

beforeAll(async () => {
  setOC(await opencascade());
});

let engine: GeometryEngine;
afterEach(() => engine?.dispose());
const build = (features: Feature[]) => {
  engine?.dispose();
  engine = new GeometryEngine();
  return engine.rebuild(features);
};
const plate: Feature = { id: "plate", name: "plate", type: "sketch", operation: "new", suppressed: false, params: {}, sketch: { plane: { kind: "default", name: "Top" }, data: addRectangle(emptySketch(), { x: 0, y: 0 }, { x: 100, y: 50 }).sketch } };
const sheet: Feature = { id: "sm", name: "Sheet metal 1", type: "sheetMetal", operation: "new", suppressed: false, params: { thickness: "2", radius: "2", kFactor: "0.45", depth: "20" }, sketchRef: "plate" };
const T = 2;
const R = 2;
const K = 0.45;

describe("bend table of a two-bend bracket", () => {
  it("lists one bend up 90° and one down 60°, each with its radius, K-factor and allowance", () => {
    const base = build([plate, sheet]);
    expect(base.featureErrors).toEqual({});
    const edges = base.parts[0].edgeRefs.filter((e): e is EdgeRef => e.kind === "edge" && e.curve === "LINE");
    const along = (x: number, z: number) => edges.find((e) => Math.abs(e.a[0] - x) < 1e-6 && Math.abs(e.b[0] - x) < 1e-6 && Math.abs(e.a[2] - z) < 1e-6 && Math.abs(e.b[2] - z) < 1e-6)!;
    const up: Feature = { id: "f1", name: "Flange 1", type: "flange", operation: "add", suppressed: false, params: { length: "20", angle: "90", inset: "0" }, picks: [{ partId: "sm", ref: along(100, T) }] };
    const down: Feature = { id: "f2", name: "Flange 2", type: "flange", operation: "add", suppressed: false, params: { length: "15", angle: "60", inset: "0" }, picks: [{ partId: "sm", ref: along(0, 0) }], flipSide: true };
    const r = build([plate, sheet, up, down]);
    expect(r.featureErrors).toEqual({});
    expect(r.parts).toHaveLength(1);
    const flat = r.parts[0].flat!;
    expect(flat.bends).toHaveLength(2);
    const rows = flatBendRows(flat);
    expect(rows.map((x) => x.tag)).toEqual(["B1", "B2"]);
    // The engine's own allowances: angle × (R + K·T).
    const allowance = (deg: number) => (deg * Math.PI) / 180 * (R + K * T);
    const byAngle = [...rows].sort((a, b) => b.angle - a.angle);
    expect(byAngle[0].angle).toBeCloseTo(90, 9);
    expect(byAngle[0].up).toBe(true);
    expect(byAngle[0].radius).toBeCloseTo(R, 9);
    expect(byAngle[0].allowance!).toBeCloseTo(allowance(90), 9);
    expect(byAngle[1].angle).toBeCloseTo(60, 9);
    expect(byAngle[1].up).toBe(false);
    expect(byAngle[1].radius).toBeCloseTo(R, 9);
    expect(byAngle[1].allowance!).toBeCloseTo(allowance(60), 9);
    expect(rows.every((x) => x.k === K)).toBe(true);
    // The flat pattern is as long as the plate, both walls and both allowances (each wall's straight part after its bend's setback).
    const xs = flat.outline.map((p) => p[0]);
    const width = Math.max(...xs) - Math.min(...xs);
    expect(width).toBeGreaterThan(100 + allowance(90) + allowance(60));
    // The bend lines sit where the strips are, B1 nearer the side its flange is on.
    const lineX = flat.bends.map((b) => (b.line[0][0] + b.line[1][0]) / 2);
    const upAt = lineX[rows.indexOf(byAngle[0])];
    const downAt = lineX[rows.indexOf(byAngle[1])];
    expect(upAt).toBeGreaterThan(downAt);

    // On a drawing: the table's cells and the labels on the lines.
    let d = addDrawing(emptyDocument(), "d1", { kind: "part", id: "sm" }).drawings![0];
    d = toggleView(d, "flat");
    d = { ...d, views: d.views.filter((v) => v.kind === "flat"), bendTable: true };
    const projections = { flat: flatProjection(flat) };
    const l = layoutSheet(d, projections, { designName: "D", subject: "S", date: "14/12/2026" });
    const texts = l.prims.flatMap((p) => (p.kind === "text" ? [p.text] : []));
    for (const row of rows) for (const cell of bendCells(row, "mm")) expect(texts).toContain(cell);
    expect(texts).toContain("90°");
    expect(texts).toContain("60°");
    expect(texts).toContain("DOWN");
    expect(l.bendTable).toBeTruthy();
    expect(bendTableLines(d, projections, "mm").join("\n")).toMatch(/up 90°, inside radius 2 mm, K-factor 0.45, bend allowance 4.56 mm\n.*down 60°.*bend allowance 3.04 mm/s);
  });
});
