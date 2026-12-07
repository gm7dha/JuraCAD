import { describe, expect, it } from "vitest";
import { withExtension } from "../src/app/download";

describe("the Save window's file name", () => {
  it("adds the extension once", () => {
    expect(withExtension("Bracket", ".juracad")).toBe("Bracket.juracad");
    expect(withExtension("Bracket.JURACAD", ".juracad")).toBe("Bracket.JURACAD");
  });
  it("leaves out what a computer won't take", () => {
    expect(withExtension('a/b:c*?"<>|', ".juracad")).toBe("abc.juracad");
    expect(withExtension("  ...  ", ".juracad")).toBe("");
  });
});
