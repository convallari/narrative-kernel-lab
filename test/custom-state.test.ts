import assert from "node:assert/strict";
import test from "node:test";

import {
  WorldEngineError,
  applyWorldProposal,
  createWorldState,
} from "../src/index.ts";
import type { CustomStateEffect, WorldProposal } from "../src/index.ts";

function customStateState() {
  return createWorldState({
    locations: ["hall"],
    actors: [
      { actorId: "a", locationId: "hall" },
      { actorId: "b", locationId: "hall" },
    ],
    activeScene: {
      sceneId: "scene",
      presentActorIds: ["a", "b"],
      allowedActions: [
        {
          actionId: "a-act",
          actorId: "a",
          allowedEffectKinds: ["custom_state"],
          allowedTargetActorIds: ["a", "b"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
}

let seq = 0;
function turnProposal(effects: readonly CustomStateEffect[], revision: number): WorldProposal {
  seq += 1;
  return {
    proposalId: `proposal.cs${seq}`,
    basedOnRevision: revision,
    actionId: "a-act",
    event: {
      eventId: `event.cs${seq}`,
      revision: revision + 1,
      kind: "action",
      primaryActorId: "a",
      audienceIds: ["player"],
      witnessIds: [],
      public: false,
      summary: `cs ${seq}`,
    },
    effects,
  };
}

function effect(partial: Omit<CustomStateEffect, "kind" | "actorId" | "reason">): CustomStateEffect {
  return {
    kind: "custom_state",
    actorId: "a",
    reason: "本回合事件触发",
    ...partial,
  };
}

function expectCode(code: WorldEngineError["code"], operation: () => unknown) {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof WorldEngineError);
    assert.equal(error.code, code);
    return true;
  });
}

test("set writes and replaces a custom state value", () => {
  let state = customStateState();
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "reputation", key: "town", op: "set", value: 1 })], 0),
  ).state;
  assert.equal(state.customState.reputation?.town, 1);

  // 再次 set 整体替换（含类型变化）
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "reputation", key: "town", op: "set", value: "trusted" })], 1),
  ).state;
  assert.equal(state.customState.reputation?.town, "trusted");
});

test("merge combines JSON objects across turns", () => {
  let state = customStateState();
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "faction", key: "guild", op: "merge", value: { a: 1 } })], 0),
  ).state;
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "faction", key: "guild", op: "merge", value: { b: 2 } })], 1),
  ).state;
  assert.deepEqual(state.customState.faction?.guild, { a: 1, b: 2 });
});

test("append pushes elements onto an array", () => {
  let state = customStateState();
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "clues", key: "list", op: "append", value: "first" })], 0),
  ).state;
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "clues", key: "list", op: "append", value: "second" })], 1),
  ).state;
  assert.deepEqual(state.customState.clues?.list, ["first", "second"]);
});

test("remove deletes a key", () => {
  let state = customStateState();
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "reputation", key: "town", op: "set", value: 1 })], 0),
  ).state;
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "reputation", key: "town", op: "remove" })], 1),
  ).state;
  assert.equal(
    Object.prototype.hasOwnProperty.call(state.customState.reputation ?? {}, "town"),
    false,
  );
});

test("rejects a custom state effect from another actor (ownership gate)", () => {
  expectCode("CUSTOM_STATE_OWNERSHIP_MISMATCH", () =>
    applyWorldProposal(
      customStateState(),
      turnProposal([
        {
          kind: "custom_state",
          actorId: "b",
          domain: "reputation",
          key: "town",
          op: "set",
          value: 1,
          reason: "试图替别人写",
        },
      ], 0),
    ));
});

test("rejects merge with a non-object value", () => {
  expectCode("INVALID_CUSTOM_STATE", () =>
    applyWorldProposal(
      customStateState(),
      turnProposal([effect({ domain: "faction", key: "g", op: "merge", value: [1, 2] })], 0),
    ));
});

test("rejects appending to an existing non-array value", () => {
  let state = customStateState();
  state = applyWorldProposal(
    state,
    turnProposal([effect({ domain: "clues", key: "x", op: "set", value: { nested: true } })], 0),
  ).state;
  expectCode("INVALID_CUSTOM_STATE", () =>
    applyWorldProposal(
      state,
      turnProposal([effect({ domain: "clues", key: "x", op: "append", value: "v" })], 1),
    ));
});

test("rejects remove carrying a value and set missing a value", () => {
  expectCode("INVALID_CUSTOM_STATE", () =>
    applyWorldProposal(
      customStateState(),
      turnProposal([effect({ domain: "d", key: "k", op: "remove", value: 1 })], 0),
    ));
  expectCode("INVALID_CUSTOM_STATE", () =>
    applyWorldProposal(
      customStateState(),
      turnProposal([{
        kind: "custom_state",
        actorId: "a",
        domain: "d",
        key: "k",
        op: "set",
        reason: "r",
      }], 0),
    ));
});
