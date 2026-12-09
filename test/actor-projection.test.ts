import assert from "node:assert/strict";
import test from "node:test";

import {
  contextConfig,
  createWorldState,
  defaultKernelConfig,
  emptyPerception,
  projectActorWorld,
  projectPublicWorld,
} from "../src/index.ts";
import type {
  ActorState,
  PerceptionPolicy,
  WorldState,
} from "../src/index.ts";

const CFG = contextConfig(defaultKernelConfig());

function buildWorld(
  perceptionA: PerceptionPolicy = emptyPerception(),
): WorldState {
  const base = createWorldState({
    locations: ["hall"],
    actors: [
      { actorId: "a", locationId: "hall", perception: perceptionA },
      { actorId: "b", locationId: "hall" },
    ],
    facts: { pub: "公开", secret: "秘密" },
    activeScene: {
      sceneId: "scene",
      presentActorIds: ["a", "b"],
      allowedActions: [
        { actionId: "a-act", actorId: "a", allowedEffectKinds: [], allowedTargetActorIds: [], allowedAttractorIds: [] },
        { actionId: "b-act", actorId: "b", allowedEffectKinds: [], allowedTargetActorIds: [], allowedAttractorIds: [] },
      ],
    },
  });

  const actors = base.actors.map((actor): ActorState =>
    actor.actorId === "b"
      ? {
          ...actor,
          knowledge: [{ knowledgeId: "k1", statement: "B的秘密知识", sourceEventId: "e1" }],
        }
      : actor
  );
  return {
    ...base,
    actors,
    factVisibility: { pub: "public", secret: ["b"] },
    customState: { rep: { b: 10 } },
  };
}

test("硬可见性：公共事实可见，他人受限事实被遮蔽", () => {
  const view = projectActorWorld(buildWorld(), "a", CFG) as {
    facts: Record<string, unknown>;
  };
  assert.equal("pub" in view.facts, true);
  assert.equal("secret" in view.facts, false);
});

test("受限事实对受众角色可见", () => {
  const view = projectActorWorld(buildWorld(), "b", CFG) as {
    facts: Record<string, unknown>;
  };
  assert.equal("secret" in view.facts, true);
});

test("角色默认看不到他人内心，自己内心全量可见", () => {
  const view = projectActorWorld(buildWorld(), "a", CFG) as {
    actors: Array<Record<string, unknown>>;
  };
  const self = view.actors.find((x) => x.actorId === "a")!;
  const other = view.actors.find((x) => x.actorId === "b")!;
  assert.equal("goals" in self, true);
  assert.equal("motivation" in self, true);
  assert.equal("knowledge" in other, false);
  assert.equal("goals" in other, false);
  assert.equal("motivation" in other, false);
  // 外在位置/身份仍可见
  assert.equal(other.locationId, "hall");
});

test("感知策略 observableActorIds 显式放行他人内心", () => {
  const policy: PerceptionPolicy = {
    ...emptyPerception(),
    observableActorIds: ["b"],
  };
  const view = projectActorWorld(buildWorld(policy), "a", CFG) as {
    actors: Array<Record<string, unknown>>;
  };
  const other = view.actors.find((x) => x.actorId === "b")!;
  assert.equal("knowledge" in other, true);
  assert.equal("motivation" in other, true);
});

test("感知策略 extraFactKeys 显式放行受限事实", () => {
  const policy: PerceptionPolicy = {
    ...emptyPerception(),
    extraFactKeys: ["secret"],
  };
  const view = projectActorWorld(buildWorld(policy), "a", CFG) as {
    facts: Record<string, unknown>;
  };
  assert.equal("secret" in view.facts, true);
});

test("customState 默认遮蔽，customStateDomains 放行", () => {
  const hidden = projectActorWorld(buildWorld(), "a", CFG) as {
    customState: Record<string, unknown>;
  };
  assert.equal("rep" in hidden.customState, false);

  const policy: PerceptionPolicy = {
    ...emptyPerception(),
    customStateDomains: ["rep"],
  };
  const shown = projectActorWorld(buildWorld(policy), "a", CFG) as {
    customState: Record<string, unknown>;
  };
  assert.equal("rep" in shown.customState, true);
});

test("公共视角不含任何角色内心，只给公共事实与外在", () => {
  const view = projectPublicWorld(buildWorld(), CFG) as {
    facts: Record<string, unknown>;
    actors: Array<Record<string, unknown>>;
  };
  assert.equal("secret" in view.facts, false);
  for (const actor of view.actors) {
    assert.equal("knowledge" in actor, false);
    assert.equal("goals" in actor, false);
  }
});

test("未知角色抛 UNKNOWN_ACTOR", () => {
  assert.throws(
    () => projectActorWorld(buildWorld(), "ghost", CFG),
    (error: unknown) =>
      (error as { code?: string }).code === "UNKNOWN_ACTOR",
  );
});
