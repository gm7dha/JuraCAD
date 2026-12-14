import { describe, expect, it } from "vitest";

import { copiesOfPart, replaceEveryCopy } from "../src/assembly/assembly";
import type { Assembly, Instance } from "../src/model/types";

const at = (x: number) => ({ position: [x, 0, 0] as [number, number, number], rotation: [0, 0, 0, 1] as [number, number, number, number] });
const inst = (id: string, partId: string, name: string, more: Partial<Instance> = {}): Instance => ({ id, partId, name, placement: at(0), fixed: false, ...more });
const face = (partId: string) => ({ partId, ref: { kind: "face" as const, surface: "PLANE", center: [0, 0, 10] as [number, number, number], normal: [0, 0, 1] as [number, number, number] } });

describe("Replace every copy", () => {
  const asm: Assembly = {
    id: "A",
    name: "Assembly 1",
    instances: [
      inst("plate", "p-plate", "Plate <1>", { fixed: true }),
      inst("b1", "p-bolt", "Bolt <1>"),
      inst("b2", "p-bolt", "Bolt <2>"),
      inst("b3", "p-bolt", "My special bolt"),
      // A pattern copy of Bolt <1>: it follows its original, so it isn't counted on its own.
      inst("b1c", "p-bolt", "Bolt <4>", { copyOf: { pattern: "pat", seed: "b1", index: 1 } } as Partial<Instance>),
    ],
    mates: [
      { id: "m1", name: "Fasten 1", type: "fastened", a: { instanceId: "plate", pick: face("p-plate") }, b: { instanceId: "b2", pick: face("p-bolt") }, flip: false, values: {} },
    ],
  };

  it("counts the copies it would change", () => {
    expect(copiesOfPart(asm, "p-bolt")).toBe(3);
    expect(copiesOfPart(asm, "p-plate")).toBe(1);
  });

  it("shows the new part in every copy, with their pattern copies, keeping names typed and mates", () => {
    const next = replaceEveryCopy(asm, "p-bolt", { id: "p-screw", name: "Screw" }, "Bolt");
    const byId = Object.fromEntries(next.instances.map((i) => [i.id, i]));
    for (const id of ["b1", "b2", "b3", "b1c"]) expect(byId[id].partId).toBe("p-screw");
    expect(byId.plate.partId).toBe("p-plate");
    // Names still carrying the old part's name follow the new one; a name typed by hand stays.
    expect(byId.b1.name).toMatch(/^Screw <\d+>$/);
    expect(byId.b2.name).toMatch(/^Screw <\d+>$/);
    expect(byId.b3.name).toBe("My special bolt");
    expect(new Set(next.instances.map((i) => i.name)).size).toBe(next.instances.length);
    // The mate on Bolt <2> now looks for its face on the screw.
    expect(next.mates![0].b.pick.partId).toBe("p-screw");
    expect(next.mates![0].a.pick.partId).toBe("p-plate");
  });

  it("changes nothing when the part is the same", () => {
    expect(replaceEveryCopy(asm, "p-bolt", { id: "p-bolt", name: "Bolt" })).toBe(asm);
  });
});
