/**
 * Draft's further choices (Onshape's): tangent propagation (a picked face brings in the faces it runs smoothly
 * into), "Draft every side face" (every face of the part running along the pull), and the Parting line type
 * (the part split by a plane, each side tapered away from it — widest at the line, as a two-part mould needs).
 *
 * OpenCascade's BRepOffsetAPI_DraftAngle tilts each face about its line on a neutral plane. It always takes faces
 * that run smoothly on from a picked one along (whatever its flag says), so a smooth chain that runs onto a face it
 * can't tilt (a rounded top edge: the round leans differently across its width) fails — said here in plain words
 * before OpenCascade is asked.
 */
import { cast, getOC, makePln, asDir, measureVolume, type Face, type Shape3D } from "replicad";
import type { PlaneFrame } from "../sketch/planes";
import { planeSheet } from "./curves";
import { splitFaces } from "./splitFace";
import { edgesOf, facesOf, solidsOf } from "./topology";

/* eslint-disable @typescript-eslint/no-explicit-any */

type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Faces whose normals all lie within this of square to the pull run "along" it (Draft every side face). */
export const ALONG_PULL_DEG = 1;
/** Neighbouring faces whose normals agree within this along their shared edge meet smoothly (tangent). */
export const SMOOTH_DEG = 1;
/** Points sampled across each face (n × n). */
const GRID = 4;

function normalAt(face: Face, p?: V3): V3 | null {
  try {
    const v = face.normalAt(p);
    const out: V3 = [v.x, v.y, v.z];
    v.delete();
    const l = Math.hypot(out[0], out[1], out[2]);
    return l > 1e-12 ? [out[0] / l, out[1] / l, out[2] / l] : null;
  } catch {
    return null;
  }
}

/** Points across a face (its UV box sampled; a face trimmed to part of it may give points off the face, which only matters for curved faces whose tilt varies — those are told apart anyway). */
export function facePoints(face: Face, n = GRID): V3[] {
  const out: V3[] = [];
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      try {
        const p = face.pointOnSurface((i + 0.5) / n, (j + 0.5) / n);
        out.push([p.x, p.y, p.z]);
        p.delete();
      } catch {
        // skip
      }
    }
  }
  return out;
}

/** n·pull at points across the face (its outward normals). */
export function pullDots(face: Face, pull: V3): number[] {
  const out: number[] = [];
  for (const p of facePoints(face)) {
    const n = normalAt(face, p);
    if (n) out.push(dot(n, pull));
  }
  return out;
}

/** Runs along the pull: every normal within ALONG_PULL_DEG of square to it (a box's sides, a hole's wall, an upright round). */
export function runsAlongPull(face: Face, pull: V3): boolean {
  const d = pullDots(face, pull);
  const lim = Math.sin((ALONG_PULL_DEG * Math.PI) / 180);
  return d.length > 0 && d.every((x) => Math.abs(x) < lim);
}

/** Can be tilted about the pull: the same lean everywhere (planes, upright cylinders, cones round the pull) and not flat to it. */
export function tiltable(face: Face, pull: V3): boolean {
  const d = pullDots(face, pull);
  if (!d.length) return false;
  const lo = Math.min(...d);
  const hi = Math.max(...d);
  return hi - lo < 2e-3 && Math.abs(hi) < 0.999;
}

/** Every face of `shape` running along the pull. The caller deletes them. */
export function sideFaces(shape: Shape3D, pull: V3): Face[] {
  const out: Face[] = [];
  for (const f of facesOf(shape)) {
    if (runsAlongPull(f, pull)) out.push(f);
    else f.delete();
  }
  return out;
}

const edgeKey = (e: { wrapped: unknown }) => ((getOC() as any).ReplicadShapeHasher.HashCode(e.wrapped, 2147483647) as number);

/**
 * The faces of `shape` reached from `seeds` through edges where neighbours meet smoothly (normals within
 * SMOOTH_DEG at points along the edge): a filleted box's side brings in its rounds and the sides beyond them.
 * Returns faces of `shape` (the seeds' matches first); the caller deletes them. `seeds` are left alone.
 */
export function tangentChain(shape: Shape3D, seeds: Face[]): Face[] {
  const all = facesOf(shape);
  const edgeFaces = new Map<number, { edge: any; faces: number[] }[]>();
  all.forEach((f, i) => {
    for (const e of edgesOf(f)) {
      const h = edgeKey(e);
      const bucket = edgeFaces.get(h) ?? [];
      const hit = bucket.find((b) => b.edge.isSame(e));
      if (hit) {
        if (!hit.faces.includes(i)) hit.faces.push(i);
        e.delete();
      } else {
        bucket.push({ edge: e, faces: [i] });
        edgeFaces.set(h, bucket);
      }
    }
  });
  const smooth = (edge: any, a: Face, b: Face): boolean => {
    const cos = Math.cos((SMOOTH_DEG * Math.PI) / 180);
    for (const t of [0.2, 0.5, 0.8]) {
      let p: V3;
      try {
        const v = edge.pointAt(t);
        p = [v.x, v.y, v.z];
        v.delete();
      } catch {
        return false;
      }
      const na = normalAt(a, p);
      const nb = normalAt(b, p);
      if (!na || !nb || dot(na, nb) < cos) return false;
    }
    return true;
  };
  const inChain = new Set<number>();
  const queue: number[] = [];
  for (const s of seeds) {
    const i = all.findIndex((f) => f.isSame(s));
    if (i >= 0 && !inChain.has(i)) {
      inChain.add(i);
      queue.push(i);
    }
  }
  const order = [...queue];
  const buckets = [...edgeFaces.values()].flat();
  while (queue.length) {
    const i = queue.shift()!;
    for (const b of buckets) {
      if (b.faces.length !== 2 || !b.faces.includes(i)) continue;
      const j = b.faces[0] === i ? b.faces[1] : b.faces[0];
      if (inChain.has(j)) continue;
      if (!smooth(b.edge, all[i], all[j])) continue;
      inChain.add(j);
      order.push(j);
      queue.push(j);
    }
  }
  buckets.forEach((b) => b.edge.delete());
  const out = order.map((i) => all[i]);
  all.forEach((f, i) => {
    if (!inChain.has(i)) f.delete();
  });
  return out;
}

/** What kind of face it is, in words ("a rounded edge", "a flat face"…), for messages. */
function faceWords(face: Face): string {
  const t = face.geomType;
  if (t === "PLANE") return "a flat face";
  if (t === "CYLINDRE") return "a rounded edge";
  if (t === "TORUS") return "a rounded corner";
  if (t === "SPHERE") return "a ball-shaped face";
  return "a curved face";
}

/**
 * Why these faces can't be tapered about the pull, or null. `extra` = how many of them only came in by running
 * smoothly on from a picked face.
 */
export function draftProblem(faces: Face[], pull: V3, extra: number): string | null {
  for (const f of faces) {
    if (tiltable(f, pull)) continue;
    const flat = pullDots(f, pull).every((x) => Math.abs(x) > 0.999);
    if (flat) {
      return extra > 0
        ? "A face that runs smoothly on from the ones picked lies flat to the neutral plane, so it can't be tapered. Untick “Tangent propagation”, or pick other faces."
        : "A face picked lies flat to the neutral plane, so it can't be tapered. Pick the side faces — the ones that run up from it.";
    }
    const what = faceWords(f);
    return extra > 0
      ? `The faces picked run smoothly into ${what} that leans differently across its width (such as the rounding along a top edge), and a draft can't tilt that. Put the Draft before the feature that rounded those edges in the list (draft first, then round the edges), or untick “Tangent propagation” and pick faces that don't touch it.`
      : `${what[0].toUpperCase()}${what.slice(1)} picked leans differently across its width (such as the rounding along a top edge), so a draft can't tilt it. Draft the side faces before rounding their edges.`;
  }
  return null;
}

/** `shape` with `faces` (of it) tapered by `angle`° about `plane` (pull = its normal × sign). */
function addDraft(builder: any, faces: Face[], neutral: PlaneFrame, sign: number, angle: number) {
  const pull: V3 = [neutral.n[0] * sign, neutral.n[1] * sign, neutral.n[2] * sign];
  const dir = asDir(pull) as any;
  const plane = makePln(neutral.origin, pull) as any;
  try {
    for (const f of faces) {
      try {
        builder.Add(f.wrapped, dir, (angle * Math.PI) / 180, plane, true);
      } catch {
        throw new Error("One of the faces can't be tapered from there. Pick faces that run along the pull, or choose another plane.");
      }
    }
  } finally {
    dir.delete();
    plane.delete();
  }
}

function buildDraft(builder: any): Shape3D {
  try {
    builder.Build();
  } catch {
    throw new Error("The draft couldn't be applied to those faces — try a smaller angle, or fewer faces.");
  }
  if (!builder.IsDone()) throw new Error("The draft couldn't be applied to those faces — try a smaller angle, or fewer faces.");
  return cast(builder.Shape()) as Shape3D;
}

/** Neutral plane draft of the faces (of `shape`), as the first Draft but with every face in one go. */
export function neutralDraft(shape: Shape3D, faces: Face[], neutral: PlaneFrame, flip: boolean, angle: number): Shape3D {
  if (Math.abs(angle) >= 45) throw new Error("The draft angle must be less than 45°.");
  const oc = getOC() as any;
  const builder = new oc.BRepOffsetAPI_DraftAngle(shape.wrapped);
  try {
    addDraft(builder, faces, neutral, flip ? -1 : 1, angle);
    return buildDraft(builder);
  } finally {
    builder.delete();
  }
}

const sideOf = (p: V3, frame: PlaneFrame) => dot([p[0] - frame.origin[0], p[1] - frame.origin[1], p[2] - frame.origin[2]], frame.n as V3);

function gapTo(shape: { wrapped: unknown }, p: V3): number {
  const oc = getOC() as any;
  const pt = new oc.gp_Pnt(p[0], p[1], p[2]);
  const vertex = new oc.BRepBuilderAPI_MakeVertex(pt);
  const ds = new oc.BRepExtrema_DistShapeShape();
  try {
    ds.LoadS1(vertex.Vertex());
    ds.LoadS2(shape.wrapped);
    if (!ds.Perform() || ds.NbSolution() === 0) return Infinity;
    return ds.Value();
  } finally {
    ds.delete();
    vertex.delete();
    pt.delete();
  }
}

/** A point on the face (its middle, else a sampled point on it). */
function pointOn(face: Face): V3 | null {
  try {
    const v = face.pointOnSurface(0.5, 0.5);
    const p: V3 = [v.x, v.y, v.z];
    v.delete();
    if (gapTo(face, p) < 1e-6) return p;
  } catch {
    // fall through
  }
  for (const p of facePoints(face, 3)) if (gapTo(face, p) < 1e-6) return p;
  return null;
}

export interface PartingResult {
  shape: Shape3D;
  /** Faces tapered on each side of the line. */
  above: number;
  below: number;
}

/**
 * Parting line draft about a plane: the faces (of `shape`) that cross it are split along it, then every piece
 * above is tapered towards +n and every piece below towards −n, each pivoting on the line — so the part is widest
 * at the parting line and each half pulls out of its own half of the mould. `size` = how far the plane's sheet
 * must reach. Throws plain messages.
 */
export function partingDraft(shape: Shape3D, faces: Face[], frame: PlaneFrame, angle: number, centre: V3, size: number): PartingResult {
  if (Math.abs(angle) >= 45) throw new Error("The draft angle must be less than 45°.");
  const tol = 1e-6;
  // Which picked faces the plane runs across.
  const crossing = faces.filter((f) => {
    const s = facePoints(f, 5).map((p) => sideOf(p, frame));
    return s.some((x) => x > tol) && s.some((x) => x < -tol);
  });
  let split: Shape3D = shape;
  let made = false;
  if (crossing.length) {
    const sheet = planeSheet(frame.origin as V3, frame.u as V3, frame.v as V3, centre, size) as unknown as Shape3D;
    try {
      split = splitFaces(shape, crossing, sheet).shape;
      made = true;
    } catch {
      // a face the plane only touches (none really crossing): carry on unsplit
      split = shape;
    } finally {
      sheet.delete();
    }
  }
  try {
    // The pieces that came from the picked faces, each on one side of the plane.
    const above: Face[] = [];
    const below: Face[] = [];
    const others: Face[] = [];
    for (const f of facesOf(split)) {
      const p = pointOn(f);
      const picked = p !== null && faces.some((g) => gapTo(g, p) < 1e-6);
      if (!picked || !p) {
        others.push(f);
        continue;
      }
      const s = facePoints(f, 5).map((q) => sideOf(q, frame)).filter((x) => Math.abs(x) > tol);
      const side = s.length ? s.reduce((a, b) => a + b, 0) : sideOf(p, frame);
      (side >= 0 ? above : below).push(f);
    }
    others.forEach((f) => f.delete());
    if (!above.length && !below.length) throw new Error("None of the picked faces could be found after splitting them along the parting line.");
    const oc = getOC() as any;
    const run = (pieces: [Face[], number][]): Shape3D => {
      const builder = new oc.BRepOffsetAPI_DraftAngle(split.wrapped);
      try {
        for (const [fs, sign] of pieces) addDraft(builder, fs, frame, sign, angle);
        return buildDraft(builder);
      } finally {
        builder.delete();
      }
    };
    let out: Shape3D;
    try {
      out = run([
        [above, 1],
        [below, -1],
      ]);
    } catch {
      // One side at a time (the second side's faces found again on the first result).
      const first = above.length ? run([[above, 1]]) : split;
      if (!below.length) out = first;
      else {
        const again = facesOf(first).filter((f) => {
          const p = pointOn(f);
          return p !== null && below.some((g) => gapTo(g, p) < 1e-6);
        });
        const builder = new oc.BRepOffsetAPI_DraftAngle(first.wrapped);
        try {
          addDraft(builder, again, frame, -1, angle);
          out = buildDraft(builder);
        } catch {
          throw new Error("The faces couldn't be tapered both ways from that parting line — try a smaller angle, or check the plane runs across the part.");
        } finally {
          builder.delete();
          again.forEach((f) => f.delete());
          if (first !== split) first.delete();
        }
      }
    }
    const solids = solidsOf(out);
    if (solids.length === 1) {
      out.delete();
      out = solids[0];
    } else solids.forEach((s) => s.delete());
    try {
      if (!(measureVolume(out) > 0)) throw new Error("bad");
    } catch {
      out.delete();
      throw new Error("The draft couldn't be applied to those faces — try a smaller angle, or fewer faces.");
    }
    const result = { shape: out, above: above.length, below: below.length };
    above.forEach((f) => f.delete());
    below.forEach((f) => f.delete());
    return result;
  } finally {
    if (made) split.delete();
  }
}
/* eslint-enable @typescript-eslint/no-explicit-any */
