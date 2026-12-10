/** Small formatting helpers shared by pages. All return null for missing input. */

const dateFormat = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  month: "long",
  day: "numeric",
  timeZone: "UTC",
});
const listFormat = new Intl.ListFormat("en", { style: "long", type: "conjunction" });

/** "1987-09-28" → "September 28, 1987". Partial dates ("1987") are returned as they are. */
export function formatDate(iso: string | null | undefined): string | null {
  if (!iso) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return dateFormat.format(new Date(`${iso}T00:00:00Z`));
}

/** The year of an ISO date. */
export const yearOf = (iso: string | null | undefined): string | null => iso?.slice(0, 4) ?? null;

/** 2364, 2370 → "2364–2370"; equal or missing ends collapse to one year. */
export function range(
  from: number | string | null | undefined,
  to: number | string | null | undefined,
): string | null {
  if (from == null && to == null) return null;
  if (from == null || to == null || from === to) return String(from ?? to);
  return `${from}–${to}`;
}

/** ["a", "b", "c"] → "a, b, and c". */
export const joinList = (items: string[]): string => listFormat.format(items);

/** 1 → "1 episode", 3 → "3 episodes". */
export const count = (n: number, singular: string, plural = `${singular}s`): string =>
  `${n.toLocaleString("en-US")} ${n === 1 ? singular : plural}`;

/** "Often appears with" → "often-appears-with", for heading anchors. */
export const slug = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/**
 * A stable colour per series for the infobox band: an original palette, not the shows' own
 * branding. Unknown series get a hue from their abbreviation.
 */
const SERIES_COLORS: Record<string, string> = {
  TOS: "#b8862b",
  TAS: "#9a7b3f",
  TNG: "#8c3b3b",
  DS9: "#5b5f6b",
  VOY: "#3d5f8c",
  ENT: "#4f6f52",
  DIS: "#6b4f8c",
  PIC: "#7a5a3a",
  LD: "#2f7f7a",
  PRO: "#8c4f6f",
  SNW: "#3f6f8c",
};
export function seriesColor(abbreviation: string | null | undefined): string {
  if (!abbreviation) return "var(--band-default)";
  if (SERIES_COLORS[abbreviation]) return SERIES_COLORS[abbreviation];
  const hue = [...abbreviation].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);
  return `hsl(${hue} 35% 40%)`;
}

/** 1 → "1st", 22 → "22nd", 13 → "13th". */
export function ordinal(n: number): string {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${suffix}`;
}

/** In-universe year → its century number: 2364 → 24. */
export const centuryOf = (year: number | null | undefined): number | null =>
  year == null ? null : Math.floor((year - 1) / 100) + 1;

/** Ranks for a sort order: uid → position, for the data-s-* attributes. */
export function ranks<T extends { uid: string }>(
  items: readonly T[],
  compare: (a: T, b: T) => number,
): Map<string, number> {
  return new Map([...items].sort(compare).map((item, i) => [item.uid, i]));
}

/** Compare two values with nulls last, for use inside sort comparators. */
export function nullsLast<T extends string | number>(a: T | null, b: T | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a < b ? -1 : 1;
}
