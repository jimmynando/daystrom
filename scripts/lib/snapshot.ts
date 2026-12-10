/**
 * Downloads STAPI into local JSON files: data/raw/{type}/{uid}.json, one full record per file.
 *
 * Resumable: records already on disk are skipped, and each file is written to a temporary name
 * and then renamed, so an interrupted run never leaves a half-written file that looks finished.
 */

import { mkdir, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { StapiClient } from "./stapi";

/** The STAPI types the site needs. Small types come first so a run gives quick feedback. */
export const SNAPSHOT_TYPES = [
  "series",
  "season",
  "movie",
  "episode",
  "species",
  "spacecraftClass",
  "organization",
  "spacecraft",
  "character",
  "performer",
] as const;

/** STAPI uids are letters and digits (e.g. EPMA0000000845); anything else can't be a file name. */
const SAFE_UID = /^[A-Za-z0-9]+$/;

export interface SnapshotOptions {
  client: StapiClient;
  outDir: string;
  types?: readonly string[];
  /** Download at most this many records per type (for quick dev runs). */
  limit?: number;
  /**
   * Requests in flight at once. STAPI takes over a second to answer, so one at a time would
   * take hours; the client's throttle still caps the total rate. Default 5.
   */
  concurrency?: number;
  log?: (line: string) => void;
}

export interface TypeSummary {
  type: string;
  listed: number;
  /** Already on disk from an earlier run. */
  skipped: number;
  downloaded: number;
  /** Listed by search, but the full record came back empty. */
  missing: string[];
  failed: { uid: string; error: string }[];
}

export async function runSnapshot({
  client,
  outDir,
  types = SNAPSHOT_TYPES,
  limit,
  concurrency = 5,
  log = () => {},
}: SnapshotOptions): Promise<TypeSummary[]> {
  const summaries: TypeSummary[] = [];

  for (const type of types) {
    const dir = path.join(outDir, type);
    await mkdir(dir, { recursive: true });
    const onDisk = new Set(
      (await readdir(dir)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)),
    );

    // A Set, because a record can show up twice if STAPI's data shifts between pages.
    const uids = new Set<string>();
    for await (const record of client.searchAll(type, { limit })) uids.add(record.uid);

    const todo = [...uids].filter((uid) => !onDisk.has(uid));
    const summary: TypeSummary = {
      type,
      listed: uids.size,
      skipped: uids.size - todo.length,
      downloaded: 0,
      missing: [],
      failed: [],
    };
    summaries.push(summary);
    log(`${type}: ${summary.listed} listed, ${summary.skipped} on disk, ${todo.length} to fetch`);

    let done = 0;
    await forEachConcurrent(todo, concurrency, async (uid) => {
      try {
        if (!SAFE_UID.test(uid)) throw new Error("uid is not a safe file name");
        const record = await client.getRecord(type, uid);
        if (record === null) {
          summary.missing.push(uid);
        } else {
          const file = path.join(dir, `${uid}.json`);
          await writeFile(`${file}.tmp`, JSON.stringify(record, null, 2) + "\n");
          await rename(`${file}.tmp`, file);
          summary.downloaded++;
        }
      } catch (err) {
        summary.failed.push({ uid, error: (err as Error).message });
      }
      done++;
      if (done % 100 === 0 && done < todo.length) log(`  ${type}: ${done}/${todo.length}`);
    });

    log(
      `  ${type}: done (${summary.downloaded} downloaded, ` +
        `${summary.missing.length} missing, ${summary.failed.length} failed)`,
    );
  }

  return summaries;
}

/** Runs `fn` over `items` with at most `concurrency` calls in flight. */
export async function forEachConcurrent<T>(
  items: readonly T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const worker = async () => {
    while (next < items.length) await fn(items[next++]);
  };
  const workers = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: workers }, worker));
}
