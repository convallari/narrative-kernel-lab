import assert from "node:assert/strict";
import test from "node:test";

import {
  createWorldState,
  defaultKernelConfig,
  runGraphTurn,
} from "../src/index.ts";
import type { ChatFn, KernelConfig } from "../src/index.ts";

function graphState() {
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
          allowedEffectKinds: [],
          allowedTargetActorIds: ["a"],
          allowedAttractorIds: [],
        },
      ],
    },
  });
}

const INTENT = JSON.stringify({
  primaryActor: "a",
  kind: "dialogue",
  summary: "你好",
  isPublic: true,
  audience: ["player"],
  witnesses: [],
  effects: [],
});

const INTENT_B = JSON.stringify({
  primaryActor: "b",
  kind: "dialogue",
  summary: "我是B",
  isPublic: true,
  audience: ["player"],
  witnesses: [],
  effects: [],
});

function multiBeatState() {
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
        { actionId: "a-act", actorId: "a", allowedEffectKinds: [], allowedTargetActorIds: [], allowedAttractorIds: [] },
        { actionId: "b-act", actorId: "b", allowedEffectKinds: [], allowedTargetActorIds: [], allowedAttractorIds: [] },
      ],
    },
  });
}

function fakeChat(
  script: Record<string, string[]>,
  log: { nodeId: string; system: string }[],
): ChatFn {
  return async (nodeId, _config, messages) => {
    log.push({ nodeId, system: messages[0]?.content ?? "" });
    const text = script[nodeId]!.shift()!;
    return { text, record: {} as never };
  };
}

function configWithRetries(retries: number): KernelConfig {
  const base = defaultKernelConfig();
  return {
    ...base,
    nodes: base.nodes.map((node) =>
      node.type === "parse"
        ? { ...node, config: { ...node.config, maxRetries: retries } }
        : node,
    ),
  };
}

test("runs router, director and ai as separate calls with distinct prompts", async () => {
  const log: { nodeId: string; system: string }[] = [];
  const script = {
    "n.router": [JSON.stringify({ actorId: "a", reason: "r" })],
    "n.director": [JSON.stringify({ beat: "b", tone: "t", notes: "n" })],
    "n.ai": [INTENT],
  };
  const result = await runGraphTurn(
    {} as never,
    graphState(),
    "hi",
    defaultKernelConfig(),
    undefined,
    fakeChat(script, log),
  );

  assert.equal(result.turn.status, "accepted");
  assert.deepEqual(
    log.map((x) => x.nodeId),
    ["n.router", "n.director", "n.ai"],
  );
  assert.equal(log[0]!.system.includes("选角器"), true);
  assert.equal(log[1]!.system.includes("导演"), true);
  assert.equal(log[2]!.system.includes("角色演绎器"), true);
  assert.equal(
    (result.trace.nodeOutput["n.router"] as { actorId: string }).actorId,
    "a",
  );
});

test("a parse failure retries only the ai node, not router or director", async () => {
  const log: { nodeId: string; system: string }[] = [];
  const script = {
    "n.router": [JSON.stringify({ actorId: "a", reason: "r" })],
    "n.director": [JSON.stringify({ beat: "b" })],
    "n.ai": ["this is not json", INTENT],
  };
  const result = await runGraphTurn(
    {} as never,
    graphState(),
    "hi",
    configWithRetries(1),
    undefined,
    fakeChat(script, log),
  );

  assert.equal(result.turn.status, "accepted");
  assert.equal(log.filter((x) => x.nodeId === "n.ai").length, 2);
  assert.equal(log.filter((x) => x.nodeId === "n.router").length, 1);
  assert.equal(log.filter((x) => x.nodeId === "n.director").length, 1);
});

test("rejects when router selects an actor not present in the scene", async () => {
  const log: { nodeId: string; system: string }[] = [];
  const script = {
    "n.router": [JSON.stringify({ actorId: "ghost" })],
    "n.director": [""],
    "n.ai": [""],
  };
  await assert.rejects(
    runGraphTurn(
      {} as never,
      graphState(),
      "hi",
      defaultKernelConfig(),
      undefined,
      fakeChat(script, log),
    ),
    /不在场/,
  );
});

test("multiple director beats run several actors in one turn with advancing revisions", async () => {
  const captured: string[] = [];
  const script: Record<string, string[]> = {
    "n.router": [JSON.stringify({ actorId: "a", reason: "r" })],
    "n.director": [JSON.stringify({
      beats: [
        { actorId: "a", beat: "a speaks", tone: "t", notes: "" },
        { actorId: "b", beat: "b replies", tone: "t", notes: "" },
      ],
    })],
    "n.ai": [INTENT, INTENT_B],
  };
  const chat: ChatFn = async (nodeId, _config, messages) => {
    if (nodeId === "n.ai") captured.push(messages[1]!.content);
    return { text: script[nodeId]!.shift()!, record: {} as never };
  };

  const result = await runGraphTurn(
    {} as never,
    multiBeatState(),
    "hi",
    defaultKernelConfig(),
    undefined,
    chat,
  );

  assert.equal(result.turns.length, 2);
  assert.deepEqual(result.turns.map((t) => t.status), ["accepted", "accepted"]);
  assert.equal(result.turns[1]!.revision, 2);
  // 第二个节拍的上下文携带第一个节拍的真实 summary
  const secondUser = JSON.parse(captured[1]!) as {
    priorBeats: Array<{ actorId: string; summary: string }>;
  };
  assert.equal(secondUser.priorBeats[0]!.summary, "你好");
  // ai 节点输出是两个角色的 IntentDraft
  assert.equal(
    (result.trace.nodeOutput["n.ai"] as unknown[]).length,
    2,
  );
});
