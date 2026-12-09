import assert from "node:assert/strict";
import test from "node:test";

import {
  createWorldState,
  movePlayerToScene,
  WorldEngineError,
} from "../src/index.ts";
import type { CreateWorldStateOptions } from "../src/index.ts";

function twoSceneOptions(): CreateWorldStateOptions {
  return {
    locations: ["a", "b"],
    actors: [
      { actorId: "npcA", locationId: "a" },
      { actorId: "npcB", locationId: "b" },
    ],
    items: [
      {
        itemId: "key",
        itemType: "document",
        name: "钥匙",
        ownerKind: "player",
        ownerId: "player",
      },
    ],
    scenes: [
      {
        sceneId: "a",
        presentActorIds: ["npcA"],
        allowedActions: [
          {
            actionId: "a_act",
            actorId: "npcA",
            allowedEffectKinds: ["set_fact"],
            allowedTargetActorIds: [],
            allowedAttractorIds: [],
          },
        ],
      },
      {
        sceneId: "b",
        presentActorIds: ["npcB"],
        allowedActions: [
          {
            actionId: "b_act",
            actorId: "npcB",
            allowedEffectKinds: ["set_fact"],
            allowedTargetActorIds: [],
            allowedAttractorIds: [],
          },
        ],
      },
    ],
  };
}

test("scene transition: initial world anchors the player to the first scene", () => {
  const state = createWorldState(twoSceneOptions());

  assert.equal(state.scenes.length, 2);
  assert.equal(state.playerLocationId, "a");
  assert.equal(state.activeScene?.sceneId, "a");
});

test("scene transition: moving switches scene and advances revision", () => {
  const state = createWorldState(twoSceneOptions());
  const moved = movePlayerToScene(state, "b");

  assert.equal(moved.revision, 1);
  assert.equal(moved.playerLocationId, "b");
  assert.equal(moved.activeScene?.sceneId, "b");
  assert.equal(moved.eventLog.length, 1);
  assert.equal(moved.eventLog[0]?.kind, "player_input");
});

test("scene transition: items carry across scenes without changing ownership", () => {
  const state = createWorldState(twoSceneOptions());
  const moved = movePlayerToScene(state, "b");

  const key = moved.items.find((item) => item.itemId === "key");
  assert.ok(key);
  assert.equal(key?.ownerKind, "player");
  assert.equal(key?.ownerId, "player");
});

test("scene transition: only actors at the destination observe the arrival", () => {
  const state = createWorldState(twoSceneOptions());
  const moved = movePlayerToScene(state, "b");
  const moveEventId = moved.eventLog[0]?.eventId;

  const npcA = moved.actors.find((actor) => actor.actorId === "npcA");
  const npcB = moved.actors.find((actor) => actor.actorId === "npcB");
  assert.equal(npcB?.memoryEventIds.includes(moveEventId!), true);
  assert.equal(npcA?.memoryEventIds.includes(moveEventId!), false);
});

test("scene transition: moving to an unknown location is rejected", () => {
  const state = createWorldState(twoSceneOptions());

  assert.throws(
    () => movePlayerToScene(state, "nowhere"),
    (error: unknown) =>
      error instanceof WorldEngineError &&
      error.code === "UNKNOWN_LOCATION",
  );
  // 驳回不改变原状态
  assert.equal(state.revision, 0);
  assert.equal(state.playerLocationId, "a");
});

test("scene transition: moving to the current scene is idempotent", () => {
  const state = createWorldState(twoSceneOptions());
  const again = movePlayerToScene(state, "a");

  assert.equal(again, state);
  assert.equal(again.revision, 0);
});

test("scene transition: explicit playerLocationId overrides the default", () => {
  const state = createWorldState({
    ...twoSceneOptions(),
    playerLocationId: "b",
  });

  assert.equal(state.playerLocationId, "b");
  assert.equal(state.activeScene?.sceneId, "b");
});
