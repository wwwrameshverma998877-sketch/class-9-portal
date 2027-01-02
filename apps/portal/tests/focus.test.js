import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT,
  normalizeWeeklyFocusTargetPercent,
  clampPercent,
  getFocusRingGeometry,
  calculateActivityFocusScore
} from "../src/lib/focus.js";

function assertClose(actual, expected, message) {
  assert.ok(
    Math.abs(actual - expected) < 1e-9,
    `${message || "value"}: expected ${expected}, got ${actual}`
  );
}

test("normalizeWeeklyFocusTargetPercent accepts 0-100 numbers/numeric strings and defaults to 68 otherwise", () => {
  assert.equal(DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT, 68);
  assert.equal(normalizeWeeklyFocusTargetPercent(73), 73);
  assert.equal(normalizeWeeklyFocusTargetPercent("73.5"), 73.5);
  assert.equal(normalizeWeeklyFocusTargetPercent(0), 0);
  assert.equal(normalizeWeeklyFocusTargetPercent(100), 100);
  assert.equal(normalizeWeeklyFocusTargetPercent("90"), 90);

  for (const invalid of [null, undefined, "", "   ", "not-a-number", -1, 101, Infinity, -Infinity, NaN, true, false, {}, []]) {
    assert.equal(
      normalizeWeeklyFocusTargetPercent(invalid),
      68,
      `falls back to 68 for ${String(invalid)} (${JSON.stringify(invalid)})`
    );
  }
});

test("getFocusRingGeometry computes stroke-dashoffset proportional to the actual percentage", () => {
  const radius = 50;
  const C = 2 * Math.PI * radius;

  const zero = getFocusRingGeometry(0, radius);
  assertClose(zero.circumference, C, "circumference");
  assertClose(zero.strokeDasharray, C, "strokeDasharray");
  assertClose(zero.strokeDashoffset, C, "0% offset equals full circumference (empty ring)");
  assert.notEqual(zero.strokeDashoffset, 0, "0% must never render a full ring");
  assert.equal(zero.percent, 0);
  assert.equal(zero.ariaLabel, "Weekly study progress: 0 percent");

  for (const pct of [25, 50, 73, 90]) {
    const ring = getFocusRingGeometry(pct, radius);
    const expectedOffset = C * (1 - pct / 100);
    assertClose(ring.strokeDashoffset, expectedOffset, `${pct}% dashoffset`);
    assertClose(ring.strokeDasharray, C, `${pct}% dasharray`);

    // Drawn arc fraction = (dasharray - dashoffset) / circumference must equal pct / 100.
    const drawnFraction = (ring.strokeDasharray - ring.strokeDashoffset) / ring.circumference;
    assertClose(drawnFraction, pct / 100, `${pct}% drawn arc fraction`);
    assert.notEqual(drawnFraction, 1, `${pct}% is not a full circle`);
    assert.equal(ring.ariaLabel, `Weekly study progress: ${pct} percent`);
  }

  const full = getFocusRingGeometry(100, radius);
  assertClose(full.strokeDashoffset, 0, "100% offset is zero (full ring)");
  assert.equal(full.percent, 100);
});

test("getFocusRingGeometry clamps out-of-range percentages and supports custom radii", () => {
  const C = 2 * Math.PI * 50;
  assert.equal(getFocusRingGeometry(-25).percent, 0);
  assertClose(getFocusRingGeometry(-25).strokeDashoffset, C);
  assert.equal(getFocusRingGeometry(150).percent, 100);
  assertClose(getFocusRingGeometry(150).strokeDashoffset, 0);
  assert.equal(getFocusRingGeometry(Number.NaN).percent, 0);

  const custom = getFocusRingGeometry(50, 40);
  assertClose(custom.circumference, 2 * Math.PI * 40);
  assertClose(custom.strokeDasharray, 2 * Math.PI * 40);
  assertClose(custom.strokeDashoffset, Math.PI * 40);

  assert.equal(clampPercent(120), 100);
  assert.equal(clampPercent(-5), 0);
  assert.equal(clampPercent("bad"), 0);
});

test("calculateActivityFocusScore stays bounded within 20..96", () => {
  assert.equal(calculateActivityFocusScore({}), 22);
  assert.equal(calculateActivityFocusScore({ dailyLogins: 100, notes: 100, questions: 100, answers: 100, votes: 100 }), 96);
  assert.ok(calculateActivityFocusScore({ dailyLogins: 1, notes: 1 }) > 22);
});
