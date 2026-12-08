/**
 * Sheet metal solids: the walls and bends of a folded sheet (see
 * src/sheetmetal/sheet.ts) made into OpenCascade solids.
 */
import { basicFaceExtrusion, Vector, type Shape3D } from "replicad";
import { facesOf } from "./topology";

import type { Bend, CornerRelief, FoldedSheet, P2, Wall } from "../sheetmetal/sheet";
import { anticlockwise, cornerReliefPoints, flatPoint, unfoldMoves } from "../sheetmetal/sheet";
import { outsideOnly } from "../sheetmetal/flatExport";
import type { Loop, Segment } from "../sketch/regions";
import { loopFace, release } from "./extrude";

type V3 = [number, number, number];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const loop = (segments: Segment[]): Loop => ({ segments, polygon: [], area: 0 });

/** One outline (with holes) on a frame, pushed `vector` along. */
function prism(outer: Segment[], holes: Segment[][], frame: { origin: V3; u: V3; v: V3; n: V3 }, vector: V3): Shape3D {
  const make = (segs: Segment[]) => {
    const face = loopFace(loop(segs), frame, 0);
    const v = new Vector(vector);
    try {
      return basicFaceExtrusion(face, v) as Shape3D;
    } finally {
      release(v, face);
    }
  };
  let solid = make(outer);
  for (const h of holes) {
    const cutter = make(h);
    const next = solid.cut(cutter);
    release(solid, cutter);
    solid = next;
  }
  return solid;
}

/** A wall as a solid: its outline, the sheet's thickness thick. */
export function wallSolid(wall: Wall, thickness: number): Shape3D {
  const n = wall.frame.n;
  const v: V3 = [n[0] * thickness, n[1] * thickness, n[2] * thickness];
  const main = prism(wall.outline, wall.holes, wall.frame, v);
  if (!wall.tabs?.length) return main;
  return fusePieces([main, ...wall.tabs.map((t) => prism(t.outline, t.holes, wall.frame, v))])!;
}

/** A corner relief's cutter: its outline on the wall, through the wall and the bends either side of it. */
export function cornerReliefSolid(wall: Wall, c: CornerRelief, thickness: number): Shape3D {
  const f = wall.frame;
  const pts = cornerReliefPoints(c);
  const segs: Segment[] = pts.map((p, i) => ({ kind: "line", from: p, to: pts[(i + 1) % pts.length] }));
  const lo = c.below + 0.01;
  // Up to where the bends end (just short of the flanges' flat walls).
  const h = lo + thickness + c.above - 0.001;
  const frame = { ...f, origin: [f.origin[0] - f.n[0] * lo, f.origin[1] - f.n[1] * lo, f.origin[2] - f.n[2] * lo] as V3 };
  return prism(anticlockwise(segs), [], frame, [f.n[0] * h, f.n[1] * h, f.n[2] * h]);
}

/** A bend as a solid: its curved cross-section swept along the edge. */
export function bendSolid(bend: Bend): Shape3D {
  const frame = { origin: bend.start, u: bend.out, v: bend.up, n: cross(bend.out, bend.up) };
  const a = bend.along;
  return prism(bend.profile, [], frame, [a[0] * bend.length, a[1] * bend.length, a[2] * bend.length]);
}

/** Join solids into one (the pieces are freed). */
export function fusePieces(pieces: Shape3D[]): Shape3D | null {
  let out: Shape3D | null = null;
  for (const p of pieces) {
    if (!out) {
      out = p;
      continue;
    }
    const next: Shape3D = out.fuse(p);
    release(out, p);
    out = next;
  }
  return out;
}

const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Where a cut (a tool shape taken away from the part) goes through a wall,
 * as line pieces in the wall's own flat coordinates — for the flat pattern.
 * The cut is traced on the wall's 0 side: the outline of what it takes away there.
 */
export function wallCutLines(wall: Wall, thickness: number, tool: Shape3D): [P2, P2][] {
  const slab = wallSolid(wall, thickness);
  let inside: Shape3D | null = null;
  const out: [P2, P2][] = [];
  try {
    inside = slab.intersect(tool) as Shape3D;
    const { origin, u, v, n } = wall.frame;
    const local = (p: V3): P2 => {
      const d: V3 = [p[0] - origin[0], p[1] - origin[1], p[2] - origin[2]];
      return [dot(d, u), dot(d, v)];
    };
    for (const face of facesOf(inside)) {
      try {
        if (face.geomType !== "PLANE") continue;
        const c = face.center;
        const centre: V3 = [c.x, c.y, c.z];
        c.delete();
        const nv = face.normalAt();
        const normal: V3 = [nv.x, nv.y, nv.z];
        nv.delete();
        // On the wall's 0 side: facing along n (either way) and level with its origin.
        if (Math.abs(dot(normal, n)) < 0.999 || Math.abs(dot([centre[0] - origin[0], centre[1] - origin[1], centre[2] - origin[2]], n)) > 1e-4) continue;
        const { lines, edgeGroups } = face.meshEdges({ tolerance: 0.01, angularTolerance: 0.1 });
        for (const g of edgeGroups) {
          for (let i = g.start; i + 1 < g.start + g.count; i += 2) {
            const a: V3 = [lines[3 * i], lines[3 * i + 1], lines[3 * i + 2]];
            const b: V3 = [lines[3 * i + 3], lines[3 * i + 4], lines[3 * i + 5]];
            out.push([local(a), local(b)]);
          }
        }
      } finally {
        face.delete();
      }
    }
  } finally {
    slab.delete();
    inside?.delete();
  }
  return out;
}

/**
 * Where a cut goes through a bend, as line pieces in the bend's own unrolled
 * coordinates (x along the bend, s across it from the parent's side) — for the
 * flat pattern. Traced on the bend's curved face on the sheet's 0 side (the
 * side wall cuts are traced on), so the pieces join up with the walls'.
 */
export function bendCutLines(bend: Bend, thickness: number, tool: Shape3D): [P2, P2][] {
  const solid = bendSolid(bend);
  let inside: Shape3D | null = null;
  const out: [P2, P2][] = [];
  const R = bend.radius;
  const T = thickness;
  const theta = (bend.angle * Math.PI) / 180;
  // The 0 side's radius, and the bend's centre line in its cross-section (out, up).
  const rr = bend.down ? R : R + T;
  const cy = bend.down ? -R : T + R;
  const local = (p: V3): { x: number; s: number; r: number } => {
    const d: V3 = [p[0] - bend.start[0], p[1] - bend.start[1], p[2] - bend.start[2]];
    const px = dot(d, bend.out);
    const py = dot(d, bend.up) - cy;
    const phi = bend.down ? Math.atan2(px, py) : Math.atan2(px, -py);
    return { x: dot(d, bend.along), s: (Math.max(0, Math.min(theta, phi)) * bend.allowance) / theta, r: Math.hypot(px, py) };
  };
  try {
    inside = solid.intersect(tool) as Shape3D;
    for (const face of facesOf(inside)) {
      try {
        if (face.geomType === "PLANE") continue;
        const { lines, edgeGroups } = face.meshEdges({ tolerance: 0.01, angularTolerance: 0.1 });
        const pieces: [P2, P2][] = [];
        let onSide = true;
        for (const g of edgeGroups) {
          for (let i = g.start; i + 1 < g.start + g.count; i += 2) {
            const a = local([lines[3 * i], lines[3 * i + 1], lines[3 * i + 2]]);
            const b = local([lines[3 * i + 3], lines[3 * i + 4], lines[3 * i + 5]]);
            if (Math.abs(a.r - rr) > 1e-3 || Math.abs(b.r - rr) > 1e-3) onSide = false;
            pieces.push([
              [a.x, a.s],
              [b.x, b.s],
            ]);
          }
        }
        if (onSide) out.push(...pieces);
      } finally {
        face.delete();
      }
    }
  } finally {
    solid.delete();
    inside?.delete();
  }
  return out;
}

/** Closed loops (in the flat pattern's coordinates) cut right through the part laid out flat. Frees `unfolded`. */
export function cutFlatLoops(unfolded: Shape3D, base: { origin: V3; u: V3; v: V3; n: V3 }, loops: P2[][], thickness: number): Shape3D {
  let out = unfolded;
  const frame = { ...base, origin: [base.origin[0] - base.n[0], base.origin[1] - base.n[1], base.origin[2] - base.n[2]] as V3 };
  const h = thickness + 2;
  for (const pts of loops) {
    const segs: Segment[] = pts.map((p, i) => ({ kind: "line", from: p, to: pts[(i + 1) % pts.length] }));
    let cutter: Shape3D | null = null;
    try {
      cutter = prism(anticlockwise(segs), [], frame, [base.n[0] * h, base.n[1] * h, base.n[2] * h]);
      const next = out.cut(cutter) as Shape3D;
      out.delete();
      out = next;
    } catch {
      // A loop that can't be made into a face (it crosses itself): left uncut.
    } finally {
      cutter?.delete();
    }
  }
  return out;
}

/**
 * The part laid out flat: each wall's material (with whatever was cut from it)
 * moved to where it lies in the flat pattern, and each bend unrolled into a
 * flat strip. Null if nothing could be laid down.
 */
export function unfoldedSolid(part: Shape3D, folded: FoldedSheet, thickness: number): Shape3D | null {
  const { walls, strips } = unfoldMoves(folded);
  const pieces: Shape3D[] = [];
  for (const w of folded.walls) {
    const move = walls.find((m) => m.id === w.id)!;
    const slab = wallSolid(w, thickness);
    let piece: Shape3D;
    try {
      piece = part.intersect(slab) as Shape3D;
    } finally {
      slab.delete();
    }
    // Tabs on other walls cut out of this one (Subtract from walls) belong to their own wall in the flat pattern.
    for (const o of folded.walls) {
      if (o.id === w.id) continue;
      for (const t of o.tabs ?? []) {
        if (!t.subtract) continue;
        const tool = wallSolid({ ...o, outline: t.outline, holes: [], tabs: [] }, thickness);
        try {
          const next = piece.cut(tool) as Shape3D;
          piece.delete();
          piece = next;
        } finally {
          tool.delete();
        }
      }
    }
    // To the origin, turn, then to its flat place (each step frees the one before).
    piece = piece.translate([-move.from.origin[0], -move.from.origin[1], -move.from.origin[2]]);
    if (move.angle > 1e-9) piece = piece.rotate(move.angle, [0, 0, 0], move.axis);
    piece = piece.translate(move.to.origin);
    pieces.push(piece);
  }
  for (const s of strips) {
    const n = s.frame.n;
    pieces.push(
      prism(
        [
          { kind: "line", from: [0, 0], to: [s.length, 0] },
          { kind: "line", from: [s.length, 0], to: [s.length, s.width] },
          { kind: "line", from: [s.length, s.width], to: [0, s.width] },
          { kind: "line", from: [0, s.width], to: [0, 0] },
        ],
        [],
        s.frame,
        [n[0] * thickness, n[1] * thickness, n[2] * thickness],
      ),
    );
  }
  return fusePieces(pieces);
}

/** A bend cut's line pieces (in its unrolled coordinates) moved into the flat pattern. */
export function bendCutToFlat(bend: Bend, lines: [P2, P2][]): [P2, P2][] {
  return lines.map(([a, b]) => [flatPoint(bend.flat, a), flatPoint(bend.flat, b)]);
}

/**
 * The lines to cut for a part laid out flat: the edges round its underside
 * (the face on the base's plane, facing away from the sheet), in the base's
 * coordinates. Edges shared by two pieces of that face are inside it and left out.
 */
export function flatBoundary(unfolded: Shape3D, base: { origin: V3; u: V3; v: V3; n: V3 }): [P2, P2][] {
  const local = (p: V3): P2 => {
    const d: V3 = [p[0] - base.origin[0], p[1] - base.origin[1], p[2] - base.origin[2]];
    return [dot(d, base.u), dot(d, base.v)];
  };
  const pieces: [P2, P2][] = [];
  for (const face of facesOf(unfolded)) {
    try {
      if (face.geomType !== "PLANE") continue;
      const c = face.center;
      const h = dot([c.x - base.origin[0], c.y - base.origin[1], c.z - base.origin[2]], base.n);
      c.delete();
      if (Math.abs(h) > 1e-4) continue;
      const { lines, edgeGroups } = face.meshEdges({ tolerance: 0.01, angularTolerance: 0.1 });
      for (const g of edgeGroups) {
        for (let i = g.start; i + 1 < g.start + g.count; i += 2) {
          pieces.push([local([lines[3 * i], lines[3 * i + 1], lines[3 * i + 2]]), local([lines[3 * i + 3], lines[3 * i + 4], lines[3 * i + 5]])]);
        }
      }
    } finally {
      face.delete();
    }
  }
  return outsideOnly(pieces);
}


/**
 * Corner reliefs cut out of the part laid out flat (where they fall in the
 * flat pattern), so its outline shows them. Frees `unfolded`.
 */
export function cutFlatCornerReliefs(unfolded: Shape3D, folded: FoldedSheet, thickness: number): Shape3D {
  let out = unfolded;
  const base = folded.walls[0].frame;
  for (const c of folded.cornerReliefs ?? []) {
    const wall = folded.walls.find((w) => w.id === c.wall);
    if (!wall) continue;
    const pts = cornerReliefPoints(c).map((p) => flatPoint(wall.flat, p));
    const segs: Segment[] = pts.map((p, i) => ({ kind: "line", from: p, to: pts[(i + 1) % pts.length] }));
    const frame = { ...base, origin: [base.origin[0] - base.n[0], base.origin[1] - base.n[1], base.origin[2] - base.n[2]] as V3 };
    const h = thickness + 2;
    const cutter = prism(anticlockwise(segs), [], frame, [base.n[0] * h, base.n[1] * h, base.n[2] * h]);
    try {
      const next = out.cut(cutter) as Shape3D;
      out.delete();
      out = next;
    } finally {
      cutter.delete();
    }
  }
  return out;
}
