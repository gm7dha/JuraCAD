/**
 * Everything a rebuild hands back, made comparable between two engines: OpenCascade's face and edge ids are labels
 * that differ from run to run, so each is replaced by its place in the part's own face/edge list (the same for
 * identical shapes). Used to check that cached and incremental rebuilds give exactly what a fresh build gives.
 */
import { getOC, type Shape3D } from "replicad";
import type { GeometryEngine } from "../../src/kernel/engine";
import type { PartMesh, RebuildResult } from "../../src/kernel/protocol";

/* eslint-disable @typescript-eslint/no-explicit-any */
function idsInOrder(shape: Shape3D, kind: "face" | "edge"): number[] {
  const oc = getOC() as any;
  const ex = new oc.TopExp_Explorer(shape.wrapped, kind === "face" ? oc.TopAbs_ShapeEnum.TopAbs_FACE : oc.TopAbs_ShapeEnum.TopAbs_EDGE, oc.TopAbs_ShapeEnum.TopAbs_SHAPE);
  const out: number[] = [];
  for (; ex.More(); ex.Next()) {
    const c = ex.Current();
    out.push(oc.ReplicadShapeHasher.HashCode(c, 2147483647) as number);
    c.delete?.();
  }
  ex.delete();
  return out;
}

const shapeOf = (engine: GeometryEngine, id: string): Shape3D | undefined => (engine as unknown as { parts: { id: string; shape: Shape3D }[] }).parts.find((p) => p.id === id)?.shape;

/** A part's mesh with ids turned into places, arrays into plain lists. */
export function comparablePart(engine: GeometryEngine, p: PartMesh): Record<string, unknown> {
  const shape = shapeOf(engine, p.id);
  const faces = shape ? idsInOrder(shape, "face") : [];
  const edges = shape ? idsInOrder(shape, "edge") : [];
  const { vertices, normals, triangles, lines, faceGroups, edgeGroups, ...rest } = p;
  return {
    ...rest,
    vertices: Array.from(vertices),
    normals: Array.from(normals),
    triangles: Array.from(triangles),
    lines: Array.from(lines),
    faceGroups: faceGroups.map((g) => [g.start, g.count, shape ? faces.indexOf(g.faceId) : "?"]),
    edgeGroups: edgeGroups.map((g) => [g.start, g.count, shape ? edges.indexOf(g.edgeId) : "?"]),
  };
}

/** A whole rebuild's result, comparable (durations left out). */
export function comparableResult(engine: GeometryEngine, r: RebuildResult): Record<string, unknown> {
  const { parts, durationMs: _d, contextParts, ...rest } = r as RebuildResult & { contextParts?: PartMesh[] };
  void _d;
  return {
    ...rest,
    parts: parts.map((p) => comparablePart(engine, p)),
    ...(contextParts ? { contextParts: contextParts.length } : {}),
  };
}

/** Short words on where two comparable values first differ (for a test's failure message). */
export function firstDifference(a: unknown, b: unknown, path = ""): string | null {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return `${path}: ${JSON.stringify(a)?.slice(0, 200)} ≠ ${JSON.stringify(b)?.slice(0, 200)}`;
  if (Array.isArray(a) !== Array.isArray(b)) return `${path}: array vs object`;
  const ka = Object.keys(a as object);
  const kb = Object.keys(b as object);
  for (const k of new Set([...ka, ...kb])) {
    const d = firstDifference((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
    if (d) return d;
  }
  return null;
}
