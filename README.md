# Daily Genre — public

The public, read-only face of [Daily Genre](https://moxed42.github.io/dailygenre),
living at **https://genres.moxed.net**.

Spin a random genre, browse the listening library, see the rankings and the
stats. That's it — no accounts, no writing, no personal data.

## Relationship to the personal repo

This repo is a curated, sanitized **sibling** of `moxed42/dailygenre` (the
personal listening diary, which stays private-ish and writable). The two
codebases share a common ancestor but have diverged on purpose:

| | personal (`moxed42/dailygenre`) | public (this repo) |
|---|---|---|
| Data | full personal diary | curated dataset (see below) |
| Writing | password → Cloudflare Worker → GitHub commit | **none** (`PUBLIC_MODE`) |
| Data loading | Worker-first, GitHub raw fallback | same-origin `genres_data.json` only |
| Internal tools | Repair Bay, Studio/Review, tools menu | removed |
| Spotify | OAuth, play counts, playlists | metadata lookups + links only |

**Never commit the personal dataset here.** The public `genres_data.json` is
generated, not edited by hand.

## The curated dataset

`tools/build-public-data.js` generates `genres_data.json` from the personal
repo's file (read locally, never committed):

```bash
node tools/build-public-data.js /path/to/personal/genres_data.json
# or: DG_PERSONAL_DATA=/path/to/personal/genres_data.json node tools/build-public-data.js
# default source: ../Genres/genres_data.json (sibling dev clone)
```

Curation rules (constants at the top of the script):

- **Dropped entries:** Zanger/veto picks; genres with fewer than 1 logged song
- **Stripped fields (at every depth):** Discord nicknames (`recommendedBy`),
  private `notes`, `pending_songs`, `suggested_songs`, all `taste_reading*`
  fields, `monthleastfavorite`, internal provenance/bookkeeping fields
- **Kept:** genres, dates, ratings, rank order, songs with scores/reasons/
  roles/level-ups, favorite songs, genre identity (seminal/media), summaries,
  vibes, key artists, album dives, media touchstones

The script ends with a safety check that re-parses its own output and fails
if any forbidden key survived at any depth.

## Read-only guarantees

Three layers, so a visitor can never write anything:

1. **No write path exists** — `performSaveWithPassword` throws `READ_ONLY`
   when `PUBLIC_MODE` is on; the Worker save endpoint and GitHub API writes
   are unreachable from this repo.
2. **Data loading never touches the Worker** — the Worker proxies the
   *personal* dataset; `core/data-load.js` skips it entirely in public mode
   and loads the same-origin curated JSON.
3. **UI is hidden** — `body.public-mode` + `assets/css/public-mode.css` hide
   every editing affordance (save chip, password modal, editor panel, song
   delete/override buttons, rank movers, Spotify personal features).

## Development

```bash
npm install
npm test                  # node --test tests/*.test.js (jsdom-based)
bash tools/build-min.sh   # regenerate .min.js/.min.css after editing sources
bash tools/check-build.sh # syntax + minified-asset sync check
```

Sources are plain `.js`/`.css`; the committed `.min.*` files are what
`index.html` loads. Always run `build-min.sh` then `check-build.sh` before
committing asset changes.

To preview locally:

```bash
python3 -m http.server 8080   # then open http://localhost:8080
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

## Known follow-ups

- Data schema drift in the source (`date_normalized` vs `datenormalized`,
  etc.) is tolerated by the app's runtime normalizer but worth unifying.
- The 5+ MB single JSON payload: the IndexedDB cache + SHA short-circuit
  helps; splitting the dataset or moving to paginated loads is future work.
- Some dead code remains from the removed tools layer (guarded, unreachable);
  a follow-up pass can prune it.