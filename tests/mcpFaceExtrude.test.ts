/**
 * Claude's extrude of a part's flat face ("face" instead of "sketch"), with the real OpenCascade engine.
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
  const dir = mkdtempSync(join(tmpdir(), "juracad-faceext-"));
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
  if (!r.isError) throw new Error(`${name} should have failed: ${textOf(r)}`);
  return textOf(r);
}
const volumes = (s: Session) => s.withEngine((e) => e.check("normal").parts.map((p) => p.exactVolume!));
const near = (actual: number, exact: number, tol = 1e-5) => expect(Math.abs(actual / exact - 1)).toBeLessThan(tol);


describe("extruding a face from Claude", () => {
  it("adds a boss on a box's top face, cuts a pocket, and is told about it", async () => {
    const add = TOOLS.find((t) => t.name === "add_feature")!;
    expect(JSON.stringify(add)).toMatch(/a flat face of a part/);
    const s = newSession();
    await ok(s, "new_design", { name: "Face extrude" });
    await ok(s, "add_feature", { type: "box", width: 20, depth: 10, height: 10 });
    await ok(s, "add_feature", { type: "extrude", face: { part: "Part 1", face: "top" }, depth: 5, operation: "add" });
    let v = volumes(s);
    expect(v).toHaveLength(1);
    near(v[0], 200 * 15);
    const said = await ok(s, "describe_design");
    expect(said).toMatch(/extrude a face of/);
    await ok(s, "add_feature", { type: "extrude", face: { part: "Part 1", face: "front" }, depth: 2, operation: "remove" });
    v = volumes(s);
    near(v[0], 200 * 15 - 20 * 15 * 2);
    expect(await fails(s, "add_feature", { type: "extrude", face: { part: "Part 1", face: "top" }, sketch: "x", depth: 1 })).toMatch(/not both|sketch/);
  });
});
