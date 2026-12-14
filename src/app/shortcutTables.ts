/**
 * The keyboard shortcut sheet (? anywhere but a text box, as Onshape's Shift+?): every shortcut, from the tables the app
 * itself uses — the Help rows (platform.ts), the sketch's letter tools (SKETCH_LETTER_TOOLS, read by App.tsx's
 * sketchShortcut) and its relation keys (SKETCH_KEYS in sketch/sketchView.ts). Pure, so it's tested.
 */
import type { SketchTool } from "../model/store";
import { RELATION_LABELS } from "../sketch/ops";
import { keyLabel, SKETCH_KEYS, type SketchKey } from "../sketch/sketchView";
import { helpRows, keyNames, type Platform } from "./platform";

/** A sketch's plain-letter tools (App.tsx's sketchShortcut uses this table) with their names for the sheet. */
export const SKETCH_LETTER_TOOLS: Readonly<Record<string, { tool: SketchTool; label: string }>> = {
  l: { tool: "line", label: "Line" },
  r: { tool: "rectangle", label: "Rectangle" },
  c: { tool: "circle", label: "Circle" },
  a: { tool: "arc", label: "Arc through three points" },
  p: { tool: "point", label: "Point" },
  d: { tool: "dimension", label: "Dimension" },
  s: { tool: "slot", label: "Slot" },
  g: { tool: "polygon", label: "Polygon" },
  t: { tool: "trim", label: "Trim" },
  o: { tool: "offset", label: "Offset" },
  m: { tool: "mirror", label: "Mirror" },
  u: { tool: "useEdge", label: "Use (bring in a part's edges)" },
};

export interface ShortcutSection {
  title: string;
  rows: [keys: string, what: string][];
}

/** What a sketch key (SKETCH_KEYS) does, in words. */
function sketchKeyWords(k: SketchKey): string {
  const a = k.action;
  if ("relation" in a) return `${RELATION_LABELS[a.relation]} relation`;
  if ("toggle" in a) return "Hide or show construction geometry";
  return a.tool === "extend" ? "Extend a line or curve" : a.tool === "point" ? "Point" : "Round (sketch fillet) a corner";
}

/** Every keyboard shortcut, in sections, worded for this kind of computer. */
export function shortcutSections(p: Platform): ShortcutSection[] {
  const rows = helpRows(p);
  const k = keyNames(p);
  const mod = k.mod;
  const shift = k.shift;
  const letters = Object.entries(SKETCH_LETTER_TOOLS).map(([key, t]): [string, string] => [key.toUpperCase(), t.label]);
  const sketchMore: [string, string][] = [
    ["Q", "Construction: make the selected lines helper lines"],
    ["H / V", "Horizontal / vertical relation"],
    ["N", "Look straight at the sketch"],
    [`${shift} + A`, "While drawing lines: carry on with an arc (and back)"],
    ...SKETCH_KEYS.map((x): [string, string] => [keyLabel(x).replace("Shift+", `${shift} + `), sketchKeyWords(x)]),
  ];
  const sketchEdit: [string, string][] = [
    [`${mod} + A`, "Select everything in the sketch"],
    [`${mod} + C / ${mod} + V`, "Copy / paste sketch items"],
    [`${mod} + D`, "Duplicate the selected sketch items"],
    ...rows.sketch.filter(([key]) => !/^[A-Z]$/.test(key) && key !== "H / V"),
  ];
  const general = rows.keys.filter(([key]) => !/\+ [1-7]$|\+ \d \/ \d$/.test(key));
  const views = rows.keys.filter(([key]) => /\+ [1-7]$|\+ \d \/ \d$/.test(key));
  return [
    { title: "Everywhere", rows: [...general, [`${mod} + A`, "Select every part (in an assembly, every copy)"], [`${shift} + W`, "Revolve a sketch"]] },
    { title: "Views", rows: views },
    { title: "Sketch tools", rows: letters },
    { title: "Sketch relations and more", rows: sketchMore },
    { title: "Editing a sketch", rows: sketchEdit },
  ];
}
