import assert from "node:assert/strict";
import test from "node:test";

import {
  WorldEngineError,
  applyWorldProposal,
  createWorldState,
  type WorldProposal,
  type WorldState,
} from "../src/index.ts";

function makeState(): WorldState {
  return createWorldState({
    locations: ["room", "yard"],
    actors: [
      { actorId: "alice", locationId: "room" },
      { actorId: "bob", locationId: "room" },
      { actorId: "carol", locationId: "yard" },
    ],
    items: [
      {
        itemId: "key1",
        itemType: "key",
        name: "铜钥匙",
        ownerKind: "actor",
        ownerId: "alice",
      },
      {
        itemId: "coin",
        itemType: "money",
        name: "银元",
        ownerKind: "player",
        ownerId: "player",
      },
    ],
    activeScene: {
      sceneId: "indoor",
      presentActorIds: ["alice", "bob"],
      allowedActions: [
        {
          actionId: "alice_act",
          actorId: "alice",
          allowedEffectKinds: [
            "set_fact",
            "create_item",
            "transfer_item",
            "show_item",
            "consume_item",
          ],
          allowedTargetActorIds: ["bob"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
}

let seq = 0;

function proposal(
  state: WorldState,
  effects: WorldProposal["effects"],
  summary = "一次动作",
): WorldProposal {
  seq += 1;
  return {
    proposalId: `proposal.t${seq}`,
    basedOnRevision: state.revision,
    actionId: "alice_act",
    event: {
      eventId: `event.t${seq}`,
      revision: state.revision + 1,
      kind: "action",
      primaryActorId: "alice",
      audienceIds: ["bob"],
      witnessIds: [],
      public: false,
      summary,
    },
    effects,
  };
}

function commit(state: WorldState, effects: WorldProposal["effects"]) {
  return applyWorldProposal(state, proposal(state, effects));
}

function isError(code: string): (error: unknown) => boolean {
  return (error: unknown) =>
    error instanceof WorldEngineError && error.code === code;
}

test("初始物品按归属建立", () => {
  const state = makeState();
  assert.equal(state.items.length, 2);
  const key = state.items.find((item) => item.itemId === "key1");
  assert.ok(key);
  assert.equal(key?.ownerKind, "actor");
  assert.equal(key?.ownerId, "alice");
});

test("合法创建物品", () => {
  const state = makeState();
  const result = commit(state, [
    {
      kind: "create_item",
      itemId: "lamp",
      itemType: "tool",
      name: "油灯",
      ownerKind: "actor",
      ownerId: "bob",
    },
  ]);
  assert.equal(result.committed, true);
  const lamp = result.state.items.find((item) => item.itemId === "lamp");
  assert.equal(lamp?.ownerId, "bob");
});

test("重复创建被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "create_item",
          itemId: "key1",
          itemType: "key",
          name: "x",
          ownerKind: "player",
          ownerId: "player",
        },
      ]),
    isError("DUPLICATE_ITEM_ID"),
  );
});

test("持有者出示物品，归属不变", () => {
  const state = makeState();
  const result = commit(state, [
    {
      kind: "show_item",
      itemId: "key1",
      fromOwnerKind: "actor",
      fromOwnerId: "alice",
    },
  ]);
  assert.equal(result.committed, true);
  const key = result.state.items.find((item) => item.itemId === "key1");
  assert.equal(key?.ownerId, "alice");
});

test("非持有者出示被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "show_item",
          itemId: "key1",
          fromOwnerKind: "actor",
          fromOwnerId: "bob",
        },
      ]),
    isError("ITEM_NOT_HELD"),
  );
});

test("玩家出示自己持有的物品", () => {
  const state = makeState();
  const result = commit(state, [
    {
      kind: "show_item",
      itemId: "coin",
      fromOwnerKind: "player",
      fromOwnerId: "player",
    },
  ]);
  assert.equal(result.committed, true);
});

test("转移给在场角色", () => {
  const state = makeState();
  const result = commit(state, [
    {
      kind: "transfer_item",
      itemId: "key1",
      fromOwnerKind: "actor",
      fromOwnerId: "alice",
      toOwnerKind: "actor",
      toOwnerId: "bob",
    },
  ]);
  assert.equal(result.committed, true);
  const key = result.state.items.find((item) => item.itemId === "key1");
  assert.equal(key?.ownerId, "bob");
});

test("转移给不在场角色被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "transfer_item",
          itemId: "key1",
          fromOwnerKind: "actor",
          fromOwnerId: "alice",
          toOwnerKind: "actor",
          toOwnerId: "carol",
        },
      ]),
    isError("ITEM_TARGET_NOT_PRESENT"),
  );
});

test("转移给不存在角色被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "transfer_item",
          itemId: "key1",
          fromOwnerKind: "actor",
          fromOwnerId: "alice",
          toOwnerKind: "actor",
          toOwnerId: "ghost",
        },
      ]),
    isError("ITEM_TARGET_INVALID"),
  );
});

test("非持有者转移被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "transfer_item",
          itemId: "key1",
          fromOwnerKind: "actor",
          fromOwnerId: "bob",
          toOwnerKind: "actor",
          toOwnerId: "bob",
        },
      ]),
    isError("ITEM_NOT_HELD"),
  );
});

test("消耗物品后消失", () => {
  const state = makeState();
  const result = commit(state, [
    {
      kind: "consume_item",
      itemId: "key1",
      fromOwnerKind: "actor",
      fromOwnerId: "alice",
    },
  ]);
  assert.equal(result.committed, true);
  assert.equal(
    result.state.items.some((item) => item.itemId === "key1"),
    false,
  );
});

test("非持有者消耗被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "consume_item",
          itemId: "key1",
          fromOwnerKind: "player",
          fromOwnerId: "player",
        },
      ]),
    isError("ITEM_NOT_HELD"),
  );
});

test("操作未知物品被驳回", () => {
  const state = makeState();
  assert.throws(
    () =>
      commit(state, [
        {
          kind: "show_item",
          itemId: "nope",
          fromOwnerKind: "actor",
          fromOwnerId: "alice",
        },
      ]),
    isError("UNKNOWN_ITEM"),
  );
});

test("非法物品效果导致整笔回滚", () => {
  const state = makeState();
  assert.throws(
    () =>
      applyWorldProposal(
        state,
        proposal(state, [
          { kind: "set_fact", key: "door", value: true },
          {
            kind: "show_item",
            itemId: "key1",
            fromOwnerKind: "actor",
            fromOwnerId: "bob",
          },
        ]),
      ),
    isError("ITEM_NOT_HELD"),
  );
  assert.equal(state.revision, 0);
  assert.equal(state.facts.door, undefined);
});
