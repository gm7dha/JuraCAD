import { describe, expect, it } from "vitest";
import { shortcutSections, SKETCH_LETTER_TOOLS } from "../src/app/shortcutTables";
import { SKETCH_KEYS, keyLabel } from "../src/sketch/sketchView";

describe("keyboard shortcut sheet", () => {
  for (const p of ["windows", "mac"] as const) {
    it(`lists every shortcut once a section (${p})`, () => {
      const sections = shortcutSections(p);
      for (const s of sections) {
        expect(s.rows.length).toBeGreaterThan(0);
        const keys = s.rows.map(([k]) => k);
        expect(new Set(keys).size, `${s.title}: ${keys.join(", ")}`).toBe(keys.length);
      }
      const all = sections.flatMap((s) => s.rows.map(([k]) => k));
      for (const letter of Object.keys(SKETCH_LETTER_TOOLS)) expect(all).toContain(letter.toUpperCase());
      const shift = p === "mac" ? "⇧ Shift" : "Shift";
      for (const k of SKETCH_KEYS) expect(all).toContain(keyLabel(k).replace("Shift+", `${shift} + `));
      for (const key of ["F", "N", "P", "?", `${shift} + E`, `${shift} + W`, `${shift} + 7`]) expect(all).toContain(key);
    });
  }
});
