"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { schedule, LADDER } = require("../../lib/smartmemory");

test("first correct answers follow the suggested ladder", () => {
  let s = { interval: 0, ease: 2.5, reps: 0 };
  const seen = [];
  for (let i = 0; i < 5; i++) { s = schedule(s.interval, s.ease, s.reps, "good"); seen.push(s.interval); }
  assert.deepEqual(seen, [1, 3, 7, 14, 30]);
  assert.deepEqual(LADDER, [1, 3, 7, 14, 30]);
});

test("again restarts the card today and lowers ease, never below 1.3", () => {
  const a = schedule(14, 2.5, 4, "again");
  assert.equal(a.interval, 0);
  assert.equal(a.reps, 0);
  assert.equal(a.lapse, 1);
  assert.equal(a.ease, 2.3);
  let e = 2.5;
  for (let i = 0; i < 20; i++) e = schedule(5, e, 3, "again").ease;
  assert.equal(e, 1.3);
});

test("hard grows the interval slowly and lowers ease", () => {
  const h = schedule(10, 2.5, 3, "hard");
  assert.equal(h.interval, 12);
  assert.equal(h.ease, 2.35);
});

test("easy grows faster than good and raises ease, capped at 4", () => {
  const good = schedule(30, 2.5, 6, "good");
  const easy = schedule(30, 2.5, 6, "easy");
  assert.ok(easy.interval > good.interval);
  assert.equal(easy.ease, 2.65);
  assert.equal(schedule(30, 3.95, 6, "easy").ease, 4);
});

test("after the ladder, intervals grow by ease", () => {
  const s = schedule(30, 2.5, 5, "good");
  assert.equal(s.interval, 75);
});

test("unknown ratings are refused", () => {
  assert.throws(() => schedule(1, 2.5, 0, "meh"), /Bad rating/);
});

test("the SQL migration keeps the security rules in place", () => {
  const sql = fs.readFileSync(path.join(__dirname, "../../supabase/migrations/0027_smartmemory.sql"), "utf8");
  const fns = [...sql.matchAll(/create or replace function (public\.sm_\w+)\(/g)].map((m) => m[1]);
  assert.ok(fns.length >= 6, "expected the sm_ RPCs");
  for (const name of fns) {
    const block = sql.slice(sql.indexOf("function " + name + "("), sql.indexOf("$$", sql.indexOf("function " + name + "(")));
    assert.match(block, /security definer set search_path = ''/, name + " must be security definer with a locked search_path");
  }
  for (const t of ["sm_cards", "sm_reviews", "sm_review_log"]) {
    assert.match(sql, new RegExp("alter table public\\." + t + " enable row level security"), t + " needs RLS");
    assert.match(sql, new RegExp("revoke insert, update, delete on public\\.sm_cards, public\\.sm_reviews, public\\.sm_review_log from anon, authenticated"));
  }
  assert.doesNotMatch(sql, /grant (insert|update|delete) on public\.sm_/, "students and tutors must write only through RPCs");
});
