const test = require("node:test");
const assert = require("node:assert/strict");

const { createAppEnvironment } = require("./helpers/app-harness.js");

// ranks-polish.js used to reassign window.moveRank to moveRankPolished,
// which called the captured "original" moveRank unconditionally, then did
// extra work (markRanksDirty + re-render). That's a plain post-only wrap,
// so Phase 3 converted it: moveRank (core/rankings-archive.js) now calls
// dgRunPostHooks('moveRank', id, direction) at all 3 of its exit points,
// and ranks-polish.js registers a post-hook instead of reassigning.
//
// renderRankings, by contrast, is genuinely NOT a wrap -- renderRankingsPolished
// is a full standalone reimplementation that never calls through to any
// original -- so it's left as a direct window.renderRankings reassignment,
// same as parseSongLinks/buildSongsBulkEditorText in song-identity-roles.js.

function makeEnv() {
  return createAppEnvironment({ extraScripts: ["ranks-polish.js"] });
}

// Public build (PUBLIC_MODE): rankings are read-only. The move buttons are
// hidden by public-mode.css, and moveRank() itself is a hard no-op — no
// local swap, no post-hook, no save attempt.
test("moveRank is a no-op in the public read-only build", async (t) => {
  const env = await makeEnv();
  t.after(() => env.cleanup());
  const { window } = env;

  window.replaceGenreLibrary(
    [
      { id: 1, genre: "Dream Pop", status: "listened", rating: "5", rank_order: 1 },
      { id: 2, genre: "Shoegaze", status: "listened", rating: "5", rank_order: 2 },
    ],
    "test-fixture"
  );

  let toastMessage = "";
  window.showSaveToast = (msg) => { toastMessage = msg; };

  window.moveRank(2, "up");

  const a = window.genres.find((g) => g.id === 1);
  const b = window.genres.find((g) => g.id === 2);
  assert.equal(a.rank_order, 1, "rank_order must not change in public mode");
  assert.equal(b.rank_order, 2, "rank_order must not change in public mode");
  assert.equal(toastMessage, "", "no toast (and therefore no save attempt) in public mode");
});

test("moveRank stays a no-op at a tier boundary in the public build", async (t) => {
  const env = await makeEnv();
  t.after(() => env.cleanup());
  const { window } = env;

  window.replaceGenreLibrary(
    [{ id: 1, genre: "Dream Pop", status: "listened", rating: "5", rank_order: 1 }],
    "test-fixture"
  );

  let toastMessage = "";
  window.showSaveToast = (msg) => { toastMessage = msg; };

  window.moveRank(1, "up");

  assert.equal(window.genres[0].rank_order, 1);
  assert.equal(toastMessage, "");
});

test("renderRankings is still the full renderRankingsPolished reimplementation (not a hook-based wrap)", async (t) => {
  const env = await makeEnv();
  t.after(() => env.cleanup());
  const { window, document } = env;

  window.replaceGenreLibrary(
    [{ id: 1, genre: "Dream Pop", status: "listened", rating: "5", rank_order: 1 }],
    "test-fixture"
  );

  window.switchScreen("ranking");
  window.renderRankings();

  const wrap = document.getElementById("rankingWrap");
  assert.ok(wrap?.innerHTML?.length > 0, "expected renderRankingsPolished to have rendered something into #rankingWrap");
});
