/**
 * OBJ (+ MTL) and glTF binary (.glb) export: the same triangles STL and 3MF
 * get, with each part's colour and finish as materials (face colours too).
 *
 * OBJ: millimetres, Z up, like STL (slicers read it that way); one "o" per
 * part, one "usemtl" per colour; the MTL has Kd (sRGB colour), d (opacity) and
 * the PBR extras Pr/Pm (roughness/metalness) Blender and others read.
 *
 * glTF 2.0 binary: the standard is metres with Y up, so the parts sit under one
 * root node scaled by 0.001 and turned −90° about X; the numbers stored are the
 * model's own (mm, Z up). One mesh per part, one primitive per material, PBR
 * materials (base colour in linear light, metalness, roughness, alpha blend
 * when see-through, clearcoat via KHR_materials_clearcoat). No normals are
 * written: viewers then shade the faces flat, as the spec asks.
 */

/** How a material looks (from a finish). */
export interface ExportLook {
  /** Short name, used in material names ("matte"). */
  name: string;
  roughness: number;
  metalness: number;
  /** Below 1: see-through. */
  opacity: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** For OBJ's Ns (Phong shininess). */
  shininess?: number;
}

export interface ExportMesh {
  name: string;
  /** x, y, z for each corner (corners may be repeated). */
  vertices: ArrayLike<number>;
  /** Three corner indices per triangle. */
  triangles: ArrayLike<number>;
  /** "#rrggbb", or "#rrggbbaa" when see-through. Missing = the usual grey. */
  colour?: string;
  look?: ExportLook;
  /** Per triangle: 0 = the part's colour, k = faceColours[k − 1]. */
  paint?: ArrayLike<number>;
  faceColours?: string[];
}

export const USUAL_GREY = "#b4b9c0";
const MATTE: ExportLook = { name: "matte", roughness: 0.7, metalness: 0, opacity: 1, shininess: 20 };

/** A material: one colour with one look. */
export interface ExportMaterial {
  name: string;
  /** sRGB 0–1. */
  rgb: [number, number, number];
  opacity: number;
  look: ExportLook;
}

/** A part with its corners welded and its triangles grouped by material. */
export interface PlannedMesh {
  name: string;
  /** Welded corners (x, y, z). */
  vertices: number[];
  /** Material index → triangle corner indices. */
  groups: { material: number; triangles: number[] }[];
}

function parseColour(hex: string | undefined): { rgb: [number, number, number]; alpha: number } {
  const m = /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec((hex ?? "").trim()) ?? /^#?([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(USUAL_GREY)!;
  const v = parseInt(m[1], 16);
  return { rgb: [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255], alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
}

const hexOf = (rgb: [number, number, number]) => rgb.map((c) => Math.round(c * 255).toString(16).padStart(2, "0")).join("");

/** Welds each part's corners (same place to 0.01 µm) and groups its triangles by material; materials shared by name. */
export function planMeshes(parts: ExportMesh[]): { meshes: PlannedMesh[]; materials: ExportMaterial[] } {
  const materials: ExportMaterial[] = [];
  const byKey = new Map<string, number>();
  const materialOf = (colour: string | undefined, look: ExportLook): number => {
    const c = parseColour(colour);
    const opacity = Math.min(c.alpha, look.opacity);
    const key = `${hexOf(c.rgb)}|${look.name}|${opacity.toFixed(3)}`;
    let k = byKey.get(key);
    if (k === undefined) {
      k = materials.length;
      byKey.set(key, k);
      materials.push({ name: `${look.name}_${hexOf(c.rgb)}${opacity < 1 ? `_${Math.round(opacity * 100)}` : ""}`, rgb: c.rgb, opacity, look });
    }
    return k;
  };
  const meshes: PlannedMesh[] = [];
  for (const p of parts) {
    const look = p.look ?? MATTE;
    const own = materialOf(p.colour, look);
    const index = new Map<string, number>();
    const remap: number[] = [];
    const vertices: number[] = [];
    for (let i = 0; i < p.vertices.length / 3; i++) {
      const x = p.vertices[i * 3];
      const y = p.vertices[i * 3 + 1];
      const z = p.vertices[i * 3 + 2];
      const key = `${Math.round(x * 1e5)},${Math.round(y * 1e5)},${Math.round(z * 1e5)}`;
      let j = index.get(key);
      if (j === undefined) {
        j = vertices.length / 3;
        index.set(key, j);
        vertices.push(x, y, z);
      }
      remap.push(j);
    }
    const groups = new Map<number, number[]>();
    for (let t = 0; t < p.triangles.length / 3; t++) {
      const a = remap[p.triangles[3 * t]];
      const b = remap[p.triangles[3 * t + 1]];
      const c = remap[p.triangles[3 * t + 2]];
      if (a === b || b === c || a === c) continue;
      const k = p.paint?.[t] ?? 0;
      const fc = k > 0 ? p.faceColours?.[k - 1] : undefined;
      const m = fc ? materialOf(fc, look) : own;
      let list = groups.get(m);
      if (!list) groups.set(m, (list = []));
      list.push(a, b, c);
    }
    meshes.push({ name: p.name, vertices, groups: [...groups].map(([material, triangles]) => ({ material, triangles })) });
  }
  return { meshes, materials };
}

const num = (v: number) => String(Math.round(v * 1e6) / 1e6);
const objName = (s: string) => s.replace(/\s+/g, "_").replace(/[^\w.\-()]/g, "") || "part";

/** OBJ + its MTL. `mtlName` is the MTL's file name (written beside the OBJ). */
export function writeObj(parts: ExportMesh[], title: string, mtlName: string): { obj: string; mtl: string; triangleCount: number } {
  const { meshes, materials } = planMeshes(parts);
  const lines: string[] = [`# ${title.replace(/[\r\n]+/g, " ")}`, "# Exported by JuraCAD. Units: millimetres, Z up.", `mtllib ${mtlName}`];
  let base = 1;
  let triangleCount = 0;
  const used = new Set<string>();
  for (const m of meshes) {
    let name = objName(m.name);
    for (let k = 2; used.has(name); k++) name = `${objName(m.name)}_${k}`;
    used.add(name);
    lines.push(`o ${name}`);
    for (let i = 0; i < m.vertices.length; i += 3) lines.push(`v ${num(m.vertices[i])} ${num(m.vertices[i + 1])} ${num(m.vertices[i + 2])}`);
    for (const g of m.groups) {
      lines.push(`usemtl ${materials[g.material].name}`);
      for (let t = 0; t < g.triangles.length; t += 3) lines.push(`f ${g.triangles[t] + base} ${g.triangles[t + 1] + base} ${g.triangles[t + 2] + base}`);
      triangleCount += g.triangles.length / 3;
    }
    base += m.vertices.length / 3;
  }
  const mtl: string[] = ["# Materials for JuraCAD's OBJ export"];
  for (const mat of materials) {
    const spec = mat.look.metalness > 0.5 ? mat.rgb : [0.2, 0.2, 0.2];
    mtl.push(
      "",
      `newmtl ${mat.name}`,
      `Kd ${mat.rgb.map(num).join(" ")}`,
      "Ka 0 0 0",
      `Ks ${spec.map(num).join(" ")}`,
      `Ns ${num(mat.look.shininess ?? 20)}`,
      `d ${num(mat.opacity)}`,
      `Pr ${num(mat.look.roughness)}`,
      `Pm ${num(mat.look.metalness)}`,
      "illum 2",
    );
  }
  return { obj: lines.join("\n") + "\n", mtl: mtl.join("\n") + "\n", triangleCount };
}

const linear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const round = (v: number) => Math.round(v * 1e6) / 1e6;

/** A .glb file (glTF 2.0 binary). */
export function writeGlb(parts: ExportMesh[], title: string): { data: Uint8Array; triangleCount: number } {
  const { meshes, materials } = planMeshes(parts);
  const pieces: Uint8Array[] = [];
  let length = 0;
  const bufferViews: Record<string, unknown>[] = [];
  const accessors: Record<string, unknown>[] = [];
  const add = (bytes: Uint8Array, target: number): number => {
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.byteLength, target });
    pieces.push(bytes);
    length += bytes.byteLength;
    const pad = (4 - (length % 4)) % 4;
    if (pad) {
      pieces.push(new Uint8Array(pad));
      length += pad;
    }
    return bufferViews.length - 1;
  };
  const gltfMeshes: Record<string, unknown>[] = [];
  const children: number[] = [];
  const nodes: Record<string, unknown>[] = [{ name: title || "JuraCAD model", rotation: [-Math.SQRT1_2, 0, 0, Math.SQRT1_2], scale: [0.001, 0.001, 0.001], children }];
  let triangleCount = 0;
  for (const m of meshes) {
    if (!m.groups.length) continue;
    const pos = new Float32Array(m.vertices);
    const min = [Infinity, Infinity, Infinity];
    const max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < pos.length; i++) {
      min[i % 3] = Math.min(min[i % 3], pos[i]);
      max[i % 3] = Math.max(max[i % 3], pos[i]);
    }
    const posView = add(new Uint8Array(pos.buffer), 34962);
    accessors.push({ bufferView: posView, componentType: 5126, count: pos.length / 3, type: "VEC3", min, max });
    const posAccessor = accessors.length - 1;
    const primitives = m.groups.map((g) => {
      const idx = new Uint32Array(g.triangles);
      let hi = 0;
      let lo = Infinity;
      for (const v of idx) {
        if (v > hi) hi = v;
        if (v < lo) lo = v;
      }
      const view = add(new Uint8Array(idx.buffer), 34963);
      accessors.push({ bufferView: view, componentType: 5125, count: idx.length, type: "SCALAR", min: [lo], max: [hi] });
      triangleCount += idx.length / 3;
      return { attributes: { POSITION: posAccessor }, indices: accessors.length - 1, material: g.material, mode: 4 };
    });
    gltfMeshes.push({ name: m.name, primitives });
    nodes.push({ name: m.name, mesh: gltfMeshes.length - 1 });
    children.push(nodes.length - 1);
  }
  const usesClearcoat = materials.some((m) => (m.look.clearcoat ?? 0) > 0);
  const json: Record<string, unknown> = {
    asset: { version: "2.0", generator: "JuraCAD" },
    ...(usesClearcoat ? { extensionsUsed: ["KHR_materials_clearcoat"] } : {}),
    scene: 0,
    scenes: [{ name: title || "JuraCAD model", nodes: [0] }],
    nodes,
    meshes: gltfMeshes,
    materials: materials.map((m) => ({
      name: m.name,
      pbrMetallicRoughness: {
        baseColorFactor: [...m.rgb.map((c) => round(linear(c))), round(m.opacity)],
        metallicFactor: round(m.look.metalness),
        roughnessFactor: round(m.look.roughness),
      },
      ...(m.opacity < 1 ? { alphaMode: "BLEND", doubleSided: true } : {}),
      ...((m.look.clearcoat ?? 0) > 0 ? { extensions: { KHR_materials_clearcoat: { clearcoatFactor: round(m.look.clearcoat!), clearcoatRoughnessFactor: round(m.look.clearcoatRoughness ?? 0) } } } : {}),
    })),
    accessors,
    bufferViews,
    buffers: [{ byteLength: length }],
  };
  if (!gltfMeshes.length) {
    // Nothing to show: a valid file still (no buffer).
    delete json.accessors;
    delete json.bufferViews;
    delete json.buffers;
    delete json.meshes;
  }
  let jsonBytes = new TextEncoder().encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  if (jsonPad) {
    const padded = new Uint8Array(jsonBytes.length + jsonPad).fill(0x20);
    padded.set(jsonBytes);
    jsonBytes = padded;
  }
  const binLength = gltfMeshes.length ? length : 0;
  const total = 12 + 8 + jsonBytes.length + (binLength ? 8 + binLength : 0);
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, 0x46546c67, true); // "glTF"
  view.setUint32(4, 2, true);
  view.setUint32(8, total, true);
  view.setUint32(12, jsonBytes.length, true);
  view.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(jsonBytes, 20);
  if (binLength) {
    let at = 20 + jsonBytes.length;
    view.setUint32(at, binLength, true);
    view.setUint32(at + 4, 0x004e4942, true); // "BIN"
    at += 8;
    for (const p of pieces) {
      out.set(p, at);
      at += p.byteLength;
    }
  }
  return { data: out, triangleCount };
}

/** Reads a .glb back: its JSON and binary chunk (null if it isn't one). For tests and checks. */
export function readGlb(bytes: Uint8Array): { json: any; bin: Uint8Array | null } | null {
  if (bytes.length < 20) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0, true) !== 0x46546c67 || view.getUint32(4, true) !== 2 || view.getUint32(8, true) !== bytes.length) return null;
  const jsonLength = view.getUint32(12, true);
  if (view.getUint32(16, true) !== 0x4e4f534a) return null;
  const json = JSON.parse(new TextDecoder().decode(bytes.subarray(20, 20 + jsonLength)));
  let at = 20 + jsonLength;
  if (at + 8 > bytes.length) return { json, bin: null };
  const binLength = view.getUint32(at, true);
  if (view.getUint32(at + 4, true) !== 0x004e4942) return null;
  at += 8;
  return { json, bin: bytes.subarray(at, at + binLength) };
}
