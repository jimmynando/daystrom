/**
 * npm run derive
 *
 * Reads the snapshot in data/raw/ and writes the derived views to data/derived/.
 * Works on a partial snapshot (e.g. `npm run snapshot -- --limit 20`) too.
 */

import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  deriveCoAppearances,
  deriveEpisodes,
  deriveRegistry,
  deriveTimeline,
  toJsonLines,
} from "./lib/derive";
import type { StapiRecord } from "./lib/stapi";

const root = path.join(import.meta.dirname, "..");
const rawDir = path.join(root, "data", "raw");
const outDir = path.join(root, "data", "derived");

async function readRecords(type: string): Promise<StapiRecord[]> {
  const dir = path.join(rawDir, type);
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.endsWith(".json"));
  } catch {
    console.warn(`No ${path.relative(root, dir)}/ yet: run \`npm run snapshot\` first.`);
    return [];
  }
  return Promise.all(
    files.map(async (f) => JSON.parse(await readFile(path.join(dir, f), "utf8")) as StapiRecord),
  );
}

const [episodes, movies, spacecraft] = await Promise.all(
  ["episode", "movie", "spacecraft"].map(readRecords),
);
console.log(
  `Read ${episodes.length} episodes, ${movies.length} movies, ${spacecraft.length} spacecraft.`,
);

const outputs: [file: string, data: unknown[] | Record<string, unknown>][] = [
  ["episodes.json", deriveEpisodes(episodes)],
  ["co-appearances.json", deriveCoAppearances([...episodes, ...movies])],
  ["registry.json", deriveRegistry(spacecraft)],
  ["timeline.json", deriveTimeline(episodes, movies)],
];

await mkdir(outDir, { recursive: true });
for (const [file, data] of outputs) {
  const text = toJsonLines(data);
  await writeFile(path.join(outDir, file), text);
  const entries = Array.isArray(data) ? data.length : Object.keys(data).length;
  const kb = (Buffer.byteLength(text) / 1024).toFixed(1);
  console.log(`  ${path.join("data/derived", file)}: ${entries} entries, ${kb} KB`);
}
