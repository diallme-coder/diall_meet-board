"use strict";
/* Mirror of private.sm_schedule in supabase/migrations/0027_smartmemory.sql.
 * The database is the source of truth; this copy lets the rules be tested without a database. Keep the two in step. */

const LADDER = [1, 3, 7, 14, 30];
const RATINGS = ["again", "hard", "good", "easy"];

function round2(n) { return Math.round(n * 100) / 100; }

function schedule(interval, ease, reps, rating) {
  if (!RATINGS.includes(rating)) throw new Error("Bad rating.");
  if (rating === "again") return { interval: 0, ease: Math.max(1.3, round2(ease - 0.2)), reps: 0, lapse: 1 };
  if (rating === "hard") return { interval: Math.max(1, Math.round(Math.max(interval, 1) * 1.2)), ease: Math.max(1.3, round2(ease - 0.15)), reps: reps + 1, lapse: 0 };
  const r = reps + 1;
  const base = r <= 5 ? LADDER[r - 1] : Math.round(Math.max(interval, 1) * ease);
  if (rating === "good") return { interval: Math.max(1, base), ease, reps: r, lapse: 0 };
  return { interval: Math.max(1, Math.round(base * 1.3)), ease: Math.min(4, round2(ease + 0.15)), reps: r, lapse: 0 };
}

module.exports = { schedule, LADDER, RATINGS };
