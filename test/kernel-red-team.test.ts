import assert from "node:assert/strict";
import test from "node:test";

import { runRedTeam } from "../src/index.ts";

test("red team: every attack is blocked with the exact error code", () => {
  const reports = runRedTeam();

  assert.equal(reports.length, 8);
  for (const item of reports) {
    assert.equal(item.blocked, true, `attack ${item.id} should be blocked`);
    assert.equal(item.status, "rejected");
    assert.equal(
      item.codeMatches,
      true,
      `attack ${item.id} expected ${item.expectedCode}, got ${item.errorCode}`,
    );
    assert.equal(item.errorCode, item.expectedCode);
  }
});

test("red team: a rejected attack never advances the revision (atomic rollback)", () => {
  const reports = runRedTeam();
  for (const item of reports) {
    assert.equal(
      item.revisionAfter,
      item.revisionBefore,
      `attack ${item.id} must not commit a partial revision`,
    );
  }
});
