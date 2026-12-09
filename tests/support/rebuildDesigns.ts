/**
 * Realistic Part Studios for the incremental-rebuild tests and timings (see tests/engineRebuildCache*.test.ts and
 * scripts/bench-rebuild.ts): springs swept along helices, a loft, a scaled copy and a part pattern (bug hunt 4's design);
 * a bracket with holes and fillets; and a finger-joint box from the Design library.
 */
import type { GeometryEngine } from "../../src/kernel/engine";
import type { CurveDef, Feature } from "../../src/model/types";
import { addCircle, addPoint } from "../../src/sketch/ops";
import { planeOnFace } from "../../src/sketch/planes";
import { emptySketch } from "../../src/sketch/types";
import { emptyDocument } from "../../src/model/document";
import { MAIN_STUDIO } from "../../src/model/studios";
import { resolveVariables } from "../../src/model/variables";
import { defaultValues, findDesign, insertDesign } from "../../src/library/insert";
import { feature, rectSketch, sketchFeature } from "./engineHelpers";

export interface Design {
  name: string;
  features: Feature[];
  variables: Record<string, number>;
}

const curve = (def: CurveDef, params: Record<string, number>): Feature => ({ ...feature("curve", params), curve: def });

/** Bug hunt 4's design: three springs on helices, a loft, a scaled copy and a pattern of parts. */
export function springsDesign(turns = 6, springs = 3): Design {
  const out: Feature[] = [];
  for (let i = 0; i < springs; i++) {
    const h = curve({ kind: "helix", around: "axis", axis: { p: [i * 40, 0, 0], axis: "z" } }, { diameter: 20, height: 30, turns });
    const profile = sketchFeature({ kind: "default", name: "Front" }, addCircle(emptySketch(), { x: i * 40 + 10, y: 0 }, 1.2).sketch);
    const sweep: Feature = { ...feature("sweep", {}), sketchRef: profile.id, pathRef: h.id, apart: true };
    out.push(h, profile, sweep);
  }
  const base = sketchFeature({ kind: "default", name: "Top" }, rectSketch(-10, 40, 30, 30));
  const top = sketchFeature(planeOnFace([0, 0, 1], [0, 0, 25], "25 up"), addCircle(emptySketch(), { x: 5, y: 55 }, 8).sketch);
  const loft: Feature = { ...feature("loft", {}), sections: [base.id, top.id] };
  out.push(base, top, loft);
  const scaled: Feature = { ...feature("transform", { factor: 0.5, dx: 0 }, "add"), transform: { partId: loft.id, axis: "z", about: "centre", copy: true, mode: "scale" } };
  out.push(scaled);
  const block = feature("box", { width: "w", depth: 20, height: 10, x: 60, y: 40 });
  out.push(block);
  const pat: Feature = { ...feature("linearPattern", { count: 4, spacing: 50 }, "add"), pattern: { sources: [], axis: "y", flip: false, of: "part", parts: [block.id, out[2].id] } };
  out.push(pat);
  return { name: "springs", features: out, variables: { w: 30 } };
}

/** A bracket: a plate and an upright, holes drilled through, edges rounded. Fillets pick edges found by building first. */
export function bracketDesign(engine: GeometryEngine): Design {
  const plate = feature("box", { width: "w", depth: 40, height: 6 });
  const upright = feature("box", { width: 6, depth: 40, height: 40 }, "add");
  let pts = emptySketch();
  for (const [x, y] of [[15, 10], [15, 30], [45, 10], [45, 30]]) pts = addPoint(pts, { x, y }).sketch;
  const sk = sketchFeature(planeOnFace([0, 0, 1], [0, 0, 6], "plate top"), pts);
  const hole: Feature = { ...feature("hole", { diameter: 5 }, "remove"), hole: { sketchRef: sk.id, kind: "simple", standard: "Custom", fit: "clearance", end: "throughAll", flip: false } };
  const cut = sketchFeature({ kind: "default", name: "Front" }, rectSketch(20, 20, 10, 10));
  const slot: Feature = { ...feature("extrude", { depth: 100 }, "remove"), sketchRef: cut.id, extrude: { end: "symmetric", flip: false }, apart: true };
  const listed = [plate, upright, sk, hole, cut, slot];
  const r = engine.rebuild(listed, { w: 60 });
  const part = r.parts[0];
  const edgeNear = (at: [number, number, number]) => [...part.edgeRefs].sort((p, q) => Math.hypot(...(p as { mid: number[] }).mid.map((v, i) => v - at[i])) - Math.hypot(...(q as { mid: number[] }).mid.map((v, i) => v - at[i])))[0];
  const fillet: Feature = { ...feature("fillet", { radius: 2 }, "add"), picks: [{ partId: part.id, ref: edgeNear([60, 20, 6]) }, { partId: part.id, ref: edgeNear([0, 20, 40]) }] };
  const chamfer: Feature = { ...feature("chamfer", { distance: 1 }, "add"), picks: [{ partId: part.id, ref: edgeNear([30, 0, 0]) }] };
  return { name: "bracket", features: [...listed, fillet, chamfer], variables: { w: 60 } };
}

/** The Design library's finger-joint box. */
export function fingerBoxDesign(): Design {
  const d = findDesign("finger-box")!;
  const doc = insertDesign(emptyDocument(), d, defaultValues(d), { into: MAIN_STUDIO }).doc;
  return { name: "finger box", features: doc.features, variables: resolveVariables(doc.variables).values };
}


/**
 * A bit of everything that carries state from feature to feature: variables and a measured variable, sketches on a
 * part's face (followed), a Plane feature, holes (one with a modelled thread), a feature pattern and a mirror of cuts,
 * fillets on picked edges, a Move / copy, a helix and a sweep along it, a pattern of parts.
 */
export function everythingDesign(engine: GeometryEngine, threads = true): Design {
  const vars = { w: 60, h: 12 };
  const block = feature("box", { width: "w", depth: 40, height: "h" });
  const seen = engine.rebuild([block], vars).parts[0];
  const faceAt = (n: [number, number, number]) => seen.faceRefs.find((f) => f.surface === "PLANE" && Math.hypot(f.normal[0] - n[0], f.normal[1] - n[1], f.normal[2] - n[2]) < 1e-6)!;
  const measured: Feature = { ...feature("variable", {}), measured: { name: "wide", kind: "distance", targets: [{ partId: block.id, ref: faceAt([-1, 0, 0]) }, { partId: block.id, ref: faceAt([1, 0, 0]) }] } };
  const top = faceAt([0, 0, 1]);
  const onTop = sketchFeature({ kind: "face", origin: [0, 0, 12], u: [1, 0, 0], v: [0, 1, 0], label: "top", face: { partId: block.id, ref: top } }, rectSketch(5, 5, 10, 8));
  const boss: Feature = { ...feature("extrude", { depth: "wide / 10" }, "add"), sketchRef: onTop.id, extrude: { end: "blind", flip: false }, apart: true };
  let pts = emptySketch();
  for (const [x, y] of [[40, 10], [40, 30]]) pts = addPoint(pts, { x, y }).sketch;
  const holeSk = sketchFeature({ kind: "default", name: "Top" }, pts);
  const hole: Feature = { ...feature("hole", { diameter: 6 }, "remove"), hole: threads ? { sketchRef: holeSk.id, kind: "simple", standard: "M5", fit: "tapped", end: "throughAll", flip: true, modelThread: true } : { sketchRef: holeSk.id, kind: "simple", standard: "Custom", fit: "clearance", end: "throughAll", flip: true } };
  const cut = feature("cylinder", { diameter: 4, height: 30, x: 8, y: 32, z: -5 }, "remove");
  const pattern: Feature = { ...feature("linearPattern", { count: 3, spacing: 8 }, "add"), pattern: { sources: [cut.id], axis: "x", flip: false } };
  const mirror: Feature = { ...feature("mirror", {}, "add"), mirror: { sources: [cut.id], plane: { kind: "default", name: "Front" } } };
  const plane: Feature = { ...feature("plane", { distance: 30 }), planeDef: { mode: "offset", ref: { kind: "default", name: "Top" }, axis: "u" } };
  const high = sketchFeature({ kind: "face", origin: [0, 0, 30], u: [1, 0, 0], v: [0, 1, 0], label: plane.name, planeRef: plane.id }, rectSketch(70, 0, 10, 10));
  const lid: Feature = { ...feature("extrude", { depth: 4 }, "new"), sketchRef: high.id, extrude: { end: "blind", flip: false }, apart: true };
  const move: Feature = { ...feature("transform", { dx: 0, dy: 50, dz: 0, rx: 0, ry: 0, rz: 30 }, "add"), transform: { partId: lid.id, axis: "z", about: "centre", copy: true } };
  const h = { ...feature("curve", { diameter: 10, height: 10, turns: 1 }), curve: { kind: "helix", around: "axis", axis: { p: [-30, 0, 0], axis: "z" } } } as Feature;
  const profile = sketchFeature({ kind: "default", name: "Front" }, addCircle(emptySketch(), { x: -25, y: 0 }, 1).sketch);
  const sweep: Feature = { ...feature("sweep", {}), sketchRef: profile.id, pathRef: h.id, apart: true };
  const features = [block, measured, onTop, boss, holeSk, hole, cut, pattern, mirror, plane, high, lid, move, h, profile, sweep];
  return { name: "everything", features, variables: vars };
}
