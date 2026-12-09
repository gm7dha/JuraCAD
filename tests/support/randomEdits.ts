/**
 * Random edits to a feature list (seeded), as a person would make them: a size changed, a feature switched off or
 * on, moved, deleted, a box added at the end, the list rolled back, a variable changed, an earlier list back (undo).
 */
import type { Feature } from "../../src/model/types";
import { feature } from "./engineHelpers";

/** mulberry32: the same numbers for the same seed. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface EditState {
  features: Feature[];
  variables: Record<string, number>;
}

/** One random edit; `history` holds earlier states (for undo); returns what it did, for a failure's message. */
export function randomEdit(rand: () => number, s: EditState, history: EditState[]): { next: EditState; what: string } {
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const n = s.features.length;
  const at = Math.floor(rand() * n);
  const f = s.features[at];
  const kind = pick(["size", "size", "size", "lateSize", "lateSize", "suppress", "move", "delete", "append", "rollback", "variable", "undo", "rename"]);
  const replace = (i: number, g: Feature) => s.features.map((x, j) => (j === i ? g : x));
  switch (kind) {
    case "size":
    case "lateSize": {
      const i = kind === "lateSize" ? Math.max(0, n - 1 - Math.floor(rand() * 3)) : at;
      const g = s.features[i];
      const keys = g ? Object.keys(g.params).filter((k) => /^-?\d+(\.\d+)?$/.test(g.params[k]) && Number(g.params[k]) > 0) : [];
      if (!g || !keys.length) return { next: s, what: "nothing" };
      const k = pick(keys);
      const v = Number(g.params[k]);
      const next = k === "count" || k === "turns" ? Math.max(1, Math.round(v + (rand() < 0.5 ? -1 : 1))) : Math.round(v * (0.8 + rand() * 0.5) * 100) / 100;
      return { next: { ...s, features: replace(i, { ...g, params: { ...g.params, [k]: String(next) } }) }, what: `${g.id}.${k} = ${next}` };
    }
    case "suppress":
      return { next: { ...s, features: replace(at, { ...f, suppressed: !f.suppressed }) }, what: `${f.id} ${f.suppressed ? "on" : "off"}` };
    case "move": {
      if (at + 1 >= n) return { next: s, what: "nothing" };
      const list = [...s.features];
      [list[at], list[at + 1]] = [list[at + 1], list[at]];
      return { next: { ...s, features: list }, what: `${f.id} down` };
    }
    case "delete":
      return { next: { ...s, features: s.features.filter((_, j) => j !== at) }, what: `${f.id} deleted` };
    case "append": {
      const b = feature("box", { width: 4 + Math.round(rand() * 6), depth: 5, height: 5, x: -60 + Math.round(rand() * 20), y: 60 }, rand() < 0.3 ? "add" : "new");
      return { next: { ...s, features: [...s.features, b] }, what: `${b.id} added` };
    }
    case "rollback":
      return { next: { ...s, features: s.features.slice(0, Math.max(1, at)) }, what: `rolled back to ${at}` };
    case "variable": {
      const names = Object.keys(s.variables);
      if (!names.length) return { next: s, what: "nothing" };
      const k = pick(names);
      const v = Math.round(s.variables[k] * (0.85 + rand() * 0.3) * 10) / 10;
      return { next: { ...s, variables: { ...s.variables, [k]: v } }, what: `${k} = ${v}` };
    }
    case "undo":
      return history.length ? { next: pick(history), what: "undo" } : { next: s, what: "nothing" };
    default:
      return { next: { ...s, features: replace(at, { ...f, name: f.name + "′" }) }, what: `${f.id} renamed` };
  }
}
