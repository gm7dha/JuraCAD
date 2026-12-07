/**
 * The Claude extension and Wrap (Onshape's, exact), with the real OpenCascade engine.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DesignFolder } from "../src/mcp/files";
import { Session } from "../src/mcp/session";
import { callTool, TOOLS, type ToolResult } from "../src/mcp/tools";
import { coneWrapVolume, developedInverseRho, wrapVolume } from "../src/model/wrap";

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
  const dir = mkdtempSync(join(tmpdir(), "juracad-wrap-"));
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
const volume = (s: Session) => s.withEngine((e) => e.check("normal").parts[0].exactVolume!);

describe("wrap, from Claude", () => {
  it("tells Claude about it", () => {
    const add = TOOLS.find((t) => t.name === "add_feature")!;
    expect(add.description).toMatch(/wrap/);
  });

  it("raises a sketch round a rod, engraves it, wraps a face and refuses odd settings", async () => {
    const s = newSession();
    await ok(s, "add_feature", { type: "cylinder", diameter: 40, height: 30 });
    const rod = volume(s);
    await ok(s, "add_sketch", { name: "Label", plane: "Front", shapes: [{ type: "rectangle", corner: [-10, 10], width: 20, height: 10 }] });
    const said = await ok(s, "add_feature", { type: "wrap", face: { near: [0, -20, 15] }, sketch: "Label", depth: 1 });
    expect(said).toMatch(/raised/);
    expect(volume(s) - rod).toBeCloseTo(wrapVolume(200, 20, 1, true), 4);
    const w = s.doc.features.find((f) => f.type === "wrap")!;
    expect(w.wrap).toEqual({});
    await ok(s, "edit_feature", { feature: w.name, makes: "engraved", depth: 2 });
    expect(rod - volume(s)).toBeCloseTo(wrapVolume(200, 20, 2, false), 4);
    await ok(s, "edit_feature", { feature: w.name, makes: "marked" });
    expect(s.doc.features.find((f) => f.type === "wrap")!.wrap).toEqual({ mode: "imprint" });
    expect(volume(s)).toBeCloseTo(rod, 4);
    expect(await fails(s, "add_feature", { type: "wrap", face: { near: [0, 0, 30] }, sketch: "Label" })).toMatch(/round/);
    expect(await fails(s, "add_feature", { type: "wrap", face: { near: [0, -20, 15] }, sketch: "Label", faces: ["top"] })).toMatch(/not both/);
  }, 120_000);

  it("wraps onto a cone (a lamp shade)", async () => {
    const s = newSession();
    // A frustum: radius 30 at the bottom, 15 at z = 40 (its tip would be at z = 80).
    await ok(s, "add_sketch", { name: "Profile", plane: "Front", shapes: [{ type: "outline", points: [[0, 0], [30, 0], [15, 40], [0, 40]], closed: true }] });
    await ok(s, "add_feature", { type: "revolve", sketch: "Profile", axis: "vertical" });
    const shade = volume(s);
    await ok(s, "add_sketch", { name: "Label", plane: "Front", shapes: [{ type: "rectangle", corner: [-10, 10], width: 20, height: 10 }] });
    const said = await ok(s, "add_feature", { type: "wrap", face: { near: [0, 0, 18] }, sketch: "Label", depth: 1 });
    expect(said).toMatch(/raised/);
    const angle = Math.atan(30 / 80);
    const inv = developedInverseRho([[-10, -20], [10, -20], [10, -10], [-10, -10]], 80 / Math.cos(angle));
    expect(Math.abs(volume(s) - shade - coneWrapVolume(200, inv, angle, 1, true)) / 200).toBeLessThan(1e-5);
  }, 120_000);
});
