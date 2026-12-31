/* Daily Genre — public (genres.moxed.net)
 *
 * A read-only window into the personal Daily Genre diary. No accounts, no
 * writing, no rankings: today's pull, the week so far, and the library.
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

function formatDayLabel(key) {
  const d = new Date(`${key}T12:00:00`);
  if (Number.isNaN(d.getTime())) return String(key ?? '');
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}

function formatDuration(ms) {
  if (!Number.isFinite(ms) || ms <= 0) return '';
  const total = Math.round(ms / 1000);
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// state
// ---------------------------------------------------------------------------

let DATA = [];
let BY_ID = new Map();
let revealDone = false; // the slot-machine reveal plays once per page load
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

function songHtml(song) {
  const title = song.title || song.track || 'Unknown title';
  const artist =
    song.artist ||
    (Array.isArray(song.artists) ? song.artists.join(', ') : '') ||
    'Unknown artist';
  const art = safeUrl(song.artwork);
  const link = spotifyLink(song);
  const duration = formatDuration(song.durationMs);
  const albumParts = [];
  if (song.album) albumParts.push(esc(song.album));
  if (song.releaseYear) albumParts.push(esc(song.releaseYear));

  return `<li class="song">
    ${art
      ? `<img class="song-art" src="${esc(art)}" alt="" loading="lazy" onerror="this.remove()">`
      : '<div class="song-art song-art-empty" aria-hidden="true"></div>'}
    <div class="song-body">
      <div class="song-line">
        <span class="song-title">${esc(title)}</span>
        <span class="song-artist">— ${esc(artist)}</span>
        ${duration ? `<span class="song-dur">${duration}</span>` : ''}
      </div>
      ${albumParts.length ? `<div class="song-meta">${albumParts.join(' · ')}</div>` : ''}
      ${song.reason ? `<p class="song-reason">${esc(song.reason)}</p>` : ''}
      ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">Open in Spotify</a>` : ''}
    </div>
  </li>`;
}

function songListHtml(songs) {
  if (!Array.isArray(songs) || !songs.length) return '';
  return `<ul class="song-list">${songs.map(songHtml).join('')}</ul>`;
}

function seminalHtml(genre) {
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
  return `<section class="detail-section">
    <h3>Seminal track</h3>
    <div class="song-line">
      <span class="song-title">${esc(track.title || '')}</span>
      <span class="song-artist">— ${esc(track.artist || '')}</span>
    </div>
    ${track.reason ? `<p class="song-reason">${esc(track.reason)}</p>` : ''}
    ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">Open in Spotify</a>` : ''}
  </section>`;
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
        ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">Open link</a>` : ''}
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
        ${art ? `<img class="dive-art" src="${esc(art)}" alt="" loading="lazy" onerror="this.remove()">` : ''}
        <div class="dive-body">
          <div class="song-line">
            <span class="song-title">${esc(slot.album || 'Untitled')}</span>
            <span class="song-artist">— ${esc(slot.artist || '')}${slot.year ? ` (${esc(slot.year)})` : ''}</span>
          </div>
          ${slot.label ? `<div class="dive-label">${esc(slot.label)}</div>` : ''}
          ${slot.rationale ? `<p class="song-reason">${esc(slot.rationale)}</p>` : ''}
          ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">Open album in Spotify</a>` : ''}
          ${tracks}
        </div>
      </div>`;
    })
    .join('');
  return `<details class="detail-section dive"${open ? ' open' : ''}>
    <summary><span class="dive-summary-label">Album dive</span></summary>
    ${dive.summary ? `<p class="summary">${esc(dive.summary)}</p>` : ''}
    ${dive.verdict ? `<p class="dive-verdict">${esc(dive.verdict)}</p>` : ''}
    ${slots}
  </details>`;
}

function favoriteHtml(genre) {
  if (!genre.favorite_song) return '';
  const link = safeUrl(genre.favorite_song_url);
  return `<section class="detail-section">
    <h3>Favorite song</h3>
    <div class="song-line"><span class="song-title">${esc(genre.favorite_song)}</span></div>
    ${link ? `<a class="song-link" href="${esc(link)}" target="_blank" rel="noopener">Open in Spotify</a>` : ''}
  </section>`;
}

// ---------------------------------------------------------------------------
// rendering: home view (hero, week, library)
// ---------------------------------------------------------------------------

function heroCardHtml(pull) {
  const g = pull.genre;
  const date = loggedDate(g);
  const eyebrow = pull.isToday
    ? "Today's pull"
    : `Last pull · ${formatDate(date)}`;
  const songs = Array.isArray(g.songs_listened) ? g.songs_listened : [];
  const heroSongs = songs.slice(0, 5);
  const moreCount = songs.length - heroSongs.length;

  return `<div class="eyebrow">${esc(eyebrow)}</div>
    <h2 class="genre-title">${esc(g.genre || 'Unknown genre')}</h2>
    ${g.category_path ? `<div class="family">${esc(g.category_path)}</div>` : ''}
    ${g.vibe ? `<div class="vibe">${esc(g.vibe)}</div>` : ''}
    ${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ''}
    <div class="meta-grid">
      <div class="meta-box">
        <h3>Key artists</h3>
        <p>${g.key_artists ? esc(g.key_artists) : 'Not added yet.'}</p>
      </div>
      <div class="meta-box">
        <h3>From the diary</h3>
        <p>${date ? `Logged ${esc(formatDate(date))}` : 'Not logged yet'} · ${songs.length} song${songs.length === 1 ? '' : 's'} logged</p>
      </div>
    </div>
    ${heroSongs.length ? `<h3 class="section-label">Songs that made it stick</h3>${songListHtml(heroSongs)}
    ${moreCount > 0 ? `<p class="more-note">${moreCount} more song${moreCount === 1 ? '' : 's'} on the full genre page.</p>` : ''}` : ''}
    ${diveHtml(g)}
    ${seminalHtml(g)}
    ${mediaHtml(g)}
    <div class="card-actions">
      <a class="btn btn-primary" href="#genre=${encodeURIComponent(String(g.id))}">Open the full genre page</a>
    </div>`;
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
    card.innerHTML = '<p class="loading-note">No pulls logged yet — check back soon.</p>';
    return;
  }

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

  reel.hidden = false;
  card.hidden = true;

  const chips = [];
  for (let i = 0; i < 26; i += 1) chips.push(pool[Math.floor(Math.random() * pool.length)]);
  const targetIndex = chips.length;
  chips.push(pull.genre.genre || 'Unknown genre');
  for (let i = 0; i < 12; i += 1) chips.push(pool[Math.floor(Math.random() * pool.length)]);
  track.innerHTML = chips.map((c) => `<div class="reel-chip">${esc(c)}</div>`).join('');

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    try {
      animation.finish();
    } catch (error) {
      /* already finished or cancelled */
    }
    revealDone = true;
    reel.hidden = true;
    card.hidden = false;
    card.innerHTML = heroCardHtml(pull);
    card.classList.add('revealed');
  };

  requestAnimationFrame(() => {
    const chip = track.children[targetIndex];
    if (!chip) {
      finish();
      return;
    }
    const offset = -(chip.offsetLeft + chip.offsetWidth / 2 - track.parentElement.clientWidth / 2);
    const animation = track.animate(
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
  const slots = days
    .map((day) => {
      const items = (byDate.get(day) || []).sort(byName);
      const g = items[0];
      const label = formatDayLabel(day);
      if (!g) {
        return `<div class="week-slot empty">
          <span class="week-day">${esc(label)}</span>
          <span class="week-genre">—</span>
        </div>`;
      }
      return `<a class="week-slot${day === today ? ' today' : ''}" href="#genre=${encodeURIComponent(String(g.id))}">
        <span class="week-day">${esc(label)}</span>
        <span class="week-genre">${esc(g.genre)}</span>
        ${items.length > 1 ? `<span class="week-more">+${items.length - 1} more</span>` : ''}
      </a>`;
    })
    .join('');
  strip.innerHTML = slots;

  // A fully empty week reads as broken; say what actually happened instead.
  const allEmpty = days.every((day) => !(byDate.get(day) || []).length);
  let note = $('#week-empty-note');
  if (allEmpty) {
    const latest = latestDiaryDate();
    const text = latest
      ? `No pulls in the last seven days — the last one was ${formatDate(latest)}.`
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

  const loggedCount = loggedGenres().length;
  if (countNote) {
    countNote.textContent = query
      ? `${matches.length} match${matches.length === 1 ? '' : 'es'} of ${DATA.length} genres`
      : `${DATA.length} genres · ${loggedCount} logged so far`;
  }

  const visible = sorted.slice(0, libraryShown);
  list.innerHTML = visible.length
    ? visible
        .map((g) => {
          const date = loggedDate(g);
          const songs = Array.isArray(g.songs_listened) ? g.songs_listened.length : 0;
          const badge = isLogged(g)
            ? `<span class="lib-badge">logged ${esc(formatDate(date))}</span>`
            : '<span class="lib-badge muted">not yet logged</span>';
          return `<a class="lib-row" href="#genre=${encodeURIComponent(String(g.id))}">
            <span class="lib-name">${esc(g.genre || 'Unknown')}</span>
            ${g.category_path ? `<span class="lib-family">${esc(g.category_path)}</span>` : ''}
            ${badge}
            <span class="lib-songs">${songs} song${songs === 1 ? '' : 's'}</span>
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
  return `<div class="eyebrow">${isLogged(g) ? `Logged ${esc(formatDate(date))}` : 'Not yet logged'}</div>
    <h2 class="genre-title">${esc(g.genre || 'Unknown genre')}</h2>
    ${g.category_path ? `<div class="family">${esc(g.category_path)}</div>` : ''}
    ${g.vibe ? `<div class="vibe">${esc(g.vibe)}</div>` : ''}
    ${g.summary ? `<p class="summary">${esc(g.summary)}</p>` : ''}
    <div class="meta-grid">
      <div class="meta-box">
        <h3>Key artists</h3>
        <p>${g.key_artists ? esc(g.key_artists) : 'Not added yet.'}</p>
      </div>
      <div class="meta-box">
        <h3>Aliases</h3>
        <p>${
          (Array.isArray(g.aliases) && g.aliases.length) || (Array.isArray(g.synonyms) && g.synonyms.length)
            ? esc([...new Set([...(g.aliases || []), ...(g.synonyms || [])])].join(', '))
            : 'None listed.'
        }</p>
      </div>
    </div>
    ${songs.length ? `<h3 class="section-label">Songs from the diary (${songs.length})</h3>${songListHtml(songs)}` : '<p class="loading-note">No songs logged for this genre yet.</p>'}
    ${favoriteHtml(g)}
    ${seminalHtml(g)}
    ${diveHtml(g, { open: true })}
    ${mediaHtml(g)}`;
}

function renderDetail(id) {
  const g = BY_ID.get(String(id));
  const card = $('#detail-card');
  if (!g) {
    card.innerHTML = `<h2 class="genre-title">Genre not found</h2>
      <p class="loading-note">That genre isn't in the public diary. <a class="song-link" href="">Back to the library</a></p>`;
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

function renderUpdatedBadge() {
  const latest = latestDiaryDate();
  const text = !DATA.length
    ? 'Loading the diary…'
    : latest
      ? `Diary updated ${formatDate(latest)}`
      : 'No pulls logged yet';
  const pill = $('#updated-badge');
  if (pill) pill.textContent = text;
  const footer = $('#footer-updated');
  if (footer) footer.textContent = latest ? `Diary updated ${formatDate(latest)}` : '';
}

function applyData(data) {
  DATA = Array.isArray(data) ? data : [];
  BY_ID = new Map(DATA.map((g) => [String(g.id), g]));
  renderUpdatedBadge();
  route();
}

function renderLoadError(error) {
  const card = $('#pull-card');
  $('#reel').hidden = true;
  card.hidden = false;
  card.innerHTML = `<p class="loading-note">The diary didn't load (${esc(error?.message || 'network error')}).</p>
    <div class="card-actions"><button class="btn btn-primary" id="retry-load" type="button">Try again</button></div>`;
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