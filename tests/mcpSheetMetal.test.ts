/**
 * Sheet metal in the Claude extension (src/mcp/sheetSpec.ts), with the real OpenCascade engine: a bracket (base + two
 * flanges) whose flat pattern is the right size, hems, corner breaks, a bend along a line, a tab, and a part
 * converted to sheet metal — the same Feature records the app's dialogs make.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DesignFolder } from "../src/mcp/files";
import { Session } from "../src/mcp/session";
import { callTool, type ToolResult } from "../src/mcp/tools";
import { bendAllowance } from "../src/sheetmetal/sheet";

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
  const dir = mkdtempSync(join(tmpdir(), "juracad-mcp-sheet-"));
  dirs.push(dir);
  const folder = join(dir, "JuraCAD");
  const s = new Session(new DesignFolder(folder));
  sessions.push(s);
  return { s, folder };
}

const textOf = (r: ToolResult) => r.content.map((c) => (c.type === "text" ? c.text : `[${c.mimeType}]`)).join("\n");
async function ok(s: Session, name: string, args: unknown = {}) {
  const r = await callTool(s, name, args);
  if (r.isError) throw new Error(`${name} failed: ${textOf(r)}`);
  return textOf(r);
}
async function refused(s: Session, name: string, args: unknown = {}) {
  const r = await callTool(s, name, args);
  expect(r.isError).toBe(true);
  return textOf(r);
}

function flatSize(s: Session, partName?: string) {
  const parts = s.build().parts.filter((p) => p.flat);
  const p = partName ? parts.find((x) => x.name === partName)! : parts[parts.length - 1];
  const pts = p.flat!.boundary ? p.flat!.boundary.flat() : p.flat!.outline;
  const xs = pts.map((q) => q[0]);
  const ys = pts.map((q) => q[1]);
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys), flat: p.flat!, part: p };
}

/** A 100 × 60 plate 2 mm thick, bends R2, K 0.45. */
async function plate(s: Session) {
  await ok(s, "new_design", { name: "Bracket" });
  await ok(s, "add_sketch", { plane: "Top", shapes: [{ type: "rectangle", corner: [0, 0], width: 100, height: 60 }] });
  return ok(s, "add_feature", { type: "sheet_metal", thickness: 2, bend_radius: 2, k_factor: 0.45 });
}

describe("sheet metal made by Claude", () => {
  it("makes a bracket: a base and two flanges, with the right flat pattern", async () => {
    const { s, folder } = newSession();
    expect(await plate(s)).toMatch(/sheet metal from Sketch 1, 2 mm thick, bends R2 K 0.45/);
    const base = s.doc.features[1];
    expect(base.type).toBe("sheetMetal");
    expect(base.params).toMatchObject({ thickness: "2", radius: "2", kFactor: "0.45" });
    expect(base.sketchRef).toBe(s.doc.features[0].id);
    // Two flanges, 20 mm up off the long edges (the top face's edges at y = 0 and y = 60).
    await ok(s, "add_feature", { type: "flange", edges: [{ near: [50, 0, 2] }, { near: [50, 60, 2] }], length: 20, angle: 90 });
    const fl = s.doc.features[2];
    expect(fl.type).toBe("flange");
    expect(fl.picks).toHaveLength(2);
    expect(fl.params.length).toBe("20");
    expect(s.build().errors).toEqual({});
    const { w, h, flat, part } = flatSize(s);
    expect(flat.bends).toHaveLength(2);
    // Across the bends: 60 + 2 × (allowance + straight 20 − (R + T)).
    const across = 60 + 2 * (bendAllowance(90, 2, 2, 0.45) + 20 - 4);
    // (Laid out with the bend lines across x.)
    const sides = [w, h].sort((a, b) => a - b);
    [100, across].sort((a, b) => a - b).forEach((v, k) => expect(sides[k]).toBeCloseTo(v, 3));
    // Folded: 100 long, 60 + 2 × 2 + … wide? — the flanges stand 20 up from the base's bottom face.
    const zs: number[] = [];
    for (let i = 2; i < part.vertices.length; i += 3) zs.push(part.vertices[i]);
    expect(Math.max(...zs) - Math.min(...zs)).toBeCloseTo(20, 3);
    // describe_design lists the bends and the flat pattern.
    const d = await ok(s, "describe_design");
    expect(d).toMatch(/sheet metal 2 mm thick, K 0\.45; 2 bends: B1 90° up R2 \(allowance 4\.56 mm\), B2 90° up R2/);
    expect(d).toMatch(new RegExp(`flat pattern (100 × ${Math.round(across * 100) / 100}|${Math.round(across * 100) / 100} × 100) mm`));
    // export_for_laser gives the flat pattern with its bend lines.
    const laser = await ok(s, "export_for_laser", { flat_pattern: part.name, filename: "bracket" });
    expect(laser).toMatch(/2 score line/);
    expect(readFileSync(join(folder, "bracket.svg"), "utf8")).toMatch(/#0000FF/i);
    // Edited: the flanges down and shorter.
    await ok(s, "edit_feature", { feature: fl.name, down: true, length: 15 });
    expect(s.doc.features[2].flipSide).toBe(true);
    expect(flatSize(s).flat.bends.every((b) => !b.up)).toBe(true);
    const after = [flatSize(s).w, flatSize(s).h];
    expect(after.some((v) => Math.abs(v - (60 + 2 * (bendAllowance(90, 2, 2, 0.45) + 15 - 4))) < 1e-3)).toBe(true);
  });

  it("flange options, hems and corner breaks map to the dialogs' fields", async () => {
    const { s } = newSession();
    await plate(s);
    await ok(s, "add_feature", { type: "flange", edges: [{ near: [50, 0, 2] }], length: 20, position: "outside", relief: "round", corner_relief: "square", inset: 2, mitre_corners: true });
    const fl = s.doc.features[2];
    expect(fl).toMatchObject({ flangePosition: "outside", reliefShape: "round", cornerRelief: "square", mitreCorners: true });
    expect(fl.params.inset).toBe("2");
    // Outside flush: the sheet keeps its 60 mm across in the folded part.
    expect(s.build().errors).toEqual({});
    await ok(s, "add_feature", { type: "hem", edges: [{ near: [50, 60, 2] }], length: 8 });
    const hem = s.doc.features[3];
    expect(hem.hemDef).toEqual({ kind: "straight", flattened: true });
    expect(s.build().errors).toEqual({});
    expect(await ok(s, "describe_design")).toMatch(/2 bends/);
    await ok(s, "edit_feature", { feature: hem.name, hem_type: "rolled", roll_angle: 270 });
    expect(s.doc.features[3].hemDef).toEqual({ kind: "rolled" });
    expect(s.doc.features[3].params.rollAngle).toBe("270");
    expect(await refused(s, "edit_feature", { feature: hem.name, roll_angle: 120 })).toMatch(/more than 180/);

    // Corner break on a fresh plate's upright corner edges.
    const { s: t } = newSession();
    await plate(t);
    await ok(t, "add_feature", { type: "corner_break", edges: [{ near: [0, 0, 1] }, { near: [100, 0, 1] }], size: 5, style: "cut_off" });
    const cb = t.doc.features[2];
    expect(cb.breakStyle).toBe("chamfer");
    expect(cb.picks).toHaveLength(2);
    expect(t.build().errors).toEqual({});
    const v = t.build().parts[0].volume!;
    expect(v).toBeCloseTo((100 * 60 - 2 * 12.5) * 2, 1);
  });

  it("bends along a sketched line, adds a tab, and says plainly what's missing", async () => {
    const { s } = newSession();
    await plate(s);
    // A line across the plate's top face at x = 70.
    await ok(s, "add_sketch", { on_face: "top", shapes: [{ type: "line", from: [70, -5], to: [70, 65] }] });
    await ok(s, "add_feature", { type: "bend", angle: 90 });
    const bend = s.doc.features[3];
    expect(bend.type).toBe("bend");
    expect(bend.sketchRef).toBe(s.doc.features[2].id);
    expect(s.build().errors).toEqual({});
    expect(flatSize(s).flat.bends).toHaveLength(1);
    // The flat pattern keeps the plate's size along the bend line's normal: 100 long.
    expect(Math.max(flatSize(s).w, flatSize(s).h)).toBeCloseTo(100, 3);
    // A tab on the base's top face, meeting its edge at y = 0.
    await ok(s, "add_sketch", { on_face: { near: [30, 30, 2] }, shapes: [{ type: "rectangle", corner: [10, -15], width: 20, height: 20 }] });
    await ok(s, "add_feature", { type: "tab", subtract: true });
    expect(s.doc.features[5]).toMatchObject({ type: "tab", tabSubtract: true });
    expect(s.build().errors).toEqual({});
    expect(Math.max(flatSize(s).w, flatSize(s).h)).toBeCloseTo(100, 3);

    const { s: t } = newSession();
    await ok(t, "new_design", { name: "Nothing" });
    await ok(t, "add_feature", { type: "box", width: 10, depth: 10, height: 10 });
    expect(await refused(t, "add_feature", { type: "flange", edges: ["E1"], length: 10 })).toMatch(/no sheet metal part yet|isn't sheet metal/);
    expect(await refused(t, "add_feature", { type: "sheet_metal", from_part: "Part 1" })).toMatch(/"walls" is missing/);
  });

  it("turns a hollowed box into sheet metal (Onshape's Convert)", async () => {
    const { s } = newSession();
    await ok(s, "new_design", { name: "Tray" });
    await ok(s, "add_feature", { type: "box", width: 80, depth: 50, height: 30 });
    await ok(s, "add_feature", { type: "shell", faces: ["top"], thickness: 1.5 });
    // The bottom and four sides as walls; the four upright corners ripped.
    await ok(s, "add_feature", {
      type: "sheet_metal",
      from_part: "Part 1",
      walls: ["bottom", "front", "back", "left", "right"],
      rips: [{ near: [0, 0, 15] }, { near: [80, 0, 15] }, { near: [0, 50, 15] }, { near: [80, 50, 15] }],
      thickness: 1.5,
      bend_radius: 1,
      metal_outside: true,
    });
    const f = s.doc.features[2];
    expect(f).toMatchObject({ type: "sheetMetal", sheetConvert: true, flipSide: true });
    expect(f.sketchRef).toBeUndefined();
    expect(f.picks!.filter((p) => p.ref.kind === "face")).toHaveLength(5);
    expect(f.picks!.filter((p) => p.ref.kind === "edge")).toHaveLength(4);
    expect(s.build().errors).toEqual({});
    const { flat } = flatSize(s);
    expect(flat.bends).toHaveLength(4);
    expect(await ok(s, "describe_design")).toMatch(/4 bends/);
  });
});
