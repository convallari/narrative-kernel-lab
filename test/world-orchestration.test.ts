import assert from "node:assert/strict";
import fs from "node:fs/promises";
import type http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";

const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), "nkl-world-orch-"));
process.env.NARRATIVE_LAB_DATA = tempDir;

const { createWorldState } = await import("../src/core/state.ts");
const { movePlayerToScene } = await import("../src/core/scene-transition.ts");
const { buildWorldFromSpec } = await import("../src/core/scenario-spec.ts");
const { evaluateAndApplyStorylets } = await import("../src/core/storylets.ts");
const { floatingLanternSpec } = await import("../src/kernel/floating-lantern-spec.ts");
const { defaultArchitectureBlueprint } = await import("../src/core/self-hosted-arch.ts");
const {
  dryRunArchitecturePreview,
  executeOpenTurnDraft,
  runOpenArchitectureTurn,
  runStandaloneWorldPulse,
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
    inputTokens: 45,
    outputTokens: 30,
  };
}

test("A1 物理位置唯一真源：move_actor 动态同步原场景与目标场景在场名单，且角色动作权限随身携带", () => {
  const r0 = createWorldState(buildWorldFromSpec(floatingLanternSpec));

  // 开局仅存在 6 个真实物理地点场景（废除虚拟重复的 council 场景），五人开局齐聚灯台但各自拥有常驻锚点
  assert.equal(r0.scenes.length, 6);
  assert.equal(r0.playerLocationId, "lantern_altar");
  assert.equal(r0.activeScene?.presentActorIds.length, 5);

  const shen0 = r0.actors.find((a) => a.actorId === "shen")!;
  assert.equal(shen0.locationId, "lantern_altar");
  assert.equal(shen0.homeLocationId, "inn");

  const arch = defaultArchitectureBlueprint("minimal");

  // 沈砚在对话中按自身意志决定先回沈记客栈取账册（move_actor）
  const moveDraft = executeOpenTurnDraft(r0, arch, {
    primaryActor: "shen",
    kind: "dialogue",
    summary: "沈砚拱手道：「诸位稍候，我这就回客栈取保管账册。」说罢转身下台往客栈走去。",
    isPublic: true,
    audience: ["player"],
    witnesses: ["ming", "alu", "jin", "ying"],
    effects: [{ type: "move_actor", actor: "shen", location: "inn" }],
  });

  assert.equal(moveDraft.turn.status, "accepted");
  const s1 = moveDraft.turn.state;

  // 1. 祈福灯台的 activeScene 在场名单立即移除了 shen
  assert.equal(s1.activeScene?.presentActorIds.includes("shen"), false);
  assert.equal(s1.activeScene?.presentActorIds.length, 4);

  // 2. 沈记客栈场景自动把 shen 加入 presentActorIds，并自动携带了 shen_respond 权限！
  const innScene = s1.scenes.find((s) => s.sceneId === "inn")!;
  assert.deepEqual(innScene.presentActorIds, ["shen"]);
  assert.equal(innScene.allowedActions.some((act) => act.actorId === "shen"), true);

  // 3. 玩家随后跟去客栈，立即可与在客栈的沈砚正常互动
  const s2 = movePlayerToScene(s1, "inn");
  assert.equal(s2.tick, 1);
  const innTalk = executeOpenTurnDraft(s2, arch, {
    primaryActor: "shen",
    kind: "dialogue",
    summary: "沈砚在客栈柜台后翻开账册递给你看。",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [{ type: "show_item", item: "iou", fromOwnerKind: "actor", fromOwnerId: "shen" }],
  });
  assert.equal(innTalk.turn.status, "accepted");
});

test("A3 条件触发式 Storylets：支持散会归位 ($home)、目标注入与铁证齐备鸣钟召集，且非重复节拍绝不二次触发", () => {
  let state = createWorldState(buildWorldFromSpec(floatingLanternSpec));
  const storylets = floatingLanternSpec.storylets ?? [];
  assert.ok(storylets.length >= 4);

  // 推进至 tick=2，触发「心灯立契散会 · 各归常驻地」
  state = { ...state, tick: 2 };
  const pulse1 = evaluateAndApplyStorylets(state, storylets, 2);
  assert.equal(pulse1.triggered.length, 1);
  assert.equal(pulse1.triggered[0]!.storyletId, "storylet.council_disperse");

  state = pulse1.state;
  assert.equal(state.actors.find((a) => a.actorId === "ming")?.locationId, "lantern_altar");
  assert.equal(state.actors.find((a) => a.actorId === "shen")?.locationId, "inn");
  assert.equal(state.actors.find((a) => a.actorId === "jin")?.locationId, "merchant_house");
  assert.equal(state.actors.find((a) => a.actorId === "ying")?.locationId, "lantern_shop");
  assert.equal(state.actors.find((a) => a.actorId === "alu")?.locationId, "dock");

  // 再次评估：非 repeatable 的散会节拍不会重复触发
  const pulseAgain = evaluateAndApplyStorylets(state, storylets, 2);
  assert.equal(pulseAgain.triggered.length, 0);

  // 当 witness_alu 与 silver_assayed 达成时，自动触发「铁证齐备 · 灯台鸣钟召集全员对质」将五人重新召回灯台！
  state = {
    ...state,
    attractors: state.attractors.map((a) =>
      ["case_opened", "chest_inspected", "witness_alu", "evidence_fragment", "silver_assayed"].includes(a.attractorId)
        ? { ...a, status: "satisfied" as const, satisfiedByEventId: "ev.test" }
        : a,
    ),
  };
  const summonPulse = evaluateAndApplyStorylets(state, storylets, 3);
  assert.ok(summonPulse.triggered.some((t) => t.storyletId === "storylet.bell_confrontation"));
  for (const actor of summonPulse.state.actors) {
    assert.equal(actor.locationId, "lantern_altar", `鸣钟召集后 ${actor.actorId} 应回到祈福灯台`);
  }
  assert.equal(summonPulse.state.scenes.find((s) => s.sceneId === "lantern_altar")?.presentActorIds.length, 5);
});

test("A2 离散时钟 + 场外焦点 NPC 自治与严格认知隔离：场外金万贯自主去客栈与沈砚私下串供，玩家与远方角色毫不知情", async () => {
  // 1. 先散会各归常驻地，并让玩家前往「小萤灯铺」与小萤交谈（此时金万贯在商号、沈砚在客栈）
  let state = createWorldState(buildWorldFromSpec(floatingLanternSpec));
  state = evaluateAndApplyStorylets({ ...state, tick: 2 }, floatingLanternSpec.storylets ?? [], 1).state;
  state = movePlayerToScene(state, "lantern_shop"); // tick -> 3，玩家在灯铺

  // 架构：启用 world_pulse 与 offscreen_agent（关闭 router 与 director 聚焦验证场外自治）
  const baseArch = defaultArchitectureBlueprint("dramatic");
  const arch: ArchitectureBlueprint = {
    ...baseArch,
    pipelineNodes: baseArch.pipelineNodes.map((n) => {
      if (n.role === "router" || n.role === "director") return { ...n, enabled: false };
      if (n.role === "world_pulse" || n.role === "offscreen_agent") return { ...n, enabled: true };
      return n;
    }),
  };

  // 第 1 回合：玩家在灯铺向小萤打听银匣异动（置 chestEmpty: true -> 触发 storylet.jin_coverup_urge 给金万贯注入串供紧迫目标 -> 唤醒场外金万贯从商号溜进沈记客栈！）
  const mockTurn1: OpenChatFn = async (node) => {
    if (node.role === "actor_turn") {
      const out = JSON.stringify({
        primaryActor: "ying",
        kind: "dialogue",
        summary: "小萤压低声音说：「听说灯台银匣空了，这是我捡到的封条残片。」",
        isPublic: false,
        audience: ["player"],
        witnesses: [],
        effects: [{ type: "set_fact", key: "chestEmpty", value: true }],
      });
      return { text: out, record: mockCall(out) };
    }
    if (node.role === "offscreen_agent") {
      // 场外金万贯被紧迫目标唤醒，决定从商号动身溜去沈记客栈找沈砚
      const out = JSON.stringify({
        primaryActor: "jin",
        kind: "action",
        summary: "金万贯在商号听闻风声心虚不已，锁上账房从后巷悄悄溜进了沈记客栈。",
        isPublic: false,
        audience: [],
        witnesses: [],
        effects: [{ type: "move_actor", actor: "jin", location: "inn" }],
      });
      return { text: out, record: mockCall(out) };
    }
    throw new Error(`unexpected node ${node.role}`);
  };

  const run1 = await runOpenArchitectureTurn(dummySettings, state, "银匣到底怎么了？", arch, {
    chat: mockTurn1,
    storylets: floatingLanternSpec.storylets ?? [],
  });

  assert.equal(run1.turn.status, "accepted");
  state = run1.turn.state;

  // 验证金万贯已经在场外自主从 merchant_house 移动到了 inn，与 shen 同处一室！
  assert.equal(state.actors.find((a) => a.actorId === "jin")?.locationId, "inn");
  assert.deepEqual(state.scenes.find((s) => s.sceneId === "inn")?.presentActorIds, ["shen", "jin"]);

  // 第 2 步：独立推进 +1 世界时刻（玩家仍在灯铺），此时金万贯已在客栈与沈砚同场，发生私下串供对话！
  const secretConspiracyLine = "金万贯拉住沈砚衣袖低声威逼：「账册与假银的事你我一条船，切莫向公断人吐露半句！」";
  const mockPulse2: OpenChatFn = async (node, messages) => {
    assert.equal(node.role, "offscreen_agent");
    const req = JSON.parse(messages[1]!.content) as { selectedActor: string; coLocatedActors: string[] };
    assert.equal(req.selectedActor, "jin");
    assert.ok(req.coLocatedActors.includes("shen"), "金万贯在客栈应能感知同场的沈砚");
    const out = JSON.stringify({
      primaryActor: "jin",
      kind: "dialogue",
      summary: secretConspiracyLine,
      isPublic: false,
      audience: ["shen", "player"], // 即使模型试图写 player，场外解析护栏也会强制剥离不在客栈的 player！
      witnesses: [],
      effects: [
        { type: "add_knowledge", actor: "jin", statement: "已在客栈私下警告沈砚不要吐露假银之事" },
        { type: "shift_trust", delta: -15, reason: "做贼心虚防备公断人" },
      ],
    });
    return { text: out, record: mockCall(out) };
  };

  const pulse2 = await runStandaloneWorldPulse(dummySettings, state, arch, {
    chat: mockPulse2,
    storylets: floatingLanternSpec.storylets ?? [],
    allowLlm: true,
  });
  state = pulse2.state;

  const offscreenEv = [...state.eventLog].reverse().find((e) => e.origin === "offscreen")!;
  assert.ok(offscreenEv, "应记录场外自治事件");
  assert.equal(offscreenEv.public, false, "场外私密串供绝不可公开");
  assert.equal(offscreenEv.audienceIds.includes("player"), false, "不在客栈的玩家绝不在受众列表中");
  assert.equal(offscreenEv.audienceIds.includes("shen"), true, "同在客栈的沈砚真实听见了串供");

  // 验证严格认知隔离：沈砚的记忆检索包含该场外串供，而远在灯铺的小萤和灯台的明婆婆被严格遮蔽！
  const shenMem = dryRunArchitecturePreview(state, arch, { actorId: "shen" });
  const shenEpisodic = shenMem.modules.find((m) => m.moduleId === "episodic_events")!;
  assert.ok(
    shenEpisodic.auditItems.some((it) => it.included && it.label.includes("威逼")),
    "同在客栈的沈砚应记住金万贯的私下串供",
  );

  const yingMem = dryRunArchitecturePreview(state, arch, { actorId: "ying" });
  const yingEpisodic = yingMem.modules.find((m) => m.moduleId === "episodic_events")!;
  const maskedForYing = yingEpisodic.auditItems.find((it) => it.label.includes("威逼"))!;
  assert.ok(maskedForYing);
  assert.equal(maskedForYing.included, false, "远在灯铺的小萤绝不能开天眼知晓客栈内的私密串供");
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

test("画布可选「宏观世界导演 AI 节点」与服务端 /api/world/pulse 步进及跨 Storylet 时光回退", async () => {
  // 1. 验证启用画布上的 node.world_director 后，世界导演可动态投放氛围事件并调度 NPC 走入玩家当前场景
  let state = createWorldState(buildWorldFromSpec(floatingLanternSpec));
  state = evaluateAndApplyStorylets({ ...state, tick: 2 }, floatingLanternSpec.storylets ?? [], 1).state;
  state = movePlayerToScene(state, "bridge"); // 玩家独自来到空无一人的安澜桥
  assert.equal(state.activeScene?.presentActorIds.length, 0);

  const baseArch = defaultArchitectureBlueprint("dramatic");
  const directorArch: ArchitectureBlueprint = {
    ...baseArch,
    pipelineNodes: baseArch.pipelineNodes.map((n) => {
      if (n.role === "world_director") return { ...n, enabled: true };
      if (n.role === "offscreen_agent") return { ...n, enabled: false };
      return n;
    }),
  };

  const mockDirectorChat: OpenChatFn = async (node) => {
    assert.equal(node.role, "world_director");
    const out = JSON.stringify({
      action: "intervene",
      reason: "玩家独自在断桥观察，调度码头少年阿橹冒雨跑上桥头搭话推进线索",
      summary: "细雨骤急，码头少年阿橹提着半盏油灯匆匆跑上安澜桥头查看水势，正巧与你撞个正着。",
      visibilityLocationId: "bridge",
      relocateActor: { actorId: "alu", toLocationId: "bridge" },
      nudgeMind: { actorId: "alu", goalText: "趁桥头无人，试探这位公断人是否可信", emotion: "紧张试探" },
    });
    return { text: out, record: mockCall(out) };
  };

  const dirPulse = await runStandaloneWorldPulse(dummySettings, state, directorArch, {
    chat: mockDirectorChat,
    allowLlm: true,
  });

  assert.deepEqual(dirPulse.state.activeScene?.presentActorIds, ["alu"], "世界导演调度阿橹走上安澜桥后，当前场景立即在场");
  const lastEv = dirPulse.state.eventLog[dirPulse.state.eventLog.length - 1]!;
  assert.equal(lastEv.origin, "world_director");
  assert.equal(lastEv.public, false);
  assert.ok(lastEv.audienceIds.includes("player") && lastEv.audienceIds.includes("alu"));

  // 2. 验证服务端 HTTP 接口 /api/kernel/move 与 /api/world/pulse 协同推进时钟与 Storylet，且支持精确时光回退
  const { server } = await createLabServer();
  try {
    const boot = (await dispatch(server, "/api/bootstrap")).json<{ token: string }>();
    const headers = { "X-Lab-Token": boot.token };

    // 移动第 1 次 (tick -> 1)
    const mv1 = (await dispatch(server, "/api/kernel/move", { headers, body: { sceneId: "bridge" } })).json<{
      tick: number;
      revision: number;
    }>();
    assert.equal(mv1.tick, 1);

    // 手动推演 +1 刻 (tick -> 2)，自动触发散会 Storylet！
    const pl2 = (await dispatch(server, "/api/world/pulse", { headers, body: { allowLlm: false } })).json<{
      ok: boolean;
      tick: number;
      revision: number;
      triggeredStorylets: Array<{ storyletId: string }>;
    }>();
    assert.equal(pl2.ok, true);
    assert.equal(pl2.tick, 2);
    assert.ok(pl2.triggeredStorylets.some((s) => s.storyletId === "storylet.council_disperse"));

    const afterDisperse = (await dispatch(server, "/api/kernel/state", { headers })).json<{
      actors: Array<{ actorId: string; locationId: string }>;
    }>();
    assert.equal(afterDisperse.actors.find((a) => a.actorId === "shen")?.locationId, "inn");

    // 时光回退回 r0：全员重新聚回祈福灯台且 tick 归 0！
    await dispatch(server, "/api/kernel/checkout", { headers, body: { revision: 0 } });
    const rewound = (await dispatch(server, "/api/kernel/state", { headers })).json<{
      tick: number;
      actors: Array<{ actorId: string; locationId: string }>;
    }>();
    assert.equal(rewound.tick, 0);
    assert.equal(rewound.actors.find((a) => a.actorId === "shen")?.locationId, "lantern_altar");
  } finally {
    server.close();
  }
});
