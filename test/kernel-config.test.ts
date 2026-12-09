import assert from "node:assert/strict";
import test from "node:test";

import {
  WorldEngineError,
  aiNodeConfig,
  contextConfig,
  defaultKernelConfig,
  requireKernelNode,
  topoOrder,
  validateConfig,
  validateKernelConfig,
} from "../src/index.ts";
import type { KernelConfig, KernelNode } from "../src/index.ts";

/** 测试工作副本：字段宽松可变，最后经 asConfig 转回 KernelConfig。 */
type WorkNode = {
  id: string;
  type: string;
  name: string;
  x: number;
  y: number;
  config: Record<string, unknown>;
};
type MutableKernelConfig = {
  schemaVersion: 1;
  id: string;
  nodes: WorkNode[];
  edges: { id: string; from: string; to: string }[];
};

/** 工作副本转回内核配置（结构由 validateKernelConfig 运行时校验）。 */
function asConfig(cfg: MutableKernelConfig): KernelConfig {
  return cfg as unknown as KernelConfig;
}

function clone(): MutableKernelConfig {
  const base = defaultKernelConfig();
  return {
    ...base,
    nodes: base.nodes.map((n) => ({ ...n, config: { ...n.config } })),
    edges: base.edges.map((e) => ({ ...e })),
  };
}

function patchNode(
  cfg: MutableKernelConfig,
  id: string,
  patch: Record<string, unknown>,
): void {
  cfg.nodes = cfg.nodes.map((n) =>
    n.id === id ? { ...n, config: { ...n.config, ...patch } } : n,
  );
}

function expectInvalid(operation: () => unknown): void {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof WorldEngineError);
    assert.equal(error.code, "INVALID_TEXT");
    return true;
  });
}

test("default graph validates with 8 nodes, 11 edges and a fixed topological order", () => {
  const cfg = defaultKernelConfig();
  assert.doesNotThrow(() => validateKernelConfig(cfg));
  assert.equal(cfg.nodes.length, 8);
  assert.equal(cfg.edges.length, 11);
  assert.deepEqual(topoOrder(cfg), [
    "n.input",
    "n.context",
    "n.router",
    "n.director",
    "n.ai",
    "n.parse",
    "n.validate",
    "n.commit",
  ]);
});

test("helpers expose context, validate and ai node configs", () => {
  const cfg = defaultKernelConfig();
  assert.equal(contextConfig(cfg).includeActorIdentity, true);
  assert.equal(validateConfig(cfg).checkRevision, true);
  assert.equal(aiNodeConfig(cfg).temperature, 0.2);
  assert.equal(aiNodeConfig(cfg, "n.ai").maxOutputTokens, 2048);
  assert.equal(requireKernelNode(cfg, "router").type, "router");
  assert.throws(() => requireKernelNode(cfg, "nonexistent" as never));
});

test("rejects a duplicate singleton node", () => {
  const cfg = clone();
  const extra: KernelNode = {
    id: "n.router2",
    type: "router",
    name: "router2",
    x: 0,
    y: 0,
    config: { ...aiNodeConfig(asConfig(cfg), "n.router") },
  };
  cfg.nodes = [...cfg.nodes, extra as unknown as WorkNode];
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects when no ai character node exists", () => {
  const cfg = clone();
  cfg.nodes = cfg.nodes.filter((n) => n.type !== "ai");
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("topoOrder rejects a cyclic graph", () => {
  const cyclic = {
    schemaVersion: 1,
    id: "cyclic",
    nodes: [
      { id: "x", type: "input", name: "x", x: 0, y: 0, config: {} },
      { id: "y", type: "context", name: "y", x: 0, y: 0, config: {} },
    ],
    edges: [
      { id: "e1", from: "x", to: "y" },
      { id: "e2", from: "y", to: "x" },
    ],
  } as unknown as KernelConfig;
  expectInvalid(() => topoOrder(cyclic));
});

test("rejects an incoming edge into input or context", () => {
  const cfg = clone();
  cfg.edges = [
    ...cfg.edges,
    { id: "e.extra", from: "n.commit", to: "n.input" },
  ];
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects an outgoing edge from commit", () => {
  const cfg = clone();
  cfg.edges = [
    ...cfg.edges,
    { id: "e.extra", from: "n.commit", to: "n.context" },
  ];
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects a router fed by a non-source node", () => {
  const cfg = clone();
  cfg.edges = [
    ...cfg.edges,
    { id: "e.extra", from: "n.ai", to: "n.router" },
  ];
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects a director not connected to router", () => {
  const cfg = clone();
  cfg.edges = cfg.edges.filter(
    (e) => !(e.from === "n.router" && e.to === "n.director"),
  );
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects parse not fed by an ai node", () => {
  const cfg = clone();
  cfg.edges = cfg.edges.filter(
    (e) => !(e.from === "n.ai" && e.to === "n.parse"),
  );
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects validate not connected to parse", () => {
  const cfg = clone();
  cfg.edges = cfg.edges.filter(
    (e) => !(e.from === "n.parse" && e.to === "n.validate"),
  );
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects commit not connected to validate", () => {
  const cfg = clone();
  cfg.edges = cfg.edges.filter(
    (e) => !(e.from === "n.validate" && e.to === "n.commit"),
  );
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects out-of-range temperature", () => {
  const cfg = clone();
  patchNode(cfg, "n.ai", { temperature: 3 });
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects a non-positive maxOutputTokens", () => {
  const cfg = clone();
  patchNode(cfg, "n.ai", { maxOutputTokens: 0 });
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects parse maxRetries outside 0-3", () => {
  const cfg = clone();
  patchNode(cfg, "n.parse", { maxRetries: 4 });
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});

test("rejects a router that does not force JSON", () => {
  const cfg = clone();
  patchNode(cfg, "n.router", { jsonOnly: false });
  expectInvalid(() => validateKernelConfig(asConfig(cfg)));
});
