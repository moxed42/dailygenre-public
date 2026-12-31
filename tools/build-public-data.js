#!/usr/bin/env node
/**
 * build-public-data.js — generates the public genres_data.json from the
 * personal dataset.
 *
 * The personal dataset (Discord nicknames, private notes, personal ratings
 * and rankings, pending queues, taste readings, veto picks, …) is NEVER
 * committed to this repo. This script reads it from a local path and writes
 * the curated public copy to the repo root.
 *
 * The public site (genres.moxed.net) is a read-only window into the diary:
 * today's pull, the last seven days, and the library. It shows no ratings,
 * no rank order, and no personal song scores — hence the strips below.
 *
 * Usage:
 *   node tools/build-public-data.js [path/to/personal/genres_data.json]
 *
 * With no argument it defaults to the sibling personal clone at
 * ../dailygenre/genres_data.json (override with DG_PERSONAL_DATA env var).
 *
 * Curation rules live in the constants below — tweak them and re-run.
 * The GitHub Action (.github/workflows/update-public-data.yml) runs this
 * on a schedule against the live personal dataset.
 */

'use strict';

const fs = require('fs');
const path = require('path');

// ---------------------------------------------------------------------------
// Curation rules
// ---------------------------------------------------------------------------

// Entry filtering: an entry is kept only if it passes ALL of these.
const MIN_SONGS = 1;    // require at least this many logged songs
const DROP_VETO = true; // drop "Zanger / Veto" entries (rating === 'zanger' or status === 'veto')

// Top-level entry fields to strip.
const STRIP_ENTRY_FIELDS = [
  'notes',                       // private notes
  'parse_notes',                 // internal parse state
  'pending_songs',               // internal routing queue
  'suggested_songs',             // internal suggestion list
  'taste_reading',               // personal taste narratives (opt-out)
  'taste_reading_niche_genre_id',
  'taste_reading_predicted_hit',
  'taste_reading_predicted_miss',
  'taste_reading_reacted_count',
  'taste_reading_status',
  'taste_reading_threshold',
  'rating',                      // personal genre ratings — never public
  'rank_order',                  // personal ranking — never public
  'monthly_contender',           // personal monthly pick
  'monthfavorite',               // legacy duplicate of the above
  'monthleastfavorite',          // negative monthly signal (same spirit as veto strip)
  'favoritesong',                // legacy lowercase duplicates of favorite_song/url
  'favoritesongurl',
  'monthlycontender',
  'favoriteartist',
  'favoritesongartwork',
  'date_raw',                    // raw input bookkeeping; date_normalized is canonical
  'rankReviewed',
  'rankReviewedAt',
  'rank_reviewed',
  'rank_reviewed_at',
  'rank_reviewed_source',
  'createdFromRoutingDesk',      // internal provenance
  'createdFromRoutingDeskAt',
  'createdFromSourceGenre',
  'slug',                        // unused by app code
  'identityQueueRolesEnabled',   // runtime flags, re-derived by the app
  'identityRolesSource',
];

// Song-level fields to strip. These appear not only in songs_listened but in
// ANY nested track-shaped object (identity.seminalTrack, media_touchstones[],
// albumDive.slots[], …), so they are removed recursively at every depth.
const STRIP_SONG_FIELDS = [
  'recommendedBy',               // Discord nicknames
  '_bulkRow',
  '__levelUpParentKey',
  '__bulkIdentityRoleSpecified',
  '__bulkIdentityRoleIgnored',
  '_pendingGenreTag',
  'identityIndex',               // runtime index, recomputed by the app
  'spotifyMetadataFetched',      // internal bookkeeping
  'spotifyMetadataFetchedAt',
  // Personal numeric ratings and reactions — never public.
  'score',
  'reaction',
  // Internal role/level-up bookkeeping (the queue-role system).
  'role',
  'levelUpParentKey',
  'levelUpParentTitle',
  'levelUpParentArtist',
  'levelUpParentUrl',
  'promotedFrom',
  'promotedFromFit',
  'originFit',
  'nominatedFit',
  'isAdd',
  'isPromote',
  'isIdentityTrack',
];

// Union of everything that must never appear at any depth in the public data.
const STRIP_ALL_FIELDS = new Set([...STRIP_ENTRY_FIELDS, ...STRIP_SONG_FIELDS]);

/**
 * Recursively delete every forbidden key at any depth. Track-shaped objects
 * are nested in several places (songs_listened, identity.seminalTrack,
 * identity.mediaTouchstones, seminal_song, media_touchstones, albumDive.slots),
 * so a path-specific stripper would miss leaks — this does not.
 */
function stripDeep(value, stats) {
  if (Array.isArray(value)) {
    for (const item of value) stripDeep(item, stats);
    return value;
  }
  if (value && typeof value === 'object') {
    for (const key of Object.keys(value)) {
      if (STRIP_ALL_FIELDS.has(key)) {
        delete value[key];
        stats.stripped += 1;
      } else {
        stripDeep(value[key], stats);
      }
    }
  }
  return value;
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

function resolveSource(argv) {
  if (argv[2]) return path.resolve(argv[2]);
  if (process.env.DG_PERSONAL_DATA) return path.resolve(process.env.DG_PERSONAL_DATA);
  return path.resolve(__dirname, '..', '..', 'dailygenre', 'genres_data.json');
}

function main() {
  const source = resolveSource(process.argv);
  const outPath = path.resolve(__dirname, '..', 'genres_data.json');

  if (!fs.existsSync(source)) {
    console.error(`Personal data file not found: ${source}`);
    console.error('Pass a path as argv[2] or set DG_PERSONAL_DATA.');
    process.exit(1);
  }

  const raw = fs.readFileSync(source, 'utf8');
  const entries = JSON.parse(raw);
  if (!Array.isArray(entries)) {
    console.error('Expected genres_data.json to be an array.');
    process.exit(1);
  }

  const stats = {
    entriesIn: entries.length,
    droppedVeto: 0,
    droppedTooFewSongs: 0,
    entriesOut: 0,
    songsIn: 0,
    songsOut: 0,
    stripped: 0,
  };

  const kept = [];
  for (const entry of entries) {
    const songs = Array.isArray(entry.songs_listened) ? entry.songs_listened : [];
    stats.songsIn += songs.length;

    if (DROP_VETO && (entry.rating === 'zanger' || entry.status === 'veto')) {
      stats.droppedVeto += 1;
      continue;
    }
    if (songs.length < MIN_SONGS) {
      stats.droppedTooFewSongs += 1;
      continue;
    }

    // Deep-copy then strip every forbidden field at any depth (entry level,
    // songs_listened, and all nested track-shaped objects).
    const clean = stripDeep(JSON.parse(JSON.stringify(entry)), stats);
    stats.songsOut += Array.isArray(clean.songs_listened) ? clean.songs_listened.length : 0;

    kept.push(clean);
  }
  stats.entriesOut = kept.length;

  // Compact JSON, matching the source file's format.
  const output = JSON.stringify(kept);
  fs.writeFileSync(outPath, output, 'utf8');

  const kb = n => `${(n / 1024).toFixed(1)} KB`;
  console.log('Public data build report');
  console.log(`  source:            ${source} (${kb(raw.length)})`);
  console.log(`  output:            ${outPath} (${kb(output.length)})`);
  console.log(`  entries:           ${stats.entriesIn} in → ${stats.entriesOut} out`);
  console.log(`    dropped (veto):  ${stats.droppedVeto}`);
  console.log(`    dropped (<${MIN_SONGS} song${MIN_SONGS === 1 ? '' : 's'}): ${stats.droppedTooFewSongs}`);
  console.log(`  songs:             ${stats.songsIn} in → ${stats.songsOut} out`);
  console.log(`  fields stripped:   ${stats.stripped} (all depths)`);

  // Safety net: re-parse the output and verify no forbidden key survives at
  // any depth (key-based, so words inside text values don't false-positive).
  const leaks = [];
  (function check(value, trail) {
    if (Array.isArray(value)) {
      value.forEach((item, i) => check(item, `${trail}[${i}]`));
      return;
    }
    if (value && typeof value === 'object') {
      for (const key of Object.keys(value)) {
        if (STRIP_ALL_FIELDS.has(key)) leaks.push(`${trail}.${key}`);
        check(value[key], `${trail}.${key}`);
      }
    }
  })(JSON.parse(output), '$');
  if (leaks.length > 0) {
    console.error(`\nERROR: ${leaks.length} forbidden field(s) still present, e.g.:`);
    for (const leak of leaks.slice(0, 10)) console.error(`  ${leak}`);
    process.exit(1);
  }
  console.log('  safety check:      OK (no forbidden keys at any depth)');
}

main();