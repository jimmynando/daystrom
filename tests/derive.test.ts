import { describe, expect, it } from "vitest";
import {
  deriveCoAppearances,
  deriveEpisodes,
  deriveRegistry,
  deriveTimeline,
  refOf,
  toJsonLines,
} from "../scripts/lib/derive";
import type { StapiRecord } from "../scripts/lib/stapi";

// Fixtures in STAPI's real shape, trimmed to the fields the derive functions read.
const TNG = { uid: "SEMA1", title: "Star Trek: The Next Generation", abbreviation: "TNG" };
const DS9 = { uid: "SEMA2", title: "Star Trek: Deep Space Nine", abbreviation: "DS9" };
const picard = { uid: "CH1", name: "Jean-Luc Picard" };
const riker = { uid: "CH2", name: "William T. Riker" };
const data = { uid: "CH3", name: "Data" };
const sisko = { uid: "CH4", name: "Benjamin Sisko" };

const episode = (fields: Partial<StapiRecord> & { uid: string }): StapiRecord => ({
  title: `Episode ${fields.uid}`,
  series: TNG,
  characters: [],
  ...fields,
});

describe("refOf", () => {
  it("uses name, then title, then the uid as the label", () => {
    expect(refOf({ uid: "A", name: "Data" })).toEqual({ uid: "A", name: "Data" });
    expect(refOf({ uid: "B", title: "Emissary" })).toEqual({ uid: "B", name: "Emissary" });
    expect(refOf({ uid: "C", name: null })).toEqual({ uid: "C", name: "C" });
  });

  it("returns null for anything that isn't a link", () => {
    expect(refOf(null)).toBeNull();
    expect(refOf({ name: "no uid" })).toBeNull();
    expect(refOf("CH1")).toBeNull();
  });
});

describe("deriveEpisodes", () => {
  it("maps the guide fields and sorts by air date, undated episodes last", () => {
    const guide = deriveEpisodes([
      episode({ uid: "E3", usAirDate: null, seasonNumber: 1, episodeNumber: 1 }),
      episode({
        uid: "E2",
        title: "Emissary",
        series: DS9,
        seasonNumber: 1,
        episodeNumber: 1,
        usAirDate: "1993-01-03",
        yearFrom: 2369,
        yearTo: 2369,
        stardateFrom: 46379.1,
        featureLength: true,
      }),
      episode({ uid: "E1", usAirDate: "1987-09-28", seasonNumber: 1, episodeNumber: 1 }),
    ]);

    expect(guide.map((e) => e.uid)).toEqual(["E1", "E2", "E3"]);
    expect(guide[1]).toEqual({
      uid: "E2",
      title: "Emissary",
      series: { uid: "SEMA2", name: "Star Trek: Deep Space Nine", abbreviation: "DS9" },
      season: 1,
      episode: 1,
      airDate: "1993-01-03",
      yearFrom: 2369,
      yearTo: 2369,
      stardateFrom: 46379.1,
      stardateTo: null,
      featureLength: true,
    });
  });

  it("turns missing fields into nulls instead of crashing", () => {
    const [entry] = deriveEpisodes([{ uid: "E9", series: null }]);
    expect(entry).toMatchObject({ title: "E9", series: null, season: null, airDate: null });
  });

  it("breaks air-date ties by series, season and episode number", () => {
    const guide = deriveEpisodes([
      episode({ uid: "B", usAirDate: "1993-01-03", episodeNumber: 2 }),
      episode({ uid: "A", usAirDate: "1993-01-03", episodeNumber: 1 }),
    ]);
    expect(guide.map((e) => e.uid)).toEqual(["A", "B"]);
  });
});

describe("deriveCoAppearances", () => {
  const works = [
    episode({ uid: "E1", characters: [picard, riker, data] }),
    episode({ uid: "E2", characters: [picard, riker] }),
    // Listed twice in one episode: still one shared appearance.
    episode({ uid: "E3", characters: [picard, data, data] }),
    { uid: "MO1", title: "Star Trek: Generations", characters: [picard, riker] },
    episode({ uid: "E4", series: DS9, characters: [sisko] }),
  ];

  it("counts shared episodes and movies, most shared first", () => {
    const co = deriveCoAppearances(works);
    expect(co.CH1).toEqual([
      ["CH2", 3],
      ["CH3", 2],
    ]);
    expect(co.CH3).toEqual([
      ["CH1", 2],
      ["CH2", 1],
    ]);
  });

  it("leaves out characters who never share a screen", () => {
    expect(deriveCoAppearances(works)).not.toHaveProperty("CH4");
  });

  it("keeps only the top N, breaking ties by uid", () => {
    const co = deriveCoAppearances([episode({ uid: "E1", characters: [data, riker, picard] })], 1);
    expect(co.CH3).toEqual([["CH1", 1]]);
  });

  it("writes characters in a stable (sorted) order", () => {
    expect(Object.keys(deriveCoAppearances(works))).toEqual(["CH1", "CH2", "CH3"]);
  });
});

describe("deriveRegistry", () => {
  it("flattens links to {uid, name}, sorts by name and keeps unknowns as null", () => {
    const registry = deriveRegistry([
      {
        uid: "SR2",
        name: "USS Enterprise",
        registry: "NCC-1701-D",
        status: "Destroyed",
        dateStatus: "2371",
        spacecraftClass: { uid: "SC1", name: "Galaxy class", warpCapable: true },
        owner: { uid: "OR1", name: "United Federation of Planets", government: true },
        operator: { uid: "OR2", name: "Starfleet" },
        affiliation: null,
        spacecraftTypes: [{ uid: "SY1", name: "Explorer" }],
      },
      { uid: "SR1", name: "Aldara", registry: null },
    ]);

    expect(registry.map((s) => s.name)).toEqual(["Aldara", "USS Enterprise"]);
    expect(registry[0]).toMatchObject({ class: null, owner: null, status: null, types: [] });
    expect(registry[1]).toEqual({
      uid: "SR2",
      name: "USS Enterprise",
      registry: "NCC-1701-D",
      status: "Destroyed",
      dateStatus: "2371",
      class: { uid: "SC1", name: "Galaxy class" },
      owner: { uid: "OR1", name: "United Federation of Planets" },
      operator: { uid: "OR2", name: "Starfleet" },
      affiliation: null,
      types: ["Explorer"],
    });
  });

  it("sorts ships with the same name by registry number", () => {
    const registry = deriveRegistry([
      { uid: "B", name: "USS Enterprise", registry: "NCC-1701-A" },
      { uid: "A", name: "USS Enterprise", registry: "NCC-1701" },
    ]);
    expect(registry.map((s) => s.registry)).toEqual(["NCC-1701", "NCC-1701-A"]);
  });
});

describe("deriveTimeline", () => {
  it("merges episodes and movies in in-universe order, undated years last", () => {
    const timeline = deriveTimeline(
      [
        episode({ uid: "E1", yearFrom: 2364, usAirDate: "1987-09-28" }),
        episode({ uid: "E2", yearFrom: null, usAirDate: "1990-01-01" }),
        episode({ uid: "E3", yearFrom: null, usAirDate: null }),
      ],
      [
        {
          uid: "MO1",
          title: "Star Trek: First Contact",
          yearFrom: 2063,
          usReleaseDate: "1996-11-22",
        },
      ],
    );

    expect(timeline.map((t) => t.uid)).toEqual(["MO1", "E1", "E2"]);
    expect(timeline[0]).toEqual({
      kind: "movie",
      uid: "MO1",
      title: "Star Trek: First Contact",
      series: null,
      yearFrom: 2063,
      yearTo: null,
      airDate: "1996-11-22",
    });
    expect(timeline[1]).toMatchObject({ kind: "episode", series: "TNG" });
  });
});

describe("toJsonLines", () => {
  it("writes one entry per line and still parses as JSON", () => {
    const text = toJsonLines([{ a: 1 }, { b: 2 }]);
    expect(text).toBe('[\n{"a":1},\n{"b":2}\n]\n');
    expect(JSON.parse(text)).toEqual([{ a: 1 }, { b: 2 }]);

    const obj = toJsonLines({ CH1: [["CH2", 3]] });
    expect(obj).toBe('{\n"CH1":[["CH2",3]]\n}\n');
    expect(JSON.parse(obj)).toEqual({ CH1: [["CH2", 3]] });
  });

  it("handles empty input", () => {
    expect(toJsonLines([])).toBe("[]\n");
    expect(toJsonLines({})).toBe("{}\n");
  });
});
