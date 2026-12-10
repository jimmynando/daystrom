/**
 * npm run snapshot [-- --limit N] [-- --types episode,series] [-- --concurrency N]
 *
 * Downloads STAPI into data/raw/. Safe to stop and rerun: finished records are skipped.
 */

import path from "node:path";
import { parseArgs } from "node:util";
import { runSnapshot, SNAPSHOT_TYPES } from "./lib/snapshot";
import { createStapiClient } from "./lib/stapi";

const USAGE = `Usage: npm run snapshot -- [--limit N] [--types a,b] [--concurrency N]

  --limit N         download at most N records per type (quick dev runs)
  --types a,b       only these types (default: all)
                    ${SNAPSHOT_TYPES.join(", ")}
  --concurrency N   requests in flight at once (default 5; total rate stays at 4/s)`;

function fail(message: string): never {
  console.error(`${message}\n\n${USAGE}`);
  process.exit(2);
}

function positiveInt(name: string, value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const n = Number(value);
  if (!Number.isInteger(n) || n < 1) fail(`--${name} must be a whole number of at least 1`);
  return n;
}

const { values } = (() => {
  try {
    return parseArgs({
      options: {
        limit: { type: "string" },
        types: { type: "string" },
        concurrency: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
    });
  } catch (err) {
    fail((err as Error).message);
  }
})();

if (values.help) {
  console.log(USAGE);
  process.exit(0);
}

const limit = positiveInt("limit", values.limit);
const concurrency = positiveInt("concurrency", values.concurrency);
const types = values.types?.split(",").map((t) => t.trim());
const unknown = types?.filter((t) => !(SNAPSHOT_TYPES as readonly string[]).includes(t));
if (unknown?.length) fail(`Unknown type(s): ${unknown.join(", ")}`);

const outDir = path.join(import.meta.dirname, "..", "data", "raw");
const started = Date.now();
console.log(
  `Snapshot → ${path.relative(process.cwd(), outDir)}${limit ? ` (limit ${limit})` : ""}`,
);

const summaries = await runSnapshot({
  client: createStapiClient(),
  outDir,
  types,
  limit,
  concurrency,
  log: console.log,
});

const total = (key: "downloaded" | "skipped") => summaries.reduce((n, s) => n + s[key], 0);
const missing = summaries.flatMap((s) => s.missing.map((uid) => `${s.type}/${uid}`));
const failed = summaries.flatMap((s) => s.failed.map((f) => `${s.type}/${f.uid}: ${f.error}`));
const minutes = ((Date.now() - started) / 60_000).toFixed(1);

console.log(
  `\nDone in ${minutes} min: ${total("downloaded")} downloaded, ${total("skipped")} already ` +
    `on disk, ${missing.length} missing, ${failed.length} failed.`,
);
if (missing.length) console.log(`Missing (STAPI returned no record): ${missing.join(", ")}`);
if (failed.length) {
  console.error(`Failed:\n  ${failed.slice(0, 20).join("\n  ")}`);
  if (failed.length > 20) console.error(`  …and ${failed.length - 20} more`);
  console.error("Run the same command again to retry; finished records are skipped.");
  process.exitCode = 1;
}
