export const DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT = 68;

export function normalizeWeeklyFocusTargetPercent(value) {
  if (value === null || value === undefined || (typeof value === "string" && !value.trim())) {
    return DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
  }
  if (typeof value !== "number" && typeof value !== "string") {
    return DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
  }
  const percent = Number(value);
  return Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? percent
    : DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;
}

export function clampPercent(value) {
  const percent = Number(value);
  if (!Number.isFinite(percent)) return 0;
  return Math.min(100, Math.max(0, percent));
}

/**
 * Computes SVG circle ring attributes for a given percentage.
 * The drawn arc length is (percent / 100) * circumference and the remaining gap is
 * represented by stroke-dashoffset = circumference * (1 - percent / 100), so partial
 * percentages never render as a full (100%) ring.
 */
export function getFocusRingGeometry(percent, radius = 50) {
  const safePercent = clampPercent(percent);
  const safeRadius = Number(radius) > 0 ? Number(radius) : 50;
  const circumference = 2 * Math.PI * safeRadius;
  const visibleLength = (safePercent / 100) * circumference;
  const strokeDashoffset = circumference - visibleLength;

  return {
    percent: safePercent,
    radius: safeRadius,
    circumference,
    visibleLength,
    strokeDasharray: circumference,
    strokeDashoffset,
    ariaLabel: `Weekly study progress: ${safePercent} percent`
  };
}

export const getWeeklyFocusRingGeometry = getFocusRingGeometry;

export function calculateActivityFocusScore(current = {}) {
  const score =
    22 +
    Number(current.dailyLogins || 0) * 18 +
    Number(current.notes || 0) * 12 +
    Number(current.questions || 0) * 15 +
    Number(current.answers || 0) * 10 +
    Number(current.votes || 0) * 8;
  return Math.max(20, Math.min(96, score));
}
