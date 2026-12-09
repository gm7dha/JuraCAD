/**
 * Incremental rebuilds' keys (src/kernel/rebuildCache.ts, pure): `prefixKeys` gives exactly `globalKey` for every
 * prefix, from each feature's words worked out once — so a big imported file's JSON isn't searched again per feature.
 */
import { describe, expect, it } from "vitest";
import { globalKey, lens, mentionsId, prefixKeys, wordsIn } from "../src/kernel/rebuildCache";
import type { Feature } from "../src/model/types";
import { seeded } from "./support/randomEdits";

describe("incremental rebuild keys", () => {
  it("prefixKeys gives globalKey for every prefix", () => {
    const rand = seeded(3);
    const alpha = 'abwh_xy0129 +-*/(){}":,°é\n';
    for (let t = 0; t < 300; t++) {
      const texts = Array.from({ length: 1 + Math.floor(rand() * 8) }, () => Array.from({ length: Math.floor(rand() * 40) }, () => alpha[Math.floor(rand() * alpha.length)]).join(""));
      const scope: Record<string, number> = {};
      for (const n of ["a", "b", "w", "h", "ab", "wh", "x_1", "°w", "é", "_", "a1"]) if (rand() < 0.6) scope[n] = Math.floor(rand() * 5);
      const keys = prefixKeys("B", scope, texts.map(wordsIn));
      // (Asked in any order: the keys are worked out lazily.)
      for (let k = texts.length + 1; k >= 0; k--) expect(keys(k)).toBe(globalKey("B", scope, texts, k));
    }
  });

  it("a variable counts from the first feature naming it as a whole word", () => {
    const texts = ['{"w2":1}', '{"depth":"w * 2"}', '{"x":"h"}'];
    const keys = prefixKeys("B", { w: 1, h: 2 }, texts.map(wordsIn));
    expect(keys(1)).toBe(keys(0));
    expect(keys(2)).not.toBe(keys(1));
    expect(JSON.parse(keys(3))[2]).toEqual([["h", 2], ["w", 1]]);
  });

  it("stays quick after a big imported file", () => {
    const big = Array.from({ length: 150_000 }, (_, i) => "wXhYd" + (i % 977).toString(36) + "abcdefghijklmnopqrstuvwxyz0123456789+/").join("");
    const texts = [big, ...Array.from({ length: 80 }, (_, i) => JSON.stringify({ id: "f" + i, params: { width: "w", depth: 10 + i } }))];
    const scope = Object.fromEntries(["w", "h", "d", "wall", "gap", "fit", "x", "y"].map((n) => [n, 3]));
    const words = texts.map(wordsIn);
    const a = prefixKeys("B", scope, words);
    const b = prefixKeys("B", scope, words);
    // (globalKey for each of these took ~16 s in all.)
    for (let i = 0; i <= texts.length; i++) expect(a(i)).toBe(b(i));
    expect(a(texts.length)).toBe(globalKey("B", scope, texts, texts.length));
  });

  it("a later feature counts as named by an earlier one only by its whole id", () => {
    expect(mentionsId('{"sketchRef":"f12"}', "f1")).toBe(false);
    expect(mentionsId('{"sketchRef":"f12"}', "f12")).toBe(true);
    expect(mentionsId('{"partId":"f9~2"}', "f9")).toBe(true);
    expect(mentionsId('{"item":"f9_p3"}', "f9")).toBe(true);
    expect(mentionsId('{"id":"xf9"}', "f9")).toBe(false);
    const f = (id: string, extra = {}) => ({ id, name: id, type: "box", ...extra }) as unknown as Feature;
    const a = [f("f1", { sketchRef: "f12" }), f("f2"), f("f12")];
    const texts = a.map((x) => JSON.stringify(x));
    const b = [a[0], f("f2", { params: { width: "3" } }), a[2]];
    // f2 changed, but the first feature names only f12: the state before f2 still holds.
    expect(lens(b, b.map((x) => JSON.stringify(x)), 1)).toBe(lens(a, texts, 1));
    const c = [a[0], a[1], f("f12", { params: { width: "3" } })];
    expect(lens(c, c.map((x) => JSON.stringify(x)), 1)).not.toBe(lens(a, texts, 1));
  });
});
