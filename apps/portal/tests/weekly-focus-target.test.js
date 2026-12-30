import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../public/scripts/10-dashboard.js", import.meta.url), "utf8");
function extractFunction(name, declaration = "function") {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = source.match(new RegExp(`${declaration} ${escapedName}\\([^]*?\\n\\}`));
  assert.ok(match, `${name} is present`);
  return match[0];
}

const helperSource = [
  "const DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT = 68;",
  "let weeklyFocusTargetPercent = DEFAULT_WEEKLY_FOCUS_TARGET_PERCENT;",
  extractFunction("normalizeWeeklyFocusTargetPercent"),
  extractFunction("loadWeeklyFocusTarget", "async function"),
  extractFunction("renderFocusScore")
].join("\n");

test("uses a valid configured weekly focus target", () => {
  const normalizeWeeklyFocusTargetPercent = runInNewContext(
    `${helperSource}\nnormalizeWeeklyFocusTargetPercent`
  );
  assert.equal(normalizeWeeklyFocusTargetPercent(73), 73);
  assert.equal(normalizeWeeklyFocusTargetPercent("73.5"), 73.5);
  assert.equal(normalizeWeeklyFocusTargetPercent(0), 0);
  assert.equal(normalizeWeeklyFocusTargetPercent(100), 100);
});

test("falls back to the existing target for missing or invalid values", () => {
  const normalizeWeeklyFocusTargetPercent = runInNewContext(
    `${helperSource}\nnormalizeWeeklyFocusTargetPercent`
  );
  for (const value of [null, undefined, "", " ", "not-a-number", -1, 101, Infinity, true, {}, []]) {
    assert.equal(normalizeWeeklyFocusTargetPercent(value), 68, String(value));
  }
});

test("loads the configured target with the existing Supabase client and displays it", async () => {
  const queryCalls = [];
  let displayed = "";
  const context = {
    supabaseClient: {
      from(table) {
        queryCalls.push(["from", table]);
        return {
          select(columns) {
            queryCalls.push(["select", columns]);
            return {
              eq(column, value) {
                queryCalls.push(["eq", column, value]);
                return {
                  async maybeSingle() {
                    queryCalls.push(["maybeSingle"]);
                    return { data: { value_numeric: 73 }, error: null };
                  }
                };
              }
            };
          }
        };
      }
    },
    document: {
      querySelector(selector) {
        assert.equal(selector, ".progress-orbit .progress-inner");
        return {
          innerHTML: "",
          setAttribute(name, value) {
            displayed = `${name}: ${value}; ${this.innerHTML}`;
          }
        };
      }
    }
  };
  const { loadWeeklyFocusTarget } = runInNewContext(
    `${helperSource}\n({ loadWeeklyFocusTarget, renderFocusScore })`,
    context
  );

  await loadWeeklyFocusTarget();

  assert.deepEqual(queryCalls, [
    ["from", "portal_settings"],
    ["select", "key, value_numeric"],
    ["eq", "key", "target_percent"],
    ["maybeSingle"]
  ]);
  assert.match(displayed, /Weekly study progress: 73 percent/);
  assert.match(displayed, /<strong>73%<\/strong><span>weekly focus<\/span>/);
});

test("keeps the 68% default on null, errors, invalid settings, and query exceptions", async () => {
  const cases = [
    { data: null, error: null },
    { data: { value_numeric: 91 }, error: new Error("unavailable") },
    { data: { value_numeric: "invalid" }, error: null },
    { data: { value_numeric: true }, error: null }
  ];

  for (const result of cases) {
    let displayed = "";
    const context = {
      supabaseClient: {
        from() {
          return {
            select() {
              return {
                eq() {
                  return { maybeSingle: async () => result };
                }
              };
            }
          };
        }
      },
      document: {
        querySelector() {
          return {
            innerHTML: "",
            setAttribute(name, value) {
              displayed = `${name}: ${value}; ${this.innerHTML}`;
            }
          };
        }
      }
    };
    const { loadWeeklyFocusTarget, renderFocusScore } = runInNewContext(
      `${helperSource}\n({ loadWeeklyFocusTarget, renderFocusScore })`,
      context
    );
    renderFocusScore();
    await loadWeeklyFocusTarget();
    assert.match(displayed, /Weekly study progress: 68 percent/);
    assert.match(displayed, /<strong>68%<\/strong><span>weekly focus<\/span>/);
  }

  let displayed = "";
  const context = {
    supabaseClient: {
      from() {
        throw new Error("network unavailable");
      }
    },
    document: {
      querySelector() {
        return {
          innerHTML: "",
          setAttribute(name, value) {
            displayed = `${name}: ${value}; ${this.innerHTML}`;
          }
        };
      }
    }
  };
  const { loadWeeklyFocusTarget, renderFocusScore } = runInNewContext(
    `${helperSource}\n({ loadWeeklyFocusTarget, renderFocusScore })`,
    context
  );
  renderFocusScore();
  await loadWeeklyFocusTarget();
  assert.match(displayed, /Weekly study progress: 68 percent/);
  assert.match(displayed, /<strong>68%<\/strong><span>weekly focus<\/span>/);
});
