/**
 * Incremental rebuilds (rebuildCache.ts, GeometryEngine's kept states) and kept meshes give EXACTLY what building
 * from scratch gives: after each of many random edits — sizes, suppressing, moving, deleting, adding, rolling back,
 * variables, undo — every part (mesh, faces, edges, volume, which feature made each face), every error, warning and
 * note, the followed planes, sketch links, curves and measured values are compared with a fresh engine that keeps
 * nothing. Real OpenCascade; heavy, so in a file of its own.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import { loadOpenCascade } from "./support/engineHelpers";
import { bracketDesign, everythingDesign, fingerBoxDesign, springsDesign, type Design } from "./support/rebuildDesigns";
import { comparableResult, firstDifference } from "./support/compareBuilds";
import { randomEdit, seeded, type EditState } from "./support/randomEdits";

beforeAll(loadOpenCascade);

function fresh(): GeometryEngine {
  const e = new GeometryEngine();
  e.incrementalOn = false;
  e.meshCacheOn = false;
  return e;
}

/** Random edits on one design: the kept engine must match a fresh one every time. Returns how often it built on. */
function walk(d: Design, seed: number, steps: number): { builtOn: number } {
  const rand = seeded(seed);
  const kept = new GeometryEngine();
  let s: EditState = { features: d.features, variables: d.variables };
  const history: EditState[] = [];
  let builtOn = 0;
  const log: string[] = [];
  try {
    for (let step = 0; step <= steps; step++) {
      if (step > 0) {
        const { next, what } = randomEdit(rand, s, history);
        history.push(s);
        if (history.length > 6) history.shift();
        s = next;
        log.push(what);
      }
      const r = kept.rebuild(s.features, s.variables);
      if ((kept.lastStarts.main ?? 0) > 0) builtOn++;
      const f = fresh();
      try {
        const r2 = f.rebuild(s.features, s.variables);
        const diff = firstDifference(comparableResult(kept, r), comparableResult(f, r2));
        if (diff) throw new Error(`${d.name}, seed ${seed}, after ${log.join("; ")} (built on from ${kept.lastStarts.main}): ${diff}`);
        const c1 = kept.check("coarse");
        const c2 = f.check("coarse");
        const cdiff = firstDifference(c1, c2);
        if (cdiff) throw new Error(`${d.name}, seed ${seed}, check after ${log.join("; ")}: ${cdiff}`);
        // What works on the parts afterwards (here the clash check, every part nudged in turn) sees them as a fresh build leaves them.
        const ID: [number, number, number, number] = [0, 0, 0, 1];
        const clash = (e: GeometryEngine, parts: { id: string }[], moved: string) => e.clashes(parts.map((p) => ({ id: p.id, partId: p.id, name: p.id, position: p.id === moved ? ([0.3, 0.2, 0.1] as [number, number, number]) : ([0, 0, 0] as [number, number, number]), rotation: ID })), 0.001, false);
        for (const p of r.parts.slice(0, 4)) {
          const xd = firstDifference(clash(kept, r.parts, p.id), clash(f, r2.parts, p.id));
          if (xd) throw new Error(`${d.name}, seed ${seed}, clashes moving ${p.id} after ${log.join("; ")}: ${xd}`);
        }
      } finally {
        f.dispose();
      }
    }
  } finally {
    kept.dispose();
  }
  return { builtOn };
}

describe("incremental rebuilds give exactly what building from scratch gives", () => {
  it("a bracket with holes and fillets", () => {
    const { builtOn } = walk(bracketDesign(new GeometryEngine()), 1, 30);
    expect(builtOn).toBeGreaterThan(5);
  }, 1_200_000);

  it("a bit of everything (measured variable, face sketch, threads, patterns, mirror, plane, move, helix sweep)", () => {
    for (const seed of [2, 3]) {
      const { builtOn } = walk(everythingDesign(new GeometryEngine()), seed, 22);
      expect(builtOn).toBeGreaterThan(3);
    }
  }, 2_400_000);

  it("a finger-joint box from the library", () => {
    walk(fingerBoxDesign(), 4, 20);
  }, 1_200_000);

  it("springs, a loft, a scaled copy and a pattern of parts", () => {
    walk(springsDesign(1, 2), 5, 16);
  }, 1_200_000);
});
