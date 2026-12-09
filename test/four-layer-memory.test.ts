import assert from "node:assert/strict";
import test from "node:test";

import {
  applyWorldProposal,
  builtinStagePrompts,
  contextConfig,
  createWorldState,
  defaultKernelConfig,
  inspectMemoryMechanism,
  projectActorWorld,
  projectSystemWorld,
} from "../src/index.ts";
import type { KernelConfig } from "../src/index.ts";

function buildTestWorld() {
  const s0 = createWorldState({
    locations: ["inn", "dock"],
    actors: [
      { actorId: "shen", locationId: "inn" },
      { actorId: "alu", locationId: "dock" },
    ],
    facts: { public_news: "修桥动工", secret_key: "第二把钥匙在沈砚处" },
    activeScene: {
      sceneId: "inn",
      presentActorIds: ["shen"],
      allowedActions: [
        {
          actionId: "shen.respond",
          actorId: "shen",
          allowedEffectKinds: ["add_knowledge", "create_commitment", "set_emotion"],
          allowedTargetActorIds: ["shen"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
  const withVis = {
    ...s0,
    factVisibility: { public_news: "public" as const, secret_key: ["shen"] },
    customState: { reputation: { shen: 80 } },
  };

  // 提交 3 条事件：e1 私密（仅 shen 与 player）、e2 公开、e3 私密
  const r1 = applyWorldProposal(withVis, {
    proposalId: "p1",
    basedOnRevision: 0,
    actionId: "shen.respond",
    event: {
      eventId: "e1",
      revision: 1,
      kind: "dialogue",
      primaryActorId: "shen",
      audienceIds: ["player"],
      witnessIds: [],
      public: false,
      summary: "沈砚低声提起第二把钥匙",
    },
    effects: [
      { kind: "add_knowledge", actorId: "shen", knowledgeId: "k1", statement: "已向公断人提及钥匙" },
    ],
  }).state;

  const r2 = applyWorldProposal(r1, {
    proposalId: "p2",
    basedOnRevision: 1,
    actionId: "shen.respond",
    event: {
      eventId: "e2",
      revision: 2,
      kind: "action",
      primaryActorId: "shen",
      audienceIds: ["player"],
      witnessIds: [],
      public: true,
      summary: "沈砚在客栈门口挂出告示",
    },
    effects: [],
  }).state;

  const r3 = applyWorldProposal(r2, {
    proposalId: "p3",
    basedOnRevision: 2,
    actionId: "shen.respond",
    event: {
      eventId: "e3",
      revision: 3,
      kind: "dialogue",
      primaryActorId: "shen",
      audienceIds: ["player"],
      witnessIds: [],
      public: false,
      summary: "沈砚承诺天亮前交出账册",
    },
    effects: [
      { kind: "create_commitment", actorId: "shen", commitmentId: "c1", madeToActorId: "player", summary: "交出账册" },
    ],
  }).state;

  return r3;
}

test("四层记忆：亲历事件流 visibleEvents 按硬可见性精确隔离", () => {
  const world = buildTestWorld();
  const cfg = contextConfig(defaultKernelConfig());

  const shenView = projectActorWorld(world, "shen", cfg) as {
    visibleEvents: Array<{ eventId: string; observeReason: string }>;
  };
  assert.deepEqual(
    shenView.visibleEvents.map((e) => e.eventId),
    ["e1", "e2", "e3"],
  );
  assert.equal(shenView.visibleEvents[0]!.observeReason, "self");

  // 不在场的阿橹只能看到公开事件 e2，看不到 e1 和 e3 私语
  const aluView = projectActorWorld(world, "alu", cfg) as {
    visibleEvents: Array<{ eventId: string; observeReason: string }>;
  };
  assert.deepEqual(
    aluView.visibleEvents.map((e) => e.eventId),
    ["e2"],
  );
  assert.equal(aluView.visibleEvents[0]!.observeReason, "public");
});

test("四层记忆：滑动窗口 visibleEventsWindow 截断旧事件，关闭开关则不投影", () => {
  const world = buildTestWorld();
  const baseCfg = contextConfig(defaultKernelConfig());

  const win2 = projectActorWorld(world, "shen", {
    ...baseCfg,
    visibleEventsWindow: 2,
  }) as { visibleEvents: Array<{ eventId: string }> };
  assert.deepEqual(win2.visibleEvents.map((e) => e.eventId), ["e2", "e3"]);

  const disabled = projectActorWorld(world, "shen", {
    ...baseCfg,
    includeVisibleEvents: false,
  });
  assert.equal("visibleEvents" in disabled, false);
});

test("四层记忆：系统节点视野 public 与 omniscient 严格区分", () => {
  const world = buildTestWorld();
  const cfg = contextConfig(defaultKernelConfig());

  const pubSys = projectSystemWorld(world, cfg, "public") as {
    facts: Record<string, unknown>;
    visibleEvents: Array<{ eventId: string }>;
  };
  assert.equal("secret_key" in pubSys.facts, false);
  assert.deepEqual(pubSys.visibleEvents.map((e) => e.eventId), ["e2"]);

  const omniSys = projectSystemWorld(world, cfg, "omniscient") as {
    facts: Record<string, unknown>;
    visibleEvents: Array<{ eventId: string }>;
  };
  assert.equal("secret_key" in omniSys.facts, true);
  assert.deepEqual(omniSys.visibleEvents.map((e) => e.eventId), ["e1", "e2", "e3"]);
});

test("四层记忆透视器 inspectMemoryMechanism 完整输出四层结构与遮蔽原因", () => {
  const world = buildTestWorld();
  const base = defaultKernelConfig();
  const patched: KernelConfig = {
    ...base,
    nodes: base.nodes.map((n) =>
      n.type === "context" ? { ...n, config: { ...n.config, visibleEventsWindow: 2 } } : n,
    ),
  };

  const aluReport = inspectMemoryMechanism(world, patched, { kind: "actor", actorId: "alu" });
  assert.equal(aluReport.layer1_perception.visibleSummary.visibleEventsCount, 1);
  assert.equal(aluReport.layer1_perception.visibleSummary.maskedEventsCount, 2);
  assert.equal(aluReport.layer1_perception.visibleSummary.maskedFactsCount, 1);
  assert.ok(aluReport.layer1_perception.maskedItems.some((m) => m.category === "fact" && m.id === "secret_key"));
  assert.equal(aluReport.layer4_writeGates.isPresentInActiveScene, false);

  const shenReport = inspectMemoryMechanism(world, patched, { kind: "actor", actorId: "shen" });
  assert.equal(shenReport.layer3_projection.totalObservableEvents, 3);
  assert.equal(shenReport.layer3_projection.projectedEventsCount, 2);
  assert.equal(shenReport.layer3_projection.truncatedOldEventsCount, 1);
  assert.equal(shenReport.layer4_writeGates.isPresentInActiveScene, true);
  assert.ok(shenReport.layer4_writeGates.allowedEffects.includes("add_knowledge"));
});

test("内置提示词导出器 builtinStagePrompts 公开全部默认提示词与输出契约", () => {
  const world = buildTestWorld();
  const prompts = builtinStagePrompts(world, defaultKernelConfig());
  assert.ok(prompts.router.defaultPrompt.includes("选角器"));
  assert.ok(prompts.director.defaultPrompt.includes("导演"));
  assert.ok(prompts.ai.defaultPrompt.includes("角色演绎器"));
  assert.equal(prompts.effectSignatures.length, 15);
});
