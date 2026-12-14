import { describe, expect, it } from "vitest";
import { rebuildStatusText } from "../src/app/rebuildStatus";

describe("rebuild status words", () => {
  it("keeps the last words while a quick rebuild runs, Rebuilding… once it's slow", () => {
    expect(rebuildStatusText(true, false, 120, 1)).toBe("Rebuilt in 120 ms");
    expect(rebuildStatusText(true, true, 120, 1)).toBe("Rebuilding…");
  });
  it("gives the time, or Up to date when nothing was rebuilt", () => {
    expect(rebuildStatusText(false, false, 240, 1)).toBe("Rebuilt in 240 ms");
    expect(rebuildStatusText(false, false, 0, 0)).toBe("Up to date");
    expect(rebuildStatusText(false, false, 3, null)).toBe("Rebuilt in 3 ms");
    expect(rebuildStatusText(false, false, null, null)).toBe("");
  });
});
