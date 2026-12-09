/**
 * Incremental rebuilds: what decides whether a Part Studio can be built on from where its last build stood after
 * some feature, instead of from scratch (pure; the engine keeps the states themselves — see GeometryEngine.chains).
 *
 * A state "before feature k" holds when everything feature 0…k−1 could have read is the same as last time:
 *  - the features themselves (their exact JSON as the engine gets them),
 *  - what doesn't belong to any feature: part names, configuration, the Part Studios used by Derived / in context
 *    (their own builds' keys), the names of every variable and measured variable, and the values of the variables the
 *    earlier features name (`globalKey`),
 *  - and the few things earlier features look at further down the list (`lens`): whether a later pattern or mirror
 *    repeats one of them (it then doesn't warn "this changes nothing"), any later feature they refer to by id (a
 *    "comes after this in the list" message names it), and the measured variables anywhere in the list.
 * Everything else a feature reads is what the features before it built — which is in the state.
 */
import type { Feature } from "../model/types";

/** Each feature's JSON (as compared between builds). */
export function featureTexts(features: readonly Feature[]): string[] {
  return features.map((f) => JSON.stringify(f));
}

/** How many leading features two lists have the same. */
export function samePrefix(a: readonly string[], b: readonly string[]): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a[i] === b[i]) i++;
  return i;
}

/** Whether `name` appears as a whole word (a variable's name in an expression) in `text`. */
function namesWord(text: string, name: string): boolean {
  let at = text.indexOf(name);
  while (at >= 0) {
    const before = at > 0 ? text[at - 1] : "";
    const after = text[at + name.length] ?? "";
    if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}_]/u.test(after)) return true;
    at = text.indexOf(name, at + 1);
  }
  return false;
}

/**
 * What doesn't come from the features but decides features 0…k−1: `base` (the studio's own key apart from its
 * features: part names, configuration, sources' keys…), every name in the scope, and the values of those the first
 * k features name (by whole word in their JSON — expressions, sketch dimensions).
 */
export function globalKey(base: string, scope: Record<string, number>, texts: readonly string[], k: number): string {
  const prefix = texts.slice(0, k).join("\n");
  const names = Object.keys(scope).sort();
  // (An angle variable's mark "°name" goes with its name.)
  const used = names.filter((n) => namesWord(prefix, n.replace(/^°/, "")));
  return JSON.stringify([base, names, used.map((n) => [n, scope[n]])]);
}

/** The words in a feature's JSON (runs of letters, digits and _): a variable is named there when its name is one of them. */
export function wordsIn(text: string): Set<string> {
  return new Set(text.match(/[\p{L}\p{N}_]+/gu) ?? []);
}

/**
 * `globalKey` for every k at once, from each feature's words (`wordsIn`, worked out once per feature): the same keys,
 * but in time linear in the features' text — globalKey joins and searches the whole prefix again for every k, which
 * took seconds per rebuild after a big imported file (megabytes of JSON) with a few dozen features after it.
 */
export function prefixKeys(base: string, scope: Record<string, number>, words: readonly Set<string>[]): (k: number) => string {
  const names = Object.keys(scope).sort();
  const bare = names.map((n) => n.replace(/^°/, ""));
  const used = names.map(() => false);
  const keys: string[] = [];
  let upTo = 0;
  const keyNow = () => JSON.stringify([base, names, names.filter((_, j) => used[j]).map((n) => [n, scope[n]])]);
  return (k: number) => {
    while (keys.length <= k) {
      if (keys.length > 0 && upTo < words.length) {
        const w = words[upTo++];
        bare.forEach((n, j) => {
          if (!used[j] && w.has(n)) used[j] = true;
        });
      }
      keys.push(keyNow());
    }
    return keys[k];
  };
}

/**
 * Whether a feature id is mentioned in `text`: not inside a longer word before it, nor followed by a letter or digit
 * ("f1" isn't in "f12"); a "_" after it still counts ("f9_p3" is an item of sketch f9 — cautious, as is "~2", "@…").
 */
export function mentionsId(text: string, id: string): boolean {
  if (!id) return false;
  let at = text.indexOf(id);
  while (at >= 0) {
    const before = at > 0 ? text[at - 1] : "";
    const after = text[at + id.length] ?? "";
    if (!/[\p{L}\p{N}_]/u.test(before) && !/[\p{L}\p{N}]/u.test(after)) return true;
    at = text.indexOf(id, at + 1);
  }
  return false;
}

/** What features 0…k−1 can see of the features after them (see the file's note). */
export function lens(features: readonly Feature[], texts: readonly string[], k: number): string {
  const prefix = texts.slice(0, k).join("\n");
  const ids = new Set(features.slice(0, k).map((f) => f.id));
  const repeated = new Set<string>();
  const referred: [number, string][] = [];
  for (let i = k; i < features.length; i++) {
    const f = features[i];
    for (const s of f.pattern?.sources ?? f.mirror?.sources ?? []) if (ids.has(s)) repeated.add(s);
    if (mentionsId(prefix, f.id)) referred.push([i - k, texts[i]]);
  }
  const variables = features.filter((f) => f.type === "variable").map((f) => [f.id, f.name, !!f.suppressed, f.measured?.name ?? null]);
  return JSON.stringify([[...repeated].sort(), referred, variables]);
}

/**
 * Where to keep states in a build of `n` features: just before `changed` (where this build differs from the last —
 * the feature being edited, edited again next time), before the last few edited places (`recent`), at the end (a
 * feature added), and a ladder back from the end (n−1, n−2, n−4…), so a first edit anywhere late is near one.
 */
export function keptPlaces(n: number, changed: number, recent: readonly number[]): Set<number> {
  const out = new Set<number>();
  const add = (i: number) => {
    if (i >= 1 && i <= n) out.add(i);
  };
  add(changed);
  recent.forEach(add);
  add(n);
  for (let step = 1; step <= n; step *= 2) add(n - step);
  return out;
}

/** The most recent places edited, newest first, without repeats (at most `most`). */
export function withRecent(recent: readonly number[], changed: number, most = 4): number[] {
  return [changed, ...recent.filter((i) => i !== changed)].slice(0, most);
}
