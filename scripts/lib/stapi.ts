/**
 * A small client for STAPI (https://stapi.co), the free Star Trek API the snapshot downloads from.
 *
 * It is polite by default: about 4 requests per second, retries with exponential backoff on
 * server errors, rate limiting, network errors and timeouts, and a generic User-Agent.
 * `fetch`, `sleep` and `now` can be swapped out so tests run instantly without the network.
 */

export const STAPI_BASE_URL = "https://stapi.co/api";

/**
 * Types with a newer endpoint than v1. Checked on 2026-12-10: v1 spacecraft returns HTTP 500 for
 * some ships (v2 works), and each v2 below has richer data (e.g. performer flags for the newer
 * series, lists of owners and operators for spacecraft classes). Every other type is v1 only.
 */
export const API_VERSIONS: Readonly<Record<string, string>> = {
  species: "v2",
  spacecraftClass: "v2",
  spacecraft: "v2",
  performer: "v2",
};

/** The endpoint for a type, e.g. "/v2/rest/spacecraft". */
export const endpointOf = (type: string) =>
  `/${API_VERSIONS[type] ?? "v1"}/rest/${encodeURIComponent(type)}`;

/** STAPI silently caps page sizes at 100, so asking for more only breaks our page math. */
export const MAX_PAGE_SIZE = 100;

/** A STAPI record. Every record has a `uid`; the other fields depend on its type. */
export type StapiRecord = { uid: string; [field: string]: unknown };

export interface PageInfo {
  pageNumber: number;
  pageSize: number;
  numberOfElements: number;
  totalElements: number;
  totalPages: number;
  firstPage: boolean;
  lastPage: boolean;
}

export interface SearchPage {
  page: PageInfo;
  records: StapiRecord[];
}

export class StapiError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly status?: number,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = "StapiError";
  }
}

export interface StapiClientOptions {
  baseUrl?: string;
  /** Upper bound on request rate. Default 4. */
  requestsPerSecond?: number;
  /** Retries after the first attempt. Default 4 (waits of 1s, 2s, 4s, 8s). */
  maxRetries?: number;
  /** First backoff wait; doubles on each retry. Default 1000 ms. */
  retryBaseMs?: number;
  /** Per-request timeout. Default 15000 ms. */
  timeoutMs?: number;
  userAgent?: string;
  fetch?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

export interface SearchAllOptions {
  pageSize?: number;
  /** Stop after this many records (for quick dev runs). */
  limit?: number;
}

export interface StapiClient {
  searchPage(type: string, pageNumber: number, pageSize?: number): Promise<SearchPage>;
  searchAll(type: string, options?: SearchAllOptions): AsyncGenerator<StapiRecord>;
  /** Full record with its relationships, or null if STAPI has no record with that uid. */
  getRecord(type: string, uid: string): Promise<StapiRecord | null>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function createStapiClient(options: StapiClientOptions = {}): StapiClient {
  const {
    baseUrl = STAPI_BASE_URL,
    requestsPerSecond = 4,
    maxRetries = 4,
    retryBaseMs = 1000,
    timeoutMs = 15_000,
    userAgent = "stapi-snapshot-script/0.1",
    fetch: fetchImpl = fetch,
    sleep = defaultSleep,
    now = Date.now,
  } = options;

  const interval = 1000 / requestsPerSecond;
  // Earliest time the next request may start. Reserved synchronously, so concurrent callers
  // still queue up one interval apart.
  let nextSlot = 0;

  async function throttle(): Promise<void> {
    const t = now();
    const wait = Math.max(0, nextSlot - t);
    nextSlot = Math.max(t, nextSlot) + interval;
    if (wait > 0) await sleep(wait);
  }

  async function getJson(path: string): Promise<Record<string, unknown>> {
    const url = baseUrl + path;
    for (let attempt = 0; ; attempt++) {
      await throttle();
      let failure: StapiError;
      try {
        const res = await fetchImpl(url, {
          headers: { "User-Agent": userAgent, Accept: "application/json" },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (res.ok) return (await res.json()) as Record<string, unknown>;
        failure = new StapiError(`STAPI returned HTTP ${res.status}`, url, res.status);
        // Other 4xx errors (bad type, bad request) won't fix themselves: fail at once.
        if (res.status !== 429 && res.status < 500) throw failure;
      } catch (err) {
        if (err instanceof StapiError) throw err;
        // Invalid JSON in a 200 response is a bug or an API change, not a hiccup.
        if (err instanceof SyntaxError) {
          throw new StapiError("STAPI returned invalid JSON", url, undefined, { cause: err });
        }
        // Network errors (TypeError from fetch) and timeouts (TimeoutError) are retried.
        failure = new StapiError(`Request failed: ${(err as Error).message}`, url, undefined, {
          cause: err,
        });
      }
      if (attempt >= maxRetries) {
        failure.message += ` (gave up after ${attempt + 1} attempts)`;
        throw failure;
      }
      await sleep(retryBaseMs * 2 ** attempt);
    }
  }

  // Responses wrap their data in one key named after the type, but the name is irregular
  // ("spacecraft" → "spacecrafts", "species" → "species"), so we take the only key that isn't
  // paging metadata instead of keeping a lookup table.
  function payloadOf(body: Record<string, unknown>, path: string): unknown {
    const keys = Object.keys(body).filter((k) => k !== "page" && k !== "sort");
    if (keys.length !== 1) {
      throw new StapiError(
        `Unexpected response shape (keys: ${Object.keys(body).join(", ")})`,
        baseUrl + path,
      );
    }
    return body[keys[0]];
  }

  async function searchPage(
    type: string,
    pageNumber: number,
    pageSize = MAX_PAGE_SIZE,
  ): Promise<SearchPage> {
    const size = Math.min(Math.max(1, pageSize), MAX_PAGE_SIZE);
    const path = `${endpointOf(type)}/search?pageNumber=${pageNumber}&pageSize=${size}`;
    const body = await getJson(path);
    const records = payloadOf(body, path);
    if (!Array.isArray(records) || typeof body.page !== "object" || body.page === null) {
      throw new StapiError("Unexpected search response shape", baseUrl + path);
    }
    return { page: body.page as PageInfo, records: records as StapiRecord[] };
  }

  async function* searchAll(
    type: string,
    { pageSize = MAX_PAGE_SIZE, limit = Infinity }: SearchAllOptions = {},
  ): AsyncGenerator<StapiRecord> {
    let yielded = 0;
    // Pages are numbered from 0. An empty page also ends the loop, in case lastPage is wrong.
    for (let pageNumber = 0; yielded < limit; pageNumber++) {
      const { page, records } = await searchPage(type, pageNumber, pageSize);
      for (const record of records) {
        if (yielded >= limit) return;
        yield record;
        yielded++;
      }
      if (page.lastPage || records.length === 0) return;
    }
  }

  async function getRecord(type: string, uid: string): Promise<StapiRecord | null> {
    const path = `${endpointOf(type)}?uid=${encodeURIComponent(uid)}`;
    // An unknown uid comes back as HTTP 200 with a null payload, not a 404.
    const record = payloadOf(await getJson(path), path);
    if (record === null) return null;
    if (typeof record !== "object" || Array.isArray(record)) {
      throw new StapiError("Unexpected record response shape", baseUrl + path);
    }
    return record as StapiRecord;
  }

  return { searchPage, searchAll, getRecord };
}
