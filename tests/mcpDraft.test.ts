/**
 * The Claude extension's Draft (Onshape's types and options), with the real OpenCascade engine.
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
  const dir = mkdtempSync(join(tmpdir(), "juracad-draft-"));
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
const t5 = Math.tan((5 * Math.PI) / 180);
const integral = (A: (h: number) => number, H: number) => (H / 6) * (A(0) + 4 * A(H / 2) + A(H));
const box = (h: number) => (40 - 2 * h * t5) * (30 - 2 * h * t5);

describe("draft, from Claude", () => {
  it("is offered", () => {
    expect(TOOLS.find((t) => t.name === "add_feature")!.description).toMatch(/parting_line/);
  });

  it("drafts a face, every side face, a parting line, and refuses mixed-up settings", async () => {
    const s = newSession();
    await ok(s, "add_feature", { type: "box", width: 40, depth: 30, height: 20 });
    await ok(s, "add_feature", { type: "draft", faces: ["front"], angle: 5 });
    const d = s.doc.features.find((f) => f.type === "draft")!;
    expect(d.draftDef).toEqual({ tangent: true });
    // One side only: a wedge of 20 × 20 × 20·tan 5° / 2 off the front.
    expect(volume(s)).toBeCloseTo(24000 - 40 * 0.5 * 20 * 20 * t5, 3);
    await ok(s, "edit_feature", { feature: d.name, every_side_face: true });
    expect(volume(s)).toBeCloseTo(integral(box, 20), 3);
    await ok(s, "edit_feature", { feature: d.name, draft_type: "parting_line", offset: 10 });
    expect(volume(s)).toBeCloseTo(2 * integral(box, 10), 3);
    expect(await fails(s, "edit_feature", { feature: d.name, pull_down: true })).toMatch(/parting line/);
    expect(await fails(s, "add_feature", { type: "draft", angle: 5 })).toMatch(/every_side_face/);
  });
});
