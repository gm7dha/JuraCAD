/**
 * Display meshes kept between rebuilds (src/kernel/meshCache.ts): what comes back from the cache is exactly what a
 * fresh mesh gives — vertices, normals, triangles, edges, face and edge descriptions, volumes, which feature made each
 * face — and a part that changed is meshed afresh. Real OpenCascade.
 */
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { GeometryEngine } from "../src/kernel/engine";
import type { Feature } from "../src/model/types";
import { canonicalText } from "../src/kernel/meshCache";
import { feature, loadOpenCascade } from "./support/engineHelpers";
import { bracketDesign, fingerBoxDesign, springsDesign, type Design } from "./support/rebuildDesigns";
import { comparableResult, firstDifference } from "./support/compareBuilds";

beforeAll(loadOpenCascade);
const engines: GeometryEngine[] = [];
afterEach(() => {
  engines.splice(0).forEach((e) => e.dispose());
});
function engine(cache: boolean): GeometryEngine {
  const e = new GeometryEngine();
  e.meshCacheOn = cache;
  engines.push(e);
  return e;
}

/** The same features built by a fresh engine with no cache: must be identical. */
function sameAsFresh(cached: GeometryEngine, r: ReturnType<GeometryEngine["rebuild"]>, features: Feature[], variables: Record<string, number>) {
  const fresh = engine(false);
  const f = fresh.rebuild(features, variables);
  const a = comparableResult(cached, r);
  const b = comparableResult(fresh, f);
  expect(firstDifference(a, b)).toBeNull();
  const ca = cached.check("coarse");
  const cb = fresh.check("coarse");
  expect(firstDifference(ca, cb)).toBeNull();
  fresh.dispose();
  engines.splice(engines.indexOf(fresh), 1);
}

const bump = (f: Feature, key: string, by: number): Feature => ({ ...f, params: { ...f.params, [key]: String(Number(f.params[key]) + by) } });

describe("mesh cache", () => {
  it("flags OpenCascade keeps for itself don't change a shape's key", () => {
    expect(canonicalText("x\n\n0111000\n*\n\n1101101\nVe")).toBe("x\n\n0001000\n*\n\n0001101\nVe");
    // A line of numbers that isn't a piece's flags (no blank line before it) is left alone.
    expect(canonicalText("1 2\n0111000\n")).toBe("1 2\n0111000\n");
  });

  for (const make of [() => springsDesign(2, 2), () => bracketDesign(new GeometryEngine()), () => fingerBoxDesign()]) {
    it("gives back exactly what a fresh mesh gives, edit after edit", () => {
      const d: Design = make();
      const e = engine(true);
      let feats = d.features;
      let r = e.rebuild(feats, d.variables);
      sameAsFresh(e, r, feats, d.variables);
      const before = e.meshCacheStats.hits;
      // The same again: every part from the cache.
      r = e.rebuild(feats, d.variables);
      expect(e.meshCacheStats.hits - before).toBe(r.parts.length);
      sameAsFresh(e, r, feats, d.variables);
      // The last feature changed (or one more added), then the variables, then back.
      feats = [...feats, feature("box", { width: 5, depth: 5, height: 5, x: -30 })];
      r = e.rebuild(feats, d.variables);
      sameAsFresh(e, r, feats, d.variables);
      const vars = Object.fromEntries(Object.entries(d.variables).map(([k, v]) => [k, v + 3]));
      r = e.rebuild(feats, vars);
      sameAsFresh(e, r, feats, vars);
      r = e.rebuild(d.features, d.variables);
      sameAsFresh(e, r, d.features, d.variables);
    }, 600_000);
  }

  it("meshes a changed part afresh", () => {
    const e = engine(true);
    const box = feature("box", { width: 10, depth: 10, height: 10 });
    e.rebuild([box]);
    const misses = e.meshCacheStats.misses;
    const r = e.rebuild([bump(box, "width", 1)]);
    expect(e.meshCacheStats.misses - misses).toBe(1);
    sameAsFresh(e, r, [bump(box, "width", 1)], {});
  });
});
