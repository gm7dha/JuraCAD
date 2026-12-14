import { describe, expect, it } from "vitest";
import { depthBandsText, readDepthBands, type DepthBandsInfo } from "../src/link/juraLink";
import { filamentFor, lochModel, lochModelFiles, meshVolume, prism, regionPolygons, ringArea, LOCH_MODEL_DEFAULTS } from "../src/terrain/lochModel";
import type { P2 } from "../src/terrain/triangulate";

const square = (cx: number, cy: number, half: number, ccw = true): P2[] => {
  const r: P2[] = [
    [cx - half, cy - half],
    [cx + half, cy - half],
    [cx + half, cy + half],
    [cx - half, cy + half],
  ];
  return ccw ? r : r.reverse();
};
const circle = (cx: number, cy: number, r: number, n = 48, ccw = true): P2[] => {
  const pts = Array.from({ length: n }, (_, i): P2 => [cx + r * Math.cos((2 * Math.PI * i) / n), cy + r * Math.sin((2 * Math.PI * i) / n)]);
  return ccw ? pts : pts.reverse();
};

// A loch 100 × 60 mm with an island, three bands: 0 ft (the whole loch, the island a hole), 25 ft and 50 ft.
const loch: DepthBandsInfo = {
  name: "Loch Test",
  units: "ft",
  width: 100,
  height: 60,
  bands: [
    { depth: 0, rings: [square(50, 30, 30), square(30, 30, 4, false)] },
    { depth: 25, rings: [square(55, 30, 20)] },
    { depth: 50, rings: [circle(60, 30, 8)] },
  ],
};

/** Every edge used once each way: a closed, consistently turned mesh. */
function closed(triangles: number[]): boolean {
  const edges = new Map<string, number>();
  for (let t = 0; t < triangles.length; t += 3)
    for (let k = 0; k < 3; k++) {
      const a = triangles[t + k];
      const b = triangles[t + ((k + 1) % 3)];
      edges.set(`${a},${b}`, (edges.get(`${a},${b}`) ?? 0) + 1);
    }
  for (const [e, n] of edges) {
    const [a, b] = e.split(",");
    if (n !== 1 || edges.get(`${b},${a}`) !== 1) return false;
  }
  return true;
}

describe("a loch's depth as a stepped print", () => {
  it("makes the land, a slab per shallower terrace and a base, each closed", () => {
    const m = lochModel(loch, LOCH_MODEL_DEFAULTS);
    expect(m.parts.map((p) => p.label)).toEqual(["Land", "0–25 ft", "25–50 ft", "50 ft and deeper"]);
    for (const p of m.parts) expect(closed(p.triangles)).toBe(true);
    // 60 × 60 loch + 8 mm round it; 2.4 floor + 3 steps of 1.2.
    expect(m.size).toEqual([76, 76, 6]);
    expect(m.tops).toEqual([4.8, 3.6, 2.4]);
    expect(m.warnings).toEqual([]);
  });

  it("puts each depth at the right height: the volumes add up to the stepped shape", () => {
    const m = lochModel(loch, LOCH_MODEL_DEFAULTS);
    const total = m.parts.reduce((s, p) => s + meshVolume(p.vertices, p.triangles), 0);
    const block = 76 * 76;
    const water = 60 * 60 - 8 * 8; // the loch less its island
    const deep25 = 40 * 40;
    const deep50 = Math.abs(ringArea(loch.bands[2].rings[0] as P2[]));
    // The block to the top, less each band's water one step deeper.
    const expected = block * 6 - water * 1.2 - deep25 * 1.2 - deep50 * 1.2;
    expect(Math.abs(total - expected)).toBeLessThan(1e-6 * expected);
    for (const p of m.parts) expect(meshVolume(p.vertices, p.triangles)).toBeGreaterThan(0);
  });

  it("steps in proportion to the depths when asked", () => {
    const m = lochModel(loch, { ...LOCH_MODEL_DEFAULTS, steps: "depth", relief: 10, deepest: 100 });
    // Terraces at 25, 50 and 100 ft of 100 ft: 2.5, 5 and 10 mm down from the top (2.4 + 10).
    expect(m.tops).toEqual([9.9, 7.4, 2.4]);
    expect(m.size[2]).toBeCloseTo(12.4, 6);
    const tight = lochModel(loch, { ...LOCH_MODEL_DEFAULTS, steps: "depth", relief: 0.5, deepest: 100 });
    expect(tight.warnings[0]).toMatch(/under 0.2 mm/);
  });

  it("sorts rings into outlines and holes by how deep they're nested", () => {
    const frame = square(0, 0, 50);
    const polys = regionPolygons(frame, [square(0, 0, 30, false), square(0, 0, 10, false), square(0, 0, 4, false)]);
    // The frame with a hole; inside that, a patch (10) with a hole (4).
    expect(polys).toHaveLength(2);
    expect(polys.map((p) => p.holes.length).sort()).toEqual([1, 1]);
    for (const p of polys) {
      expect(ringArea(p.outer)).toBeGreaterThan(0);
      for (const h of p.holes) expect(ringArea(h)).toBeLessThan(0);
    }
    const solid = prism(polys, 0, 2);
    expect(closed(solid.triangles)).toBe(true);
    expect(meshVolume(solid.vertices, solid.triangles)).toBeCloseTo(2 * (100 * 100 - 60 * 60 + 20 * 20 - 8 * 8), 6);
  });

  it("writes a 3MF with a filament for each part", () => {
    const m = lochModel(loch, LOCH_MODEL_DEFAULTS);
    const { model, config } = lochModelFiles(m, "Loch Test");
    expect((model.match(/<object /g) ?? []).length).toBe(5);
    expect(config).toMatch(/<metadata key="extruder" value="1"\/>\n {4}<\/part>/);
    expect((config.match(/subtype="normal_part"/g) ?? []).length).toBe(4);
    expect([0, 1, 2, 3, 4].map((s) => filamentFor(s))).toEqual([1, 2, 3, 4, 2]);
    expect(filamentFor(1, 8)).toBe(2);
  });

  it("reads what JuraCUT sends", () => {
    const back = readDepthBands(depthBandsText(loch))!;
    expect(lochModel(back, LOCH_MODEL_DEFAULTS).size).toEqual([76, 76, 6]);
  });

  it("says so when the model won't fit the bed", () => {
    const big: DepthBandsInfo = { ...loch, bands: [{ depth: 0, rings: [square(150, 30, 150)] }] };
    expect(lochModel(big, LOCH_MODEL_DEFAULTS).warnings[0]).toMatch(/bigger than a 256 mm bed/);
  });
});
