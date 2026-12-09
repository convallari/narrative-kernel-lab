import assert from "node:assert/strict";
import test from "node:test";

import {
  WorldEngineError,
  applyWorldProposal,
  createWorldState,
} from "../src/index.ts";
import type { EffectKind, WorldProposal } from "../src/index.ts";

const ALL_MIND_EFFECTS: EffectKind[] = [
  "update_goal",
  "set_motivation",
  "set_emotion",
  "update_attitude",
];

function mindState(allowedEffects: readonly EffectKind[]) {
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
          allowedEffectKinds: [...allowedEffects],
          allowedTargetActorIds: ["a", "b"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
}

function proposal(effects: WorldProposal["effects"]): WorldProposal {
  return {
    proposalId: "proposal.mind",
    basedOnRevision: 0,
    actionId: "a-act",
    event: {
      eventId: "event.mind",
      revision: 1,
      kind: "dialogue",
      primaryActorId: "a",
      audienceIds: ["player"],
      witnessIds: [],
      public: false,
      summary: "a mind event",
    },
    effects,
  };
}

function expectCode(code: WorldEngineError["code"], operation: () => unknown) {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof WorldEngineError);
    assert.equal(error.code, code);
    return true;
  });
}

test("adds a new active goal to the acting actor's own mind", () => {
  const result = applyWorldProposal(
    mindState(ALL_MIND_EFFECTS),
    proposal([
      {
        kind: "update_goal",
        actorId: "a",
        op: "add",
        goalId: "goal.a.new",
        text: "守护灯银",
        reason: "本回合被托付了灯银",
      },
    ]),
  );
  assert.equal(result.committed, true);
  const actorA = result.state.actors.find((x) => x.actorId === "a")!;
  const goal = actorA.mind.goals.find((g) => g.goalId === "goal.a.new");
  assert.deepEqual(goal, {
    goalId: "goal.a.new",
    text: "守护灯银",
    status: "active",
  });
});

test("achieves an existing active goal", () => {
  const state = mindState(ALL_MIND_EFFECTS);
  // 先 add 一个目标
  const seeded = applyWorldProposal(
    state,
    proposal([
      {
        kind: "update_goal",
        actorId: "a",
        op: "add",
        goalId: "goal.a.task",
        text: "完成任务",
        reason: "接到任务",
      },
    ]),
  ).state;
  const next = applyWorldProposal(
    seeded,
    {
      proposalId: "proposal.mind2",
      basedOnRevision: 1,
      actionId: "a-act",
      event: {
        eventId: "event.mind2",
        revision: 2,
        kind: "action",
        primaryActorId: "a",
        audienceIds: ["player"],
        witnessIds: [],
        public: false,
        summary: "finish",
      },
      effects: [
        {
          kind: "update_goal",
          actorId: "a",
          op: "achieve",
          goalId: "goal.a.task",
          reason: "任务已完成",
        },
      ],
    },
  );
  const goal = next.state.actors
    .find((x) => x.actorId === "a")!
    .mind.goals.find((g) => g.goalId === "goal.a.task")!;
  assert.equal(goal.status, "achieved");
});

test("updates own motivation and emotion", () => {
  const result = applyWorldProposal(
    mindState(ALL_MIND_EFFECTS),
    proposal([
      {
        kind: "set_motivation",
        actorId: "a",
        motivation: "查明真相",
        reason: "发现疑点",
      },
      {
        kind: "set_emotion",
        actorId: "a",
        emotion: "警觉",
        reason: "听到异常声响",
      },
    ]),
  );
  const actorA = result.state.actors.find((x) => x.actorId === "a")!;
  assert.equal(actorA.mind.motivation, "查明真相");
  assert.equal(actorA.mind.emotion, "警觉");
});

test("upserts own attitude toward another actor", () => {
  const result = applyWorldProposal(
    mindState(ALL_MIND_EFFECTS),
    proposal([
      {
        kind: "update_attitude",
        actorId: "a",
        targetActorId: "b",
        label: "不再信任",
        reason: "对方言行不一",
      },
    ]),
  );
  const actorA = result.state.actors.find((x) => x.actorId === "a")!;
  assert.deepEqual(actorA.mind.attitudes, [
    { targetActorId: "b", label: "不再信任" },
  ]);
});

test("rejects modifying another actor's mind (ownership gate)", () => {
  expectCode("MIND_OWNERSHIP_MISMATCH", () =>
    applyWorldProposal(
      mindState(ALL_MIND_EFFECTS),
      proposal([
        {
          kind: "set_emotion",
          actorId: "b",
          emotion: "愤怒",
          reason: "试图改别人的情绪",
        },
      ]),
    ));
});

test("rejects a mind effect with an empty reason", () => {
  expectCode("INVALID_TEXT", () =>
    applyWorldProposal(
      mindState(ALL_MIND_EFFECTS),
      proposal([
        {
          kind: "set_emotion",
          actorId: "a",
          emotion: "警觉",
          reason: "   ",
        },
      ]),
    ));
});

test("rejects achieving a goal that does not exist", () => {
  expectCode("UNKNOWN_GOAL", () =>
    applyWorldProposal(
      mindState(ALL_MIND_EFFECTS),
      proposal([
        {
          kind: "update_goal",
          actorId: "a",
          op: "achieve",
          goalId: "goal.missing",
          reason: "引用不存在的目标",
        },
      ]),
    ));
});

test("rejects transitioning a terminal goal again", () => {
  const state = mindState(ALL_MIND_EFFECTS);
  const seeded = applyWorldProposal(
    state,
    proposal([
      {
        kind: "update_goal",
        actorId: "a",
        op: "add",
        goalId: "goal.a.t",
        text: "t",
        reason: "r",
      },
    ]),
  ).state;
  const abandoned = applyWorldProposal(
    seeded,
    {
      proposalId: "proposal.abandon",
      basedOnRevision: 1,
      actionId: "a-act",
      event: {
        eventId: "event.abandon",
        revision: 2,
        kind: "action",
        primaryActorId: "a",
        audienceIds: ["player"],
        witnessIds: [],
        public: false,
        summary: "abandon",
      },
      effects: [
        {
          kind: "update_goal",
          actorId: "a",
          op: "abandon",
          goalId: "goal.a.t",
          reason: "放弃",
        },
      ],
    },
  ).state;
  expectCode("ILLEGAL_GOAL_TRANSITION", () =>
    applyWorldProposal(
      abandoned,
      {
        proposalId: "proposal.again",
        basedOnRevision: 2,
        actionId: "a-act",
        event: {
          eventId: "event.again",
          revision: 3,
          kind: "action",
          primaryActorId: "a",
          audienceIds: ["player"],
          witnessIds: [],
          public: false,
          summary: "again",
        },
        effects: [
          {
            kind: "update_goal",
            actorId: "a",
            op: "achieve",
            goalId: "goal.a.t",
            reason: "终态再转",
          },
        ],
      },
    ));
});

test("rejects an attitude toward an unknown actor", () => {
  expectCode("UNKNOWN_ACTOR", () =>
    applyWorldProposal(
      mindState(ALL_MIND_EFFECTS),
      proposal([
        {
          kind: "update_attitude",
          actorId: "a",
          targetActorId: "ghost",
          label: "怀疑",
          reason: "目标不存在",
        },
      ]),
    ));
});

test("rejects a mind effect the action does not authorize", () => {
  expectCode("EFFECT_NOT_ALLOWED", () =>
    applyWorldProposal(
      mindState(["set_fact"]),
      proposal([
        {
          kind: "set_emotion",
          actorId: "a",
          emotion: "警觉",
          reason: "动作未授权心理 effect",
        },
      ]),
    ));
});
