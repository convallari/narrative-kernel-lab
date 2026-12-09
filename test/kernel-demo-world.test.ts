import assert from "node:assert/strict";
import test from "node:test";

import { buildDemoWorld } from "../src/index.ts";

test("demo world builds the full investigation and closes the case", () => {
  const state = buildDemoWorld();

  // 12 个内核回合 + 5 次确定性移动，每次原子提交修订号 +1
  assert.equal(state.revision, 17);
  assert.equal(state.eventLog.length, 17);
  assert.ok(state.attractors.every((a) => a.status === "satisfied"));

  assert.equal(state.facts.truthRevealed, true);
  assert.equal(state.facts.chestEmpty, true);
  assert.equal(state.facts.silverAssayed, true);

  // 金万贯的出资承诺最终违约，且记录了裁决来源事件
  const jin = state.actors.find((a) => a.actorId === "jin");
  const pledge = jin?.commitments[0];
  assert.equal(pledge?.status, "broken");
  assert.ok(pledge?.resolutionEventId);
});
