import { describe, expect, it } from "vitest";
import { copyRef } from "../src/kernel/meshCache";

describe("copies of face and edge descriptions kept with meshes", () => {
  it("are deep copies equal to what structuredClone gives", () => {
    const refs: unknown[] = [
      { kind: "face", surface: "PLANE", center: [1, 2, 3], normal: [0, 0, 1], rel: [0.5, 0.25, 1] },
      { kind: "edge", curve: "LINE", a: [0, 0, 0], b: [1, -0, 0], mid: [0.5, 0, 0], rel: undefined, extra: { nested: [[1], [2, 3]], n: null, s: "x" } },
      [NaN, -0, Infinity],
    ];
    for (const r of refs) {
      const c = copyRef(r);
      expect(c).toStrictEqual(structuredClone(r));
      expect(Object.is((c as number[])[1], (r as number[])[1])).toBe(true);
      if (r && typeof r === "object") expect(c).not.toBe(r);
    }
    const original = refs[0] as { center: number[] };
    const copy = copyRef(original);
    copy.center[0] = 99;
    expect(original.center[0]).toBe(1);
    expect(Object.keys(copyRef(refs[1] as object))).toEqual(Object.keys(refs[1] as object));
  });
});
