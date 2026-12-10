/**
 * The logic behind the table filters, kept free of the DOM so it can be unit-tested.
 * The browser script in TableFilters.astro reads rows and controls and calls these functions.
 */

/** One table row as the filters see it. */
export interface FilterRow {
  /** Filter key → the row's values. A row can have several (e.g. owner and operator). */
  values: Record<string, string[]>;
  /** Lower-case text the name box searches. */
  text: string;
}

/** What the controls are set to. An empty string means "All". */
export interface FilterState {
  filters: Record<string, string>;
  query: string;
}

/** Does the row pass every active filter, optionally ignoring one key? */
export function matches(row: FilterRow, state: FilterState, ignore?: string): boolean {
  for (const [key, wanted] of Object.entries(state.filters)) {
    if (!wanted || key === ignore) continue;
    if (!(row.values[key] ?? []).includes(wanted)) return false;
  }
  const query = state.query.trim().toLowerCase();
  return query === "" || row.text.includes(query);
}

/**
 * For each filter key, the option values that would still show at least one row, given the
 * other filters. The UI greys out the rest (e.g. "Season 7" once "Discovery" is picked).
 */
export function availableOptions(
  rows: readonly FilterRow[],
  state: FilterState,
): Record<string, Set<string>> {
  const result: Record<string, Set<string>> = {};
  for (const key of Object.keys(state.filters)) {
    const available = new Set<string>();
    for (const row of rows) {
      if (matches(row, state, key)) for (const v of row.values[key] ?? []) available.add(v);
    }
    result[key] = available;
  }
  return result;
}

/** Filter state from a URL query string; unknown keys are ignored. */
export function stateFromQuery(search: string, keys: readonly string[]): FilterState {
  const params = new URLSearchParams(search);
  return {
    filters: Object.fromEntries(keys.map((k) => [k, params.get(k) ?? ""])),
    query: params.get("q") ?? "",
  };
}

/** Query string for a filter state, without empty values ("" when nothing is set). */
export function queryFromState(state: FilterState, sort?: { value: string; default: string }) {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(state.filters)) if (v) params.set(k, v);
  if (state.query.trim()) params.set("q", state.query.trim());
  if (sort && sort.value !== sort.default) params.set("sort", sort.value);
  const s = params.toString();
  return s ? `?${s}` : "";
}
