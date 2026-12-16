/** OBJ/MTL and glTF binary writers (src/geometry/meshExport.ts), read back. */
import { describe, expect, it } from "vitest";
import { planMeshes, readGlb, writeGlb, writeObj, type ExportMesh } from "../src/geometry/meshExport";

/** A unit cube, 8 corners repeated per triangle (as OpenCascade gives them: corners per face). */
function cube(size = 10, at: [number, number, number] = [0, 0, 0]): { vertices: number[]; triangles: number[] } {
  const c = (i: number) => [((i & 1) ? size : 0) + at[0], ((i & 2) ? size : 0) + at[1], ((i & 4) ? size : 0) + at[2]];
  const quads = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
  const vertices: number[] = [];
  const triangles: number[] = [];
  for (const q of quads) {
    const base = vertices.length / 3;
    for (const i of q) vertices.push(...c(i));
    triangles.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  return { vertices, triangles };
}

const glossy = { name: "glossy", roughness: 0.25, metalness: 0, opacity: 1, clearcoat: 0.8, clearcoatRoughness: 0.08, shininess: 90 };
const metal = { name: "brushed", roughness: 0.42, metalness: 1, opacity: 1, shininess: 45 };

function parts(): ExportMesh[] {
  const a = cube(10);
  const b = cube(5, [20, 0, 0]);
  // Two triangles (one face) of the first cube painted a colour of their own.
  const paint = new Array(12).fill(0);
  paint[0] = paint[1] = 1;
  return [
    { name: "Part 1", ...a, colour: "#ff0000", look: glossy, paint, faceColours: ["#00ff00"] },
    { name: "Part 2", ...b, colour: "#3366cc59", look: { name: "clear", roughness: 0.1, metalness: 0, opacity: 0.35, clearcoat: 1 } },
    { name: "Bolt", ...cube(2, [0, 30, 0]), colour: "#b9c0c7", look: metal },
  ];
}

describe("planMeshes", () => {
  it("welds corners and groups triangles by material", () => {
    const { meshes, materials } = planMeshes(parts());
    expect(meshes[0].vertices.length / 3).toBe(8);
    expect(meshes[0].groups.map((g) => g.triangles.length / 3).sort()).toEqual([10, 2]);
    expect(materials.map((m) => m.name)).toEqual(["glossy_ff0000", "glossy_00ff00", "clear_3366cc_35", "brushed_b9c0c7"]);
    expect(materials[2].opacity).toBeCloseTo(0.35, 2);
  });
});

describe("writeObj", () => {
  it("writes objects, faces and materials that read back", () => {
    const { obj, mtl, triangleCount } = writeObj(parts(), "Test", "test.mtl");
    expect(triangleCount).toBe(36);
    const lines = obj.split("\n");
    expect(lines).toContain("mtllib test.mtl");
    expect(lines.filter((l) => l.startsWith("o ")).map((l) => l.slice(2))).toEqual(["Part_1", "Part_2", "Bolt"]);
    const v = lines.filter((l) => l.startsWith("v "));
    const f = lines.filter((l) => l.startsWith("f "));
    expect(v.length).toBe(24);
    expect(f.length).toBe(36);
    // Every index refers to a corner that's there.
    for (const l of f) for (const i of l.slice(2).split(" ").map(Number)) expect(i >= 1 && i <= v.length).toBe(true);
    // Part 2's corners are 21…, its own (moved) cube.
    expect(v[8]).toBe("v 20 0 0");
    const used = new Set(lines.filter((l) => l.startsWith("usemtl ")).map((l) => l.slice(7)));
    const defined = new Set(mtl.split("\n").filter((l) => l.startsWith("newmtl ")).map((l) => l.slice(7)));
    expect([...used].every((u) => defined.has(u))).toBe(true);
    expect(mtl).toMatch(/newmtl glossy_ff0000\nKd 1 0 0/);
    expect(mtl).toMatch(/newmtl clear_3366cc_35[\s\S]*?\nd 0\.3/);
    expect(mtl).toMatch(/newmtl brushed_b9c0c7[\s\S]*?\nPm 1/);
  });
  it("keeps names apart", () => {
    const p = parts();
    p[1].name = "Part 1";
    const { obj } = writeObj(p, "T", "t.mtl");
    expect(obj).toMatch(/^o Part_1_2$/m);
  });
});

describe("writeGlb", () => {
  it("has a correct header, chunks, accessors and bounds", () => {
    const { data, triangleCount } = writeGlb(parts(), "Test");
    expect(triangleCount).toBe(36);
    const g = readGlb(data)!;
    expect(g).not.toBeNull();
    expect(data.length % 4).toBe(0);
    const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
    expect(view.getUint32(12, true) % 4).toBe(0);
    const { json, bin } = g;
    expect(json.asset.version).toBe("2.0");
    expect(json.buffers[0].byteLength).toBe(bin!.length);
    expect(json.meshes.length).toBe(3);
    expect(json.nodes[0].scale).toEqual([0.001, 0.001, 0.001]);
    expect(json.nodes[0].children).toEqual([1, 2, 3]);
    // Every bufferView inside the binary chunk, 4-aligned.
    for (const bv of json.bufferViews) {
      expect(bv.byteOffset % 4).toBe(0);
      expect(bv.byteOffset + bv.byteLength <= bin!.length).toBe(true);
    }
    let tris = 0;
    for (const mesh of json.meshes) {
      for (const prim of mesh.primitives) {
        const pos = json.accessors[prim.attributes.POSITION];
        const bv = json.bufferViews[pos.bufferView];
        const f = new Float32Array(bin!.buffer.slice(bin!.byteOffset + bv.byteOffset, bin!.byteOffset + bv.byteOffset + bv.byteLength));
        expect(f.length).toBe(pos.count * 3);
        const min = [0, 1, 2].map((k) => Math.min(...f.filter((_, i) => i % 3 === k)));
        const max = [0, 1, 2].map((k) => Math.max(...f.filter((_, i) => i % 3 === k)));
        expect(pos.min).toEqual(min);
        expect(pos.max).toEqual(max);
        const ia = json.accessors[prim.indices];
        expect(ia.componentType).toBe(5125);
        const ibv = json.bufferViews[ia.bufferView];
        const idx = new Uint32Array(bin!.buffer.slice(bin!.byteOffset + ibv.byteOffset, bin!.byteOffset + ibv.byteOffset + ibv.byteLength));
        expect(idx.length).toBe(ia.count);
        expect(Math.max(...idx)).toBe(ia.max[0]);
        expect(Math.max(...idx) < pos.count).toBe(true);
        tris += idx.length / 3;
      }
    }
    expect(tris).toBe(36);
    // Materials: red glossy (clearcoat), green face, see-through blue, metal.
    const mats = json.materials;
    expect(mats[0].pbrMetallicRoughness.baseColorFactor).toEqual([1, 0, 0, 1]);
    expect(mats[0].extensions.KHR_materials_clearcoat.clearcoatFactor).toBe(0.8);
    expect(json.extensionsUsed).toEqual(["KHR_materials_clearcoat"]);
    expect(mats[2].alphaMode).toBe("BLEND");
    expect(mats[2].pbrMetallicRoughness.baseColorFactor[3]).toBeCloseTo(0.35, 2);
    expect(mats[3].pbrMetallicRoughness.metallicFactor).toBe(1);
    // sRGB → linear: 0x66 = 0.4 → ~0.133.
    expect(mats[2].pbrMetallicRoughness.baseColorFactor[1]).toBeCloseTo(0.1329, 3);
  });
  it("is still a valid file with nothing in it", () => {
    const g = readGlb(writeGlb([], "Empty").data)!;
    expect(g.json.scenes[0].nodes).toEqual([0]);
    expect(g.bin).toBeNull();
  });
});
