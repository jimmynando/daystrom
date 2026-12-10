import { describe, expect, it } from "vitest";
import { availableOptions, matches, queryFromState, stateFromQuery } from "../src/lib/filter";
import type { FilterRow, FilterState } from "../src/lib/filter";

const row = (values: Record<string, string[]>, text = ""): FilterRow => ({ values, text });
const state = (filters: Record<string, string>, query = ""): FilterState => ({ filters, query });

const episodes = [
  row({ series: ["TNG"], season: ["1"] }, "encounter at farpoint"),
  row({ series: ["TNG"], season: ["7"] }, "all good things..."),
  row({ series: ["DIS"], season: ["1"] }, "the vulcan hello"),
];

describe("matches", () => {
  it("passes everything when no filter is set", () => {
    expect(episodes.every((r) => matches(r, state({ series: "", season: "" })))).toBe(true);
  });

  it("requires every set filter to match", () => {
    const s = state({ series: "TNG", season: "1" });
    expect(episodes.map((r) => matches(r, s))).toEqual([true, false, false]);
  });

  it("matches any of a row's values (owner or operator)", () => {
    const ship = row({ org: ["United Federation of Planets", "Starfleet"] });
    expect(matches(ship, state({ org: "Starfleet" }))).toBe(true);
    expect(matches(ship, state({ org: "Klingon Empire" }))).toBe(false);
  });

  it("searches the text case-insensitively, ignoring surrounding spaces", () => {
    expect(matches(episodes[2], state({}, "  VULCAN "))).toBe(true);
    expect(matches(episodes[2], state({}, "farpoint"))).toBe(false);
  });

  it("can ignore one key (used to work out which options stay available)", () => {
    expect(matches(episodes[1], state({ series: "TNG", season: "1" }), "season")).toBe(true);
  });
});

describe("availableOptions", () => {
  it("greys out options that would leave no rows", () => {
    const options = availableOptions(episodes, state({ series: "DIS", season: "" }));
    expect([...options.season]).toEqual(["1"]);
    // The series list still offers every series: it ignores its own selection.
    expect([...options.series].sort()).toEqual(["DIS", "TNG"]);
  });

  it("takes the name search into account", () => {
    const options = availableOptions(episodes, state({ series: "", season: "" }, "good things"));
    expect([...options.series]).toEqual(["TNG"]);
    expect([...options.season]).toEqual(["7"]);
  });
});

describe("URL state", () => {
  it("round-trips through the query string, leaving out empty values", () => {
    const s = state({ series: "TNG", season: "", status: "Destroyed" }, "enterprise");
    const query = queryFromState(s);
    expect(query).toBe("?series=TNG&status=Destroyed&q=enterprise");
    expect(stateFromQuery(query, ["series", "season", "status"])).toEqual(s);
  });

  it("keeps the sort only when it isn't the default", () => {
    const s = state({ series: "" });
    expect(queryFromState(s, { value: "air", default: "air" })).toBe("");
    expect(queryFromState(s, { value: "universe", default: "air" })).toBe("?sort=universe");
  });

  it("ignores keys the page doesn't know", () => {
    expect(stateFromQuery("?series=TNG&evil=1", ["series"])).toEqual(state({ series: "TNG" }));
  });
});
