import assert from "node:assert/strict";
import test from "node:test";
import { defaultArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import { floatingLanternSpec } from "../src/kernel/floating-lantern-spec.ts";
import { checkMemory, sampleWorld } from "../src/kernel/memory-check.ts";
import { runKernelTurn } from "../src/kernel/turn.ts";
import { buildWorldFromSpec } from "../src/core/scenario-spec.ts";
import { createWorldState } from "../src/core/state.ts";
import { evaluateAndApplyStorylets } from "../src/core/storylets.ts";
import { movePlayerToScene } from "../src/core/scene-transition.ts";
import { dryRunArchitecturePreview, runOpenArchitectureTurn, type OpenChatFn } from "../src/kernel/open-runner.ts";

const arch = defaultArchitectureBlueprint();
const question = "你还记得那天的事吗？";

test("散会后只有明婆婆在灯台，模型误报公开、见证人和共享事实也不能传到别处", async () => {
  const initial = createWorldState(buildWorldFromSpec(floatingLanternSpec));
  const { state } = evaluateAndApplyStorylets({ ...initial, tick: 2 }, floatingLanternSpec.storylets ?? [], 2);
  assert.deepEqual(state.activeScene?.presentActorIds, ["ming"]);
  const input = "暗号是雪松七号。";
  const reply = "知道了，放在红箱里。";
  const config = defaultArchitectureBlueprint("dramatic");
  const chat: OpenChatFn = async (node, messages) => {
    const actor = JSON.parse(messages[1]!.content).selectedActor;
    if (node.role === "offscreen_agent") {
      assert.doesNotMatch(JSON.stringify(messages), /雪松七号|红箱/);
    } else {
      assert.ok(["actor_turn", "reflector"].includes(node.role));
      assert.equal(actor, "ming");
    }
    const text = JSON.stringify({
      primaryActor: actor, kind: "dialogue", summary: node.role === "actor_turn" ? reply : "想起一件事。",
      isPublic: true, audience: ["player", "shen"], witnesses: ["ying", "jin", "alu"],
      effects: node.role === "offscreen_agent" ? [] : [
        { type: "set_fact", key: "passwordHint", value: input },
        { type: "add_knowledge", actor: "shen", statement: input },
      ],
    });
    return { text, record: { request: {}, inputTokens: 0, outputTokens: 0, durationMs: 0 } };
  };
  const result = await runOpenArchitectureTurn({ endpoint: "", model: "" }, state, input, config, { chat });
  assert.equal(result.turn.status, "accepted");
  const after = movePlayerToScene(result.turn.state, "inn");
  const report = checkMemory(after, floatingLanternSpec, config, null, question);
  assert.equal(report.event?.summary, reply);
  assert.equal(report.event?.public, false);
  assert.deepEqual(report.event?.audienceIds, ["player"]);
  assert.deepEqual(report.event?.witnessIds, []);
  assert.deepEqual(report.rows.filter(r => r.included).map(r => r.id), ["ming"]);
  for (const actor of after.actors) {
    const isMing = actor.actorId === "ming";
    assert.equal(actor.memoryEventIds.includes(report.event!.eventId), isMing);
    const projection = dryRunArchitecturePreview(after, config, { actorId: actor.actorId, playerInput: question });
    const context = JSON.stringify(projection.assembledWorld);
    assert.equal(context.includes(input), isMing);
    assert.equal(context.includes(reply), isMing);
    if (!isMing) assert.equal(report.rows.find(r => r.id === actor.actorId)?.source, "当时不在场");
  }
});

test("同一条证词只改变知情范围，分别带入 1、2、5 人的亲历事件", () => {
  for (const [mode, expected] of [
    ["private", ["alu"]],
    ["witness", ["alu", "ying"]],
    ["public", ["alu", "jin", "ming", "shen", "ying"]],
  ] as const) {
    const world = sampleWorld(mode);
    const before = structuredClone(world);
    const report = checkMemory(world, floatingLanternSpec, arch, null, question);
    assert.deepEqual(report.rows.filter(r => r.included).map(r => r.id).sort(), expected);
    assert.ok(report.rows.every(r => r.included === r.allowed));
    assert.deepEqual(world, before);
  }
  assert.throws(() => sampleWorld("typo"));
});

test("点名决定谁回答，默认全场听见，私聊只给本人，离场后不会听见新对话", async () => {
  const state = createWorldState(buildWorldFromSpec(floatingLanternSpec));
  const minimal = defaultArchitectureBlueprint("minimal");
  const actorNames = Object.fromEntries(floatingLanternSpec.actors.map(a => [a.id, a.name]));
  const chat: OpenChatFn = async (_node, messages) => {
    const primaryActor = JSON.parse(messages[1]!.content).selectedActor;
    const text = JSON.stringify({ primaryActor, kind: "dialogue", isPublic: false,
      summary: "听见了。", audience: ["player"], witnesses: [], effects: [] });
    return { text, record: { request: {}, inputTokens: 0, outputTokens: 0, durationMs: 0 } };
  };
  const named = await runOpenArchitectureTurn({ endpoint: "", model: "" }, state,
    "明婆婆，阿橹的船在哪？", minimal, { actorNames, chat });
  assert.equal(named.turn.status, "accepted");
  const first = named.turn.proposal.event;
  assert.equal(first.primaryActorId, "ming");
  assert.equal(first.public, false);
  assert.equal(first.conversation?.scope, "scene");
  assert.deepEqual(first.audienceIds, ["player", "shen", "alu", "jin", "ying"]);
  assert.deepEqual(first.witnessIds, []);
  const whisper = await runOpenArchitectureTurn({ endpoint: "", model: "" }, named.turn.state,
    "只告诉你这件事。", minimal, { actorNames, chat, privateTo: "alu" });
  assert.equal(whisper.turn.status, "accepted");
  const secret = whisper.turn.proposal.event;
  assert.equal(secret.primaryActorId, "alu");
  assert.equal(secret.conversation?.scope, "private");
  assert.deepEqual(secret.audienceIds, ["player"]);
  const moved = runKernelTurn(whisper.turn.state, {
    primaryActor: "shen", kind: "action", summary: "我先回客栈。", isPublic: false,
    audience: ["player"], witnesses: [], effects: [{ type: "move_actor", actor: "shen", location: "inn" }],
  });
  assert.equal(moved.status, "accepted");
  const group = await runOpenArchitectureTurn({ endpoint: "", model: "" }, moved.state,
    "大家听我说。", minimal, { actorNames, chat });
  assert.equal(group.turn.status, "accepted");
  const report = checkMemory(group.turn.state, floatingLanternSpec, minimal, null, question);
  assert.deepEqual(report.rows.filter(r => r.included).map(r => r.id).sort(), ["alu", "jin", "ming", "ying"]);
  const previous = checkMemory(group.turn.state, floatingLanternSpec, minimal, first.eventId, question);
  assert.equal(previous.rows.filter(r => r.included).length, 5);
  assert.equal(previous.rows.find(r => r.id === "shen")?.source, "同场听见");
  const privateReport = checkMemory(group.turn.state, floatingLanternSpec, minimal, secret.eventId, question);
  assert.deepEqual(privateReport.rows.filter(r => r.included).map(r => r.id), ["alu"]);
  assert.equal(privateReport.rows.find(r => r.id === "shen")?.source, "在场未听见");
  await assert.rejects(runOpenArchitectureTurn({ endpoint: "", model: "" }, moved.state,
    "不能转成公开消息", minimal, { actorNames, chat, privateTo: "shen" }), /不在当前场景/);
});

test("关闭模块显示无法判断，组装器违规带入时不相信模块的剔除记录", () => {
  const state = sampleWorld("private");
  const disabled = { ...arch, memoryModules: arch.memoryModules.map(m => ({ ...m, enabled: false })) };
  assert.ok(checkMemory(state, floatingLanternSpec, disabled, null, question).rows.every(r => r.included === null));
  const leaking = {
    ...arch,
    pipelineNodes: arch.pipelineNodes.map(n => n.role === "context_assembler"
      ? { ...n, scriptCode: "(ctx) => ({ memory: { episodic_events: ctx.state.eventLog } })" }
      : n),
  };
  const row = checkMemory(state, floatingLanternSpec, leaking, null, question).rows.find(r => r.id === "ying");
  assert.equal(row?.allowed, false);
  assert.equal(row?.included, true);
});

test("可见的早期事件可能未被召回，改用关键词后再次命中", () => {
  let state = sampleWorld("witness");
  for (let i = 0; i < 6; i++) {
    const result = runKernelTurn(state, {
      kind: "dialogue", primaryActor: "ying", audience: ["player"], witnesses: [],
      isPublic: false, summary: "提起另一件事 " + i, effects: [],
    });
    assert.equal(result.status, "accepted");
    state = result.state;
  }
  const inspect = (q: string) => checkMemory(state, floatingLanternSpec, arch, "event.check", q)
    .rows.find(row => row.id === "ying");
  assert.equal(inspect(question)?.allowed, true);
  assert.equal(inspect(question)?.included, false);
  assert.equal(inspect("昨夜三更看见了什么？")?.included, true);
  assert.throws(() => checkMemory(state, floatingLanternSpec, arch, "missing", question));
});
