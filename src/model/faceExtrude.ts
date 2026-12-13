/**
 * Extruding a part's flat face (Onshape's: click a face, Extrude — a boss or pocket with no sketch). The faces live in
 * `Feature.extrude.faces`; missing = the sketch's areas, exactly as before. Pure: the engine (buildSolid), the dialog,
 * the 3D view's clicks, the arrow handle and Delete with dependents all ask here.
 */
import type { FaceRef, TopoPick } from "../geometry/topoRef";
import type { Feature, Operation } from "./types";

type Vec3 = [number, number, number];

/** The faces an Extrude takes instead of a sketch (none for every other feature, and for sketch extrudes). */
export function extrudeFaces(f: Pick<Feature, "type" | "extrude">): TopoPick[] {
  return f.type === "extrude" ? f.extrude?.faces ?? [] : [];
}

/** An Extrude of part faces (rather than a sketch's areas). */
export const isFaceExtrude = (f: Pick<Feature, "type" | "extrude">): boolean => extrudeFaces(f).length > 0;

/**
 * Which way a face extrude goes: out of the part along the face's outward normal for New/Add, into it for
 * Remove/Intersect (as Onshape), the other way with `flip`.
 */
export function faceExtrudeDir(normal: Vec3, operation: Operation, flip: boolean): Vec3 {
  const inward = operation === "remove" || operation === "intersect";
  const s = inward !== flip ? -1 : 1;
  return [normal[0] * s, normal[1] * s, normal[2] * s];
}

/** A clicked face that can be extruded: flat. Else why not, in plain words. */
export function faceExtrudeProblem(pick: TopoPick): string | null {
  if (pick.ref.kind !== "face") return "Click a flat face (not an edge) to extrude it.";
  if (pick.ref.surface !== "PLANE") return "Only flat faces can be extruded. Pick a flat face, or draw the shape in a sketch on a plane.";
  return null;
}

const close = (a: Vec3, b: Vec3, tol: number) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) <= tol;

/** The same face picked twice (same part, same place and way it faces). */
export function sameFace(a: TopoPick, b: TopoPick): boolean {
  if (a.partId !== b.partId || a.ref.kind !== "face" || b.ref.kind !== "face") return false;
  const ra = a.ref as FaceRef;
  const rb = b.ref as FaceRef;
  return ra.surface === rb.surface && close(ra.center, rb.center, 1e-6) && close(ra.normal, rb.normal, 1e-6);
}

/**
 * A face clicked while the Extrude is open: put in (the extrude then uses faces, not its sketch), or taken out again.
 * Returns the fields to set on the draft, or a reason it can't be used.
 */
export function toggleExtrudeFace(draft: Pick<Feature, "extrude" | "sketchRef" | "areas" | "moreAreas">, pick: TopoPick): Partial<Pick<Feature, "extrude" | "sketchRef" | "areas" | "moreAreas">> | string {
  const problem = faceExtrudeProblem(pick);
  if (problem) return problem;
  const ex = draft.extrude ?? { end: "blind" as const, flip: false };
  const have = ex.faces ?? [];
  const next = have.some((p) => sameFace(p, pick)) ? have.filter((p) => !sameFace(p, pick)) : [...have, pick];
  const { faces: _old, ...rest } = ex;
  return {
    extrude: next.length ? { ...rest, faces: next } : rest,
    // Faces or a sketch's areas, not both: the sketch is let go while faces are used.
    ...(next.length ? { sketchRef: undefined, areas: undefined, moreAreas: undefined } : {}),
  };
}

/** The extrude's options without faces (an area of a sketch was clicked instead). Same object when it had none. */
export function withoutExtrudeFaces(draft: Pick<Feature, "extrude">): Feature["extrude"] {
  if (!draft.extrude?.faces) return draft.extrude;
  const { faces: _f, ...rest } = draft.extrude;
  return rest;
}

/** The flat faces among those selected in the 3D view (to start an Extrude with); empty when any other thing is. */
export function startingFaces(picks: readonly TopoPick[]): TopoPick[] {
  return picks.length && picks.every((p) => !faceExtrudeProblem(p)) ? [...picks] : [];
}

/** Where a face extrude's arrow handle sits and points: the first face's middle (as picked), along the extrude. */
export function faceExtrudeArrow(f: Pick<Feature, "type" | "extrude" | "operation">): { origin: Vec3; dir: Vec3 } | null {
  const first = extrudeFaces(f)[0];
  if (!first || first.ref.kind !== "face") return null;
  const n = first.ref.normal;
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-9) return null;
  return { origin: first.ref.center, dir: faceExtrudeDir([n[0] / len, n[1] / len, n[2] / len], f.operation, !!f.extrude?.flip) };
}
