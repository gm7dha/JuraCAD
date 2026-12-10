/** Saved presets for the puzzle windows (pure): checked values, names, the browser's copy and files. */
import { describe, expect, it } from "vitest";
import {
  addPresets,
  findPreset,
  freePresetName,
  ISLAND_PRESET_USUAL,
  MOUNTAIN_PRESET_USUAL,
  PRESET_KEYS,
  presetsFile,
  readColour,
  readIslandValues,
  readMountainValues,
  readPresetList,
  readPresets,
  readPresetsFile,
  startingWith,
  withoutPreset,
  withPreset,
  writePresets,
  type IslandPresetValues,
  type PresetStorage,
} from "../src/terrain/puzzlePresets";
import { ISLANDS } from "../src/terrain/islands";
import { islandBands, usualColour, SEA_BLUE } from "../src/terrain/colour";

const memory = (): PresetStorage & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};

const withNearby = ISLANDS.find((i) => i.only?.nearby?.length);

const mine: IslandPresetValues = {
  ...ISLAND_PRESET_USUAL,
  source: "ref",
  ref: "NM 55 35",
  km: [42, 50],
  trim: { n: 0.1, e: 0, s: 0.2, w: 0.05 },
  cutBy: "one",
  most: true,
  scale: 0.8,
  piece: 22,
  base: 2.5,
  relief: 12,
  fit: 0.12,
  seed: 7,
  inPlace: true,
  seaOn: false,
  seaMm: 6,
  detail: "water",
  marks: { water: "standing", paths: "none", roads: "none" },
  dropped: ["123", "456"],
  towerOff: true,
  material: "PETG HF",
  colour: { ...usualColour(islandBands(800), SEA_BLUE), layer: 0.16 },
};

describe("preset values", () => {
  it("keep every choice through JSON", () => {
    expect(readIslandValues(JSON.parse(JSON.stringify(mine)))).toEqual(mine);
    const m = { ...MOUNTAIN_PRESET_USUAL, source: "picture" as const, corners: ["NN 14 69", "NN 19 73"] as [string, string], snowline: 950, borderOn: true, borderText: "BEN", printWay: "together" as const, breakChoice: 4, secondOn: false };
    expect(readMountainValues(JSON.parse(JSON.stringify(m)))).toEqual(m);
  });

  it("keep the room round the puzzle only when it's one the window offers; an old base fit gap is left out", () => {
    expect(readIslandValues({ baseRoom: 0.24 }).baseRoom).toBe(0.24);
    expect(readIslandValues({ baseRoom: 0 }).baseRoom).toBe(0);
    expect(readIslandValues({ baseRoom: 1.5 }).baseRoom).toBeUndefined();
    expect(readIslandValues({ baseRoom: "0.2" }).baseRoom).toBeUndefined();
    expect(readIslandValues({}).baseRoom).toBeUndefined();
    expect("baseFit" in readIslandValues({ baseFit: 0.02 })).toBe(false);
  });

  it("keep the base's typed name and details line, when sensible", () => {
    const v = readIslandValues({ baseName: "Loch Ness", baseDetails: "57.3° N · 4.5° W · Loch Ness · 56 km²" });
    expect(v.baseName).toBe("Loch Ness");
    expect(v.baseDetails).toBe("57.3° N · 4.5° W · Loch Ness · 56 km²");
    expect(readIslandValues(JSON.parse(JSON.stringify(v)))).toEqual(v);
    expect("baseName" in readIslandValues({ baseName: 3 })).toBe(false);
    expect("baseDetails" in readIslandValues({ baseDetails: "x".repeat(400) })).toBe(false);
    expect("baseName" in readIslandValues({})).toBe(false);
  });

  it("fall back to the window's usual ones when bad, missing or unknown", () => {
    expect(readIslandValues(null)).toEqual(ISLAND_PRESET_USUAL);
    expect(readIslandValues({ wibble: 3 })).toEqual(ISLAND_PRESET_USUAL);
    const bad = readIslandValues({ source: "moon", islandId: "atlantis", km: [0, "x"], piece: 2, fit: -1, seed: 1.5, land: "sea", seaMm: 999, cutBy: 4, level: 5, detail: "lots", marks: { water: "x", paths: "all" }, dropped: [1, "a", "a", ""], material: 7, colour: { bands: [] } });
    expect(bad.source).toBe("island");
    expect(bad.islandId).toBe(ISLAND_PRESET_USUAL.islandId);
    expect(bad.km).toEqual(ISLAND_PRESET_USUAL.km);
    expect(bad.piece).toBe(ISLAND_PRESET_USUAL.piece);
    expect(bad.fit).toBe(ISLAND_PRESET_USUAL.fit);
    expect(bad.seed).toBe(1);
    expect(bad.land).toBe("islands");
    expect(bad.seaMm).toBe(ISLAND_PRESET_USUAL.seaMm);
    expect(bad.level).toBe(6);
    expect(bad.detail).toBe("area");
    expect(bad.marks).toEqual({ water: "standing", paths: "all", roads: "main" });
    expect(bad.dropped).toEqual(["a"]);
    expect(bad.material).toBe("PLA");
    expect(bad.colour).toBeNull();
    const m = readMountainValues({ printWay: "sideways", snowline: "high", breakChoice: 0, secondOn: "yes", borderText: 5 });
    expect(m.printWay).toBe("apart");
    expect(m.snowline).toBeNull();
    expect(m.breakChoice).toBeNull();
    expect(m.secondOn).toBeNull();
    expect(m.borderText).toBeNull();
  });

  it("keep only nearby islands the chosen island has", () => {
    if (!withNearby) return;
    const id = withNearby.only!.nearby![0].id;
    expect(readIslandValues({ islandId: withNearby.id, nearby: [id, "nowhere"] }).nearby).toEqual([id]);
    const other = ISLANDS.find((i) => i.id !== withNearby.id && !i.only?.nearby?.some((n) => n.id === id || n.ticked))!;
    expect(readIslandValues({ islandId: other.id, nearby: [id] }).nearby).toEqual([]);
  });

  it("take in the Calf of Man in an Isle of Man preset from before it was offered, unless it was unticked", () => {
    // Saved before: the Calf was always in.
    expect(readIslandValues({ islandId: "man", nearby: [] }).nearby).toEqual(["calf-of-man"]);
    // Saved since: ticked or unticked as it was.
    expect(readIslandValues({ islandId: "man", nearby: [], nearbyOff: ["calf-of-man"] }).nearby).toEqual([]);
    const on = readIslandValues({ islandId: "man", nearby: ["calf-of-man"], nearbyOff: [] });
    expect(on.nearby).toEqual(["calf-of-man"]);
    expect(readIslandValues(on)).toEqual(on);
    // Other islands as before.
    expect(readIslandValues({ islandId: "arran", nearby: [] }).nearby).toEqual([]);
  });

  it("check colours band by band", () => {
    const c = readColour({ mode: "full", bands: [{ name: "Low", colour: "#11AA22", from: 0 }, { colour: "red" }, { name: "Top", colour: "#ffffff", from: 600, snow: true }], base: null, water: "#0000ff", paths: "nope", layer: 9, spools: { "#11aa22": "10500", bad: "x" }, stacked: true });
    expect(c).toEqual({ mode: "full", bands: [{ name: "Low", colour: "#11aa22", from: 0 }, { name: "Top", colour: "#ffffff", from: 600, snow: true }], base: null, water: "#0000ff", paths: null, roads: null, layer: 0.2, spools: { "#11aa22": "10500" } });
    expect(readColour({ mode: "bands", bands: [{ colour: "#000000", from: 0 }] })).toBeNull();
  });
});

describe("preset lists", () => {
  const a = { name: "Mull for Mum", values: mine };
  const b = { name: "  Arran   small ", values: ISLAND_PRESET_USUAL };

  it("add, replace by name (ignoring capitals and spaces) and delete", () => {
    let list = withPreset(withPreset({ presets: [], startWith: null }, a), b);
    expect(list.presets.map((p) => p.name)).toEqual(["Mull for Mum", "Arran small"]);
    list = startingWith(list, "arran SMALL");
    expect(list.startWith).toBe("Arran small");
    list = withPreset(list, { name: "mull for mum", values: ISLAND_PRESET_USUAL });
    expect(list.presets.length).toBe(2);
    expect(list.presets[0]).toEqual({ name: "mull for mum", values: ISLAND_PRESET_USUAL });
    expect(findPreset(list, "MULL FOR MUM")).toBeTruthy();
    list = withoutPreset(list, "Arran small");
    expect(list.presets.length).toBe(1);
    expect(list.startWith).toBeNull();
    expect(withPreset(list, { name: "   ", values: mine })).toBe(list);
  });

  it("read back with nameless and repeated names left out", () => {
    const list = readPresetList("island", { presets: [a, { name: "", values: mine }, { name: "MULL FOR MUM", values: {} }, { values: mine }, 4], startWith: "nobody" });
    expect(list.presets).toEqual([a]);
    expect(list.startWith).toBeNull();
  });

  it("give files' presets free names", () => {
    const list = withPreset({ presets: [], startWith: null }, a);
    expect(freePresetName(list, "Mull for mum")).toBe("Mull for mum (2)");
    const { list: more, added } = addPresets(list, [a, a, b]);
    expect(added).toBe(3);
    expect(more.presets.map((p) => p.name)).toEqual(["Mull for Mum", "Mull for Mum (2)", "Mull for Mum (3)", "Arran small"]);
  });
});

describe("kept in the browser and in files", () => {
  it("writes and reads back; bad or missing storage gives none", () => {
    const store = memory();
    const list = startingWith(withPreset({ presets: [], startWith: null }, { name: "Jura", values: mine }), "Jura");
    expect(writePresets("island", list, store)).toBe(true);
    expect(store.data.has(PRESET_KEYS.island)).toBe(true);
    expect(readPresets("island", store)).toEqual(list);
    expect(readPresets("mountain", store)).toEqual({ presets: [], startWith: null });
    store.data.set(PRESET_KEYS.island, "{not json");
    expect(readPresets("island", store)).toEqual({ presets: [], startWith: null });
    expect(readPresets("island", null)).toEqual({ presets: [], startWith: null });
    expect(writePresets("island", list, null)).toBe(false);
    const broken: PresetStorage = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(readPresets("island", broken)).toEqual({ presets: [], startWith: null });
    expect(writePresets("island", list, broken)).toBe(false);
  });

  it("files go back in, and the wrong ones are refused in plain words", () => {
    const text = presetsFile("island", [{ name: "Jura", values: mine }]);
    expect(readPresetsFile("island", text)).toEqual([{ name: "Jura", values: mine }]);
    expect(readPresetsFile("mountain", text)).toMatch(/Island puzzle/);
    expect(readPresetsFile("island", "hello")).toMatch(/couldn't be read/);
    expect(readPresetsFile("island", JSON.stringify({ format: "other" }))).toMatch(/isn't a JuraCAD/);
    expect(readPresetsFile("island", JSON.stringify({ format: "juracad-puzzle-presets", version: 99, window: "island", presets: [] }))).toMatch(/newer/);
    expect(readPresetsFile("island", JSON.stringify({ format: "juracad-puzzle-presets", version: 1, window: "island", presets: [] }))).toMatch(/no presets/);
  });
});

describe("review fixes", () => {
  it("says which island a preset had when the list no longer has it, until saved again", () => {
    const v = readIslandValues({ source: "island", islandId: "atlantis" });
    expect(v.islandId).toBe(ISLAND_PRESET_USUAL.islandId);
    expect(v.gone).toBe("atlantis");
    // Through the browser's copy (the usual island id, plus the note) it stays said.
    expect(readIslandValues(JSON.parse(JSON.stringify(v))).gone).toBe("atlantis");
    expect("gone" in readIslandValues({ islandId: ISLAND_PRESET_USUAL.islandId })).toBe(false);
  });

  it("keeps the Mountain and Photo windows' numbers within their own boxes and drop-downs", () => {
    const m = readMountainValues({ km: [100, 3], cube: 5, exaggeration: 20, fit: 0.9, base: 99, scale: 0.1, layerHeight: 0.17, smooth: 3, relief: 0, snowline: 5000 });
    expect(m.km).toEqual([MOUNTAIN_PRESET_USUAL.km[0], 3]);
    expect(m.cube).toBe(MOUNTAIN_PRESET_USUAL.cube);
    expect(m.exaggeration).toBe(MOUNTAIN_PRESET_USUAL.exaggeration);
    expect(m.fit).toBe(MOUNTAIN_PRESET_USUAL.fit);
    expect(m.base).toBe(MOUNTAIN_PRESET_USUAL.base);
    expect(m.scale).toBe(MOUNTAIN_PRESET_USUAL.scale);
    expect(m.layerHeight).toBe(0.2);
    expect(m.smooth).toBe(1);
    expect(m.relief).toBe(MOUNTAIN_PRESET_USUAL.relief);
    expect(m.snowline).toBeNull();
    const ok = readMountainValues({ layerHeight: 0.16, smooth: 4, relief: 150 });
    expect([ok.layerHeight, ok.smooth, ok.relief]).toEqual([0.16, 4, 150]);
  });

  it("plain colours with a lone band keep no bands", () => {
    expect(readColour({ mode: "plain", bands: [{ colour: "#000000", from: 0 }] })?.bands).toEqual([]);
  });

  it("a file for an odd window name is refused in plain words", () => {
    for (const w of ["constructor", "toString", "__proto__"]) {
      const msg = readPresetsFile("island", JSON.stringify({ format: "juracad-puzzle-presets", version: 1, window: w, presets: [] }));
      expect(msg).toBe("Those presets are for another window, not the Island puzzle.");
    }
  });
});
