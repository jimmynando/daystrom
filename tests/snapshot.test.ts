import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { forEachConcurrent, runSnapshot } from "../scripts/lib/snapshot";
import type { StapiClient, StapiRecord } from "../scripts/lib/stapi";

/**
 * A fake STAPI with a fixed list of uids per type. Full records are `{ uid, type }`, except
 * uids listed in `nulls` (STAPI has no record) and `errors` (the request fails).
 */
function fakeClient(
  listing: Record<string, string[]>,
  { nulls = [] as string[], errors = [] as string[], delayMs = 0 } = {},
) {
  const fetched: string[] = [];
  const limits: (number | undefined)[] = [];
  let inFlight = 0;
  let maxInFlight = 0;

  const client: StapiClient = {
    searchPage: () => Promise.reject(new Error("not used by the snapshot")),
    async *searchAll(type, options = {}) {
      limits.push(options.limit);
      const uids = (listing[type] ?? []).slice(0, options.limit ?? Infinity);
      for (const uid of uids) yield { uid };
    },
    async getRecord(type, uid) {
      fetched.push(`${type}/${uid}`);
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      inFlight--;
      if (errors.includes(uid))
        throw new Error("STAPI returned HTTP 503 (gave up after 5 attempts)");
      if (nulls.includes(uid)) return null;
      return { uid, type } as StapiRecord;
    },
  };
  return { client, fetched, limits, maxInFlight: () => maxInFlight };
}

let outDir: string;
beforeEach(async () => {
  outDir = await mkdtemp(path.join(tmpdir(), "snapshot-test-"));
});
afterEach(async () => {
  await rm(outDir, { recursive: true, force: true });
});

const readRecord = async (type: string, uid: string) =>
  JSON.parse(await readFile(path.join(outDir, type, `${uid}.json`), "utf8"));

describe("runSnapshot", () => {
  it("saves every listed record as data/raw/{type}/{uid}.json", async () => {
    const { client } = fakeClient({ series: ["S1", "S2"], episode: ["E1"] });
    const summaries = await runSnapshot({ client, outDir, types: ["series", "episode"] });

    expect(await readRecord("series", "S2")).toEqual({ uid: "S2", type: "series" });
    expect(await readRecord("episode", "E1")).toEqual({ uid: "E1", type: "episode" });
    expect(summaries.map((s) => [s.type, s.downloaded])).toEqual([
      ["series", 2],
      ["episode", 1],
    ]);
  });

  it("resumes: records already on disk are neither fetched nor overwritten", async () => {
    await mkdir(path.join(outDir, "series"), { recursive: true });
    await writeFile(path.join(outDir, "series", "S1.json"), '{"kept":true}');
    const { client, fetched } = fakeClient({ series: ["S1", "S2"] });

    const [summary] = await runSnapshot({ client, outDir, types: ["series"] });

    expect(fetched).toEqual(["series/S2"]);
    expect(await readRecord("series", "S1")).toEqual({ kept: true });
    expect(summary).toMatchObject({ listed: 2, skipped: 1, downloaded: 1 });
  });

  it("passes --limit through to the search, per type", async () => {
    const { client, fetched, limits } = fakeClient({ series: ["S1", "S2", "S3"] });
    await runSnapshot({ client, outDir, types: ["series"], limit: 2 });

    expect(limits).toEqual([2]);
    expect(fetched).toEqual(["series/S1", "series/S2"]);
  });

  it("records missing and failed uids, keeps going, and leaves no temp files", async () => {
    const { client } = fakeClient(
      { series: ["S1", "GONE", "BROKEN", "S2"] },
      { nulls: ["GONE"], errors: ["BROKEN"] },
    );
    const [summary] = await runSnapshot({ client, outDir, types: ["series"] });

    expect(summary.downloaded).toBe(2);
    expect(summary.missing).toEqual(["GONE"]);
    expect(summary.failed).toEqual([{ uid: "BROKEN", error: expect.stringMatching(/HTTP 503/) }]);
    expect((await readdir(path.join(outDir, "series"))).sort()).toEqual(["S1.json", "S2.json"]);
  });

  it("a rerun retries only what failed", async () => {
    const first = fakeClient({ series: ["S1", "BROKEN"] }, { errors: ["BROKEN"] });
    await runSnapshot({ client: first.client, outDir, types: ["series"] });

    const second = fakeClient({ series: ["S1", "BROKEN"] });
    await runSnapshot({ client: second.client, outDir, types: ["series"] });

    expect(second.fetched).toEqual(["series/BROKEN"]);
  });

  it("fetches each uid once even if search lists it twice", async () => {
    const { client, fetched } = fakeClient({ series: ["S1", "S1", "S2"] });
    await runSnapshot({ client, outDir, types: ["series"] });
    expect(fetched).toEqual(["series/S1", "series/S2"]);
  });

  it("refuses a uid that isn't a safe file name", async () => {
    const { client, fetched } = fakeClient({ series: ["../../etc/passwd", "S1"] });
    const [summary] = await runSnapshot({ client, outDir, types: ["series"] });

    expect(fetched).toEqual(["series/S1"]);
    expect(summary.failed).toEqual([
      { uid: "../../etc/passwd", error: "uid is not a safe file name" },
    ]);
  });

  it("keeps several requests in flight, up to the concurrency limit", async () => {
    const uids = Array.from({ length: 12 }, (_, i) => `S${i}`);
    const fake = fakeClient({ series: uids }, { delayMs: 5 });
    await runSnapshot({ client: fake.client, outDir, types: ["series"], concurrency: 3 });

    expect(fake.fetched).toHaveLength(12);
    expect(fake.maxInFlight()).toBe(3);
  });
});

describe("forEachConcurrent", () => {
  it("handles an empty list", async () => {
    const seen: number[] = [];
    await forEachConcurrent([], 5, async (n: number) => {
      seen.push(n);
    });
    expect(seen).toEqual([]);
  });
});
