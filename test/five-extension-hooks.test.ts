import assert from "node:assert/strict";
import test from "node:test";

import {
  ExtensionRegistry,
  createExtensionModule,
  createWorldState,
  defaultKernelConfig,
  runGraphTurn,
} from "../src/index.ts";
import type { ChatFn } from "../src/index.ts";

function setupGraphScene() {
  return createWorldState({
    locations: ["altar"],
    actors: [{ actorId: "ming", locationId: "altar" }],
    facts: { stage: "open" },
    activeScene: {
      sceneId: "altar",
      presentActorIds: ["ming"],
      allowedActions: [
        {
          actionId: "ming.respond",
          actorId: "ming",
          allowedEffectKinds: ["add_knowledge", "set_emotion", "custom_state"],
          allowedTargetActorIds: ["ming"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
}

test("全部 5 个扩展点（project / prompt / parse / validate / apply）在管线中真实协同执行", async () => {
  const world = setupGraphScene();
  const config = defaultKernelConfig();
  const registry = new ExtensionRegistry();

  // 1. project 钩子：注入自定义投影标记
  registry.upsert(
    createExtensionModule({
      id: "ext.project.tag",
      name: "投影增强",
      point: "project",
      source: `(input) => ({ ...(input.baseProjected ?? {}), customProjectedTag: "from-project-hook-" + input.state.revision })`,
    }),
  );

  // 2. prompt 钩子：为角色演绎追加专属标记
  registry.upsert(
    createExtensionModule({
      id: "ext.prompt.style",
      name: "提示词增强",
      point: "prompt",
      source: `(input) => input.nodeType === "ai" ? (input.basePrompt ?? "") + "\\n[PROMPT_HOOK_ACTIVE]" : (input.basePrompt ?? "")`,
    }),
  );

  // 3. parse 钩子：支持把模型特殊简写包装转为标准 IntentDraft 结构
  registry.upsert(
    createExtensionModule({
      id: "ext.parse.shorthand",
      name: "简写解析",
      point: "parse",
      source: `(input) => {
        const rawObj = JSON.parse(input.normalizedRaw ?? input.raw);
        if (rawObj.shorthandSpeak) {
          return {
            primaryActor: "ming",
            kind: "dialogue",
            summary: rawObj.shorthandSpeak,
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: [{ type: "set_emotion", actor: "ming", emotion: "警觉", reason: "听闻线索" }],
          };
        }
        return rawObj;
      }`,
    }),
  );

  // 4. validate 钩子：拦截敏感违禁词
  registry.upsert(
    createExtensionModule({
      id: "ext.validate.guard",
      name: "违禁词拦截",
      point: "validate",
      source: `(input) => input.proposal.event.summary.includes("FORBIDDEN") ? [{ code: "guard.forbidden", message: "命中违禁词" }] : []`,
    }),
  );

  // 5. apply 钩子：每次角色行动产生 effect 时，自动累计 customState.audit.effectCount
  registry.upsert(
    createExtensionModule({
      id: "ext.apply.counter",
      name: "行动审计计数",
      point: "apply",
      source: `(input) => {
        const prev = input.applied?.customState?.audit?.count ?? 0;
        return {
          customState: {
            ...(input.applied?.customState ?? {}),
            audit: { count: Number(prev) + 1, clock: input.env.clock.now },
          },
        };
      }`,
    }),
  );

  const capturedAiPrompts: string[] = [];
  const capturedAiUserPayloads: Array<Record<string, unknown>> = [];

  const fakeChat: ChatFn = async (nodeId, _cfg, messages) => {
    let text = "";
    if (nodeId === "n.router") {
      text = JSON.stringify({ actorId: "ming", reason: "唯一在场角色" });
    } else if (nodeId === "n.director") {
      text = JSON.stringify({ beats: [{ actorId: "ming", beat: "回应玩家询问", tone: "沉稳", notes: "" }] });
    } else {
      capturedAiPrompts.push(messages[0]!.content);
      capturedAiUserPayloads.push(JSON.parse(messages[1]!.content) as Record<string, unknown>);
      text = JSON.stringify({ shorthandSpeak: "明婆婆点头：心灯录每一笔都算数。" });
    }
    return {
      text,
      record: { request: {}, response: text, durationMs: 1, inputTokens: 10, outputTokens: 10 },
    };
  };

  const out = await runGraphTurn(
    { endpoint: "", model: "" },
    world,
    "请问心灯契的规矩",
    config,
    undefined,
    fakeChat,
    undefined,
    registry.listActive(),
  );

  assert.equal(out.turn.status, "accepted");
  if (out.turn.status === "accepted") {
    assert.equal(out.turn.revision, 1);
    // 验证 project 钩子已生效
    const worldInAi = capturedAiUserPayloads[0]!.world as Record<string, unknown>;
    assert.equal(worldInAi.customProjectedTag, "from-project-hook-0");
    // 验证 prompt 钩子已生效
    assert.ok(capturedAiPrompts[0]!.includes("[PROMPT_HOOK_ACTIVE]"));
    // 验证 parse 钩子已转换简写并写入情绪
    assert.equal(out.turn.state.actors[0]!.mind.emotion, "警觉");
    // 验证 apply 钩子已派生写入 customState.audit.count
    assert.deepEqual(out.turn.state.customState.audit, { count: 1, clock: 0 });
  }
  // 5 类扩展均有执行记录
  const pointsRun = new Set(out.trace.extensionRuns.map((r) => r.point));
  assert.deepEqual(pointsRun, new Set(["project", "prompt", "parse", "validate", "apply"]));
});

test("扩展注册表支持启停切换（setEnabled）与删除（remove）", () => {
  const registry = new ExtensionRegistry();
  registry.upsert(
    createExtensionModule({
      id: "ext.validate.block",
      name: "拦截器",
      point: "validate",
      source: `(input) => [{ code: "block", message: "blocked" }]`,
    }),
  );
  assert.equal(registry.listActive("validate").length, 1);

  registry.setEnabled("ext.validate.block", false);
  assert.equal(registry.listActive("validate").length, 0);
  assert.equal(registry.list("validate").length, 1);

  registry.setEnabled("ext.validate.block", true);
  assert.equal(registry.listActive("validate").length, 1);

  assert.equal(registry.remove("ext.validate.block"), true);
  assert.equal(registry.list("validate").length, 0);
});
