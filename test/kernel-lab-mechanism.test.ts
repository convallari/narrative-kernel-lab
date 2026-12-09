import assert from "node:assert/strict";
import test from "node:test";

import {
  applyWorldProposal,
  buildIntentMessages,
  contextConfig,
  createWorldState,
  defaultKernelConfig,
  extractJsonBlock,
  normalizeModelOutput,
  projectActorWorld,
  repairJson,
  stripCodeFence,
  validateKernelConfig,
} from "../src/index.ts";
import type { KernelConfig } from "../src/index.ts";

/* ---------------- helpers ---------------- */

function patchConfig(type: string, patch: Record<string, unknown>): KernelConfig {
  const base = defaultKernelConfig();
  const nodes = base.nodes.map((n) =>
    n.type === type ? { ...n, config: { ...n.config, ...patch } } : n);
  // 结构正确性由 validateKernelConfig 运行时兜底，此处断言收窄判别联合
  const cfg = { ...base, nodes } as unknown as KernelConfig;
  validateKernelConfig(cfg);
  return cfg;
}

function strengthState() {
  return createWorldState({
    locations: ["hall"],
    actors: [{ actorId: "a", locationId: "hall" }],
    attractors: [
      { attractorId: "pre", strength: "free", prerequisiteIds: [] },
      { attractorId: "hardNode", strength: "hard", prerequisiteIds: ["pre"] },
      { attractorId: "elasticNode", strength: "elastic", prerequisiteIds: ["pre"] },
      { attractorId: "freeNode", strength: "free", prerequisiteIds: ["pre"] },
    ],
    activeScene: {
      sceneId: "s",
      presentActorIds: ["a"],
      allowedActions: [{
        actionId: "act",
        actorId: "a",
        allowedEffectKinds: ["satisfy_attractor"],
        allowedTargetActorIds: [],
        allowedAttractorIds: ["pre", "hardNode", "elasticNode", "freeNode"],
      }],
    },
  });
}

function satisfy(nodeId: string) {
  return {
    proposalId: `p.${nodeId}`,
    basedOnRevision: 0,
    actionId: "act",
    event: {
      eventId: `e.${nodeId}`,
      revision: 1,
      kind: "action" as const,
      primaryActorId: "a",
      audienceIds: [],
      witnessIds: [],
      public: false,
      summary: nodeId,
    },
    effects: [{ kind: "satisfy_attractor" as const, attractorId: nodeId }],
  };
}

/* ---------------- strength 三档 ---------------- */

test("strength hard：前置缺失时驳回", () => {
  assert.throws(
    () => applyWorldProposal(strengthState(), satisfy("hardNode")),
    (e: { code: string }) => e.code === "ATTRACTOR_PREREQUISITE_MISSING",
  );
});

test("strength elastic：放行并产出放松警告", () => {
  const r = applyWorldProposal(strengthState(), satisfy("elasticNode"));
  assert.equal(r.committed, true);
  assert.equal(r.warnings.length, 1);
  assert.equal(r.warnings[0]!.code, "ATTRACTOR_RELAXED");
  assert.equal(r.warnings[0]!.attractorId, "elasticNode");
  assert.equal(r.warnings[0]!.missingPrerequisiteId, "pre");
});

test("strength free：放行且无警告", () => {
  const r = applyWorldProposal(strengthState(), satisfy("freeNode"));
  assert.equal(r.committed, true);
  assert.deepEqual(r.warnings, []);
});

/* ---------------- parse 归一化纯函数 ---------------- */

const parseCfg = (over: Record<string, unknown> = {}) => ({
  jsonOnly: true,
  stripCodeFence: true,
  lenientRepair: true,
  maxRetries: 0,
  ...over,
});

test("stripCodeFence 剥离 Markdown 围栏", () => {
  assert.deepEqual(JSON.parse(stripCodeFence("```json\n{\"a\":1}\n```")), { a: 1 });
});

test("extractJsonBlock 从夹带文字中定位 JSON", () => {
  assert.deepEqual(JSON.parse(extractJsonBlock("before {\"b\":2} after")), { b: 2 });
});

test("extractJsonBlock 不被字符串内括号干扰", () => {
  assert.deepEqual(JSON.parse(extractJsonBlock("{\"x\":\"a}b\"}")), { x: "a}b" });
});

test("repairJson 去除尾逗号", () => {
  assert.deepEqual(JSON.parse(repairJson("{\"a\":1,}")), { a: 1 });
});

test("normalizeModelOutput 直接解析正常 JSON", () => {
  assert.deepEqual(normalizeModelOutput("{\"a\":1}", parseCfg()), { a: 1 });
});

test("normalizeModelOutput 恢复带围栏输出", () => {
  assert.deepEqual(normalizeModelOutput("```json\n{\"a\":1}\n```", parseCfg()), { a: 1 });
});

test("关闭 lenientRepair 时尾逗号仍报错", () => {
  assert.throws(() => normalizeModelOutput("{\"a\":1,}", parseCfg({ lenientRepair: false })));
});

/* ---------------- 字段级投影 + 占位符 + 追加规则 ---------------- */

function memoryState() {
  return createWorldState({
    locations: ["hall"],
    actors: [{ actorId: "a", locationId: "hall" }],
    activeScene: {
      sceneId: "s",
      presentActorIds: ["a"],
      allowedActions: [{
        actionId: "act",
        actorId: "a",
        allowedEffectKinds: ["add_knowledge", "create_commitment", "transition_commitment"],
        allowedTargetActorIds: ["a"],
        allowedAttractorIds: [],
      }],
    },
  });
}

const r1 = applyWorldProposal(memoryState(), {
  proposalId: "p1",
  basedOnRevision: 0,
  actionId: "act",
  event: {
    eventId: "e1", revision: 1, kind: "action" as const, primaryActorId: "a",
    audienceIds: ["player"], witnessIds: [], public: false, summary: "s1",
  },
  effects: [
    { kind: "add_knowledge", actorId: "a", knowledgeId: "kn1", statement: "fact one" },
    { kind: "create_commitment", actorId: "a", commitmentId: "cm1", madeToActorId: "player", summary: "do it" },
  ],
});

const r2 = applyWorldProposal(r1.state, {
  proposalId: "p2",
  basedOnRevision: 1,
  actionId: "act",
  event: {
    eventId: "e2", revision: 2, kind: "action" as const, primaryActorId: "a",
    audienceIds: ["player"], witnessIds: [], public: false, summary: "s2",
  },
  effects: [
    { kind: "transition_commitment", actorId: "a", commitmentId: "cm1", status: "broken" as const },
  ],
});

function userWorld(state: ReturnType<typeof memoryState>, cfg: unknown) {
  const messages = buildIntentMessages(state, "x", cfg as never);
  return JSON.parse(messages[1]!.content as string).world as Record<string, unknown>;
}

/** 角色视角投影：内在字段（知识/承诺/心理）只在角色视角下可见。 */
function actorWorld(
  state: ReturnType<typeof memoryState>,
  cfg: KernelConfig,
): Record<string, unknown> {
  return projectActorWorld(state, "a", contextConfig(cfg));
}

test("knowledgeIncludeSource 控制来源事件字段", () => {
  const withSource = actorWorld(r1.state, patchConfig("context", { knowledgeIncludeSource: true }));
  const kn1 = (withSource.actors as [{ knowledge: [{ sourceEvent?: string }] }])[0]!.knowledge[0]!;
  assert.equal(kn1.sourceEvent, "e1");

  const noSource = actorWorld(r1.state, patchConfig("context", { knowledgeIncludeSource: false }));
  const kn2 = (noSource.actors as [{ knowledge: [{ sourceEvent?: string }] }])[0]!.knowledge[0]!;
  assert.equal(kn2.sourceEvent, undefined);
});

test("commitmentsActiveOnly 过滤终态承诺", () => {
  const all = actorWorld(r2.state, patchConfig("context", { commitmentsActiveOnly: false }));
  assert.equal((all.actors as [{ commitments: unknown[] }])[0]!.commitments.length, 1);

  const activeOnly = actorWorld(r2.state, patchConfig("context", { commitmentsActiveOnly: true }));
  assert.equal((activeOnly.actors as [{ commitments: unknown[] }])[0]!.commitments.length, 0);
});

test("includeMeta 控制修订号与玩家位置", () => {
  const noMeta = userWorld(r1.state, patchConfig("context", { includeMeta: false }));
  assert.equal(noMeta.revision, undefined);
  const withMeta = userWorld(r1.state, patchConfig("context", { includeMeta: true }));
  assert.equal(withMeta.revision, 1);
});

test("自定义 prompt 覆盖内置默认", () => {
  const cfg = patchConfig("ai", { prompt: "这是节点自定义系统提示词" });
  const messages = buildIntentMessages(r1.state, "x", cfg);
  const system = messages[0]!.content as string;
  assert.equal(system.includes("这是节点自定义系统提示词"), true);
  assert.equal(system.includes("角色演绎器"), false);
});

test("自定义 prompt 占位符被真实值替换", () => {
  const cfg = patchConfig("ai", { prompt: "rev={{revision}} actors={{presentActors}}" });
  const messages = buildIntentMessages(r1.state, "x", cfg);
  assert.equal(messages[0]!.content, "rev=1 actors=a");
});
