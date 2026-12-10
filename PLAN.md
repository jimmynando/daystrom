# Plan: Daystrom, a faster, more connected Star Trek encyclopedia (portfolio project)

**Status (2026-12-10):** steps 1–8 (the whole MVP) are done and tested on a `--limit 20` sample. What's left is the full snapshot, then a check with real data (see "Verification"). Only a small `--limit 20` snapshot has been downloaded; the full one is still to run. The layout is still a first draft (see "Layout" below).

## Context
Memory Alpha is the main Star Trek fan wiki. It's thorough, but it runs on Fandom, which means it is cluttered with ads, slow, and built around long articles. Its data is hard to browse by *connection*: who appeared with whom, which ships belong to which class, and what happened when.

The goal is a **personal / portfolio** site that is better at two things:
1. **Fast, clean reading:** instant pages, instant search, no clutter, and good typography, with light and dark themes.
2. **Exploring connections:** an episode guide, a starship registry, a timeline, and linked lists on every page ("appears in", "often appears with", "crew", "same class"). There are **no graph visualizations**; that was decided on 2026-12-10.

**Content source:** STAPI (`https://stapi.co/api/v1/rest`), a free Star Trek API that needs no key. I checked it live on 2026-12-10:
- Counts: 860 episodes, 7,571 characters, 1,443 spacecraft, 759 species, 6,822 performers, 578 organizations, 2,502 locations and 12 series.
- Search: `GET /{type}/search?pageNumber=N&pageSize=…` returns lightweight records with a `page.totalPages` count.
- Full records: `GET /{type}?uid=…` returns a full record **with its relationships**. An episode lists its `characters`, `performers`, `writers`, `directors`, `series` and `season`. A character lists its `episodes`, `movies`, `characterSpecies`, `characterRelations` and `organizations`.
- STAPI has **no prose**, only structured facts. Version 1 pages are therefore "fact cards plus connections", not articles. Prose can come later.
- The data has gaps, and some major characters list only a few episodes, so the UI must handle missing fields gracefully.

Project name: **Daystrom**. Project folder: `/home/fernando/repos/daystrom` (avoid "Memory Alpha" and official logos). It will be a new git repo, with work done on a `feat/mvp` branch.

## Approach (and why)
- **Astro + TypeScript**, a static site generator. Every page is built ahead of time as plain HTML, so pages load almost instantly, there's no server to run, and hosting is free (GitHub Pages, Netlify or Cloudflare Pages). JavaScript is shipped only for interactive pieces, which Astro calls "islands". I'm choosing it over Next.js because this site doesn't need a server or a database.
- **One-time data snapshot, not live API calls.** A script downloads STAPI into local JSON files once (resumable and polite, at about 4 requests per second). The site then builds from those files. The builds are fast and work offline, and we don't hammer a free API.
- **Pagefind** handles search. It's a static search library that indexes the built HTML and needs no search server.
- The tooling matches your other repos: npm, `tsx` for scripts, `vitest`, eslint and prettier.

## Project layout
```
daystrom/
  mockups/           # static HTML layout drafts (not part of the build)
  scripts/
    snapshot.ts      # download STAPI → data/raw/{type}/{uid}.json (skips files already on disk)
    derive.ts        # build reverse indexes → data/derived/*.json
    lib/stapi.ts     # fetch client: paging, throttle, retry with backoff
  data/raw/          # gitignored, about 20k JSON files
  data/derived/      # small, committed: episode list, ship registry, timeline, co-appearances
  src/
    lib/data.ts      # load and type raw and derived data for pages
    layouts/Base.astro
    components/      # Infobox, EntityLink, HoverPreview (island), FilterTable (island)
    pages/
      index.astro
      episodes/index.astro, episodes/[uid].astro
      characters/[uid].astro
      species/[uid].astro
      ships/index.astro, ships/[uid].astro, ship-classes/[uid].astro
      series/[uid].astro
      people/[uid].astro         # performers and crew
      timeline.astro
      search.astro
  tests/             # vitest: stapi client and derive functions, with fixture JSON
```

## Steps
1. **Scaffold.** `npm create astro@latest` (minimal template, TypeScript strict), then add eslint, prettier and vitest, and `git init` on `feat/mvp`.
2. **Data client** (`scripts/lib/stapi.ts`). This covers paging through `/search`, getting full records by `uid`, a throttle of about 4 requests per second, retries on 5xx errors and timeouts, and a custom User-Agent with a generic project name.
3. **Snapshot** (`npm run snapshot`). This covers series, seasons, episodes, movies, characters, species, spacecraft, spacecraft classes, organizations and performers (about 18k full records). It saves one file per record and skips files already on disk, so an interrupted run can resume. A full run takes about 1–1.5 hours, once. A `--limit` flag gives quick dev runs.
   STAPI takes about 1.2–1.6 s to answer each request (measured on 2026-12-10), so one request at a time would take about 6.5 hours. The snapshot therefore keeps about 5 requests in flight at once, and the client's shared throttle still caps the total at 4 per second.
   `species`, `spacecraftClass`, `spacecraft` and `performer` use STAPI's **v2** endpoints. v1 `spacecraft` returns HTTP 500 for some ships, and v2 has richer data: performer flags for the newer series, and lists of owners and operators for spacecraft classes. The other types only exist on v1.
   Size, measured from the `--limit 20` run: about 60–100 MB of JSON over about 19,000 requests, most of it episodes. Run it on a network where that's fine; it can be stopped and resumed.
4. **Derive** (`npm run derive`). This builds the views STAPI doesn't provide directly:
   - an episode guide list (series, season, number, air date, in-universe year)
   - character co-appearances (characters who share episodes or movies, with counts). These are built from each episode's and movie's `characters` list, because STAPI's per-character `episodes` lists are incomplete. The top 10 per character are stored as `[uid, count]`, with no names; pages look up names.
   - a ship registry (class, owner, operator, status). There's no separate class → ships index, because v2 class records already include their own `spacecrafts` list.
   - timeline entries (in-universe year and air date for episodes and movies)
   - Files use one JSON entry per line, which keeps them compact and their git diffs readable.
5. **Pages and layout.** Follow the "Layout" section below: a classic wiki look with the Daystrom style (original colors, not copied from the shows). Each entity page has an infobox, linked related entities, and "appears in" lists. Missing data is hidden rather than shown as "null".
   Done for every type: series, episodes, films, characters, species, organizations, ships, ship classes and people (performers and crew), plus the home page, a plain episode guide and the registry table. These are left for later: type icons in the infobox band (Lucide), which is just text for now; and the header search box and attribution page, which are now done (steps 7 and 8).
6. **Explore features:**
   - **Episode guide:** filter by series, season and year, and sort by air date or in-universe date.
   - **Starship registry:** filter by class, owner and status, and click through to each class.
   - **Timeline:** a single page you can switch between in-universe order and broadcast order.
   - Done. All three list pages share one `TableFilters` component: plain TypeScript in an Astro `<script>` tag, with no UI framework. Options that would show nothing are greyed out, filters are saved in the URL so links can be shared, and without JavaScript the full table still shows. The episode guide also filters by in-universe century. Time-travel stories show their year range and are placed by their earliest year (decided on 2026-12-10).
   - Hover previews are done too. Each link carries a one-line `data-preview` built at build time, and one page-wide script shows it as a card on hover or keyboard focus. Links inside tables have no preview.
7. **Search.** Run Pagefind after `astro build`, and add a search box in the header with a keyboard shortcut (`/`).
   Done. `npm run build` runs `pagefind --site dist`. Only record pages are indexed (`data-pagefind-body`), so the big list tables don't match every search. Long link lists have a low weight, and the taglines, infobox titles and pager are left out. The `/search/` page uses Pagefind's Component UI, which is its recommended UI since 1.5, with a "type" filter. Its `--pf-*` colours point at the site's theme variables, so light and dark both work. Search needs a build, so it works with `npm run preview` but not with `npm run dev`.
8. **Attribution page.** STAPI's data is derived from Memory Alpha, which is licensed CC BY-NC. The page credits both, links to them, and states that this is a non-commercial fan project with no affiliation to Paramount.
   Done at `/attribution/`, linked from the sidebar and the footer. It shows the record count and the snapshot date. **To check before deploying:** the exact Memory Alpha licence version. The page says "CC BY-NC" and links to Memory Alpha's copyright page, because that page couldn't be fetched from here (TLS error) to confirm the version.

## Layout (draft, not final)
Draft 1 mockup: `mockups/layout-draft-1.html` (open it in a browser and use the bar at the top to switch pages). It uses sample data that hasn't been checked. It's a throwaway file: only the decisions carry over to the Astro build.

**Decided so far**
- A **classic wiki look**, similar to Wikipedia: a serif title, a table of contents, sections with underlined headings and an infobox. The style is called **Daystrom**, not LCARS.
- **No graphs.** Connections are shown as linked lists and tables.
- Hover previews: resting the pointer on an entity link shows a small summary card.
- A one-line summary at the top of each entity page, generated from the data (STAPI has no prose), and labelled as generated.

- Decided on 2026-12-10, keeping the draft 1 choices: **light** is the default theme, with a dark toggle that's remembered; the **left sidebar** stays (it's hidden on mobile); the **infobox sits beside** the article (and goes on top on mobile); and **crew pages** (writers and directors) are built from the details embedded in episode and movie records, with no staff download.
- Pages exist only for records in the snapshot. A link to anything else shows as plain text, so a partial (`--limit`) snapshot never produces broken links.

**In draft 1 (still open for change)**
- Header: the Daystrom name on the left and a search box (`/` shortcut) on the right.
- A left sidebar for navigation (main sections and series), hidden on mobile.
- Entity pages: the article in the main column and the infobox in its own right column. On mobile the infobox moves to the top.
- List pages (episode guide, registry): filters above a dense, sortable table.
- Home: a welcome line with counts, a large search box, and boxes for browsing by series, browsing by type, a featured episode and exploring.
- Colors: navy header with an amber accent line; light and dark themes.

**Open questions**
1. Should we compare two or three style directions (denser, more spacious, more sci-fi) before deciding?
2. Pages not designed yet: timeline, search results and attribution (species, series and people pages now exist in the build).

## Layout v2 (planned 2026-12-10)
A redesign. It takes its **structure** from [Tolkien Gateway](https://tolkiengateway.net/wiki/Main_Page) and its **typography** from [Quartz](https://quartz.jzhao.xyz/). It copies neither site's logo, artwork or content, and none of Tolkien Gateway's brand colours.

**Decided**
- **Process:** mockup first (`mockups/layout-draft-2.html`, home and article views), review it in the browser, then implement on `feat/layout-v2`.
- **Colours:** Quartz-like neutrals, light and dark, measured from quartz.jzhao.xyz on 2026-12-10:

  | Role | Light | Dark |
  |---|---|---|
  | Page background | `#faf8f8` | `#161618` |
  | Lines and borders | `#e5e5e5` | `#393639` |
  | Muted text | `#727272` | `#7f7f7f` |
  | Body text | `#4e4e4e` | `#d4d4d4` |
  | Headings | `#2b2b2b` | `#ebebec` |
  | Links (blue-grey) | `#284b63` | `#7b97aa` |
  | Secondary accent (sage) | `#587971` | `#84a59d` |

  Series colours stay, but only in the infobox band and the featured cards.
- **Fonts:** Schibsted Grotesk (headings), Source Sans 3 (body; Source Sans Pro's current name) and IBM Plex Mono (registry numbers, stardates and codes like `4×07`). All are OFL-licensed and self-hosted through `@fontsource` packages, with no Google Fonts requests.
- **Background:** a faint starfield, generated as SVG with no image files. It's strongest behind the home page hero.
- **Icons:** Lucide (ISC licence).

**Structure (from Tolkien Gateway)**
- **No header bar or text sidebar.** A narrow left **icon rail** holds the logo, search and menu at the top and the theme toggle at the bottom. Menu opens a drawer with the full navigation. On mobile the rail becomes a top bar.
- **Home:** a centred wordmark with a tagline and a rounded search button (with the `/` hint). Then a grid of **category tiles** (icon, label and count), a **Featured** row (an episode, a character and a ship, as tagged cards), **"Aired on this day"** (episodes and films first aired on today's date, with date tabs; a small script picks today in the browser), an **About** box (counts, snapshot date and attribution), and a **Discover** box of grouped "·" link lists.
- **Article pages:** a large title with a subtitle, and the article with the infobox on its right. A **right column** holds a sticky table of contents and the data details. Sections can collapse (`<details>`, no JavaScript). The infobox has a centred title and centred section dividers, with a generated band and icon instead of an image.

**Built** on `feat/layout-v2`, with these changes from the plan:
- **A–Z index pages** for characters, species, organizations, starship classes, people, films and series, so every home tile has somewhere to go. They aren't search-indexed, and their links skip hover previews to keep large lists small.
- **No "Random page" button.** It would need a list of every page sent to the browser.
- **Build date instead of snapshot date.** "Built <date>" is shown in place of a snapshot date, because the snapshot doesn't record when it was downloaded.
- **Quick search.** The rail's search icon and `/` open a search dialog; without JavaScript the icon is a plain link to `/search/`.

## Images and assets
**The rule:** no copyrighted Star Trek images. STAPI has no images. Screenshots, promo photos, logos and ship renders belong to Paramount. Memory Alpha's images are used there under "fair use" and aren't covered by its CC BY-NC license, so we don't reuse them.

**Version 1 works without images:**
- The infobox drops the "no image" placeholder from draft 1. Instead it shows a generated header: a colored band for the series, plus an icon for the page type (character, ship, episode, species and so on).
- Icons come from a free icon set (Lucide, ISC license, which allows reuse).
- Fonts are free web fonts, chosen during the layout work.
- I'll make a simple text logo and a favicon (browser-tab icon) as SVG unless you bring a logo idea.

**What you can bring (all optional):**
1. A logo idea: a sketch or a "like X" note.
2. Style references: screenshots of sites, palettes or fonts you like. These are for discussion only and won't be put on the site.
3. Portfolio details: a short bio and links for an "About" page.
4. Your own artwork (drawings or renders), which is fine to use.

**Please don't bring** screenshots or official Star Trek art for use on the site.

## Later (not in the MVP)
- Short summaries, either written by you or as attributed Memory Alpha excerpts.
- A spoiler-free mode and a watch tracker.
- Freely licensed photos from Wikimedia Commons (actors, real props and studio models), with each picture's source and license tracked and credited.
- Deployment to Cloudflare Pages or GitHub Pages (I'll ask before deploying).

## Verification
- `npm test`: vitest runs the stapi client (paging, retry and resume, with HTTP mocked) and the derive functions (co-appearances and registry built from fixture JSON).
- `npm run snapshot -- --limit 50 && npm run derive && npm run build` should complete with no errors on a small dataset. After that comes one full snapshot and build.
- `npm run preview`, then manually check:
  - An episode page links to its characters, and back.
  - The episode guide filters work.
  - Search finds "Enterprise" and "Picard".
  - Hover previews appear on entity links.
  - A Lighthouse run on an entity page scores performance ≥ 95.
- `npm run lint` and `astro check` (type checking) should be clean.
- I'll report honestly what passed, what failed and what I skipped. I won't commit anything without your OK.
