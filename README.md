# Daystrom

A fast, clean Star Trek encyclopedia built for exploring connections: who appears with whom, which
ships belong to which class, and what happened when. It is a personal and portfolio project, built
as a static site from the open [STAPI](https://stapi.co/) data.

- **Fast reading:** every page is plain pre-built HTML, with light and dark themes and no ads.
- **Connections on every page:** appearances, "often appears with", crew, members and sister ships.
- **Explore tools:** a filterable episode guide, a starship registry, an in-universe timeline, A–Z
  lists for every type, and hover previews on links.
- **Instant search** with [Pagefind](https://pagefind.app/), which runs in the browser with no
  search server.

## Quick start

Requires Node.js 22.23 or newer.

```sh
npm install
npm run snapshot -- --limit 20   # download a small sample from STAPI (a few minutes)
npm run dev                      # http://localhost:4321
```

The site builds from a local copy of STAPI (the "snapshot") rather than calling the API on every
page. `--limit 20` downloads at most 20 records per type, which is enough to develop with. The full
snapshot is about 19,000 requests: around 75 minutes and 60–100 MB.

```sh
npm run snapshot                 # full download; safe to stop and rerun, finished records are skipped
```

Search only works in a production build, because its index is made after the site is built:

```sh
npm run build && npm run preview # http://localhost:4321
```

## Scripts

| Command                                         | What it does                                                           |
| ----------------------------------------------- | ---------------------------------------------------------------------- |
| `npm run dev`                                   | Start the dev server (runs `derive` first)                             |
| `npm run build`                                 | Build the site into `dist/` and index it for search (runs `derive` first) |
| `npm run preview`                               | Serve the built `dist/` folder                                         |
| `npm run snapshot -- [--limit N] [--types a,b]` | Download STAPI into `data/raw/` (about 4 requests per second)          |
| `npm run derive`                                | Build the derived views in `data/derived/` from the snapshot           |
| `npm test`                                      | Run the unit tests (vitest)                                            |
| `npm run typecheck`                             | Type-check the TypeScript and Astro files                              |
| `npm run lint`                                  | Lint with ESLint                                                       |
| `npm run format` / `format:check`               | Format with Prettier, or check the formatting                          |

## How it works

```
STAPI ──snapshot──▶ data/raw/{type}/{uid}.json ──derive──▶ data/derived/*.json ──astro build──▶ dist/ ──pagefind──▶ search index
```

1. **Snapshot** (`scripts/snapshot.ts`) downloads full records for series, seasons, episodes,
   films, characters, species, organizations, starships, starship classes and performers. Each
   record includes its relationships.
2. **Derive** (`scripts/derive.ts`) builds the views that need the whole dataset: the episode guide,
   the starship registry, the timeline and co-appearances.
3. **Build** (`src/`) makes one page per record with [Astro](https://astro.build/). Pages exist only
   for records in the snapshot; links to anything else render as plain text, so a partial snapshot
   never has broken links.
4. **Search:** Pagefind indexes the record pages in `dist/`.

STAPI has no prose, only structured facts, so each page is a fact card plus its connections. The
one-line summaries are generated from the data and labelled as generated.

## Project layout

```
scripts/           snapshot and derive scripts, and the STAPI client (scripts/lib/)
data/raw/          the downloaded snapshot (gitignored)
data/derived/      derived views made by `npm run derive`
src/lib/           data loading, formatting, table filters, hover previews and icons
src/layouts/       the site shell (Base) and the record page layout (EntityPage)
src/components/    infobox, links, sections, tables, filters, A–Z lists
src/pages/         one folder per record type, plus the home, guide, timeline and search pages
src/styles/        global.css
tests/             unit tests for the STAPI client, snapshot, derive and filters
mockups/           static layout drafts (not part of the build)
PLAN.md            the project plan and the decisions behind it
```

## Credits and licences

- **Data:** [STAPI](https://stapi.co/), which is derived from
  [Memory Alpha](https://memory-alpha.fandom.com/) and used under its Creative Commons
  Attribution-NonCommercial licence. Daystrom is therefore non-commercial.
- **No Star Trek images.** The coloured bands, icons and starfield backgrounds are generated.
- **Fonts:** Schibsted Grotesk, Source Sans 3 and IBM Plex Mono (SIL Open Font License), served
  by the site through [Fontsource](https://fontsource.org/).
- **Icons:** [Lucide](https://lucide.dev/) (ISC licence).
- **Design:** typography after [Quartz](https://quartz.jzhao.xyz/), with layout ideas from
  [Tolkien Gateway](https://tolkiengateway.net/).

Daystrom is a fan project. It is not affiliated with, endorsed by or sponsored by Paramount, CBS
Studios, Memory Alpha, Fandom or STAPI. Star Trek and related marks are trademarks of their
respective owners.
