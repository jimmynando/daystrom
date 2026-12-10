/**
 * Build-time data for the pages: the raw snapshot (data/raw), the derived views (data/derived)
 * and the lookups pages need, loaded once per build and shared by every page.
 *
 * Pages only exist for records in the snapshot. Links to anything else (e.g. with a
 * `--limit` snapshot) render as plain text, so the site never has broken links.
 */

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type {
  CoAppearance,
  EpisodeEntry,
  Ref,
  RegistryEntry,
  TimelineEntry,
} from "../../scripts/lib/derive";
import { num, refOf, refsOf, str } from "../../scripts/lib/derive";
import type { StapiRecord } from "../../scripts/lib/stapi";

export type { Ref };
export type Rec = StapiRecord;
export { num, refOf, refsOf, str };

const DATA_DIR = path.join(process.cwd(), "data");

export const TYPES = [
  "series",
  "season",
  "episode",
  "movie",
  "character",
  "species",
  "organization",
  "spacecraft",
  "spacecraftClass",
  "performer",
] as const;
export type RecordType = (typeof TYPES)[number];

/** URL folder for each type's pages. Seasons have no page; they link into their series. */
const ROUTES: Partial<Record<RecordType, string>> = {
  series: "series",
  episode: "episodes",
  movie: "movies",
  character: "characters",
  species: "species",
  organization: "organizations",
  spacecraft: "ships",
  spacecraftClass: "ship-classes",
  performer: "people",
};

/** One person's role in one episode or movie. */
export interface Credit {
  work: string;
  kind: "episode" | "movie";
  role: string;
}

/** Which roles to read from episode and movie records, and what to call them. */
const EPISODE_CREDITS: [field: string, role: string][] = [
  ["performers", "Performer"],
  ["stuntPerformers", "Stunt performer"],
  ["standInPerformers", "Stand-in"],
  ["directors", "Director"],
  ["writers", "Writer"],
  ["teleplayAuthors", "Teleplay"],
  ["storyAuthors", "Story"],
];
const MOVIE_CREDITS: [field: string, role: string][] = [
  ["performers", "Performer"],
  ["stuntPerformers", "Stunt performer"],
  ["standInPerformers", "Stand-in"],
  ["mainDirector", "Director"],
  ["writers", "Writer"],
  ["screenplayAuthors", "Screenplay"],
  ["storyAuthors", "Story"],
  ["producers", "Producer"],
];

export interface Db {
  /** Full records from the snapshot, by type and uid. */
  records: Record<RecordType, Map<string, Rec>>;
  /**
   * Every record seen anywhere, by uid: full records first, then summaries embedded in other
   * records (e.g. a series lists all its episodes). Lets pages show titles and dates for
   * records that aren't in the snapshot.
   */
  known: Map<string, Rec>;
  /** Page URL for each uid that has a page. */
  hrefs: Map<string, string>;
  /** Writers and directors have no STAPI download here; their pages use embedded details. */
  staff: Map<string, Rec>;
  /** Credits per person (performers and staff), from both directions of STAPI's links. */
  credits: Map<string, Credit[]>;
  /** Episodes and movies per character, from both directions of STAPI's links. */
  appearances: Map<string, { episodes: Set<string>; movies: Set<string> }>;
  /** Ships per organization (as owner, operator or affiliation). */
  ships: Map<string, Set<string>>;
  episodes: EpisodeEntry[];
  registry: RegistryEntry[];
  timeline: TimelineEntry[];
  coAppearances: Record<string, CoAppearance[]>;
}

async function readJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(file, "utf8")) as T;
}

async function readType(type: RecordType): Promise<Map<string, Rec>> {
  const dir = path.join(DATA_DIR, "raw", type);
  const files = await readdir(dir).catch(() => [] as string[]);
  const records = await Promise.all(
    files.filter((f) => f.endsWith(".json")).map((f) => readJson<Rec>(path.join(dir, f))),
  );
  return new Map(records.map((r) => [r.uid, r]));
}

async function readDerived<T>(file: string): Promise<T> {
  try {
    return await readJson<T>(path.join(DATA_DIR, "derived", file));
  } catch {
    throw new Error(`Missing data/derived/${file}: run \`npm run derive\` first.`);
  }
}

/** Collects every object with a uid, at any depth. The first one seen for a uid wins. */
function collect(value: unknown, into: Map<string, Rec>): void {
  if (Array.isArray(value)) {
    for (const item of value) collect(item, into);
  } else if (value && typeof value === "object") {
    const rec = value as Rec;
    if (typeof rec.uid === "string" && !into.has(rec.uid)) into.set(rec.uid, rec);
    for (const child of Object.values(rec))
      if (child && typeof child === "object") collect(child, into);
  }
}

const isRec = (v: unknown): v is Rec =>
  !!v && typeof v === "object" && typeof (v as Rec).uid === "string";

/** A field that may hold one record or a list of them, as a list. */
export const recsOf = (v: unknown): Rec[] =>
  Array.isArray(v) ? v.filter(isRec) : isRec(v) ? [v] : [];

function addTo<K, V>(map: Map<K, Set<V>>, key: K, value: V) {
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(value);
}

async function build(): Promise<Db> {
  const loaded = await Promise.all(TYPES.map(readType));
  const records = Object.fromEntries(TYPES.map((t, i) => [t, loaded[i]])) as Db["records"];

  const known = new Map<string, Rec>();
  for (const map of loaded) for (const [uid, rec] of map) known.set(uid, rec);
  for (const map of loaded) for (const rec of map.values()) collect(rec, known);

  const hrefs = new Map<string, string>();
  for (const type of TYPES) {
    const route = ROUTES[type];
    if (route) for (const uid of records[type].keys()) hrefs.set(uid, `/${route}/${uid}/`);
  }

  // People credits, from episodes and movies (work → person)...
  const credits = new Map<string, Credit[]>();
  const seen = new Set<string>();
  const credit = (person: string, work: string, kind: Credit["kind"], role: string) => {
    const key = `${person}|${work}|${role}`;
    if (seen.has(key)) return;
    seen.add(key);
    if (!credits.has(person)) credits.set(person, []);
    credits.get(person)!.push({ work, kind, role });
  };
  const staff = new Map<string, Rec>();
  const addCredits = (work: Rec, kind: Credit["kind"], fields: [string, string][]) => {
    for (const [field, role] of fields) {
      for (const person of recsOf(work[field])) {
        credit(person.uid, work.uid, kind, role);
        if (!records.performer.has(person.uid) && person.uid.startsWith("ST")) {
          staff.set(person.uid, person);
        }
      }
    }
  };
  for (const ep of records.episode.values()) addCredits(ep, "episode", EPISODE_CREDITS);
  for (const mo of records.movie.values()) addCredits(mo, "movie", MOVIE_CREDITS);
  // ...and from performers' own lists (person → work), which can include unfetched episodes.
  for (const p of records.performer.values()) {
    const lists: [string, Credit["kind"], string][] = [
      ["episodesPerformances", "episode", "Performer"],
      ["episodesStuntPerformances", "episode", "Stunt performer"],
      ["episodesStandInPerformances", "episode", "Stand-in"],
      ["moviesPerformances", "movie", "Performer"],
      ["moviesStuntPerformances", "movie", "Stunt performer"],
      ["moviesStandInPerformances", "movie", "Stand-in"],
    ];
    for (const [field, kind, role] of lists) {
      for (const work of recsOf(p[field])) credit(p.uid, work.uid, kind, role);
    }
  }
  for (const uid of staff.keys()) hrefs.set(uid, `/people/${uid}/`);

  // Character appearances, both directions.
  const appearances: Db["appearances"] = new Map();
  const appear = (character: string, kind: "episodes" | "movies", work: string) => {
    if (!appearances.has(character))
      appearances.set(character, { episodes: new Set(), movies: new Set() });
    appearances.get(character)![kind].add(work);
  };
  for (const ep of records.episode.values())
    for (const c of refsOf(ep.characters)) appear(c.uid, "episodes", ep.uid);
  for (const mo of records.movie.values())
    for (const c of refsOf(mo.characters)) appear(c.uid, "movies", mo.uid);
  for (const ch of records.character.values()) {
    for (const e of refsOf(ch.episodes)) appear(ch.uid, "episodes", e.uid);
    for (const m of refsOf(ch.movies)) appear(ch.uid, "movies", m.uid);
  }

  // Ships per organization, from every ship summary we know of (incl. those in class records).
  const ships: Db["ships"] = new Map();
  for (const rec of known.values()) {
    if (!rec.uid.startsWith("SR")) continue;
    for (const field of ["owner", "operator", "affiliation"]) {
      const org = refOf(rec[field]);
      if (org) addTo(ships, org.uid, rec.uid);
    }
  }

  const [episodes, registry, timeline, coAppearances] = await Promise.all([
    readDerived<EpisodeEntry[]>("episodes.json"),
    readDerived<RegistryEntry[]>("registry.json"),
    readDerived<TimelineEntry[]>("timeline.json"),
    readDerived<Record<string, CoAppearance[]>>("co-appearances.json"),
  ]);

  return {
    records,
    known,
    hrefs,
    staff,
    credits,
    appearances,
    ships,
    episodes,
    registry,
    timeline,
    coAppearances,
  };
}

let cached: Promise<Db> | undefined;

/** The data for this build. Loaded on first use, then shared by every page. */
export function loadDb(): Promise<Db> {
  return (cached ??= build());
}

/** Display name for any uid we've seen: name, then title, then the uid itself. */
export function nameOf(db: Db, uid: string): string {
  const rec = db.known.get(uid);
  return str(rec?.name) ?? str(rec?.title) ?? uid;
}

/** Series in broadcast order. */
export function seriesInOrder(db: Db): Rec[] {
  return [...db.records.series.values()].sort((a, b) =>
    (str(a.originalRunStartDate) ?? "9999").localeCompare(str(b.originalRunStartDate) ?? "9999"),
  );
}

/** Episodes (as known summaries) sorted by series start, season and episode number. */
export function sortEpisodes(db: Db, uids: Iterable<string>): Rec[] {
  const order = new Map(seriesInOrder(db).map((s, i) => [s.uid, i]));
  return [...uids]
    .map((uid) => db.known.get(uid) ?? { uid })
    .sort(
      (a, b) =>
        (order.get(refOf(a.series)?.uid ?? "") ?? 99) -
          (order.get(refOf(b.series)?.uid ?? "") ?? 99) ||
        (num(a.seasonNumber) ?? 99) - (num(b.seasonNumber) ?? 99) ||
        (num(a.episodeNumber) ?? 999) - (num(b.episodeNumber) ?? 999) ||
        (str(a.usAirDate) ?? "").localeCompare(str(b.usAirDate) ?? ""),
    );
}

/** Movies (as known summaries) in release order. */
export function sortMovies(db: Db, uids: Iterable<string>): Rec[] {
  return [...uids]
    .map((uid) => db.known.get(uid) ?? { uid })
    .sort((a, b) => (str(a.usReleaseDate) ?? "9999").localeCompare(str(b.usReleaseDate) ?? "9999"));
}
