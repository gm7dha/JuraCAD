/**
 * Incremental rebuilds stopped part-way (the Claude extension's cancelled builds: rebuildStudiosAsync with a pause that
 * throws) and finished afterwards, and parts moved, mirrored and patterned as whole parts — each full build compared
 * with a fresh engine that keeps nothing. Real OpenCascade; heavy.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { Feature } from "../src/model/types";
import { feature, loadOpenCascade } from "./support/engineHelpers";
import { everythingDesign } from "./support/rebuildDesigns";
import { comparableResult, firstDifference } from "./support/compareBuilds";
import { randomEdit, seeded, type EditState } from "./support/randomEdits";

beforeAll(loadOpenCascade);

function fresh(features: Feature[], vars: Record<string, number>) {
  const e = new GeometryEngine();
  e.incrementalOn = false;
  e.meshCacheOn = false;
  return { e, r: e.rebuild(features, vars) };
}

describe("incremental rebuilds, stopped and moved", () => {
  it("builds stopped part-way, then finished, match building from scratch", async () => {
    const setup = new GeometryEngine();
    const d = everythingDesign(setup, false);
    setup.dispose();
    const kept = new GeometryEngine();
    const rand = seeded(11);
    let s: EditState = { features: d.features, variables: d.variables };
    const history: EditState[] = [];
    const log: string[] = [];
    let builtOn = 0;
    try {
      for (let step = 0; step < 30; step++) {
        if (step) {
          if (s.features.length < 3) s = { features: d.features, variables: d.variables };
          const { next, what } = randomEdit(rand, s, history);
          history.push(s);
          if (history.length > 6) history.shift();
          s = next;
          log.push(what);
        }
        if (rand() < 0.5) {
          let n = 0;
          const stopAt = 1 + Math.floor(rand() * 6);
          try {
            await kept.rebuildAsync(s.features, s.variables, {}, async () => {
              if (++n >= stopAt) throw new Error("stop");
            });
            log.push("(finished)");
          } catch (e) {
            if ((e as Error).message !== "stop") throw e;
            log.push(`(stopped at ${stopAt})`);
          }
        }
        const r = await kept.rebuildAsync(s.features, s.variables, {}, async () => undefined);
        if ((kept.lastStarts.main ?? 0) > 0) builtOn++;
        const f = fresh(s.features, s.variables);
        try {
          const diff = firstDifference(comparableResult(kept, r), comparableResult(f.e, f.r)) ?? firstDifference(kept.check("coarse"), f.e.check("coarse"));
          if (diff) throw new Error(`step ${step}, after ${log.join("; ")}: ${diff}`);
        } finally {
          f.e.dispose();
        }
      }
      expect(kept.incrementalOn).toBe(true);
      expect(builtOn).toBeGreaterThan(5);
    } finally {
      kept.dispose();
    }
  }, 1_200_000);

  it("parts moved, mirrored and patterned match building from scratch", () => {
    const box = feature("box", { width: 10, depth: 10, height: 10 });
    const move: Feature = { ...feature("transform", { dx: 40, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 }, "add"), transform: { partId: box.id, axis: "z", about: "centre", copy: false } };
    const back: Feature = { ...move, params: { ...move.params, dx: "-40" } };
    const box2 = feature("box", { width: 10, depth: 10, height: 10 });
    const mirror: Feature = { ...feature("mirror", {}, "new"), mirror: { sources: [], part: box2.id, plane: { kind: "default", name: "Right" } } as Feature["mirror"] };
    const pattern: Feature = { ...feature("linearPattern", { count: 3, spacing: 20 }, "add"), pattern: { sources: [], axis: "y", flip: false, of: "part", parts: [box2.id] } };
    const kept = new GeometryEngine();
    // (Which feature made each face is left out: it goes by OpenCascade's face hashes, which a fresh engine can reuse
    // for a new face once a moved part's old faces are freed — a fresh build can be the one that's wrong there.)
    const without = (x: ReturnType<typeof comparableResult>) => ({ ...x, parts: (x.parts as Record<string, unknown>[]).map(({ faceMakers: _m, ...p }) => (void _m, p)) });
    try {
      for (const list of [[box], [box, move], [box, move, box2], [box, move, box2, mirror], [box, move, box2, mirror, pattern], [box, back, box2, mirror, pattern], [box, move, box2, mirror, pattern]]) {
        const r = kept.rebuild(list);
        const f = fresh(list, {});
        try {
          const diff = firstDifference(without(comparableResult(kept, r)), without(comparableResult(f.e, f.r)));
          if (diff) throw new Error(`${list.length} features (from ${kept.lastStarts.main}): ${diff}`);
        } finally {
          f.e.dispose();
        }
      }
    } finally {
      kept.dispose();
    }
  }, 600_000);

  it("keeps no states once OpenCascade's memory is past the limit", () => {
    const engineClass = GeometryEngine as unknown as { MOST_MEMORY: number };
    const most = engineClass.MOST_MEMORY;
    const kept = new GeometryEngine();
    try {
      const a = feature("box", { width: 10, depth: 10, height: 10 });
      const b = feature("box", { width: 5, depth: 5, height: 5, x: 20 });
      kept.rebuild([a, b]);
      kept.rebuild([a, { ...b, params: { ...b.params, width: "6" } }]);
      expect(kept.lastStarts.main).toBeGreaterThan(0);
      engineClass.MOST_MEMORY = 1;
      kept.rebuild([a, { ...b, params: { ...b.params, width: "7" } }]);
      expect(kept.lastStarts.main).toBe(0);
      engineClass.MOST_MEMORY = most;
      // (Memory never shrinks: it stays off.)
      const r = kept.rebuild([a, { ...b, params: { ...b.params, width: "8" } }]);
      expect(kept.lastStarts.main).toBe(0);
      expect(r.parts.length).toBe(2);
      expect((kept as unknown as { chains: Map<string, unknown> }).chains.size).toBe(0);
    } finally {
      engineClass.MOST_MEMORY = most;
      kept.dispose();
    }
  });
});
