import { describe, expect, it } from "vitest";
import { createStapiClient, StapiError } from "../scripts/lib/stapi";
import type { StapiClientOptions } from "../scripts/lib/stapi";

type Reply = Response | Error;

/**
 * A client wired to a scripted fake fetch and a fake clock: `sleep` advances the clock
 * instead of waiting, so throttle and backoff waits are recorded but cost no real time.
 */
function setup(replies: Reply[], options: StapiClientOptions = {}) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const sleeps: number[] = [];
  let clock = 0;
  const fakeFetch = (async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: init?.headers as Record<string, string> });
    const reply = replies.shift();
    if (!reply) throw new Error(`unexpected request: ${url}`);
    if (reply instanceof Error) throw reply;
    return reply;
  }) as typeof fetch;
  const client = createStapiClient({
    baseUrl: "https://stapi.test/api",
    fetch: fakeFetch,
    sleep: async (ms) => {
      sleeps.push(ms);
      clock += ms;
    },
    now: () => clock,
    ...options,
  });
  return { client, calls, sleeps };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

/** A search page in STAPI's real shape (fields trimmed). Page numbers start at 0. */
const searchReply = (key: string, uids: string[], pageNumber: number, totalPages: number) =>
  json({
    page: {
      pageNumber,
      pageSize: uids.length,
      numberOfElements: uids.length,
      totalElements: 0,
      totalPages,
      firstPage: pageNumber === 0,
      lastPage: pageNumber >= totalPages - 1,
    },
    sort: { clauses: [] },
    [key]: uids.map((uid) => ({ uid })),
  });

describe("searchPage", () => {
  it("uses the v2 endpoint where one exists, a generic User-Agent, and the irregular list key", async () => {
    const { client, calls } = setup([searchReply("spacecrafts", ["SC1", "SC2"], 0, 3)]);
    const { page, records } = await client.searchPage("spacecraft", 0);

    expect(calls[0].url).toBe(
      "https://stapi.test/api/v2/rest/spacecraft/search?pageNumber=0&pageSize=100",
    );
    expect(calls[0].headers["User-Agent"]).toBe("stapi-snapshot-script/0.1");
    expect(records.map((r) => r.uid)).toEqual(["SC1", "SC2"]);
    expect(page.totalPages).toBe(3);
  });

  it("caps the page size at 100, as STAPI does", async () => {
    const { client, calls } = setup([searchReply("series", [], 0, 1)]);
    await client.searchPage("series", 0, 500);
    expect(calls[0].url).toContain("pageSize=100");
  });

  it("rejects a response it doesn't recognise", async () => {
    const { client } = setup([json({ page: {}, series: [], extra: [] })]);
    await expect(client.searchPage("series", 0)).rejects.toThrow(/Unexpected response shape/);
  });
});

describe("searchAll", () => {
  it("walks every page until lastPage", async () => {
    const { client, calls } = setup([
      searchReply("series", ["S1", "S2"], 0, 2),
      searchReply("series", ["S3"], 1, 2),
    ]);
    const uids: string[] = [];
    for await (const r of client.searchAll("series", { pageSize: 2 })) uids.push(r.uid);

    expect(uids).toEqual(["S1", "S2", "S3"]);
    expect(calls.map((c) => new URL(c.url).searchParams.get("pageNumber"))).toEqual(["0", "1"]);
  });

  it("stops at an empty page even if lastPage is missing", async () => {
    const { client } = setup([
      searchReply("series", ["S1"], 0, 99),
      searchReply("series", [], 1, 99),
    ]);
    const uids: string[] = [];
    for await (const r of client.searchAll("series")) uids.push(r.uid);
    expect(uids).toEqual(["S1"]);
  });

  it("stops at the limit without fetching more pages", async () => {
    const { client, calls } = setup([searchReply("series", ["S1", "S2", "S3"], 0, 5)]);
    const uids: string[] = [];
    for await (const r of client.searchAll("series", { limit: 2 })) uids.push(r.uid);

    expect(uids).toEqual(["S1", "S2"]);
    expect(calls).toHaveLength(1);
  });
});

describe("getRecord", () => {
  it("returns the full record", async () => {
    const { client, calls } = setup([
      json({ episode: { uid: "EP1", title: "Emissary", characters: [{ uid: "CH1" }] } }),
    ]);
    const record = await client.getRecord("episode", "EP1");

    expect(calls[0].url).toBe("https://stapi.test/api/v1/rest/episode?uid=EP1");
    expect(record).toMatchObject({ uid: "EP1", characters: [{ uid: "CH1" }] });
  });

  it("returns null for an unknown uid (STAPI answers 200 with a null payload)", async () => {
    const { client } = setup([json({ episode: null })]);
    expect(await client.getRecord("episode", "NOPE")).toBeNull();
  });
});

describe("retries", () => {
  it("retries server errors with doubling backoff", async () => {
    const { client, calls, sleeps } = setup([
      json({}, 503),
      json({}, 500),
      json({ series: { uid: "S1" } }),
    ]);
    expect(await client.getRecord("series", "S1")).toEqual({ uid: "S1" });
    expect(calls).toHaveLength(3);
    // Backoff dwarfs the 250 ms throttle interval, so only backoff waits happen.
    expect(sleeps).toEqual([1000, 2000]);
  });

  it("retries rate limiting (429), network errors and timeouts", async () => {
    const timeout = new DOMException("The operation timed out.", "TimeoutError");
    const { client, calls } = setup([
      json({}, 429),
      new TypeError("fetch failed"),
      timeout,
      json({ series: { uid: "S1" } }),
    ]);
    expect(await client.getRecord("series", "S1")).toEqual({ uid: "S1" });
    expect(calls).toHaveLength(4);
  });

  it("gives up after maxRetries and reports the last status", async () => {
    const { client, calls } = setup([json({}, 502), json({}, 502), json({}, 502)], {
      maxRetries: 2,
    });
    const err = await client.getRecord("series", "S1").catch((e: unknown) => e);

    expect(err).toBeInstanceOf(StapiError);
    expect(err).toMatchObject({ status: 502, url: "https://stapi.test/api/v1/rest/series?uid=S1" });
    expect((err as Error).message).toMatch(/gave up after 3 attempts/);
    expect(calls).toHaveLength(3);
  });

  it("does not retry other client errors such as 404", async () => {
    const { client, calls } = setup([json({}, 404)]);
    await expect(client.searchPage("nosuchtype", 0)).rejects.toMatchObject({ status: 404 });
    expect(calls).toHaveLength(1);
  });

  it("does not retry invalid JSON", async () => {
    const { client, calls } = setup([new Response("<html>oops</html>", { status: 200 })]);
    await expect(client.getRecord("series", "S1")).rejects.toThrow(/invalid JSON/);
    expect(calls).toHaveLength(1);
  });
});

describe("throttle", () => {
  it("spaces requests 250 ms apart at 4 requests per second", async () => {
    const { client, sleeps } = setup([
      json({ series: { uid: "S1" } }),
      json({ series: { uid: "S2" } }),
      json({ series: { uid: "S3" } }),
    ]);
    await client.getRecord("series", "S1");
    await client.getRecord("series", "S2");
    await client.getRecord("series", "S3");
    // The first request goes at once; each later one waits for its slot.
    expect(sleeps).toEqual([250, 250]);
  });

  it("queues concurrent callers one interval apart", async () => {
    const { client, sleeps } = setup(
      [json({ series: { uid: "S1" } }), json({ series: { uid: "S2" } })],
      { requestsPerSecond: 2 },
    );
    await Promise.all([client.getRecord("series", "S1"), client.getRecord("series", "S2")]);
    expect(sleeps).toEqual([500]);
  });
});
