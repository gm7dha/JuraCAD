/**
 * export_model's "obj" and "glb" (src/mcp/tools.ts → engine exportObj/exportGlb → src/geometry/meshExport.ts), with the
 * real OpenCascade engine: a part's colour and finish as materials, an assembly's copies each in its place.
 */
import opencascade from "replicad-opencascadejs";
import { setOC } from "replicad";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { DesignFolder } from "../src/mcp/files";
import { Session } from "../src/mcp/session";
import { callTool, type ToolResult } from "../src/mcp/tools";
import { readGlb } from "../src/geometry/meshExport";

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
  const dir = mkdtempSync(join(tmpdir(), "juracad-mcp-mesh-"));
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

describe("export_model as OBJ and glTF", () => {
  it("writes an OBJ with its MTL, and a GLB with PBR materials", async () => {
    const { s, folder } = newSession();
    await ok(s, "new_design", { name: "Mesh" });
    await ok(s, "add_feature", { type: "box", width: 20, depth: 10, height: 5 });
    const part = s.build().parts[0];
    await ok(s, "set_appearance", { part: part.name, colour: "#ff0000", finish: "polished" });

    expect(await ok(s, "export_model", { format: "obj", filename: "mesh" })).toMatch(/with its colours in .*mesh\.mtl/);
    const obj = readFileSync(join(folder, "mesh.obj"), "utf8");
    const mtl = readFileSync(join(folder, "mesh.mtl"), "utf8");
    expect(obj).toMatch(/^mtllib mesh\.mtl$/m);
    expect(obj.split("\n").filter((l) => l.startsWith("v ")).length).toBe(8);
    expect(obj.split("\n").filter((l) => l.startsWith("f ")).length).toBe(12);
    expect(mtl).toMatch(/newmtl polished_ff0000\nKd 1 0 0/);
    expect(mtl).toMatch(/Pm 1/);

    await ok(s, "export_model", { format: "glb", filename: "mesh" });
    const g = readGlb(new Uint8Array(readFileSync(join(folder, "mesh.glb"))))!;
    expect(g).not.toBeNull();
    const acc = g.json.accessors[g.json.meshes[0].primitives[0].attributes.POSITION];
    acc.min.forEach((v: number, k: number) => expect(v).toBeCloseTo([0, 0, 0][k], 5));
    acc.max.forEach((v: number, k: number) => expect(v).toBeCloseTo([20, 10, 5][k], 5));
    const mat = g.json.materials[0].pbrMetallicRoughness;
    expect(mat.metallicFactor).toBe(1);
    expect(mat.baseColorFactor).toEqual([1, 0, 0, 1]);
    // Overwriting needs saying so (both files are checked for the OBJ).
    expect((await callTool(s, "export_model", { format: "obj", filename: "mesh" })).isError).toBe(true);
    expect(existsSync(join(folder, "mesh.mtl"))).toBe(true);
  });

  it("exports an assembly's copies each in its place", async () => {
    const { s, folder } = newSession();
    await ok(s, "new_design", { name: "Two" });
    await ok(s, "add_feature", { type: "box", width: 10, depth: 10, height: 10 });
    const name = s.build().parts[0].name;
    await ok(s, "create_assembly", { name: "Pair" });
    await ok(s, "insert_into_assembly", { part: name });
    await ok(s, "insert_into_assembly", { part: name, at: [40, 0, 0] });
    expect(await ok(s, "export_model", { assembly: "Pair", format: "glb", filename: "pair" })).toMatch(/2 parts/);
    const g = readGlb(new Uint8Array(readFileSync(join(folder, "pair.glb"))))!;
    expect(g.json.meshes.length).toBe(2);
    const xs = g.json.meshes.map((m: any) => g.json.accessors[m.primitives[0].attributes.POSITION].max[0]).sort((a: number, b: number) => a - b);
    expect(xs[1] - xs[0]).toBeCloseTo(40, 4);
    await ok(s, "export_model", { assembly: "Pair", format: "obj", filename: "pair" });
    expect(readFileSync(join(folder, "pair.obj"), "utf8").split("\n").filter((l) => l.startsWith("o ")).length).toBe(2);
    expect(existsSync(join(folder, "pair.mtl"))).toBe(true);
  });
});
