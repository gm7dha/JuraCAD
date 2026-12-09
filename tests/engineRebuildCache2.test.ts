/**
 * Incremental rebuilds across Part Studios: a Derived part, a sketch on a part shown in context (Edit in context), a
 * configuration built again with its own variables, and a Part Studio shown rolled back while a feature is edited —
 * each compared after every random edit with a fresh engine that keeps nothing. Real OpenCascade; heavy.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { PartMesh, StudioInput } from "../src/kernel/protocol";
import type { Feature } from "../src/model/types";
import { planeOnFace } from "../src/sketch/planes";
import { extrudeFeature, feature, loadOpenCascade, rectSketch, sketchFeature } from "./support/engineHelpers";
import { everythingDesign } from "./support/rebuildDesigns";
import { comparablePart, firstDifference } from "./support/compareBuilds";
import { randomEdit, seeded, type EditState } from "./support/randomEdits";

beforeAll(loadOpenCascade);

function studiosFor(main: Feature[], blockId: string, top: PartMesh["faceRefs"][number], extra: Feature[]): StudioInput[] {
  const derived: Feature = { ...feature("derived", { x: 0, y: 0, z: 40 }), id: "d1", name: "Derived 1", derived: { studioId: "main", partId: blockId } };
  const cut: Feature = { ...feature("cylinder", { diameter: 5, height: 80, x: 20, y: 20, z: 0 }, "remove"), id: "d2", name: "Cut" };
  const ctxPart = "ctx:c1:k1";
  const onCtx = sketchFeature({ ...planeOnFace([0, 0, 1], [0, 0, 12], "context top"), face: { partId: ctxPart, ref: top } }, rectSketch(2, 2, 6, 6));
  const pad: Feature = { ...extrudeFeature(onCtx.id, 3), id: "c3" };
  const ps3 = [{ ...onCtx, id: "c2" }, { ...pad, sketchRef: "c2" }];
  return [
    { id: "main", features: main },
    { id: "ps2", features: [derived, cut, ...extra] },
    { id: "ps3", features: ps3, contexts: [{ id: "c1", parts: [{ id: ctxPart, partId: blockId, studioId: "main", placement: { position: [0, 0, 0], rotation: [0, 0, 0, 1] } }] }] },
    { id: "main@c1", features: main, variables: { w: 50, h: 10 }, partSuffix: "@c1" },
  ];
}

function comparable(engine: GeometryEngine, r: ReturnType<GeometryEngine["rebuildStudios"]>, parts: PartMesh[]) {
  const { durationMs: _d, parts: _p, rebuilt: _r, contextParts: _c, contextRebuilt: _cr, ...rest } = r as typeof r & { contextParts?: unknown; contextRebuilt?: unknown };
  void _d;
  void _p;
  void _r;
  void _c;
  void _cr;
  return { ...rest, parts: parts.map((p) => comparablePart(engine, p)) };
}

describe("incremental rebuilds across Part Studios", () => {
  it("Derived, in context, a configuration and a rolled-back preview match building from scratch", () => {
    const setup = new GeometryEngine();
    const d = everythingDesign(setup, false);
    const block = d.features[0];
    const top = setup.rebuild([block], d.variables).parts[0].faceRefs.find((f) => f.surface === "PLANE" && f.normal[2] > 0.99)!;
    setup.dispose();
    const rand = seeded(7);
    const kept = new GeometryEngine();
    const shown = new Map<string, PartMesh[]>();
    let s: EditState = { features: d.features, variables: d.variables };
    const history: EditState[] = [];
    const log: string[] = [];
    let builtOn = 0;
    try {
      for (let step = 0; step <= 24; step++) {
        if (step > 0) {
          const { next, what } = randomEdit(rand, s, history);
          history.push(s);
          if (history.length > 6) history.shift();
          s = next;
          log.push(what);
        }
        let studios = studiosFor(s.features, block.id, top, step % 5 === 4 ? [feature("box", { width: 3, depth: 3, height: 3, x: 90 })] : []);
        // Now and then: the first Part Studio shown rolled back to a feature being edited (Final off).
        const preview = step % 4 === 3 && s.features.length > 3;
        if (preview) {
          studios = [{ ...studios[0], features: s.features.slice(0, 1 + Math.floor(rand() * (s.features.length - 1))), preview: true }, ...studios.slice(1)];
          log.push("(preview)");
        }
        const r = kept.rebuildStudios(studios, s.variables);
        if ((kept.lastStarts.main ?? 0) > 0 && r.rebuilt.includes("main")) builtOn++;
        for (const id of r.rebuilt) shown.set(id, r.parts.filter((p) => p.studioId === id));
        const all = studios.flatMap((st) => shown.get(st.id) ?? []);
        const fresh = new GeometryEngine();
        fresh.incrementalOn = false;
        fresh.meshCacheOn = false;
        try {
          const r2 = fresh.rebuildStudios(studios, s.variables);
          const order = studios.flatMap((st) => r2.parts.filter((p) => p.studioId === st.id));
          // (A preview keeps its whole build aside, so the kept engine's rolled-back studio is compared by what it shows.)
          const diff = firstDifference(comparable(kept, r, all), comparable(fresh, r2, order));
          if (diff && !preview) throw new Error(`after ${log.join("; ")}: ${diff}`);
          if (preview) {
            // (Other Part Studios see the whole build kept aside while previewing; a fresh engine has none to keep.)
            const a = comparable(kept, r, shown.get("main") ?? []).parts;
            const b = comparable(fresh, r2, r2.parts.filter((p) => p.studioId === "main")).parts;
            const pd = firstDifference(a, b);
            if (pd) throw new Error(`preview, after ${log.join("; ")}: ${pd}`);
          }
        } finally {
          fresh.dispose();
        }
      }
    } finally {
      kept.dispose();
    }
    expect(builtOn).toBeGreaterThan(3);
  }, 2_400_000);
});
