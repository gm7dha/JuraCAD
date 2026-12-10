import { describe, expect, it } from "vitest";
import { areaWords, baseWordsChoices, CARD_LINES, joinNames, lochArea, mainLoch, namesFromMap, NO_NAMES, type BaseArea } from "../src/terrain/baseWords";
import { gridToLatLon, parseGridRef, type GridPoint } from "../src/terrain/osGrid";
import { readOsm, type OsmData } from "../src/terrain/osm";
import { puzzleBaseText, readPuzzleBase } from "../src/link/juraLink";

/** An area of w × h km round a grid reference. */
function around(ref: string, w: number, h: number, high: number): BaseArea {
  const c = parseGridRef(ref)!;
  return { sw: { e: c.e - (w * 1000) / 2, n: c.n - (h * 1000) / 2 }, width: w * 1000, height: h * 1000, high };
}

/** A map with nothing on it. */
const empty = (): OsmData => ({ bounds: null, lines: [], shapes: [], names: [], boundaries: [], regionNames: [], nodes: 0 });

/** A rectangle on the grid (m), as lat/lon corners. */
const rect = (x0: number, y0: number, x1: number, y1: number) =>
  [
    [x0, y0],
    [x1, y0],
    [x1, y1],
    [x0, y1],
    [x0, y0],
  ].map(([e, n]) => gridToLatLon({ e, n }));

const peakAt = (name: string, ele: number, at: GridPoint): OsmData["names"][number] => ({ kind: "peak", text: `${name} ${ele} m`, at: gridToLatLon(at) });

describe("the words on a base for an area that isn't a list isle", () => {
  it("names a hilly area after its highest named summit, worded as the cards are", () => {
    const area = around("NN 166 712", 12, 12, 1330);
    const map = empty();
    map.names.push(peakAt("Carn Mor Dearg", 1220, parseGridRef("NN 177 722")!), peakAt("Ben Nevis", 1345, parseGridRef("NN 166 712")!));
    map.names.push({ kind: "place", text: "Achintee", at: gridToLatLon(parseGridRef("NN 125 730")!), place: "hamlet" });
    const c = baseWordsChoices(area, namesFromMap(map));
    expect(c[0]).toMatchObject({ kind: "peak", name: "Ben Nevis" });
    expect(c[0].details).toMatch(/^56\.8° N · 5\.0° W · Ben Nevis 1,345 m$/);
    expect(c.map((x) => x.kind)).toEqual(["peak", "place", "ref"]);
    expect(c[2]).toMatchObject({ name: "NN 166 712" });
    expect(c[2].details).toMatch(/· NN 166 712$/);
  });

  it("names an area that's about a loch after the loch, with its area, or its depth when the map gives one", () => {
    // A long loch across the middle of the area: 30 km × 1.5 km = 45 km².
    const c = parseGridRef("NH 530 230")!;
    const area: BaseArea = { sw: { e: c.e - 20000, n: c.n - 20000 }, width: 40000, height: 40000, high: 700 };
    const map = empty();
    map.shapes.push({ kind: "water", name: "Loch Ness", rings: [rect(c.e - 15000, c.n - 750, c.e + 15000, c.n + 750)] });
    map.names.push(peakAt("Meall Fuar-mhonaidh", 699, { e: c.e - 5000, n: c.n - 4000 }));
    const names = namesFromMap(map);
    expect(lochArea(names.lochs[0]) / 1e6).toBeCloseTo(45, 0);
    expect(mainLoch(area, names.lochs)?.name).toBe("Loch Ness");
    const first = baseWordsChoices(area, names)[0];
    expect(first).toMatchObject({ kind: "loch", name: "Loch Ness" });
    expect(first.details).toMatch(/^57\.\d° N · 4\.\d° W · Loch Ness · 45 km²$/);
    // A summit is offered too.
    expect(baseWordsChoices(area, names).map((x) => x.kind)).toEqual(["loch", "peak", "ref"]);

    map.shapes[0].depth = 230;
    expect(baseWordsChoices(area, namesFromMap(map))[0].details).toMatch(/· Loch Ness · 230 m deep$/);
  });

  it("reads a loch's depth from the map file", () => {
    const xml = `<osm><node id="1" lat="57.2" lon="-4.6"/><node id="2" lat="57.2" lon="-4.5"/><node id="3" lat="57.25" lon="-4.5"/>
      <way id="9"><nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="1"/><tag k="natural" v="water"/><tag k="name" v="Loch Ness"/><tag k="depth" v="230 m"/></way>
      <node id="5" lat="57.3" lon="-4.4"><tag k="place" v="village"/><tag k="name" v="Drumnadrochit"/></node></osm>`;
    const d = readOsm(xml);
    expect(d.shapes[0].depth).toBe(230);
    expect(d.names[0]).toMatchObject({ kind: "place", place: "village" });
    expect(namesFromMap(d).lochs[0].depth).toBe(230);
  });

  it("doesn't name an area after a small loch off to one side", () => {
    const area = around("NN 166 712", 20, 20, 900);
    const c = parseGridRef("NN 166 712")!;
    const map = empty();
    map.shapes.push({ kind: "water", name: "Lochan Meall an t-Suidhe", rings: [rect(c.e + 6000, c.n + 6000, c.e + 7000, c.n + 7000)] });
    expect(mainLoch(area, namesFromMap(map).lochs)).toBeNull();
  });

  it("falls back on the nearest named place, then the grid reference, with the highest ground", () => {
    const area = around("NN 166 712", 12, 12, 432);
    const map = empty();
    map.names.push(
      { kind: "place", text: "Far Farm", at: gridToLatLon(parseGridRef("NN 168 714")!), place: "farm" },
      { kind: "place", text: "Torlundy", at: gridToLatLon(parseGridRef("NN 150 700")!), place: "village" },
    );
    const c = baseWordsChoices(area, namesFromMap(map));
    expect(c[0]).toMatchObject({ kind: "place", name: "Torlundy" });
    expect(c[0].details).toMatch(/· Highest point 432 m$/);

    const bare = baseWordsChoices(area, NO_NAMES);
    expect(bare[0]).toMatchObject({ kind: "ref", name: "NN 166 712" });
    expect(bare[0].details).toMatch(/^56\.8° N · 5\.0° W · Highest point 432 m$/);
    expect(bare).toHaveLength(1);
  });

  it("knows the app's own summits without any map", () => {
    const area = around("NN 166 712", 10, 10, 1330);
    expect(baseWordsChoices(area, NO_NAMES)[0]).toMatchObject({ kind: "peak", name: "Ben Nevis" });
    expect(joinNames(NO_NAMES, NO_NAMES)).toBe(NO_NAMES);
  });

  it("words areas sensibly", () => {
    expect(areaWords(56.4e6)).toBe("56 km²");
    expect(areaWords(1234.4e6)).toBe("1,234 km²");
    expect(areaWords(2.34e6)).toBe("2.3 km²");
    expect(areaWords(0.456e6)).toBe("0.46 km²");
    expect(areaWords(8.2e4)).toBe("8 ha");
    expect(areaWords(4000)).toBe("0.4 ha");
  });

  it("has the island cards' lines as JuraCUT does", () => {
    expect(CARD_LINES.arran).toBe("55.6° N · 5.3° W · Goat Fell 874 m");
    expect(Object.keys(CARD_LINES)).toHaveLength(14);
  });
});

describe("the base parcel", () => {
  it("carries which words were typed, and older parcels read as before", () => {
    const b = { width: 100, height: 120, name: "Loch Ness", details: "57.3° N · 4.5° W · Loch Ness · 56 km²", edited: ["name", "details"] as ("name" | "details")[] };
    expect(readPuzzleBase(puzzleBaseText(b))).toEqual(b);
    const old = readPuzzleBase(puzzleBaseText({ width: 100, height: 120, name: "Isle of Arran", details: "x", islandId: "arran" }))!;
    expect(old.edited).toBeUndefined();
    expect(readPuzzleBase(JSON.stringify({ format: "jura-puzzle-base", version: 1, width: 100, height: 120, name: "A", edited: ["nonsense", 3] }))!.edited).toBeUndefined();
  });
});
