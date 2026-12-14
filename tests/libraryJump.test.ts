import { describe, expect, it } from "vitest";
import { designGroups, GROUP_ORDER, headingId, withToolHeadings } from "../src/library/insert";

describe("the library's heading chips", () => {
  it("list the tab's headings in the order they're shown, tools' own headings first", () => {
    const print = designGroups("print");
    const all = withToolHeadings(print, ["Puzzles", "From maps", "From maps", undefined]);
    const headings = all.flatMap((g) => (g.group ? [g.group] : []));
    expect(headings[0]).toBe("From maps");
    // "Puzzles" has designs, so it isn't added twice.
    expect(headings.filter((h) => h === "Puzzles")).toHaveLength(1);
    expect(headings.slice(1, 1 + GROUP_ORDER.print.length)).toEqual(GROUP_ORDER.print.filter((g) => print.some((x) => x.group === g)));
    expect(withToolHeadings(print, [])).toEqual(print);
  });

  it("gives every heading its own page id", () => {
    expect(headingId("Moulds and casting")).toBe("library-group-moulds-and-casting");
    const ids = [...designGroups("print"), ...designGroups("laser")].flatMap((g) => (g.group ? [headingId(g.group)] : []));
    expect(new Set(ids).size).toBe(new Set([...designGroups("print"), ...designGroups("laser")].map((g) => g.group).filter(Boolean)).size);
  });
});
