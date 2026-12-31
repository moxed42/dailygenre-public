/* Daily Genre — public (genres.moxed.net)
 *
 * A read-only catalog of the personal Daily Genre diary. No accounts, no
 * writing, no rankings: today's pull, the week so far, and the catalog.
 *
 * Data: same-origin genres_data.json, curated by tools/build-public-data.js
 * and refreshed by .github/workflows/update-public-data.yml. Cached in
 * IndexedDB with stale-while-revalidate so repeat visits are instant.
 */

'use strict';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

const $ = (sel, root = document) => root.querySelector(sel);

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[c]));
}

// Only http(s) URLs are ever rendered as links/images — the source data
// contains junk values in some URL fields.
function safeUrl(value) {
  const s = String(value ?? '').trim();
  return /^https?:\/\//i.test(s) ? s : null;
}

function spotifyLink(item) {
  if (!item || typeof item !== 'object') return null;
  return (
    safeUrl(item.spotifyUrl) ||
    safeUrl(item.spotifyTrackUrl) ||
    safeUrl(item.spotifyAlbumUrl) ||
    safeUrl(item.url)
  );
}

function dateKeyOf(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, '0'),
    String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

function localToday() {
  return dateKeyOf(new Date());
}

function formatDate(key) {
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(key ?? '');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Compact catalog-stamp date for the shelf and catalog table: "Dec 31".
function formatStamp(key) {
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(key ?? '');
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

// Mono shelf date: "12/31".
function formatShelfDate(key) {
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(key ?? '');
  return `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}`;
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// Catalog number: DG-048. Falls back to the raw id for non-numeric ids.
function catalogNo(genre) {
  const id = String(genre?.id ?? '');
  return /^\d+$/.test(id) ? `DG-${id.padStart(3, '0')}` : `DG-${id}`;
}

// Swap a failed artwork image for a neutral sleeve placeholder.
window.dgArtFail = function dgArtFail(img) {
  const ph = document.createElement('div');
  const base = img.getAttribute('data-ph') || 'song-art-ph';
  ph.className = base + (img.className ? ` ${img.className}` : '');
  ph.setAttribute('aria-hidden', 'true');
  img.replaceWith(ph);
};

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

let DATA = [];
let BY_ID = new Map();
let revealDone = false; // the slot-machine reveal plays once per page load
let revealRunning = false; // a reveal is in flight; don't start a second one
let libraryShown = 60;

// ---------------------------------------------------------------------------
// IndexedDB cache (stale-while-revalidate)
// ---------------------------------------------------------------------------

const cache = (() => {
  const DB_NAME = 'dg-public';
  const STORE = 'kv';

  function open() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(DB_NAME, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return {
    async get(key) {
      const db = await open();
      try {
        return await new Promise((resolve, reject) => {
          const request = db.transaction(STORE, 'readonly').objectStore(STORE).get(key);
          request.onsuccess = () => resolve(request.result ?? null);
          request.onerror = () => reject(request.error);
        });
      } finally {
        db.close();
      }
    },
    async set(key, value) {
      const db = await open();
      try {
        await new Promise((resolve, reject) => {
          const tx = db.transaction(STORE, 'readwrite');
          tx.objectStore(STORE).put(value, key);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
  };
})();

// ---------------------------------------------------------------------------
// diary logic: what counts as a logged pull, today's pull, the week
// ---------------------------------------------------------------------------

function loggedDate(genre) {
  return String(genre?.date_normalized ?? '').slice(0, 10);
}

function isLogged(genre) {
  const status = String(genre?.status ?? '').toLowerCase();
  return (
    (status === 'listened' || status === 'in_progress' || status === 'in-progress') &&
    !!loggedDate(genre)
  );
}

function byName(a, b) {
  return String(a.genre ?? '').localeCompare(String(b.genre ?? ''));
}

function loggedGenres() {
  return DATA.filter(isLogged);
}

// Today's pull: a genre logged today (visitor's local date). If none — the
// diary hasn't been updated today — fall back to the most recent logged
// genre, clearly labeled with its date.
function todaysPull() {
  const logged = loggedGenres();
  if (!logged.length) return null;
  const today = localToday();
  const todays = logged.filter((g) => loggedDate(g) === today).sort(byName);
  if (todays.length) return { genre: todays[0], isToday: true };
  const recent = [...logged].sort(
    (a, b) => loggedDate(b).localeCompare(loggedDate(a)) || byName(a, b),
  )[0];
  return { genre: recent, isToday: false };
}

function lastSevenDays() {
  const days = [];
  const now = new Date();
  for (let i = 6; i >= 0; i -= 1) {
    days.push(dateKeyOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)));
  }
  return days;
}

function latestDiaryDate() {
  return loggedGenres().reduce((latest, g) => {
    const d = loggedDate(g);
    return d > latest ? d : latest;
  }, '');
}

// ---------------------------------------------------------------------------
// rendering: shared pieces
// ---------------------------------------------------------------------------

function songRowHtml(song) {
  const title = song.title || song.track || 'Unknown title';
  const artist =
    song.artist ||
    (Array.isArray(song.artists) ? song.artists.join(', ') : '') ||
    'Unknown artist';
  const art = safeUrl(song.artwork);
  const link = spotifyLink(song);
  const duration = formatDuration(song.durationMs);
  const metaParts = [];
  if (song.album) metaParts.push(esc(song.album));
  if (song.releaseYear) metaParts.push(esc(song.releaseYear));

  return `<div class="song-row">
    ${art
      ? `<img src="${esc(art)}" alt="" loading="lazy" data-ph="song-art-ph" onerror="dgArtFail(this)">`
      : '<div class="song-art-ph" aria-hidden="true"></div>'}
    <div>
      <div class="song-title">${esc(title)} <span class="song-artist">— ${esc(artist)}</span></div>
      ${metaParts.length ? `<div class="song-meta">${metaParts[0]}${metaParts[1] ? ` (${metaParts[1]})` : ''}</div>` : ''}
      ${song.reason ? `<p class="song-reason">${esc(song.reason)}</p>` : ''}
    </div>
    <div class="song-side">
      ${duration ? `<span class="dur">${duration}</span>` : ''}
      ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">spotify</a>` : ''}
    </div>
  </div>`;
}

function songListHtml(songs) {
  if (!Array.isArray(songs) || !songs.length) return '';
  return `<div class="song-list">${songs.map(songRowHtml).join('')}</div>`;
}

function seminalHtml(genre, { open = false } = {}) {
  const fromIdentity =
    genre.identity && genre.identity.seminalTrack &&
    Object.keys(genre.identity.seminalTrack).length
      ? genre.identity.seminalTrack
      : null;
  const track =
    fromIdentity ||
    (genre.seminal_song && Object.keys(genre.seminal_song).length ? genre.seminal_song : null);
  if (!track) return '';
  const link = spotifyLink(track);
  return `<details class="detail-section"${open ? ' open' : ''}>
    <summary class="dive-summary"><h3 class="inline">Seminal track</h3></summary>
    <div class="song-title">${esc(track.title || '')} <span class="song-artist">— ${esc(track.artist || '')}</span></div>
    ${track.reason ? `<p class="song-reason">${esc(track.reason)}</p>` : ''}
    ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">spotify</a>` : ''}
  </details>`;
}

function mediaHtml(genre) {
  const fromIdentity =
    genre.identity && Array.isArray(genre.identity.mediaTouchstones) && genre.identity.mediaTouchstones.length
      ? genre.identity.mediaTouchstones
      : null;
  const items = fromIdentity || (Array.isArray(genre.media_touchstones) ? genre.media_touchstones : []);
  if (!items.length) return '';
  const rows = items
    .map((m) => {
      const link = spotifyLink(m) || safeUrl(m.url);
      const type = m.mediaType ? ` <span class="media-type">${esc(m.mediaType)}</span>` : '';
      return `<li class="media-item">
        <div class="media-title">${esc(m.mediaTitle || m.title || '')}${type}</div>
        ${m.reason ? `<p class="song-reason">${esc(m.reason)}</p>` : ''}
        ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">open link</a>` : ''}
      </li>`;
    })
    .join('');
  return `<section class="detail-section">
    <h3>Media touchstones</h3>
    <ul class="media-list">${rows}</ul>
  </section>`;
}

function diveHtml(genre, { open = false } = {}) {
  const dive = genre.albumDive;
  if (!dive || dive.enabled === false || !Array.isArray(dive.slots) || !dive.slots.length) return '';
  const slots = dive.slots
    .map((slot) => {
      const art = safeUrl(slot.albumArt) || safeUrl(slot.manualAlbumArt);
      const link = spotifyLink(slot);
      const tracks =
        Array.isArray(slot.tracks) && slot.tracks.length
          ? `<details class="dive-tracks"><summary>${slot.tracks.length} tracks</summary><ol>${slot.tracks
              .map((t) => {
                const trackLink = spotifyLink(t);
                return `<li>${esc(t.title || '')}${t.artist ? ` — ${esc(t.artist)}` : ''}${
                  trackLink ? ` <a href="${esc(trackLink)}" target="_blank" rel="noopener">open</a>` : ''
                }</li>`;
              })
              .join('')}</ol></details>`
          : '';
      return `<div class="dive-slot">
        ${art
          ? `<img src="${esc(art)}" alt="" loading="lazy" data-ph="dive-art-ph" onerror="dgArtFail(this)">`
          : '<div class="dive-art-ph" aria-hidden="true"></div>'}
        <div>
          <div class="dive-album">${esc(slot.album || 'Untitled')} <span class="dive-artist">— ${esc(slot.artist || '')}${slot.year ? ` (${esc(slot.year)})` : ''}</span></div>
          ${slot.label ? `<div class="song-meta">${esc(slot.label)}</div>` : ''}
          ${slot.rationale ? `<p class="dive-reason">${esc(slot.rationale)}</p>` : ''}
          ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">open album</a>` : ''}
          ${tracks}
        </div>
      </div>`;
    })
    .join('');
  return `<details class="detail-section dive-grid-wrap"${open ? ' open' : ''}>
    <summary class="dive-summary"><h3 class="inline">Album dive</h3></summary>
    ${dive.summary ? `<p class="summary">${esc(dive.summary)}</p>` : ''}
    ${dive.verdict ? `<p class="song-reason">${esc(dive.verdict)}</p>` : ''}
    <div class="dive-grid">${slots}</div>
  </details>`;
}

function favoriteHtml(genre) {
  if (!genre.favorite_song) return '';
  const link = safeUrl(genre.favorite_song_url);
  return `<section class="detail-section">
    <h3>Favorite song</h3>
    <div class="song-title">${esc(genre.favorite_song)}</div>
    ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">spotify</a>` : ''}
  </section>`;
}

// The fanned sleeve stack for the hero: up to two real artworks from the
// day's genre, plus a CSS record disc to complete the fan.
function sleevesHtml(genre) {
  const songs = Array.isArray(genre.songs_listened) ? genre.songs_listened : [];
  const arts = songs
    .map((s) => safeUrl(s.artwork))
    .filter(Boolean)
    .slice(0, 2);
  const imgs = arts
    .map(
      (art, i) =>
        `<img class="s${i + 1}" src="${esc(art)}" alt="" loading="lazy" data-ph="sleeve-css" onerror="dgArtFail(this)">`,
    )
    .join('');
  return `<div class="sleeves" aria-hidden="true">${imgs}<div class="sleeve-css s${arts.length + 1}"></div></div>`;
}

// ---------------------------------------------------------------------------
// rendering: home view (hero, week, catalog)
// ---------------------------------------------------------------------------

function heroCardHtml(pull) {
  const g = pull.genre;
  const date = loggedDate(g);
  const when = pull.isToday
    ? `today's pull, ${formatDate(date)}`
    : `last pull, ${formatDate(date)}`;
  const songs = Array.isArray(g.songs_listened) ? g.songs_listened : [];
  const heroSongs = songs.slice(0, 5);
  const moreCount = songs.length - heroSongs.length;

  return `<div class="hero-grid">
    <div>
      <div class="cat-line"><span>${esc(catalogNo(g))}</span><span class="when">${esc(when)}</span></div>
      <h1 class="genre-title">${esc(g.genre || 'Unknown genre')}</h1>
      ${g.category_path ? `<div class="family">${esc(g.category_path)}</div>` : ''}
      ${g.vibe ? `<p class="vibe">${esc(g.vibe)}</p>` : ''}
      ${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ''}
      <div class="actions">
        <a class="btn btn-solid" href="#genre=${encodeURIComponent(String(g.id))}">Open the genre page</a>
        <a class="btn btn-line" href="#library">Browse the catalog</a>
      </div>
    </div>
    ${sleevesHtml(g)}
  </div>
  ${heroSongs.length ? `<div class="block-head" style="border-top: 1px solid var(--hairline); padding-top: 26px; margin-top: 8px;">
      <h2>Songs that made it stick</h2>
    </div>
    ${songListHtml(heroSongs)}
    ${moreCount > 0 ? `<p class="more-note">${moreCount} more song${moreCount === 1 ? '' : 's'} on the full genre page.</p>` : ''}` : ''}
  ${diveHtml(g)}
  ${seminalHtml(g)}
  ${mediaHtml(g)}`;
}

function renderHero() {
  const pull = todaysPull();
  const hero = $('#hero');
  const card = $('#pull-card');

  if (!DATA.length) {
    $('#reel').hidden = true;
    card.hidden = false;
    card.innerHTML = '<p class="loading-note">Loading the diary…</p>';
    return;
  }

  if (!pull) {
    $('#reel').hidden = true;
    card.hidden = false;
    card.innerHTML = '<p class="loading-note">No pulls logged yet.</p>';
    return;
  }

  if (revealRunning) return; // let the in-flight reel land; it re-reads the diary at the end

  if (revealDone) {
    $('#reel').hidden = true;
    card.hidden = false;
    card.innerHTML = heroCardHtml(pull);
    return;
  }

  playReveal(pull);
}

function playReveal(pull) {
  const reel = $('#reel');
  const track = $('#reel-track');
  const card = $('#pull-card');
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const pool = DATA.map((g) => String(g.genre ?? '')).filter(Boolean);

  if (reduced || pool.length < 5) {
    revealDone = true;
    reel.hidden = true;
    card.hidden = false;
    card.innerHTML = heroCardHtml(pull);
    return;
  }

  revealRunning = true;
  reel.hidden = false;
  card.hidden = true;

  const chips = [];
  for (let i = 0; i < 26; i += 1) chips.push(pool[Math.floor(Math.random() * pool.length)]);
  const targetIndex = chips.length;
  chips.push(pull.genre.genre || 'Unknown genre');
  for (let i = 0; i < 12; i += 1) chips.push(pool[Math.floor(Math.random() * pool.length)]);
  track.innerHTML = chips.map((c) => `<div class="reel-chip">${esc(c)}</div>`).join('');

  let finished = false;
  let animation = null;
  const finish = () => {
    if (finished) return;
    finished = true;
    revealRunning = false;
    try {
      if (animation) animation.finish();
    } catch (error) {
      /* already finished or cancelled */
    }
    revealDone = true;
    reel.hidden = true;
    card.hidden = false;
    // Re-read the diary at landing time: the fresh fetch may have landed
    // mid-reveal, and the card should show what the diary says now.
    const current = todaysPull();
    card.innerHTML = current
      ? heroCardHtml(current)
      : '<p class="loading-note">No pulls logged yet.</p>';
  };

  requestAnimationFrame(() => {
    const chip = track.children[targetIndex];
    if (!chip) {
      finish();
      return;
    }
    const offset = -(chip.offsetLeft + chip.offsetWidth / 2 - track.parentElement.clientWidth / 2);
    animation = track.animate(
      [{ transform: 'translateX(0px)' }, { transform: `translateX(${offset}px)` }],
      { duration: 2800, easing: 'cubic-bezier(0.10, 0.78, 0.16, 1)', fill: 'forwards' },
    );
    animation.onfinish = finish;
    setTimeout(finish, 3600); // safety net if onfinish never fires
  });

  reel.addEventListener('click', finish, { once: true });
}

function renderWeek() {
  const strip = $('#week-strip');
  if (!strip) return;
  if (!DATA.length) {
    strip.innerHTML = '<p class="loading-note">Loading…</p>';
    return;
  }

  const byDate = new Map();
  for (const g of loggedGenres()) {
    const d = loggedDate(g);
    if (!byDate.has(d)) byDate.set(d, []);
    byDate.get(d).push(g);
  }

  const today = localToday();
  const days = lastSevenDays();
  strip.innerHTML = days
    .map((day) => {
      const items = (byDate.get(day) || []).sort(byName);
      const g = items[0];
      const label = formatShelfDate(day);
      if (!g) {
        return `<div class="spine empty">
          <span class="d">${esc(label)}</span>
          <span class="g">—</span>
        </div>`;
      }
      return `<a class="spine${day === today ? ' today' : ''}" href="#genre=${encodeURIComponent(String(g.id))}">
        <span class="d">${esc(label)}</span>
        <span class="g">${esc(g.genre)}</span>
        ${items.length > 1 ? `<span class="more">+${items.length - 1} more</span>` : ''}
      </a>`;
    })
    .join('');

  // A fully empty week reads as broken; say what actually happened instead.
  const allEmpty = days.every((day) => !(byDate.get(day) || []).length);
  let note = $('#week-empty-note');
  if (allEmpty) {
    const latest = latestDiaryDate();
    const text = latest
      ? `No pulls in the last seven days. The last one was ${formatDate(latest)}.`
      : 'No pulls logged yet.';
    if (!note) {
      note = document.createElement('p');
      note.id = 'week-empty-note';
      note.className = 'section-note';
      strip.after(note);
    }
    note.textContent = text;
  } else if (note) {
    note.remove();
  }
}

function libraryMatches(query) {
  if (!query) return DATA;
  const q = query.toLowerCase();
  return DATA.filter((g) => {
    const haystack = [
      g.genre,
      g.category_path,
      g.subcategory,
      g.subsubcategory,
      g.key_artists,
      g.vibe,
      ...(Array.isArray(g.aliases) ? g.aliases : []),
      ...(Array.isArray(g.synonyms) ? g.synonyms : []),
    ]
      .filter(Boolean)
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

function renderLibrary() {
  const list = $('#library-list');
  const moreButton = $('#library-more');
  const countNote = $('#library-count');
  if (!list) return;

  if (!DATA.length) {
    list.innerHTML = '<p class="loading-note">Loading…</p>';
    if (moreButton) moreButton.hidden = true;
    if (countNote) countNote.textContent = '';
    return;
  }

  const query = ($('#library-search')?.value ?? '').trim();
  const matches = libraryMatches(query);

  // Logged genres first (most recent first), then everything else A–Z.
  const sorted = [...matches].sort((a, b) => {
    const aLogged = isLogged(a) ? 0 : 1;
    const bLogged = isLogged(b) ? 0 : 1;
    if (aLogged !== bLogged) return aLogged - bLogged;
    if (aLogged === 0) {
      const dateDiff = loggedDate(b).localeCompare(loggedDate(a));
      if (dateDiff) return dateDiff;
    }
    return byName(a, b);
  });

  if (countNote) {
    countNote.textContent = query
      ? `${matches.length} of ${DATA.length}`
      : `${DATA.length} entries, ${loggedGenres().length} logged`;
  }

  const visible = sorted.slice(0, libraryShown);
  list.innerHTML = visible.length
    ? visible
        .map((g) => {
          const date = loggedDate(g);
          const songs = Array.isArray(g.songs_listened) ? g.songs_listened.length : 0;
          const stamp = isLogged(g)
            ? `<span class="date" title="${esc(formatDate(date))}">${esc(formatStamp(date)).toLowerCase()}</span>`
            : '<span class="date pending">—</span>';
          return `<a class="cat-row" href="#genre=${encodeURIComponent(String(g.id))}">
            <span class="n">${esc(catalogNo(g)).replace('DG-', '')}</span>
            <span class="name">${esc(g.genre || 'Unknown')}</span>
            <span class="fam">${esc(g.category_path || '')}</span>
            ${stamp}
            <span class="songs">${songs}</span>
          </a>`;
        })
        .join('')
    : `<p class="loading-note">No genres match “${esc(query)}”.</p>`;

  if (moreButton) {
    moreButton.hidden = sorted.length <= libraryShown;
    moreButton.textContent = `Show more (${sorted.length - libraryShown} left)`;
  }
}

// ---------------------------------------------------------------------------
// rendering: detail view
// ---------------------------------------------------------------------------

function detailHtml(g) {
  const songs = Array.isArray(g.songs_listened) ? g.songs_listened : [];
  const date = loggedDate(g);
  const aliases = [...new Set([...(g.aliases || []), ...(g.synonyms || [])])];
  return `<div class="cat-line"><span>${esc(catalogNo(g))}</span><span class="when">${
    isLogged(g) ? `logged ${esc(formatDate(date))}` : 'not yet logged'
  }</span></div>
    <h1 class="genre-title">${esc(g.genre || 'Unknown genre')}</h1>
    ${g.category_path ? `<div class="family">${esc(g.category_path)}</div>` : ''}
    ${g.vibe ? `<p class="vibe">${esc(g.vibe)}</p>` : ''}
    ${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ''}
    <div class="meta-panels">
      <div class="meta-panel">
        <h3>key artists</h3>
        <p>${g.key_artists ? esc(g.key_artists) : 'Not added yet.'}</p>
      </div>
      ${aliases.length ? `<div class="meta-panel">
        <h3>aliases</h3>
        <p>${esc(aliases.join(', '))}</p>
      </div>` : ''}
    </div>
    ${songs.length ? `<div class="block-head" style="margin-bottom: 4px;">
        <h2 style="font-size: 1.15rem;">Songs from the diary</h2>
      </div>
      ${songListHtml(songs)}` : '<p class="loading-note">No songs logged for this genre yet.</p>'}
    ${favoriteHtml(g)}
    ${seminalHtml(g, { open: true })}
    ${diveHtml(g, { open: true })}
    ${mediaHtml(g)}`;
}

function renderDetail(id) {
  const g = BY_ID.get(String(id));
  const card = $('#detail-card');
  if (!g) {
    card.innerHTML = `<h1 class="genre-title">Genre not found</h1>
      <p class="loading-note">That genre isn't in the public catalog. <a class="song-link" href="">Back to the catalog</a></p>`;
  } else {
    card.innerHTML = detailHtml(g);
  }
  document.title = g ? `${g.genre} — Daily Genre` : 'Genre not found — Daily Genre';
}

// ---------------------------------------------------------------------------
// routing + boot
// ---------------------------------------------------------------------------

function showHome() {
  $('#view-home').hidden = false;
  $('#view-detail').hidden = true;
  document.title = 'Daily Genre — a public listening diary';
}

function showDetail(id) {
  renderDetail(id);
  $('#view-home').hidden = true;
  $('#view-detail').hidden = false;
  window.scrollTo(0, 0);
}

function route() {
  const match = window.location.hash.match(/^#genre=(.+)$/);
  if (match) {
    showDetail(decodeURIComponent(match[1]));
  } else {
    showHome();
    renderHero();
    renderWeek();
    renderLibrary();
  }
}

function renderFooterUpdated() {
  const latest = latestDiaryDate();
  const footer = $('#footer-updated');
  if (footer) footer.textContent = latest ? `updated ${formatDate(latest)}` : '';
}

function applyData(data) {
  DATA = Array.isArray(data) ? data : [];
  BY_ID = new Map(DATA.map((g) => [String(g.id), g]));
  renderFooterUpdated();
  route();
}

function renderLoadError(error) {
  const card = $('#pull-card');
  $('#reel').hidden = true;
  card.hidden = false;
  card.innerHTML = `<p class="loading-note">The diary didn't load (${esc(error?.message || 'network error')}).</p>
    <div class="actions"><button class="btn btn-solid" id="retry-load" type="button">Try again</button></div>`;
  $('#retry-load')?.addEventListener('click', () => window.location.reload());
}

async function boot() {
  window.addEventListener('hashchange', route);

  $('#library-search')?.addEventListener('input', () => {
    libraryShown = 60;
    renderLibrary();
  });
  $('#library-more')?.addEventListener('click', () => {
    libraryShown += 60;
    renderLibrary();
  });
  $('#detail-back')?.addEventListener('click', () => {
    window.location.hash = '';
  });

  route(); // paint the shell (loading state) immediately

  let cached = null;
  try {
    cached = await cache.get('genres');
  } catch (error) {
    /* IndexedDB unavailable (private mode, etc.) — fine, we fetch fresh */
  }
  if (Array.isArray(cached) && cached.length) applyData(cached);

  try {
    const response = await fetch('genres_data.json', { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    const data = JSON.parse(text);
    if (!Array.isArray(data)) throw new Error('Unexpected data shape');
    applyData(data);
    try {
      await cache.set('genres', data);
    } catch (error) {
      /* cache write failure is non-fatal */
    }
  } catch (error) {
    if (!DATA.length) renderLoadError(error);
  }
}

boot();