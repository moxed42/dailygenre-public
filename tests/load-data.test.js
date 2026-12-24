const test = require("node:test");
const assert = require("node:assert/strict");

const { createAppEnvironment } = require("./helpers/app-harness.js");

// Public build (PUBLIC_MODE): the library loads from the same-origin curated
// JSON. The Worker — which proxies the PERSONAL dataset — must never be
// fetched from this repo.
const WORKER_URL = "https://genre-spinner.sam-moxed.workers.dev/";
const DATA_API_URL =
  "https://api.github.com/repos/moxed42/dailygenre-public/contents/genres_data.json?ref=main";
const DATA_URL = "./genres_data.json";

function jsonResponse(body, { ok = true, status = 200 } = {}) {
  return { ok, status, json: async () => body };
}

/**
 * Fetch mock that records every URL it sees. Any Worker fetch is a hard
 * failure — that is the privacy guarantee under test.
 */
function makeFetchMock(handlers) {
  const calls = [];
  const fn = async (url) => {
    const key = String(url);
    calls.push(key);
    if (key.startsWith(WORKER_URL)) {
      throw new Error(`PUBLIC MODE VIOLATION: Worker was fetched (${key})`);
    }
    if (key.startsWith(DATA_API_URL) && handlers.metadata) return handlers.metadata();
    if (key.startsWith(DATA_URL) && handlers.raw) return handlers.raw();
    throw new Error(`Unhandled fetch in test: ${key}`);
  };
  fn.calls = calls;
  return fn;
}

test("loadData() loads the same-origin JSON and never touches the Worker", async (t) => {
  const env = await createAppEnvironment();
  t.after(() => env.cleanup());

  const genreRows = [{ id: 1, genre: "Dream Pop", status: "listened" }];
  env.window.fetch = makeFetchMock({
    metadata: () => jsonResponse({ sha: "matching-sha", size: 42 }),
    raw: () => jsonResponse(genreRows),
  });

  await env.window.loadData();

  assert.equal(env.window.dailyGenreDataSource.source, "github-raw");
  assert.equal(env.window.genres.length, 1);
  assert.equal(env.window.genres[0].genre, "Dream Pop");

  const workerCalls = env.window.fetch.calls.filter((u) => u.startsWith(WORKER_URL));
  assert.equal(workerCalls.length, 0, "public build must never fetch the Worker");
});

test("loadData() still loads when the GitHub API metadata check fails", async (t) => {
  const env = await createAppEnvironment();
  t.after(() => env.cleanup());

  const genreRows = [{ id: 1, genre: "Shoegaze", status: "listened" }];
  env.window.fetch = makeFetchMock({
    metadata: () => { throw new Error("github api down"); },
    raw: () => jsonResponse(genreRows),
  });

  await env.window.loadData();

  assert.equal(env.window.dailyGenreDataSource.source, "github-raw");
  assert.equal(env.window.genres.length, 1);
  assert.equal(env.window.genres[0].genre, "Shoegaze");
});

test("loadData() shows the error pill and does not crash when every source fails", async (t) => {
  const env = await createAppEnvironment();
  t.after(() => env.cleanup());

  env.window.fetch = makeFetchMock({
    metadata: () => { throw new Error("github api down"); },
    raw: () => { throw new Error("raw json down"); },
  });

  await env.window.loadData();

  const pill = env.document.getElementById("remainingCount");
  assert.equal(pill.textContent, "Could not load production data.");
  assert.equal(pill.classList.contains("pill-error"), true);
  assert.equal(pill.classList.contains("pill-loading"), false);
});

test("loadData() sets the pill-loading class while in flight and clears it once genres load", async (t) => {
  const env = await createAppEnvironment();
  t.after(() => env.cleanup());

  let resolveRaw;
  const rawPromise = new Promise((resolve) => { resolveRaw = resolve; });
  env.window.fetch = makeFetchMock({
    metadata: () => jsonResponse({ sha: "sha-1", size: 1 }),
    raw: () => rawPromise,
  });

  const loadPromise = env.window.loadData();
  const pill = env.document.getElementById("remainingCount");
  assert.equal(pill.classList.contains("pill-loading"), true);

  resolveRaw(jsonResponse([{ id: 1, genre: "Dream Pop", status: "listened" }]));
  await loadPromise;

  assert.equal(pill.classList.contains("pill-loading"), false);
  assert.ok(pill.textContent.includes("explored"));
});