/** Claude's add_drawing_note "bend_table" (and describe_drawing listing it), with the real OpenCascade engine. */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { GeometryEngine } from "../src/kernel/engine";
import { drawingsOf } from "../src/mcp/drawingTools";
import type { EdgeRef } from "../src/geometry/topoRef";
import { DesignFolder } from "../src/mcp/files";
import { Session } from "../src/mcp/session";
import { callTool, type ToolResult } from "../src/mcp/tools";
import { emptyDocument } from "../src/model/document";
import type { Feature } from "../src/model/types";
import { addRectangle } from "../src/sketch/ops";
import { emptySketch } from "../src/sketch/types";

beforeAll(async () => {
  setOC(await opencascade());
});

const dirs: string[] = [];
const sessions: Session[] = [];
afterEach(() => {
  sessions.splice(0).forEach((s) => s.dispose());
  dirs.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));
});
const textOf = (r: ToolResult) => r.content.map((c) => (c.type === "text" ? c.text : `[${c.mimeType}]`)).join("\n");
async function ok(s: Session, name: string, args: unknown = {}) {
  const r = await callTool(s, name, args);
  if (r.isError) throw new Error(`${name} failed: ${textOf(r)}`);
  return textOf(r);
}

const plate: Feature = { id: "plate", name: "plate", type: "sketch", operation: "new", suppressed: false, params: {}, sketch: { plane: { kind: "default", name: "Top" }, data: addRectangle(emptySketch(), { x: 0, y: 0 }, { x: 100, y: 50 }).sketch } };
const sheet: Feature = { id: "sm", name: "Sheet metal 1", type: "sheetMetal", operation: "new", suppressed: false, params: { thickness: "2", radius: "2", kFactor: "0.45", depth: "20" }, sketchRef: "plate" };

function bracket(): Feature[] {
  const e = new GeometryEngine();
  try {
    const base = e.rebuild([plate, sheet]);
    const edges = base.parts[0].edgeRefs.filter((x): x is EdgeRef => x.kind === "edge" && x.curve === "LINE");
    const along = (x: number, z: number) => edges.find((r) => Math.abs(r.a[0] - x) < 1e-6 && Math.abs(r.b[0] - x) < 1e-6 && Math.abs(r.a[2] - z) < 1e-6 && Math.abs(r.b[2] - z) < 1e-6)!;
    return [
      plate,
      sheet,
      { id: "f1", name: "Flange 1", type: "flange", operation: "add", suppressed: false, params: { length: "20", angle: "90", inset: "0" }, picks: [{ partId: "sm", ref: along(100, 2) }] },
      { id: "f2", name: "Flange 2", type: "flange", operation: "add", suppressed: false, params: { length: "15", angle: "60", inset: "0" }, picks: [{ partId: "sm", ref: along(0, 0) }], flipSide: true },
    ];
  } finally {
    e.dispose();
  }
}

describe("add_drawing_note bend_table", () => {
  it("puts a bend table on a sheet with a flat pattern, lists it, and takes it off again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "juracad-mcp-bend-"));
    dirs.push(dir);
    const s = new Session(new DesignFolder(join(dir, "JuraCAD")));
    sessions.push(s);
    s.commit({ ...emptyDocument("Bracket"), features: bracket() });
    const parts = (await s.buildAllAsync()).parts;
    await ok(s, "create_drawing", { part: parts[0].name, views: ["front"] });
    const name = drawingsOf(s.doc)[0].name;
    // No flat view yet: said plainly.
    const refused = await callTool(s, "add_drawing_note", { drawing: name, bend_table: true });
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toMatch(/flat pattern view/);
    await ok(s, "edit_drawing", { drawing: name, views: ["front", "flat"] });
    const added = await ok(s, "add_drawing_note", { drawing: name, bend_table: true });
    expect(added).toMatch(/2 bends/);
    expect(added).toMatch(/B1: up 90°, inside radius 2 mm, K-factor 0.45, bend allowance 4.56 mm/);
    expect(added).toMatch(/B2: down 60°/);
    expect(drawingsOf(s.doc)[0].bendTable).toBe(true);
    expect(await ok(s, "describe_drawing", { drawing: name })).toMatch(/Bend table on the sheet:\n- B1: up 90°/);
    await ok(s, "add_drawing_note", { drawing: name, bend_table: false });
    expect(drawingsOf(s.doc)[0].bendTable).toBeUndefined();
  });
});
