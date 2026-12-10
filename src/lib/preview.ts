/**
 * One-line descriptions for hover previews, e.g. "Episode · TNG 1×01 · Aired September 28, 1987".
 * Built at build time and written into each link's data-preview attribute, so a preview needs
 * no extra download.
 */

import type { Db } from "./data";
import { num, recsOf, refOf, refsOf, str } from "./data";
import { count, formatDate, range, yearOf } from "./format";

const cache = new WeakMap<Db, Map<string, string | null>>();

/** The preview line for a uid, or null when there's nothing useful to say. */
export function previewOf(db: Db, uid: string): string | null {
  let lines = cache.get(db);
  if (!lines) cache.set(db, (lines = new Map()));
  if (!lines.has(uid)) lines.set(uid, build(db, uid));
  return lines.get(uid)!;
}

const join = (parts: (string | null | false | undefined | 0)[]) =>
  parts.filter((p): p is string => typeof p === "string" && p !== "").join(" · ");

function build(db: Db, uid: string): string | null {
  const r = db.known.get(uid);
  if (!r) return null;

  if (uid.startsWith("EP")) {
    const series = str(db.known.get(refOf(r.series)?.uid ?? "")?.abbreviation);
    const s = num(r.seasonNumber);
    const e = num(r.episodeNumber);
    const where = s != null && e != null ? `${s}×${String(e).padStart(2, "0")}` : null;
    return join([
      "Episode",
      [series, where].filter(Boolean).join(" "),
      formatDate(str(r.usAirDate)) && `Aired ${formatDate(str(r.usAirDate))}`,
    ]);
  }
  if (uid.startsWith("MO")) {
    return join([
      "Film",
      yearOf(str(r.usReleaseDate)) && `Released ${yearOf(str(r.usReleaseDate))}`,
      range(num(r.yearFrom), num(r.yearTo)) && `Set in ${range(num(r.yearFrom), num(r.yearTo))}`,
    ]);
  }
  if (uid.startsWith("CH")) {
    const seen = db.appearances.get(uid);
    const species = refsOf(r.characterSpecies).map((s) => s.name);
    return join([
      "Character",
      species.join(", "),
      seen?.episodes.size && count(seen.episodes.size, "episode"),
      seen?.movies.size && count(seen.movies.size, "film"),
    ]);
  }
  if (uid.startsWith("SR")) {
    return join(["Starship", refOf(r.spacecraftClass)?.name, str(r.registry), str(r.status)]);
  }
  if (uid.startsWith("SC")) {
    const ships = recsOf(r.spacecrafts).length;
    return join(["Starship class", ships && count(ships, "known ship")]);
  }
  if (uid.startsWith("SE")) {
    const from = yearOf(str(r.originalRunStartDate));
    const to = yearOf(str(r.originalRunEndDate));
    // No end date means the series is still running (or STAPI hasn't caught up): "2017–".
    const run = from && !to ? `${from}–` : range(from, to);
    const episodes = num(r.episodesCount);
    return join(["Series", str(r.abbreviation), run, episodes && count(episodes, "episode")]);
  }
  if (uid.startsWith("SP")) return join(["Species", refOf(r.homeworld)?.name]);
  if (uid.startsWith("OR")) {
    const members = refsOf(r.characters).length;
    return join(["Organization", members && count(members, "member")]);
  }
  if (uid.startsWith("PE") || uid.startsWith("ST")) {
    const credits = db.credits.get(uid) ?? [];
    const roles = [...new Set(credits.map((c) => c.role))].slice(0, 2).join(", ");
    const episodes = new Set(credits.filter((c) => c.kind === "episode").map((c) => c.work)).size;
    const films = new Set(credits.filter((c) => c.kind === "movie").map((c) => c.work)).size;
    return join([
      roles || (uid.startsWith("PE") ? "Performer" : "Crew"),
      episodes && count(episodes, "episode"),
      films && count(films, "film"),
    ]);
  }
  return null;
}
