import { describe, expect, it } from "vitest";
import { cardDetails, highestNamedPeak, NAMED_PEAKS, peakFromLabel, puzzleCardDetails } from "../src/terrain/baseDetails";
import { ISLANDS, placeArea } from "../src/terrain/islands";
import { latLonToGrid } from "../src/terrain/osGrid";

/** The box an island's puzzle covers (the list's own area). */
const areaOf = (id: string) => placeArea(ISLANDS.find((i) => i.id === id)!, new Set());

describe("the base's details line, worded as the island cards are", () => {
  it("is the card's line: a tenth of a degree, the summit by name and height in capitals", () => {
    expect(cardDetails(55.91, -5.94, { name: "Beinn an Òir", height: 785 }, 760)).toBe("55.9° N  ·  5.9° W   ·   BEINN AN ÒIR 785 m");
    expect(cardDetails(-33.86, 151.21, null, 1234.4)).toBe("33.9° S  ·  151.2° E   ·   HIGHEST POINT 1,234 m");
  });

  it("names each list island's highest summit as its card does", () => {
    const want: Record<string, string> = {
      arran: "GOAT FELL 874 m",
      jura: "BEINN AN ÒIR 785 m",
      man: "SNAEFELL 621 m",
      mull: "BEN MORE 966 m",
      skye: "SGÙRR ALASDAIR 992 m",
      islay: "BEINN BHEIGEIR 491 m",
      "ailsa-craig": "THE CAIRN 338 m",
      wight: "ST BONIFACE DOWN 241 m",
      anglesey: "MYNYDD BODAFON 178 m",
      "lewis-harris": "CLISHAM 799 m",
      orkney: "WARD HILL, HOY 481 m",
      shetland: "RONAS HILL 450 m",
      scotland: "BEN NEVIS 1,345 m",
    };
    for (const [id, words] of Object.entries(want)) {
      const a = areaOf(id);
      const peak = Number(words.replace(/,/g, "").match(/(\d+) m$/)![1]);
      // The tiles read summits a little low.
      const text = puzzleCardDetails(a.sw, a.width, a.height, peak - 12);
      expect(text, id).toMatch(new RegExp(`^\\d+\\.\\d° N  ·  \\d+\\.\\d° W   ·   ${words}$`));
    }
  });

  it("says HIGHEST POINT when nothing named is there, or the named one can't be the highest ground", () => {
    const nevis = latLonToGrid({ lat: 56.7969, lon: -5.0036 });
    const sw = { e: nevis.e - 5000, n: nevis.n - 5000 };
    expect(highestNamedPeak(sw, 10000, 10000, 1340)!.name).toBe("Ben Nevis");
    // Ben Nevis left out (a puzzle of lower ground round it): not named.
    expect(highestNamedPeak(sw, 10000, 10000, 600)).toBeNull();
    // Nowhere near anything named.
    expect(puzzleCardDetails({ e: 100000, n: 100000 }, 5000, 5000, 87.6)).toMatch(/   ·   HIGHEST POINT 88 m$/);
  });

  it("takes named summits from the map too, the highest within the puzzle", () => {
    const sw = { e: 100000, n: 100000 };
    const map = [peakFromLabel("Cnoc Mòr 412 m", { e: 101000, n: 101000 })!, peakFromLabel("Beag 380 m", { e: 102000, n: 101000 })!, peakFromLabel("Far Away 415 m", { e: 900000, n: 101000 })!];
    expect(peakFromLabel("No height", sw)).toBeNull();
    expect(puzzleCardDetails(sw, 5000, 5000, 405, map)).toMatch(/   ·   CNOC MÒR 412 m$/);
  });

  it("knows every card's summit once", () => {
    const names = NAMED_PEAKS.map((p) => p.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names).toContain("Sgùrr Alasdair");
    expect(names).not.toContain("Sgùrr Alasdair (Skye)");
  });
});
