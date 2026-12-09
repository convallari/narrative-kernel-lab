import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "nkl-self-hosted-arch-"));
process.env.NARRATIVE_LAB_DATA = tempDir;

const { buildDemoWorld } = await import("../src/kernel/demo-world.ts");
const { defaultArchitectureBlueprint, validateArchitectureBlueprint } = await import("../src/core/self-hosted-arch.ts");
const {
  dryRunArchitecturePreview,
  executeOpenTurnDraft,
  runOpenArchitectureTurn,
  runParallelAbFork,
} = await import("../src/kernel/open-runner.ts");
const { createLabServer } = await import("../src/lab/server.ts");

import type { ArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import type { OpenChatFn } from "../src/kernel/open-runner.ts";
import type { CallRecord, ModelSettings } from "../src/lab/types.ts";

const dummySettings: ModelSettings = {
  endpoint: "http://127.0.0.1:9/unused",
  model: "mock-model",
  apiKey: "mock-key",
};

function mockCall(output: string): CallRecord {
  return {
    request: { mock: true },
    response: output,
    durationMs: 4,
    inputTokens: 40,
    outputTokens: 25,
  };
}

test("自举真源码实时联动：直接就地修改模块 retrieveCode 立即改变筛入/剔除结果与 Context 预算构成", () => {
  const demoState = buildDemoWorld(); // 包含多轮公开与私密事件
  const arch = defaultArchitectureBlueprint("minimal");

  // 1. 默认滑窗 6 条下对 ming 进行干跑预览
  const rep1 = dryRunArchitecturePreview(demoState, arch, {
    actorId: "ming",
    playerInput: "普通寒暄",
  });
  const evMod1 = rep1.modules.find((m) => m.moduleId === "episodic_events")!;
  assert.ok(evMod1.includedCount >= 1);
  assert.ok(evMod1.excludedCount >= 1, "ming 不在场的私密对话应被认知隔离剔除");
  assert.ok(rep1.contextSegments.length >= 4);

  // 2. 用户直接在编辑器里把 episodic_events 的 initCode 滑窗从 6 改成 1：立即生效，无需任何“覆写钩子”！
  const modifiedArch: ArchitectureBlueprint = {
    ...arch,
    memoryModules: arch.memoryModules.map((m) =>
      m.id === "episodic_events"
        ? { ...m, initCode: `(ctx) => ({ windowSize: 1 })` }
        : m,
    ),
  };

  const rep2 = dryRunArchitecturePreview(demoState, modifiedArch, {
    actorId: "ming",
    playerInput: "普通寒暄",
  });
  const evMod2 = rep2.modules.find((m) => m.moduleId === "episodic_events")!;
  assert.equal(evMod2.includedCount, 1, "滑窗改为 1 后，仅筛入最近 1 条亲历事件");
  assert.ok(evMod2.tokens < evMod1.tokens, "Token 预算条随真源码改动即时下降");
});

test("解除固定 15 类 Effect 束缚：自由定义开放状态与开放动作，且违规时全事务原子回滚", async () => {
  const state = buildDemoWorld();
  const baseArch = defaultArchitectureBlueprint("minimal");

  // 用户在画布上新建一个完全自定义的模块与开放动作 deduce_culprit（不在内核 15 种固定 Effect 之内！）
  const arch: ArchitectureBlueprint = {
    ...baseArch,
    memoryModules: [
      ...baseArch.memoryModules,
      {
        id: "deduction_board",
        name: "推理黑板",
        icon: "🕵️",
        color: "#6fd3c8",
        description: "自由定义的推理假设模块",
        enabled: true,
        position: { x: 40, y: 500 },
        handledActions: ["deduce_culprit"],
        initCode: `(ctx) => ({ suspect: null, confidence: 0 })`,
        retrieveCode: `(ctx) => ({ data: ctx.moduleState })`,
        applyActionCode: `(ctx) => {
          if (ctx.action.type === "deduce_culprit") {
            const conf = Number(ctx.action.confidence);
            if (!Number.isFinite(conf) || conf < 0 || conf > 100) {
              return { ok: false, code: "CONFIDENCE_INVALID", message: "置信度必须在 0~100" };
            }
            return { ok: true, nextState: { suspect: String(ctx.action.suspect), confidence: conf } };
          }
          return { ok: true, nextState: ctx.moduleState };
        }`,
        promptFragment: `- 推理动作：{"type":"deduce_culprit","suspect":"ID","confidence":80}`,
      },
    ],
  };

  // 当前 demoState 玩家所在场景在场角色
  const presentActor = state.activeScene!.presentActorIds[0]!;

  // 1. 模型同时输出内置动作 (add_knowledge) + 两个自定义开放动作 (shift_trust + deduce_culprit)
  const mockChat: OpenChatFn = async () => {
    const out = JSON.stringify({
      primaryActor: presentActor,
      kind: "dialogue",
      summary: "仔细比对证据后，心里已有了八分把握。",
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: [
        { type: "add_knowledge", actor: presentActor, statement: "完成封条裂口比对" },
        { type: "shift_trust", delta: 25, reason: "玩家提供了关键物证" },
        { type: "deduce_culprit", suspect: "jin", confidence: 85 },
      ],
    });
    return { text: out, record: mockCall(out) };
  };

  const revBefore = state.revision;
  const okRun = await runOpenArchitectureTurn(dummySettings, state, "看看这枚残片", arch, {
    chat: mockChat,
    preferredActorId: presentActor,
  });

  assert.equal(okRun.turn.status, "accepted");
  assert.equal(okRun.turn.revision, revBefore + 1);
  assert.equal(okRun.beats[0]!.openActions.length, 2);

  // 验证开放动作写入的状态在下一次检索中自动被读取（零人工干预）
  const nextPreview = dryRunArchitecturePreview(okRun.turn.state, arch, { actorId: presentActor });
  const socialMod = nextPreview.modules.find((m) => m.moduleId === "social_ledger")!;
  const deduceMod = nextPreview.modules.find((m) => m.moduleId === "deduction_board")!;
  assert.equal((socialMod.liveModuleState as { trustTowardsPlayer: number }).trustTowardsPlayer, 75);
  assert.deepEqual(deduceMod.liveModuleState, { suspect: "jin", confidence: 85 });

  // 2. 若开放动作超出自定义护栏（shift_trust delta: 999），连同同批次的内置动作一起 100% 原子回滚！
  const badExec = executeOpenTurnDraft(okRun.turn.state, arch, {
    primaryActor: presentActor,
    kind: "dialogue",
    summary: "试图越界修改信任值",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      { type: "add_knowledge", actor: presentActor, statement: "这句知识也绝不能残留落库" },
      { type: "shift_trust", delta: 999, reason: "非法越界" },
    ],
  });
  assert.equal(badExec.turn.status, "rejected");
  assert.equal(badExec.turn.errorCode, "EXTENSION_VIOLATION");
  assert.equal(badExec.turn.revision, revBefore + 1);
});

test("时光分叉 A/B 平行对照实验：同一历史快照 rN 平行运行两套架构，对比差异且不污染原时间线", async () => {
  const frozenState = buildDemoWorld();
  const frozenRev = frozenState.revision;
  const actorId = frozenState.activeScene!.presentActorIds[0]!;

  // 架构 A：窄滑窗 (windowSize = 1)
  const archA: ArchitectureBlueprint = {
    ...defaultArchitectureBlueprint("minimal"),
    name: "窄滑窗架构 (仅1条)",
    memoryModules: defaultArchitectureBlueprint("minimal").memoryModules.map((m) =>
      m.id === "episodic_events" ? { ...m, initCode: `(ctx) => ({ windowSize: 1 })` } : m,
    ),
  };

  // 架构 B：宽滑窗 (windowSize = 10)
  const archB: ArchitectureBlueprint = {
    ...defaultArchitectureBlueprint("minimal"),
    name: "全量滑窗架构 (10条)",
    memoryModules: defaultArchitectureBlueprint("minimal").memoryModules.map((m) =>
      m.id === "episodic_events" ? { ...m, initCode: `(ctx) => ({ windowSize: 10 })` } : m,
    ),
  };

  const mockAbChat: OpenChatFn = async (_node, messages) => {
    const userObj = JSON.parse(messages[1]!.content) as {
      selectedActor: string;
      world: { memory: { episodic_events: unknown[] } };
    };
    const seenCount = userObj.world.memory.episodic_events.length;
    const reply = JSON.stringify({
      primaryActor: userObj.selectedActor,
      kind: "dialogue",
      summary: `基于当前召回的 ${seenCount} 条亲历记忆作答。`,
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: seenCount > 1 ? [{ type: "shift_trust", delta: 10, reason: "前后印证一致" }] : [],
    });
    return { text: reply, record: mockCall(reply) };
  };

  const abReport = await runParallelAbFork(
    dummySettings,
    frozenState,
    "回顾一下此前的线索",
    archA,
    archB,
    { actorId, chat: mockAbChat },
  );

  assert.equal(abReport.baseRevision, frozenRev);
  assert.ok(abReport.branchB.preview.totalTokens > abReport.branchA.preview.totalTokens);
  assert.notEqual(
    abReport.branchA.run!.beats[0]!.summary,
    abReport.branchB.run!.beats[0]!.summary,
    "两套记忆架构应因召回上下文不同而产出可观测的回应差异",
  );
  assert.equal(abReport.branchA.run!.totalDiff.length, 0);
  assert.equal(abReport.branchB.run!.totalDiff.length, 1);
  assert.equal(frozenState.revision, frozenRev, "原历史快照绝对不可被污染");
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

test("服务端自举架构 API：毫秒级干跑联动、无污染 commit:false 开放动作单测与快照分叉", async () => {
  const { server } = await createLabServer();
  try {
    const boot = (await dispatch(server, "/api/bootstrap")).json<{ token: string }>();
    const headers = { "X-Lab-Token": boot.token };

    const archInit = (await dispatch(server, "/api/arch", { headers })).json<{
      arch: ArchitectureBlueprint;
      snapshots: unknown[];
    }>();
    assert.equal(archInit.arch.schemaVersion, 2);
    assert.ok(archInit.arch.memoryModules.length >= 4);
    assert.ok(archInit.snapshots.length >= 2);

    // commit: false 干跑单测开放动作：验证架构逻辑但绝不篡改当前对局 revision！
    const drySim = (
      await dispatch(server, "/api/arch/simulate-open", {
        headers,
        body: {
          commit: false,
          draft: {
            primaryActor: "ming",
            kind: "dialogue",
            summary: "干跑测试信任演化",
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: [{ type: "shift_trust", delta: 20, reason: "单测" }],
          },
        },
      })
    ).json<{ status: string; openActions: unknown[] }>();
    assert.equal(drySim.status, "accepted");
    assert.equal(drySim.openActions.length, 1);

    const stateNow = (await dispatch(server, "/api/kernel/state", { headers })).json<{ revision: number }>();
    assert.equal(stateNow.revision, 0, "commit:false 干跑单测绝不人为篡改对局状态");
  } finally {
    server.close();
  }
});

test("画布真实拓扑连线：断线即刻移出 Context、在线中串联 js_processor + custom_llm 传值以及环路拦截", async () => {
  const state = buildDemoWorld();
  const base = defaultArchitectureBlueprint("minimal");
  const actorId = state.activeScene!.presentActorIds[0]!;

  // 1. 断开 social_ledger 的连线，验证它立即从 assembledWorld.memory 与 Context 预算条中消失
  const unwiredArch: ArchitectureBlueprint = {
    ...base,
    edges: (base.edges ?? []).filter((e) => e.from !== "social_ledger"),
  };
  const fullDry = dryRunArchitecturePreview(state, base, { actorId });
  const unwiredDry = dryRunArchitecturePreview(state, unwiredArch, { actorId });

  const socialMod = unwiredDry.modules.find((m) => m.moduleId === "social_ledger")!;
  assert.equal(socialMod.connected, false, "断开连线后模块标记为未接入");
  assert.equal(
    "social_ledger" in ((unwiredDry.assembledWorld.memory ?? {}) as Record<string, unknown>),
    false,
    "未连线模块绝不流入上下文组装器",
  );
  assert.ok(unwiredDry.totalTokens < fullDry.totalTokens, "断开连线后总 Context Token 即刻下降");

  // 2. 在 node.context 与 node.actor 之间串联 js_processor -> custom_llm，验证数据沿连线逐级传递
  const splicedArch: ArchitectureBlueprint = {
    ...base,
    pipelineNodes: [
      ...base.pipelineNodes,
      {
        id: "node.js_tag",
        role: "js_processor",
        category: "context_stage",
        name: "JS 情绪预处理器",
        icon: "🔧",
        description: "提取前置信号",
        enabled: true,
        position: { x: 480, y: 195 },
        scriptCode: `(ctx) => ({ tagFromJs: "js_signal_ok" })`,
      },
      {
        id: "node.subtext_ai",
        role: "custom_llm",
        category: "llm_stage",
        name: "潜台词分析 AI",
        icon: "🤖",
        description: "分析玩家潜台词",
        enabled: true,
        position: { x: 560, y: 195 },
        prompt: "分析玩家潜台词",
        scriptCode: `(ctx) => JSON.parse(ctx.normalizedRaw)`,
      },
    ],
    edges: [
      ...(base.edges ?? []).filter((e) => !(e.from === "node.context" && e.to === "node.actor")),
      { id: "e:ctx->js", from: "node.context", to: "node.js_tag" },
      { id: "e:js->llm", from: "node.js_tag", to: "node.subtext_ai" },
      { id: "e:llm->actor", from: "node.subtext_ai", to: "node.actor" },
    ],
  };

  const seenOrder: string[] = [];
  const mockTopoChat: OpenChatFn = async (node, messages) => {
    seenOrder.push(node.id);
    const userPayload = JSON.parse(messages[1]!.content) as { upstream?: Record<string, unknown> };
    if (node.id === "node.subtext_ai") {
      // 验证 custom_llm 收到了上游 js_processor 顺着连线传来的数据
      assert.deepEqual(userPayload.upstream?.["node.js_tag"], { tagFromJs: "js_signal_ok" });
      const analysis = JSON.stringify({ subtext: "玩家正在诈问" });
      return { text: analysis, record: mockCall(analysis) };
    }
    // 验证 actor_turn 同时拿到了上游 custom_llm 的推理产出
    assert.deepEqual(userPayload.upstream?.["node.subtext_ai"], { subtext: "玩家正在诈问" });
    const reply = JSON.stringify({
      primaryActor: actorId,
      kind: "dialogue",
      summary: "看穿试探后从容应对。",
      isPublic: false,
      audience: ["player"],
      witnesses: [],
      effects: [],
    });
    return { text: reply, record: mockCall(reply) };
  };

  const topoRes = await runOpenArchitectureTurn(dummySettings, state, "试探一句", splicedArch, {
    chat: mockTopoChat,
    preferredActorId: actorId,
  });
  assert.equal(topoRes.turn.status, "accepted");
  assert.deepEqual(seenOrder, ["node.subtext_ai", "node.actor"]);

  // 3. 验证循环回路连线被 DAG 校验拦截
  const cyclicArch: ArchitectureBlueprint = {
    ...splicedArch,
    edges: [
      ...(splicedArch.edges ?? []),
      { id: "e:cycle", from: "node.actor", to: "node.js_tag" },
    ],
  };
  assert.throws(() => validateArchitectureBlueprint(cyclicArch), /回路|Cycle/);
});
