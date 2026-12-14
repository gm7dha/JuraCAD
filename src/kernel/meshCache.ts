/**
 * Display meshes kept between rebuilds, by the exact shape they were made from.
 *
 * Making a part's display mesh is most of a rebuild's time (a spring swept along a helix takes seconds), and every
 * rebuild makes every part again from scratch. A part that comes out the same as last time gets its mesh back from
 * here instead of being meshed again. "The same" is decided by the shape's own exact description (OpenCascade's
 * BRep text: every surface, curve, point, tolerance and how the faces join), hashed — identical text is an identical
 * shape, so its mesh, face and edge descriptions and volume are identical too. Only the face and edge ids (OpenCascade's
 * per-run labels) differ between two copies; they're put back from the new shape, face by face in the same order.
 *
 * The arrays are handed over to the app (and moved, not copied, out of the worker), so copies go in and out.
 * Bounded by the number of floats kept (`MOST_FLOATS`), oldest first.
 */
import { getOC, type Shape3D } from "replicad";

/** What a part's mesh is, apart from its name and history. */
export interface MeshGeometry {
  vertices: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
  faceGroups: { start: number; count: number; faceId: number }[];
  lines: Float32Array;
  edgeGroups: { start: number; count: number; edgeId: number }[];
  faceRefs: unknown[];
  edgeRefs: unknown[];
}

interface Entry {
  vertices: Float32Array;
  normals: Float32Array;
  triangles: Uint32Array;
  lines: Float32Array;
  /** faceGroups with the face's place in the shape's face list instead of its id. */
  faces: { start: number; count: number; at: number }[];
  edges: { start: number; count: number; at: number }[];
  faceRefs: unknown[];
  edgeRefs: unknown[];
  /** Exact volume (null: not worked out yet / not a solid). */
  volume?: number | null;
  floats: number;
}

/** About 128 MB of numbers at most (a dozen big springs, thousands of ordinary parts). */
export const MOST_FLOATS = 32_000_000;

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * A deep copy of a face or edge description (plain objects, arrays, numbers and strings): the same as structuredClone
 * gives for them, several times quicker (it was a few % of a rebuild's meshing).
 */
export function copyRef<T>(v: T): T {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) return v.map(copyRef) as unknown as T;
  if (Object.getPrototypeOf(v) !== Object.prototype) return structuredClone(v);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v as object)) out[k] = copyRef((v as Record<string, unknown>)[k]);
  return out as T;
}

/** Each face's (or edge's) id, in OpenCascade's own order (an explorer walk; the same for identical shapes). */
function idsInOrder(shape: Shape3D, kind: "face" | "edge"): number[] {
  const oc = getOC() as any;
  const ex = new oc.TopExp_Explorer(shape.wrapped, kind === "face" ? oc.TopAbs_ShapeEnum.TopAbs_FACE : oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const out: number[] = [];
  try {
    for (; ex.More(); ex.Next()) {
      const c = ex.Current();
      try {
        out.push(oc.ReplicadShapeHasher.HashCode(c, 2147483647) as number);
      } finally {
        c.delete?.();
      }
    }
  } finally {
    ex.delete();
  }
  return out;
}

/** A 128-bit hash of a string (four 32-bit lanes, cyrb128). */
function hash128(text: string): string {
  let h1 = 1779033703;
  let h2 = 3144134277;
  let h3 = 1013904242;
  let h4 = 2773480762;
  for (let i = 0; i < text.length; i++) {
    const k = text.charCodeAt(i);
    h1 = h2 ^ Math.imul(h1 ^ k, 597399067);
    h2 = h3 ^ Math.imul(h2 ^ k, 2869860233);
    h3 = h4 ^ Math.imul(h3 ^ k, 951274213);
    h4 = h1 ^ Math.imul(h4 ^ k, 2716044179);
  }
  h1 = Math.imul(h3 ^ (h1 >>> 18), 597399067);
  h2 = Math.imul(h4 ^ (h2 >>> 22), 2869860233);
  h3 = Math.imul(h1 ^ (h3 >>> 17), 951274213);
  h4 = Math.imul(h2 ^ (h4 >>> 19), 2716044179);
  h1 ^= h2 ^ h3 ^ h4;
  h2 ^= h1;
  h3 ^= h1;
  h4 ^= h1;
  return [h1 >>> 0, h2 >>> 0, h3 >>> 0, h4 >>> 0].map((n) => n.toString(36)).join(".");
}

/**
 * The key of a shape: a hash of its exact description, and its length; the "free", "modified" and "checked" marks
 * OpenCascade keeps on each piece (bookkeeping, not shape) are left out. Worked out before the shape is meshed (a shape
 * already meshed describes its mesh too, and the 2D curves meshing adds: it gets another key — a miss, never a wrong mesh).
 */
export function shapeKey(shape: Shape3D): string {
  const oc = getOC() as any;
  const text = canonicalText(oc.BRepToolsWrapper.Write(shape.wrapped) as string);
  return `${text.length}:${hash128(text)}`;
}

/** BRep text with each piece's "free", "modified" and "checked" marks (the first three of its seven flags) set to 0. */
export function canonicalText(text: string): string {
  // (In OpenCascade's BRep text each piece's flags are a line of seven 0/1 after a blank line.)
  return text.replace(/\n\n[01][01][01]([01]{4})(?=\n)/g, (_m, rest: string) => `\n\n000${rest}`);
}

/**
 * Keys worked out for shapes, by the shape object: a shape is described when it's first meshed, before meshing
 * adds its own working (2D curves on flat faces) to it, and copies of the object (kept between incremental rebuilds,
 * see engine.ts) take the same key — so a part carried over unchanged finds its mesh. A new shape object (anything a
 * feature makes) has no key until it's described.
 */
const keys = new WeakMap<object, string>();
/** Copies' originals (a copy made before its original was described takes its key once it is). */
const copied = new WeakMap<object, object>();

/** The key `shape` (or what it's a copy of) was given, if any. */
function knownKey(shape: object): string | undefined {
  for (let s: object | undefined = shape, n = 0; s && n < 1000; s = copied.get(s), n++) {
    const k = keys.get(s);
    if (k !== undefined) return k;
  }
  return undefined;
}

/** The key of `shape` (worked out once per shape object, or taken from what it's a copy of). */
export function keyOf(shape: Shape3D): string {
  let k = knownKey(shape);
  if (k === undefined) k = shapeKey(shape);
  keys.set(shape, k);
  return k;
}

/** `copy` is a clone of `of` (the very same shape): it takes its key, now or once `of` has one. */
export function sameKey(copy: Shape3D, of: Shape3D): void {
  const k = keys.get(of);
  if (k !== undefined) keys.set(copy, k);
  else copied.set(copy, of);
}

/** Where each group's id first comes in `ids` (−1 when it isn't there: the entry isn't kept then). */
function places(groups: { id: number }[], ids: number[]): number[] {
  const first = new Map<number, number>();
  ids.forEach((id, i) => {
    if (!first.has(id)) first.set(id, i);
  });
  return groups.map((g) => first.get(g.id) ?? -1);
}

export class MeshCache {
  private entries = new Map<string, Entry>();
  private floats = 0;
  /** Meshes given back, and made (for tests and timings). */
  hits = 0;
  misses = 0;

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
    this.floats = 0;
  }

  /** The mesh kept for this shape (under `key`), with the new shape's own face and edge ids; null if none. */
  take(key: string, shape: Shape3D): (MeshGeometry & { volume?: number | null }) | null {
    const e = this.entries.get(key);
    if (!e) {
      this.misses++;
      return null;
    }
    // Most recently used last.
    this.entries.delete(key);
    this.entries.set(key, e);
    const faceIds = idsInOrder(shape, "face");
    const edgeIds = idsInOrder(shape, "edge");
    if (e.faces.some((f) => f.at >= faceIds.length) || e.edges.some((g) => g.at >= edgeIds.length)) {
      this.misses++;
      return null;
    }
    this.hits++;
    return {
      vertices: e.vertices.slice(),
      normals: e.normals.slice(),
      triangles: e.triangles.slice(),
      lines: e.lines.slice(),
      faceGroups: e.faces.map((f) => ({ start: f.start, count: f.count, faceId: faceIds[f.at] })),
      edgeGroups: e.edges.map((g) => ({ start: g.start, count: g.count, edgeId: edgeIds[g.at] })),
      faceRefs: e.faceRefs.map((r) => copyRef(r)),
      edgeRefs: e.edgeRefs.map((r) => copyRef(r)),
      ...(e.volume !== undefined ? { volume: e.volume } : {}),
    };
  }

  /** Keep a mesh just made from `shape` (copied: the caller's arrays are handed on). */
  put(key: string, shape: Shape3D, m: MeshGeometry, volume?: number | null): void {
    const faceAt = places(m.faceGroups.map((g) => ({ id: g.faceId })), idsInOrder(shape, "face"));
    const edgeAt = places(m.edgeGroups.map((g) => ({ id: g.edgeId })), idsInOrder(shape, "edge"));
    if (faceAt.some((i) => i < 0) || edgeAt.some((i) => i < 0)) return;
    const floats = m.vertices.length + m.normals.length + m.triangles.length + m.lines.length;
    if (floats > MOST_FLOATS / 4) return;
    const old = this.entries.get(key);
    if (old) {
      this.floats -= old.floats;
      this.entries.delete(key);
    }
    this.entries.set(key, {
      vertices: m.vertices.slice(),
      normals: m.normals.slice(),
      triangles: m.triangles.slice(),
      lines: m.lines.slice(),
      faces: m.faceGroups.map((g, i) => ({ start: g.start, count: g.count, at: faceAt[i] })),
      edges: m.edgeGroups.map((g, i) => ({ start: g.start, count: g.count, at: edgeAt[i] })),
      faceRefs: m.faceRefs.map((r) => copyRef(r)),
      edgeRefs: m.edgeRefs.map((r) => copyRef(r)),
      ...(volume !== undefined ? { volume } : {}),
      floats,
    });
    this.floats += floats;
    while (this.floats > MOST_FLOATS && this.entries.size > 1) {
      const [k, e] = this.entries.entries().next().value as [string, Entry];
      this.entries.delete(k);
      this.floats -= e.floats;
    }
  }
}

/** Every engine's display meshes (keys are the shapes' own descriptions, so engines can share them). */
export const sharedMeshes = new MeshCache();

/**
 * Small results worked out from exact shapes alone (a part's check: soundness, volume, mesh report, thinnest wall;
 * two parts' overlap), by the shapes' keys. Oldest dropped past `most` entries.
 */
export class ResultCache<T> {
  private entries = new Map<string, T>();
  constructor(private readonly most = 2000) {}
  get(key: string): T | undefined {
    const v = this.entries.get(key);
    if (v === undefined) return undefined;
    this.entries.delete(key);
    this.entries.set(key, v);
    return structuredClone(v);
  }
  set(key: string, value: T): void {
    this.entries.delete(key);
    this.entries.set(key, structuredClone(value));
    while (this.entries.size > this.most) this.entries.delete(this.entries.keys().next().value as string);
  }
  clear(): void {
    this.entries.clear();
  }
}
