import assert from "node:assert/strict";
import test from "node:test";

import {
  createWorldState,
  kernelScenario,
  runScriptedRejection,
} from "../src/index.ts";

test("scripted rejection: a demand trying to skip the chain is rejected", () => {
  const state = createWorldState(kernelScenario);
  const live = runScriptedRejection(state);

  assert.equal(live.status, "rejected");
  if (live.status !== "rejected") return;
  assert.equal(live.errorCode, "ATTRACTOR_PREREQUISITE_MISSING");
  assert.equal(live.intent.effects[0]?.type, "satisfy_attractor");
});

test("scripted rejection: the world is rolled back, revision stays at r0 and chest not empty", () => {
  const state = createWorldState(kernelScenario);
  const eventsBefore = state.eventLog.length;
  const live = runScriptedRejection(state);

  assert.equal(live.revision, 0);
  assert.equal(state.revision, 0);
  assert.equal(state.eventLog.length, eventsBefore);
  assert.equal(state.facts.chestEmpty, false);
});
