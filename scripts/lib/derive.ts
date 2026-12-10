/**
 * Builds the views STAPI doesn't provide directly, from the raw snapshot records:
 * the episode guide, character co-appearances, the starship registry and the timeline.
 *
 * Pure functions (records in, plain data out), so they are easy to test. STAPI has gaps,
 * so every field may be missing: missing values become null, never "undefined" or a crash.
 */

import type { StapiRecord } from "./stapi";

/** A link to another record: enough to show a name and build a URL. */
export interface Ref {
  uid: string;
  name: string;
}

export interface EpisodeEntry {
  uid: string;
  title: string;
  series: (Ref & { abbreviation: string | null }) | null;
  season: number | null;
  episode: number | null;
  airDate: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  stardateFrom: number | null;
  stardateTo: number | null;
  featureLength: boolean;
}

/** Another character and how many episodes and movies the two share. */
export type CoAppearance = [uid: string, count: number];

export interface RegistryEntry {
  uid: string;
  name: string;
  registry: string | null;
  status: string | null;
  dateStatus: string | null;
  class: Ref | null;
  owner: Ref | null;
  operator: Ref | null;
  affiliation: Ref | null;
  types: string[];
}

export interface TimelineEntry {
  kind: "episode" | "movie";
  uid: string;
  title: string;
  /** Series abbreviation (e.g. "TNG"); null for movies. */
  series: string | null;
  yearFrom: number | null;
  yearTo: number | null;
  airDate: string | null;
}

export const str = (v: unknown): string | null => (typeof v === "string" && v !== "" ? v : null);
export const num = (v: unknown): number | null => (typeof v === "number" ? v : null);

/** STAPI links carry a `name` (people, ships) or a `title` (episodes, series). */
export function refOf(value: unknown): Ref | null {
  if (!value || typeof value !== "object") return null;
  const r = value as { uid?: unknown; name?: unknown; title?: unknown };
  if (typeof r.uid !== "string") return null;
  return { uid: r.uid, name: str(r.name) ?? str(r.title) ?? r.uid };
}

export const refsOf = (value: unknown): Ref[] =>
  Array.isArray(value) ? value.map(refOf).filter((r): r is Ref => r !== null) : [];

/** Sorts nulls after every real value, for any comparable type. */
function compareNullsLast<T extends string | number>(a: T | null, b: T | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}

export function deriveEpisodes(episodes: readonly StapiRecord[]): EpisodeEntry[] {
  return episodes
    .map((e) => {
      const series = refOf(e.series);
      return {
        uid: e.uid,
        title: str(e.title) ?? e.uid,
        series: series && {
          ...series,
          abbreviation: str((e.series as { abbreviation?: unknown }).abbreviation),
        },
        season: num(e.seasonNumber),
        episode: num(e.episodeNumber),
        airDate: str(e.usAirDate),
        yearFrom: num(e.yearFrom),
        yearTo: num(e.yearTo),
        stardateFrom: num(e.stardateFrom),
        stardateTo: num(e.stardateTo),
        featureLength: e.featureLength === true,
      };
    })
    .sort(
      (a, b) =>
        compareNullsLast(a.airDate, b.airDate) ||
        compareNullsLast(a.series?.abbreviation ?? null, b.series?.abbreviation ?? null) ||
        compareNullsLast(a.season, b.season) ||
        compareNullsLast(a.episode, b.episode) ||
        a.title.localeCompare(b.title),
    );
}

/**
 * For each character, the characters they share the most episodes and movies with.
 *
 * Built from each episode's and movie's `characters` list rather than each character's own
 * `episodes` list: STAPI's per-character lists are often incomplete, even for main characters.
 */
export function deriveCoAppearances(
  works: readonly StapiRecord[],
  top = 10,
): Record<string, CoAppearance[]> {
  const counts = new Map<string, Map<string, number>>();
  const bump = (a: string, b: string) => {
    let row = counts.get(a);
    if (!row) counts.set(a, (row = new Map()));
    row.set(b, (row.get(b) ?? 0) + 1);
  };

  for (const work of works) {
    // A character listed twice in one episode still counts once.
    const cast = [...new Set(refsOf(work.characters).map((c) => c.uid))];
    for (let i = 0; i < cast.length; i++) {
      for (let j = i + 1; j < cast.length; j++) {
        bump(cast[i], cast[j]);
        bump(cast[j], cast[i]);
      }
    }
  }

  const result: Record<string, CoAppearance[]> = {};
  // Sorted keys keep the committed file stable from run to run.
  for (const uid of [...counts.keys()].sort()) {
    result[uid] = [...counts.get(uid)!]
      .sort(([uidA, a], [uidB, b]) => b - a || uidA.localeCompare(uidB))
      .slice(0, top);
  }
  return result;
}

export function deriveRegistry(spacecraft: readonly StapiRecord[]): RegistryEntry[] {
  return spacecraft
    .map((s) => ({
      uid: s.uid,
      name: str(s.name) ?? s.uid,
      registry: str(s.registry),
      status: str(s.status),
      dateStatus: str(s.dateStatus),
      class: refOf(s.spacecraftClass),
      owner: refOf(s.owner),
      operator: refOf(s.operator),
      affiliation: refOf(s.affiliation),
      types: refsOf(s.spacecraftTypes).map((t) => t.name),
    }))
    .sort(
      (a, b) =>
        a.name.localeCompare(b.name) ||
        compareNullsLast(a.registry, b.registry) ||
        a.uid.localeCompare(b.uid),
    );
}

/**
 * Episodes and movies in in-universe order (nulls last). The page can re-sort by air date.
 * Entries with neither an in-universe year nor an air date can't be placed, so they're left out.
 */
export function deriveTimeline(
  episodes: readonly StapiRecord[],
  movies: readonly StapiRecord[],
): TimelineEntry[] {
  const entries: TimelineEntry[] = [
    ...episodes.map((e) => ({
      kind: "episode" as const,
      uid: e.uid,
      title: str(e.title) ?? e.uid,
      series: str((e.series as { abbreviation?: unknown } | null)?.abbreviation),
      yearFrom: num(e.yearFrom),
      yearTo: num(e.yearTo),
      airDate: str(e.usAirDate),
    })),
    ...movies.map((m) => ({
      kind: "movie" as const,
      uid: m.uid,
      title: str(m.title) ?? m.uid,
      series: null,
      yearFrom: num(m.yearFrom),
      yearTo: num(m.yearTo),
      airDate: str(m.usReleaseDate),
    })),
  ];
  return entries
    .filter((e) => e.yearFrom !== null || e.airDate !== null)
    .sort(
      (a, b) =>
        compareNullsLast(a.yearFrom, b.yearFrom) ||
        compareNullsLast(a.airDate, b.airDate) ||
        a.title.localeCompare(b.title),
    );
}

/**
 * JSON with one entry per line: compact like minified JSON, but a changed entry shows up as
 * one changed line in a git diff.
 */
export function toJsonLines(data: readonly unknown[] | Record<string, unknown>): string {
  const lines = Array.isArray(data)
    ? data.map((item) => JSON.stringify(item))
    : Object.entries(data).map(([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`);
  const [open, close] = Array.isArray(data) ? ["[", "]"] : ["{", "}"];
  return lines.length === 0 ? `${open}${close}\n` : `${open}\n${lines.join(",\n")}\n${close}\n`;
}
