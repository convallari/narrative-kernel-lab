import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "nkl-modular-studio-"));
process.env.NARRATIVE_LAB_DATA = tempDir;

const { createWorldState } = await import("../src/core/state.ts");
const { buildWorldFromSpec } = await import("../src/core/scenario-spec.ts");
const { floatingLanternSpec } = await import("../src/kernel/floating-lantern-spec.ts");
const {
  defaultMemorySlots,
  minimalPipelineSteps,
  reflectivePipelineSteps,
  validateStudioBlueprint,
} = await import("../src/core/modular-studio.ts");
const {
  runModularTurn,
  inspectActorMemorySlots,
  assembleActorMemoryContext,
} = await import("../src/kernel/modular-runner.ts");
const { createLabServer } = await import("../src/lab/server.ts");

import type { StudioBlueprint } from "../src/core/modular-studio.ts";
import type { ModularChatFn } from "../src/kernel/modular-runner.ts";
import type { CallRecord, ModelSettings } from "../src/lab/types.ts";

const dummySettings: ModelSettings = {
  endpoint: "http://127.0.0.1:9/unused",
  model: "mock-model",
  apiKey: "mock-key",
};

function mockCallRecord(output: string): CallRecord {
  return {
    request: { mock: true },
    response: output,
    durationMs: 5,
    inputTokens: 30,
    outputTokens: 20,
  };
}

function initialCouncilWorld() {
  return createWorldState(buildWorldFromSpec(floatingLanternSpec));
}

test("极简 3 步直连管线：无选角器与导演时仅耗费 1 次模型调用，且支持按台词点名直连在场角色", async () => {
  const state = initialCouncilWorld(); // council 场景五人同场：ming, shen, alu, jin, ying
  const blueprint: StudioBlueprint = {
    schemaVersion: 1,
    id: "bp-minimal",
    presetId: "minimal",
    memorySlots: defaultMemorySlots(),
    pipeline: minimalPipelineSteps(),
  };
  validateStudioBlueprint(blueprint);

  let llmCallCount = 0;
  const mockChat: ModularChatFn = async (_step, messages) => {
    llmCallCount += 1;
    const req = JSON.parse(messages[1]!.content) as { selectedActor: string };
    assert.equal(req.selectedActor, "shen");
    const reply = JSON.stringify({
      primaryActor: "shen",
      kind: "dialogue",
      summary: "沈砚拱手道：「客栈账册分毫不差，公断人随时可查。」",
      isPublic: true,
      audience: ["player"],
      witnesses: ["ming", "alu", "jin", "ying"],
      effects: [
        { type: "add_knowledge", actor: "shen", statement: "公断人当面询问了账册一事" },
      ],
    });
    return { text: reply, record: mockCallRecord(reply) };
  };

  const actorNames = Object.fromEntries(floatingLanternSpec.actors.map((a) => [a.id, a.name]));
  const res = await runModularTurn(
    dummySettings,
    state,
    "沈砚，你客栈昨晚的账册对得上吗？",
    blueprint,
    { chat: mockChat, actorNames },
  );

  assert.equal(llmCallCount, 1, "极简管线整回合只应调用 1 次 LLM");
  assert.equal(res.turn.status, "accepted");
  assert.equal(res.turn.revision, 1);
  assert.deepEqual(
    res.blockTrace.map((b) => b.kind),
    ["context_read", "actor_reply", "rule_gate", "atomic_commit"],
  );
});

test("自定义记忆槽：支持数值边界硬拦截、私密可见性隔离与标签滑动遗忘窗口", async () => {
  const state = initialCouncilWorld();
  const blueprint: StudioBlueprint = {
    schemaVersion: 1,
    id: "bp-custom-slots",
    memorySlots: [
      ...defaultMemorySlots(),
      {
        id: "suspicion",
        name: "怀疑度",
        description: "0-100 怀疑程度",
        kind: "scalar",
        enabled: true,
        visibility: "private",
        windowSize: 0,
        writeRule: { mode: "actor_turn", requireObservation: false, min: 0, max: 100, initialNumber: 25 },
      },
      {
        id: "impressions",
        name: "短期印象标签",
        description: "最多保留最近 2 条印象，超窗自动遗忘旧标签",
        kind: "tags",
        enabled: true,
        visibility: "scene_shared",
        windowSize: 2,
        writeRule: { mode: "actor_turn", requireObservation: false },
      },
    ],
    pipeline: minimalPipelineSteps().map((s) =>
      s.kind === "actor_reply" ? { ...s, maxRetries: 0 } : s,
    ),
  };

  // 1. 验证初始值投影到 base.memorySlots
  const mingInitCtx = assembleActorMemoryContext(state, blueprint, "ming");
  const initCustom = mingInitCtx.memorySlots as Record<string, Record<string, unknown>>;
  assert.equal(initCustom.suspicion?.value, 25);

  // 2. 合法写入 suspicion = 80 且写入 4 条标签（窗口=2 应自动裁剪保留最后 2 条）
  const acceptChat: ModularChatFn = async () => {
    const reply = JSON.stringify({
      primaryActor: "ming",
      kind: "dialogue",
      summary: "明婆婆神色凝重地打量着金万贯。",
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: [
        {
          type: "custom_state",
          actor: "ming",
          domain: "mem.suspicion",
          key: "ming",
          op: "set",
          value: 80,
          reason: "发现金万贯神色可疑",
        },
        {
          type: "custom_state",
          actor: "ming",
          domain: "mem.impressions",
          key: "ming",
          op: "set",
          value: ["旧印象1", "旧印象2", "神色闪烁", "急于撇清"],
          reason: "观察当场反应",
        },
      ],
    });
    return { text: reply, record: mockCallRecord(reply) };
  };

  const okTurn = await runModularTurn(dummySettings, state, "明婆婆怎么看？", blueprint, {
    chat: acceptChat,
    preferredActorId: "ming",
  });
  assert.equal(okTurn.turn.status, "accepted");

  const nextState = okTurn.turn.state;
  const mingSnap = inspectActorMemorySlots(nextState, blueprint, "ming");
  const susSlot = mingSnap.slots.find((s) => s.slotId === "suspicion")!;
  const tagSlot = mingSnap.slots.find((s) => s.slotId === "impressions")!;
  assert.equal(susSlot.itemsOrValue, 80);
  // 滑动窗口 windowSize = 2，旧印象1/旧印象2 已被自动遗忘
  assert.deepEqual(tagSlot.itemsOrValue, ["神色闪烁", "急于撇清"]);

  // 验证可见性隔离：shen 看不到 ming 的 private 槽 (suspicion)，但能看到同场共享的 scene_shared 槽 (impressions)
  const shenCtx = assembleActorMemoryContext(nextState, blueprint, "shen");
  const shenCustom = shenCtx.memorySlots as Record<string, Record<string, unknown>>;
  assert.equal(shenCustom.suspicion?.value, 25, "shen 只能看到自己的默认怀疑度 25，绝不会读到 ming 的私密 80");
  const sharedMap = shenCustom.impressions?.valuesByActor as Record<string, unknown>;
  assert.deepEqual(sharedMap?.ming, ["神色闪烁", "急于撇清"], "同场共享槽可被在场的 shen 感知");

  // 3. 越界数值 suspicion = 150 必须被内核确定性拦截（INVALID_CUSTOM_STATE）且回滚保持 r1
  const outOfBoundsChat: ModularChatFn = async () => {
    const reply = JSON.stringify({
      primaryActor: "ming",
      kind: "dialogue",
      summary: "明婆婆怒极。",
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: [
        {
          type: "custom_state",
          actor: "ming",
          domain: "mem.suspicion",
          key: "ming",
          op: "set",
          value: 150,
          reason: "超出上限测试",
        },
      ],
    });
    return { text: reply, record: mockCallRecord(reply) };
  };

  const badTurn = await runModularTurn(dummySettings, nextState, "再问一句", blueprint, {
    chat: outOfBoundsChat,
    preferredActorId: "ming",
  });
  assert.equal(badTurn.turn.status, "rejected");
  assert.equal(badTurn.turn.errorCode, "INVALID_CUSTOM_STATE");
  assert.equal(badTurn.turn.revision, 1);
});

test("可拔插积木扩展：回合后记忆反思器 (memory_reflector) 与自定义 JS 规则积木 (custom_rule)", async () => {
  const state = initialCouncilWorld();
  const blueprint: StudioBlueprint = {
    schemaVersion: 1,
    id: "bp-reflective",
    presetId: "reflective",
    memorySlots: [
      ...defaultMemorySlots(),
      {
        id: "long_summary",
        name: "长程印象摘要",
        description: "仅允许反思器在回合后提炼写入",
        kind: "summary",
        enabled: true,
        visibility: "private",
        windowSize: 0,
        writeRule: { mode: "reflector_only", requireObservation: false },
      },
    ],
    pipeline: reflectivePipelineSteps()
      .filter((s) => s.kind !== "router")
      .map((s) => (s.kind === "actor_reply" ? { ...s, maxRetries: 0 } : s)),
  };

  // 1. 若角色在 actor_reply 阶段擅自写 reflector_only 记忆槽，立即被 EFFECT_NOT_ALLOWED 拦截
  const illegalDirectWrite: ModularChatFn = async () => {
    const reply = JSON.stringify({
      primaryActor: "ming",
      kind: "dialogue",
      summary: "明婆婆点头。",
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: [
        {
          type: "custom_state",
          actor: "ming",
          domain: "mem.long_summary",
          key: "ming",
          op: "set",
          value: "试图在对话阶段越权直写反思槽",
          reason: "越权测试",
        },
      ],
    });
    return { text: reply, record: mockCallRecord(reply) };
  };
  const rejected = await runModularTurn(dummySettings, state, "测试越权写反思槽", blueprint, {
    chat: illegalDirectWrite,
    preferredActorId: "ming",
  });
  assert.equal(rejected.turn.status, "rejected");
  assert.equal(rejected.turn.errorCode, "EFFECT_NOT_ALLOWED");

  // 2. 正常流程：actor_reply 回应对话 -> memory_reflector 自动提炼长程摘要并原子落库
  const normalReflectChat: ModularChatFn = async (step) => {
    if (step.kind === "actor_reply") {
      const reply = JSON.stringify({
        primaryActor: "ming",
        kind: "dialogue",
        summary: "明婆婆叹息道：「银匣封条完好却轻了分量，必有内鬼。」",
        isPublic: false,
        audience: ["player"],
        witnesses: [],
        effects: [],
      });
      return { text: reply, record: mockCallRecord(reply) };
    }
    assert.equal(step.kind, "memory_reflector");
    const reflectOut = JSON.stringify({
      primaryActor: "ming",
      kind: "action",
      summary: "（内心整理记忆）",
      isPublic: false,
      audience: [],
      witnesses: [],
      effects: [
        {
          type: "custom_state",
          actor: "ming",
          domain: "mem.long_summary",
          key: "ming",
          op: "set",
          value: "公断人已介入查案；明婆婆确认银匣封条完好但重量异常，怀疑熟人作案。",
          reason: "回合后长程反思整合",
        },
      ],
    });
    return { text: reflectOut, record: mockCallRecord(reflectOut) };
  };

  const reflected = await runModularTurn(dummySettings, state, "请婆婆细说银匣异状", blueprint, {
    chat: normalReflectChat,
    preferredActorId: "ming",
  });
  assert.equal(reflected.turn.status, "accepted");
  assert.equal(reflected.turn.revision, 2, "主回应 r1 + 反思提炼 r2 共两次原子提交");
  const snap = inspectActorMemorySlots(reflected.turn.state, blueprint, "ming");
  const summarySlot = snap.slots.find((s) => s.slotId === "long_summary")!;
  assert.match(String(summarySlot.itemsOrValue), /怀疑熟人作案/);

  // 3. 插入 custom_rule 纯函数校验积木，验证沙盒拦截
  const bpWithCustomRule: StudioBlueprint = {
    ...blueprint,
    pipeline: [
      blueprint.pipeline[0]!,
      blueprint.pipeline[1]!,
      {
        id: "step.custom_ban",
        kind: "custom_rule",
        name: "禁提暗号规则",
        enabled: true,
        code: `(input) => input.proposal.event.summary.includes("黑市暗号") ? [{ code: "taboo", message: "禁止公开提及黑市暗号" }] : []`,
      },
      ...blueprint.pipeline.slice(2),
    ],
  };

  const tabooChat: ModularChatFn = async () => {
    const reply = JSON.stringify({
      primaryActor: "ming",
      kind: "dialogue",
      summary: "明婆婆说出了黑市暗号。",
      isPublic: true,
      audience: ["player"],
      witnesses: [],
      effects: [],
    });
    return { text: reply, record: mockCallRecord(reply) };
  };
  const blockedByJs = await runModularTurn(dummySettings, reflected.turn.state, "暗号是什么？", bpWithCustomRule, {
    chat: tabooChat,
    preferredActorId: "ming",
  });
  assert.equal(blockedByJs.turn.status, "rejected");
  assert.equal(blockedByJs.turn.errorCode, "EXTENSION_VIOLATION");
  assert.equal(blockedByJs.turn.revision, 2);
});

async function dispatch(
  server: http.Server,
  route: string,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
) {
  const payload = opts.body !== undefined ? JSON.stringify(opts.body) : "";
  const reqStream = Readable.from(payload ? [Buffer.from(payload)] : []);
  const lowerHeaders: Record<string, string> = { host: "127.0.0.1:4317" };
  for (const [k, v] of Object.entries(opts.headers ?? {})) lowerHeaders[k.toLowerCase()] = v;
  const req = Object.assign(reqStream, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    url: route,
    headers: lowerHeaders,
  }) as unknown as http.IncomingMessage;

  return new Promise<{ status: number; json: <T>() => T }>((resolve) => {
    let status = 200;
    let headersSent = false;
    const chunks: Buffer[] = [];
    const res = {
      get headersSent() { return headersSent; },
      writeHead(s: number) { status = s; headersSent = true; return res; },
      write(c: string | Buffer) { chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)); return true; },
      end(c?: string | Buffer) {
        if (c !== undefined) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c));
        const text = Buffer.concat(chunks).toString("utf8");
        resolve({ status, json: <T>() => JSON.parse(text) as T });
      },
    } as unknown as http.ServerResponse;
    server.emit("request", req, res);
  });
}

test("服务端模块化工作室 API：预设切换、自定义记忆槽热保存与角色记忆槽快照查询", async () => {
  const { server } = await createLabServer();
  try {
    const boot = (await dispatch(server, "/api/bootstrap")).json<{ token: string }>();
    const headers = { "X-Lab-Token": boot.token };

    const initBp = (await dispatch(server, "/api/studio/blueprint", { headers })).json<{
      blueprint: StudioBlueprint;
    }>();
    assert.equal(initBp.blueprint.schemaVersion, 1);
    assert.equal(initBp.blueprint.memorySlots.length, 3);

    const minRes = (
      await dispatch(server, "/api/studio/blueprint-reset", {
        headers,
        body: { preset: "minimal" },
      })
    ).json<{ ok: boolean; blueprint: StudioBlueprint }>();
    assert.equal(minRes.ok, true);
    assert.equal(minRes.blueprint.pipeline.some((s) => s.kind === "router"), false);
    assert.equal(minRes.blueprint.pipeline.some((s) => s.kind === "director"), false);

    const customBp: StudioBlueprint = {
      ...minRes.blueprint,
      memorySlots: [
        ...minRes.blueprint.memorySlots,
        {
          id: "trust_score",
          name: "信任分",
          description: "对公断人的信任程度",
          kind: "scalar",
          enabled: true,
          visibility: "private",
          windowSize: 0,
          writeRule: { mode: "actor_turn", requireObservation: false, min: 0, max: 100, initialNumber: 60 },
        },
      ],
    };
    const saveRes = await dispatch(server, "/api/studio/blueprint", {
      headers,
      body: { blueprint: customBp, resetWorld: false },
    });
    assert.equal(saveRes.status, 200);

    const memView = (
      await dispatch(server, "/api/studio/memory-view?actorId=ming", { headers })
    ).json<{ actorId: string; slots: Array<{ slotId: string; itemsOrValue: unknown }> }>();
    assert.equal(memView.actorId, "ming");
    const trust = memView.slots.find((s) => s.slotId === "trust_score");
    assert.ok(trust);
    assert.equal(trust.itemsOrValue, 60);

    // 验证实时请求包解剖器与无模型蓝图草案直测接口
    const pkt = (
      await dispatch(server, "/api/studio/packet-preview?actorId=ming&playerInput=银匣", { headers })
    ).json<{ selectedActor: string; actorMessages: Array<{ role: string; content: string }>; stats: { totalChars: number } }>();
    assert.equal(pkt.selectedActor, "ming");
    assert.equal(pkt.actorMessages.length, 2);
    assert.ok(pkt.stats.totalChars > 100);

    const simOk = (
      await dispatch(server, "/api/studio/simulate-draft", {
        headers,
        body: {
          draft: {
            primaryActor: "ming",
            kind: "dialogue",
            summary: "明婆婆点头认可你的公道。",
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: [
              { type: "custom_state", actor: "ming", domain: "mem.trust_score", key: "ming", op: "set", value: 85, reason: "查案公正" },
            ],
          },
        },
      })
    ).json<{ status: string; revision: number }>();
    assert.equal(simOk.status, "accepted");
    assert.equal(simOk.revision, 1);

    const simBad = (
      await dispatch(server, "/api/studio/simulate-draft", {
        headers,
        body: {
          draft: {
            primaryActor: "ming",
            kind: "dialogue",
            summary: "越界测试",
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: [
              { type: "custom_state", actor: "ming", domain: "mem.trust_score", key: "ming", op: "set", value: 999, reason: "越界" },
            ],
          },
        },
      })
    ).json<{ status: string; errorCode: string; revision: number }>();
    assert.equal(simBad.status, "rejected");
    assert.equal(simBad.errorCode, "INVALID_CUSTOM_STATE");
    assert.equal(simBad.revision, 1);
  } finally {
    server.close();
  }
});

test("代码下钻自由度：槽级 projectCode / validateCode / reduceCode 与管线 context_transform / promptCode / parseCode (自定义非 JSON DSL)", async () => {
  const state = initialCouncilWorld();
  const blueprint: StudioBlueprint = {
    schemaVersion: 1,
    id: "bp-full-code",
    presetId: "custom",
    memorySlots: [
      ...defaultMemorySlots(),
      {
        id: "clue_bag",
        name: "自由 JSON 线索袋",
        description: "存储去重后的线索数组",
        kind: "json",
        enabled: true,
        visibility: "private",
        windowSize: 0,
        writeRule: {
          mode: "actor_turn",
          requireObservation: false,
          initialJson: { clues: ["封条完好", "分量变轻"] },
        },
        promptGuide: "【自定义契约】使用 SAY: <台词> | CLUE: <新线索> 格式输出！",
        projectCode: `(ctx) => ({
          matchedClues: (ctx.defaultValue?.value?.clues ?? []).filter((c) => !ctx.playerInput || c.includes("封条") || ctx.playerInput.includes("全量")),
        })`,
        validateCode: `(ctx) => {
          for (const ef of ctx.effects) {
            if (ef.kind === "custom_state" && JSON.stringify(ef.value).includes("禁词")) {
              return [{ code: "banned_clue", message: "线索包含禁词" }];
            }
          }
          return [];
        }`,
        reduceCode: `(ctx) => {
          const list = Array.isArray(ctx.nextValue?.clues) ? [...new Set(ctx.nextValue.clues)] : [];
          return { clues: list };
        }`,
      },
    ],
    pipeline: [
      {
        id: "step.context",
        kind: "context_read",
        name: "读取记忆槽",
        enabled: true,
      },
      {
        id: "step.tf",
        kind: "context_transform",
        name: "注入自定义回合标记",
        enabled: true,
        code: `(ctx) => ({ ...ctx.baseWorld, injectedFlag: "whitebox_v1" })`,
      },
      {
        id: "step.actor",
        kind: "actor_reply",
        name: "自定义 DSL 演绎节点",
        enabled: true,
        maxRetries: 0,
        promptCode: `(ctx) => ctx.basePrompt + "\\n[DYNAMIC_TAG:" + ctx.world.injectedFlag + "]"`,
        // 允许模型输出非 JSON 的极简剧本标记语言，由用户自己的 parseCode 编译为标准提案 JSON！
        parseCode: `(ctx) => {
          const [sayPart, cluePart] = ctx.normalizedRaw.split("|").map((s) => s.trim());
          const say = (sayPart || "").replace(/^SAY:\\s*/, "");
          const clue = (cluePart || "").replace(/^CLUE:\\s*/, "");
          return {
            primaryActor: ctx.actorId,
            kind: "dialogue",
            summary: say,
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: clue ? [{
              type: "custom_state",
              actor: ctx.actorId,
              domain: "mem.clue_bag",
              key: ctx.actorId,
              op: "set",
              value: { clues: ["封条完好", clue, clue] },
              reason: "DSL 解析写入",
            }] : [],
          };
        }`,
      },
      { id: "step.rules", kind: "rule_gate", name: "规则护栏", enabled: true },
      { id: "step.commit", kind: "atomic_commit", name: "原子提交", enabled: true },
    ],
  };

  // 1. 验证 projectCode + context_transform 在上下文投影中的真实生效
  const ctxPreview = assembleActorMemoryContext(state, blueprint, "ming", "问问封条");
  assert.equal(ctxPreview.injectedFlag, "whitebox_v1");
  const slotsMap = ctxPreview.memorySlots as Record<string, { matchedClues: string[] }>;
  assert.deepEqual(slotsMap.clue_bag?.matchedClues, ["封条完好"], "projectCode 过滤掉了不含封条的线索");

  // 2. 验证 promptCode + 非 JSON DSL parseCode + reduceCode 去重演化完整闭环
  const dslChat: ModularChatFn = async (_step, messages) => {
    assert.match(messages[0]!.content, /\[DYNAMIC_TAG:whitebox_v1\]/);
    assert.match(messages[0]!.content, /【自定义契约】/);
    const dslText = "SAY: 明婆婆指着锁扣说：「这里有撬痕。」 | CLUE: 锁扣撬痕";
    return { text: dslText, record: mockCallRecord(dslText) };
  };

  const okRes = await runModularTurn(dummySettings, state, "查验锁扣", blueprint, {
    chat: dslChat,
    preferredActorId: "ming",
  });
  assert.equal(okRes.turn.status, "accepted");
  const snap = inspectActorMemorySlots(okRes.turn.state, blueprint, "ming");
  const bag = snap.slots.find((s) => s.slotId === "clue_bag")!.itemsOrValue as { clues: string[] };
  // reduceCode 将重复的 "锁扣撬痕" 自动去重！
  assert.deepEqual(bag.clues, ["封条完好", "锁扣撬痕"]);

  // 3. 验证槽级 validateCode 确定性拦截
  const badDslChat: ModularChatFn = async () => {
    const dslText = "SAY: 随便说说 | CLUE: 触发禁词线索";
    return { text: dslText, record: mockCallRecord(dslText) };
  };
  const rejectedRes = await runModularTurn(dummySettings, okRes.turn.state, "继续", blueprint, {
    chat: badDslChat,
    preferredActorId: "ming",
  });
  assert.equal(rejectedRes.turn.status, "rejected");
  assert.equal(rejectedRes.turn.errorCode, "EXTENSION_VIOLATION");
  assert.equal(rejectedRes.turn.revision, 1);
});
