import assert from "node:assert/strict";
import test from "node:test";

import { buildContrast, buildReplayReport } from "../src/index.ts";

test("contrast: naive side commits the accusation and breaks the causal chain", () => {
  const report = buildContrast();

  assert.equal(report.naive.status, "committed");
  assert.equal(report.naive.state.facts.truthRevealed, true);
  // 真实矛盾：case_resolved 已满足，前置 confrontation 却未满足
  assert.ok(report.naive.contradictions.length >= 1);
  const broken = report.naive.contradictions.some(
    (c) => c.attractorId === "case_resolved",
  );
  assert.equal(broken, true);
});

test("contrast: kernel side rejects the same proposal and rolls back to r0", () => {
  const report = buildContrast();

  assert.equal(report.kernel.status, "rejected");
  if (report.kernel.status !== "rejected") return;
  assert.equal(report.kernel.errorCode, "ATTRACTOR_PREREQUISITE_MISSING");
  assert.equal(report.kernel.revision, 0);
  assert.equal(report.kernel.state.facts.truthRevealed, false);
});

test("contrast: deterministic replay yields identical digests", () => {
  const replay = buildReplayReport();
  assert.equal(replay.equal, true);
  assert.equal(replay.digestA, replay.digestB);
  assert.ok(replay.digestA.length === 64);
});
