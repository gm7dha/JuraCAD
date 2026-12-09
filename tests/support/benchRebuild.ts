/**
 * Timings for rebuilds, as they were (nothing kept) and now (meshes and build states kept): run with
 * `npx tsx tests/support/benchRebuild.ts` (not a test: its times depend on the machine).
 */
import { GeometryEngine } from "../../src/kernel/engine";
import { sharedMeshes } from "../../src/kernel/meshCache";
import type { Feature } from "../../src/model/types";
import { feature, loadOpenCascade } from "./engineHelpers";
import { bracketDesign, everythingDesign, fingerBoxDesign, springsDesign, type Design } from "./rebuildDesigns";

const time = (f: () => void) => {
  const s = performance.now();
  f();
  return Math.round(performance.now() - s);
};
/** The feature with its first plain-number box changed a little. */
function bumped(f: Feature): Feature {
  const k = Object.keys(f.params).find((key) => /^-?[\d.]+$/.test(f.params[key]) && Number(f.params[key]) > 0);
  return k ? { ...f, params: { ...f.params, [k]: String(Math.round(Number(f.params[k]) * 1.1 * 100) / 100 + (k === "count" ? 0 : 0.5)) } } : { ...f, name: `${f.name} 2` };
}

async function main() {
  await loadOpenCascade();
  const designs: Design[] = [springsDesign(), bracketDesign(new GeometryEngine()), everythingDesign(new GeometryEngine()), fingerBoxDesign()];
  for (const on of [false, true]) {
    sharedMeshes.clear();
    for (const d of designs) {
      const e = new GeometryEngine();
      e.incrementalOn = on;
      e.meshCacheOn = on;
      const t: Record<string, number> = {};
      t.first = time(() => e.rebuild(d.features, d.variables));
      const n = d.features.length;
      const late = d.features.map((f, i) => (i === n - 1 ? bumped(f) : f));
      t.lastFeature = time(() => e.rebuild(late, d.variables));
      t.undo = time(() => e.rebuild(d.features, d.variables));
      const early = d.features.findIndex((f) => f.type !== "sketch" && Object.values(f.params).some((v) => /^-?[\d.]+$/.test(v)));
      const changed = d.features.map((f, i) => (i === early ? bumped(f) : f));
      t.earlyFeature = time(() => e.rebuild(changed, d.variables));
      const vars = Object.fromEntries(Object.entries(d.variables).map(([k, v]) => [k, v * 1.05]));
      t.variable = time(() => e.rebuild(d.features, vars));
      t.added = time(() => e.rebuild([...d.features, feature("box", { width: 5, depth: 5, height: 5, x: -80 })], d.variables));
      console.log(`${on ? "now   " : "before"} ${d.name} (${n} features): ${JSON.stringify(t)}`);
      e.dispose();
    }
  }
}
void main();
