import { describe, expect, it } from "vitest";
import { explodeLinks, explodeOffsets, type ExplodeItem, type ExplodeLink } from "../src/assembly/explode";
import type { Placement, Vec3 } from "../src/assembly/math";
import type { Assembly, Mate, MateConnector } from "../src/model/types";
import type { Frame } from "../src/assembly/connectors";

const box = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => ({ min: [x0, y0, z0] as Vec3, max: [x1, y1, z1] as Vec3 });
const at = (x: number, y: number, z: number): Placement => ({ position: [x, y, z], rotation: [0, 0, 0, 1] });
const Z: Vec3 = [0, 0, 1];

/** World-placed boxes of `item` after `off`, along z. */
const zSpan = (i: ExplodeItem, off: Record<string, Vec3>) => {
  const dz = (off[i.id] ?? [0, 0, 0])[2] + i.placement.position[2];
  return [i.box!.min[2] + dz, i.box!.max[2] + dz];
};

describe("exploded views along the mates", () => {
  // A plate (fixed), a bolt down through it (head on top), a washer and a nut under the plate.
  const plate: ExplodeItem = { id: "plate", placement: at(0, 0, 0), box: box(-20, -20, 0, 20, 20, 5), fixed: true };
  const bolt: ExplodeItem = { id: "bolt", placement: at(0, 0, 0), box: box(-4, -4, -12, 4, 4, 8) };
  const washer: ExplodeItem = { id: "washer", placement: at(0, 0, 0), box: box(-4, -4, -1, 4, 4, 0) };
  const nut: ExplodeItem = { id: "nut", placement: at(0, 0, 0), box: box(-3.5, -3.5, -6, 3.5, 3.5, -1) };
  const items = [plate, bolt, washer, nut];
  const links: ExplodeLink[] = [
    // The bolt's head sits on the plate's top face: the bolt comes away upwards.
    { a: "bolt", b: "plate", axis: Z, out: { bolt: [0, 0, 1], plate: [0, 0, -1] } },
    // Washer and nut on the bolt's axis (round edges: no flat face to say which way).
    { a: "washer", b: "bolt", axis: Z },
    { a: "nut", b: "bolt", axis: Z },
  ];

  it("slides the bolt out one way, and the washer and nut off the other way in order, spaced by their sizes", () => {
    const off = explodeOffsets(items, 1, links);
    expect(off.plate).toBeUndefined();
    // Only along the bolt's axis.
    for (const id of ["bolt", "washer", "nut"]) {
      expect(off[id][0]).toBeCloseTo(0, 9);
      expect(off[id][1]).toBeCloseTo(0, 9);
    }
    const [bLo] = zSpan(bolt, off);
    const [wLo, wHi] = zSpan(washer, off);
    const [nLo, nHi] = zSpan(nut, off);
    // The bolt is right out of the plate, above it.
    expect(bLo).toBeGreaterThan(5);
    // The washer is below the plate, the nut below the washer: in the order they go on, none touching.
    expect(off.washer[2]).toBeLessThan(0);
    expect(wHi).toBeLessThan(0);
    expect(nHi).toBeLessThan(wLo);
    // Gaps grow with the part's length along the axis (the nut is longer than the washer).
    expect(wLo - nHi).toBeGreaterThan(0 - wHi);
    // Spread 2 = twice as far.
    const off2 = explodeOffsets(items, 2, links);
    for (const id of ["bolt", "washer", "nut"]) expect(off2[id][2]).toBeCloseTo(off[id][2] * 2, 9);
    expect(nLo).toBeLessThan(nHi);
  });

  it("keeps the nut on the bolt's line when the whole bolt set is moved round (no fixed part)", () => {
    const loose = items.map((i) => ({ ...i, fixed: false }));
    const off = explodeOffsets(loose, 1, links);
    // The plate (biggest) stays as the middle of its group; everything still only moves along z.
    for (const id of ["bolt", "washer", "nut"]) expect(Math.hypot(off[id][0], off[id][1])).toBeLessThan(1e-9);
  });

  it("lifts a lid fastened face to face straight off the box, with a knob on the lid carried along", () => {
    const boxPart: ExplodeItem = { id: "box", placement: at(0, 0, 0), box: box(0, 0, 0, 60, 40, 30), fixed: true };
    const lid: ExplodeItem = { id: "lid", placement: at(0, 0, 30), box: box(-1, -1, -3, 61, 41, 2) };
    const knob: ExplodeItem = { id: "knob", placement: at(30, 20, 32), box: box(-5, -5, 0, 5, 5, 8) };
    const l: ExplodeLink[] = [
      { a: "lid", b: "box", axis: [0, 0, -1], out: { lid: [0, 0, 1], box: [0, 0, -1] } },
      { a: "knob", b: "lid", axis: [0, 0, -1], out: { knob: [0, 0, 1], lid: [0, 0, -1] } },
    ];
    const off = explodeOffsets([boxPart, lid, knob], 1, l);
    expect(off.box).toBeUndefined();
    expect(off.lid[0]).toBe(0);
    expect(off.lid[1]).toBe(0);
    const [lidLo, lidHi] = zSpan(lid, off);
    const [knobLo] = zSpan(knob, off);
    // The lid's lip (3 mm into the box) clears the box's top.
    expect(lidLo).toBeGreaterThan(30);
    expect(knobLo).toBeGreaterThan(lidHi);
  });

  it("moves parts with no mates out from the middle as before, and pattern copies as their originals", () => {
    const plate2: ExplodeItem = { id: "plate", placement: at(0, 0, 0), box: box(-50, -50, 0, 50, 50, 5), fixed: true };
    const loose: ExplodeItem = { id: "loose", placement: at(20, 0, 5), box: box(-2, -2, 0, 2, 2, 20) };
    const b1: ExplodeItem = { id: "b1", placement: at(-20, 0, 0), box: box(-4, -4, -12, 4, 4, 8) };
    const b2: ExplodeItem = { id: "b2", placement: at(-30, 0, 0), box: box(-4, -4, -12, 4, 4, 8) };
    const off = explodeOffsets([plate2, loose, b1, b2], 2, [{ a: "b1", b: "plate", axis: Z, out: { b1: Z } }], { b2: "b1" });
    expect(off.loose).toEqual([40, 0, 25]);
    expect(off.b2).toEqual(off.b1);
    expect(off.b1[2]).toBeGreaterThan(0);
  });

  it("works its links out from the mates' connector frames, placed as the parts are", () => {
    const conn = (instanceId: string, surface: string): MateConnector => ({ instanceId, pick: { partId: "p", ref: { kind: "face", surface, center: [0, 0, 0], normal: [0, 0, 1] } as never } });
    const mate = (id: string, a: MateConnector, b: MateConnector, suppressed = false): Mate => ({ id, name: id, type: "fastened", a, b, flip: false, values: {}, ...(suppressed ? { suppressed } : {}) });
    const asm: Assembly = {
      id: "a",
      name: "A",
      instances: [],
      mates: [mate("m1", conn("lid", "PLANE"), conn("box", "PLANE")), mate("m2", conn("pin", "CYLINDRE"), conn("box", "CYLINDRE")), mate("m3", conn("x", "PLANE"), conn("box", "PLANE"), true), mate("m4", conn("lid", "PLANE"), { instanceId: "@origin", pick: conn("o", "PLANE").pick })],
      groups: [{ id: "g", name: "G", members: ["box", "foot"], offsets: {} }],
    };
    // The lid's face points down (onto the box), the box's up; the lid is turned upside down.
    const flipX: Placement = { position: [0, 0, 30], rotation: [1, 0, 0, 0] };
    const frames: Record<string, Frame> = { lid: { origin: [0, 0, 0], z: [0, 0, 1], x: [1, 0, 0] }, box: { origin: [0, 0, 30], z: [0, 0, 1], x: [1, 0, 0] }, pin: { origin: [0, 0, 0], z: [1, 0, 0], x: [0, 1, 0] } };
    const links = explodeLinks(asm, { lid: flipX, box: at(0, 0, 0), pin: at(0, 0, 0), x: at(0, 0, 0) }, (c) => frames[c.instanceId] ?? null);
    expect(links.length).toBe(3);
    const [l1, l2, g] = links;
    expect(l1.a).toBe("lid");
    expect(l1.out!.lid[2]).toBeCloseTo(1, 9); // the lid comes away upwards
    expect(l1.out!.box[2]).toBeCloseTo(-1, 9);
    expect(l2.axis).toEqual([1, 0, 0]);
    expect(l2.out).toBeUndefined();
    expect(g).toEqual({ a: "box", b: "foot" });
  });
});
