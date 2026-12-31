# Daily Genre — public

The public, read-only face of [Daily Genre](https://moxed42.github.io/dailygenre),
living at **https://genres.moxed.net**.

One genre a day, logged with love. The site opens with **today's pull** —
whatever was spun and saved on the personal diary site — followed by the
last seven days and the full library. No accounts, no writing, no rankings.

## What the public site shows

- **Today's pull** — the genre logged today on the personal site, revealed
  with a slot-machine reel. If nothing has been logged today, it shows the
  most recent pull, labeled with its date.
- **The week so far** — one genre per day for the last seven days.
- **Catalog** — every curated genre, searchable by name, family, artist, or
  alias, each opening a detail page: vibe, summary, key artists, the songs
  that made the genre stick (with the diary's own reasons and Spotify
  links), album dives, seminal tracks, and media touchstones.

## Design

The public site uses its own "Crate" design language (it is deliberately
*not* a clone of the personal app's look): deep pine ground, sand accent,
Space Grotesk for voice, JetBrains Mono for catalog data. Genres are treated
as artifacts in a catalog — numbered (DG-048), shelved (the week strip), and
sleeve-fanned (the hero). The one animated moment is the daily-pull reel;
everything else stays quiet. Design exploration mockups live in the
workspace `mockups/` folder (not committed).

## What it never shows

Personal ratings, rank order, monthly picks, song scores/reactions, Discord
nicknames, private notes, taste readings, veto picks. The curated dataset
is generated, never hand-edited, and the build script fails if any forbidden
field survives at any depth.

## Relationship to the personal repo

This repo is a curated, sanitized **sibling** of `moxed42/dailygenre` (the
personal listening diary, which stays private-ish and writable). The two
codebases share a common ancestor but have diverged on purpose:

| | personal (`moxed42/dailygenre`) | public (this repo) |
|---|---|---|
| Data | full personal diary | curated dataset (see below) |
| Writing | password → Cloudflare Worker → GitHub commit | **none** |
| Data loading | Worker-first, GitHub raw fallback | same-origin `genres_data.json` + IndexedDB cache |
| App | full diary app (spin, listen, ranks, tools…) | small read-only app (hero, week, library) |

**Never commit the personal dataset here.** The public `genres_data.json` is
generated, not edited by hand.

## The curated dataset

`tools/build-public-data.js` generates `genres_data.json` from the personal
repo's file (read locally, never committed):

```bash
node tools/build-public-data.js /path/to/personal/genres_data.json
# or: DG_PERSONAL_DATA=/path/to/personal/genres_data.json node tools/build-public-data.js
# default source: ../dailygenre/genres_data.json (sibling personal clone)
```

Curation rules (constants at the top of the script):

- **Dropped entries:** Zanger/veto picks; genres with fewer than 1 logged song
- **Stripped fields (at every depth):** personal `rating` and `rank_order`,
  monthly picks, song `score`/`reaction`, internal role/level-up bookkeeping,
  Discord nicknames (`recommendedBy`), private `notes`, `pending_songs`,
  `suggested_songs`, all `taste_reading*` fields, raw date bookkeeping, and
  internal provenance fields
- **Kept:** genres, families, logged dates, summaries, vibes, key artists,
  aliases, songs with reasons/artwork/Spotify links, favorite song, album
  dives, seminal tracks, media touchstones

The script ends with a safety check that re-parses its own output and fails
if any forbidden key survived at any depth.

## Keeping it in sync

`.github/workflows/update-public-data.yml` fetches the personal repo's
`genres_data.json`, re-runs the curation script, and commits the result if
anything changed. It runs:

- on a schedule (every 30 minutes),
- manually (Actions tab → "Update public data" → Run workflow),
- on a `repository_dispatch` event of type `personal-data-updated` (hooked
  up for a future instant-update trigger from the personal save Worker).

So a spin saved on the personal site appears here within about half an hour.

## Read-only guarantees

1. **No write path exists** — the app only ever fetches; there is no save
   code, no password flow, and no Worker endpoint in this repo.
2. **Data loading never touches the Worker** — the public site loads the
   same-origin curated JSON only.
3. **The dataset is generated** — hand edits to `genres_data.json` are
   overwritten by the next scheduled rebuild.

## Development

The app is plain HTML/CSS/JS — no bundler, no framework, no build step.
To preview locally:

```bash
python -m http.server 8080   # then open http://localhost:8080
```

## Deployment

GitHub Pages, deploy from `main` (root). The `CNAME` file pins the custom
domain.

One-time DNS setup (GoDaddy, where `moxed.net` nameservers live):

| Type | Name | Value |
|------|------|-------|
| CNAME | `genres` | `moxed42.github.io` |

Then in the repo's GitHub settings → Pages → Custom domain: `genres.moxed.net`
(enforce HTTPS once the certificate provisions).