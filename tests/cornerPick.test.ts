import { describe, expect, it } from "vitest";
import { CORNER_ON_PART_PIXELS, CORNER_PICK_PIXELS, cornerWins } from "../src/viewport/cornerPick";

describe("when a corner wins a click", () => {
  it("over a face or edge only when the pointer is right on its dot", () => {
    expect(cornerWins(0, true)).toBe(true);
    expect(cornerWins(2.5, true)).toBe(true);
    // A 2 mm rim a few pixels wide at normal zoom: clicking it 4 px from a corner picks the face, not the corner.
    expect(cornerWins(4, true)).toBe(false);
    expect(cornerWins(CORNER_ON_PART_PIXELS + 0.01, true)).toBe(false);
  });
  it("with nothing under the pointer, a little less far than an edge reaches", () => {
    expect(cornerWins(4, false)).toBe(true);
    expect(cornerWins(CORNER_PICK_PIXELS + 0.01, false)).toBe(false);
    expect(CORNER_PICK_PIXELS).toBeLessThan(6);
    expect(CORNER_ON_PART_PIXELS).toBeLessThan(CORNER_PICK_PIXELS);
  });
  it("further for fingers", () => {
    expect(cornerWins(5, true, 2.2)).toBe(true);
    expect(cornerWins(8, true, 2.2)).toBe(false);
  });
});
