import { WorldEngineError } from "./errors.ts";

/**
 * KernelConfig：题材无关的「内核运行时管线配置」。
 *
 * 与 ScenarioSpec（描述世界内容）互补，它描述一个回合（Turn）如何经过：
 * 输入 → 四层记忆与上下文投影 → 选角 → 导演多拍编排 → 角色演绎 → 解析 → 规则裁决 → 原子提交。
 *
 * 安全边界：原子提交、基础结构校验等最小安全底座固定，不开放关闭；
 * validate → commit 主链不可绕过，AI 只产出候选草稿。
 */

export type KernelNodeType =
  | "input"
  | "context"
  | "router"
  | "director"
  | "ai"
  | "parse"
  | "validate"
  | "commit";

/** 出现次数固定为 1 的节点类型（7 类）；ai 可出现多个。 */
export const SINGLETON_NODE_TYPES: readonly KernelNodeType[] = [
  "input", "context", "router", "director", "parse", "validate", "commit",
];

export const ALL_NODE_TYPES: readonly KernelNodeType[] = [
  ...SINGLETON_NODE_TYPES, "ai",
];

export type SystemContextScope = "public" | "omniscient";

/* ---------------- 上下文与四层记忆投影 ---------------- */

/**
 * 上下文与记忆投影配置：显式控制每一回合从世界与角色记忆中提取哪些信息送入模型。
 */
export interface ContextNodeConfig {
  /** 元信息：revision 与 playerLocation。 */
  includeMeta: boolean;
  /** facts 通道：公共/受限事实。 */
  includeFacts: boolean;
  /** 亲历/可见事件流（Episodic Memory）：对话与行动历史（缺省为 true）。 */
  includeVisibleEvents?: boolean;
  /** 亲历事件滑动窗口条数：0 表示不限条数，正整数 N 表示仅保留最近 N 条可见事件（缺省为 12）。 */
  visibleEventsWindow?: number;
  /** 系统选角器（Router）的世界视野："public" 仅公共外在，"omniscient" 全知视角（缺省 "public"）。 */
  routerContextScope?: SystemContextScope;
  /** 系统剧情导演（Director）的世界视野："public" 仅公共外在，"omniscient" 全知含目标动机（缺省 "omniscient"）。 */
  directorContextScope?: SystemContextScope;
  /** actors.knowledge 通道（语义知识）。 */
  includeKnowledge: boolean;
  /** 知识是否附带来源事件 id（字段级）。 */
  knowledgeIncludeSource: boolean;
  /** actors.commitments 通道（承诺状态机）。 */
  includeCommitments: boolean;
  /** 只投影待履行（active）承诺，过滤终态（字段级）。 */
  commitmentsActiveOnly: boolean;
  /** attractors 通道：因果节点状态与前置。 */
  includeAttractors: boolean;
  /** 节点是否附带前置依赖 id（字段级）。 */
  attractorsIncludePrerequisites: boolean;
  /** scene 通道：当前场景与在场角色。 */
  includeScene: boolean;
  /** items 通道：物品与归属。 */
  includeItems: boolean;
  /** 角色静态身份卡。 */
  includeActorIdentity: boolean;
  /** 角色当前目标（动态心理维度 1）。 */
  includeGoals: boolean;
  /** 角色当下动机（动态心理维度 2）。 */
  includeMotivation: boolean;
  /** 角色情绪/心境（动态心理维度 3）。 */
  includeEmotion: boolean;
  /** 角色对他人关系/态度（动态心理维度 4）。 */
  includeAttitudes: boolean;
  /** 创作者自定义状态通道：domain → key → 值。 */
  includeCustomState: boolean;
}

/* ---------------- AI 节点 ---------------- */

/** router/director/ai 三类 AI 节点共享的配置：独立提示词 + 模型参数 + 输出契约。 */
export interface AiNodeConfig {
  /** 该节点独立 system 提示词（空字符串表示回退到内置默认）。 */
  prompt: string;
  temperature: number;
  maxOutputTokens: number;
  thinking: "enabled" | "disabled";
  /** 输出契约：是否强制 JSON。router/director 固定为 true，角色 ai 可配。 */
  jsonOnly: boolean;
}

/* ---------------- 解析 / 校验 / 提交 ---------------- */

/** 解析策略：代码块剥离、宽松修复与带反馈重试。 */
export interface ParseNodeConfig {
  stripCodeFence: boolean;
  lenientRepair: boolean;
  /** 解析失败或内核拒绝时带错误反馈的重试次数（0 表示不重试）。 */
  maxRetries: number;
}

/** 语义校验开关；基础结构与安全底座始终保留，不在此开放。 */
export interface ValidateNodeConfig {
  /** 过期修订 / 事件修订号 / 事件重放。 */
  checkRevision: boolean;
  /** 未知动作 / 执行者匹配 / 角色在场。 */
  checkAction: boolean;
  /** 效果类型授权（含节点授权）。 */
  checkEffectPermission: boolean;
  /** 目标角色授权。 */
  checkTargetPermission: boolean;
  /** 未观察不得学习。 */
  checkObservation: boolean;
  /** 目标节点前置依赖。 */
  checkAttractorPrerequisite: boolean;
  /** 承诺生命周期（终态不得再转态等）。 */
  checkCommitmentLifecycle: boolean;
  /** 物品归属与来源校验。 */
  checkItemOwnership: boolean;
}

/** 原子提交：固定安全底座，不可关闭。 */
export interface CommitNodeConfig {
  atomic: true;
}

/* ---------------- 图结构 ---------------- */

interface BaseNode<T extends KernelNodeType, C> {
  readonly id: string;
  readonly type: T;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly config: C;
}

export type KernelNode =
  | BaseNode<"input", Record<string, never>>
  | BaseNode<"context", ContextNodeConfig>
  | BaseNode<"router", AiNodeConfig>
  | BaseNode<"director", AiNodeConfig>
  | BaseNode<"ai", AiNodeConfig>
  | BaseNode<"parse", ParseNodeConfig>
  | BaseNode<"validate", ValidateNodeConfig>
  | BaseNode<"commit", CommitNodeConfig>;

export interface KernelEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

export interface KernelConfig {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly nodes: readonly KernelNode[];
  readonly edges: readonly KernelEdge[];
}

/* ---------------- 取节点 ---------------- */

export function findKernelNode<T extends KernelNodeType>(
  config: KernelConfig,
  type: T,
): Extract<KernelNode, { type: T }> | undefined {
  return config.nodes.find((n) => n.type === type) as
    | Extract<KernelNode, { type: T }>
    | undefined;
}

export function requireKernelNode<T extends KernelNodeType>(
  config: KernelConfig,
  type: T,
): Extract<KernelNode, { type: T }> {
  const node = findKernelNode(config, type);
  if (node === undefined) throw new Error(`内核配置缺少 ${type} 节点`);
  return node;
}

/** 按节点 id 取 AI 节点配置；省略 id 时取第一个角色 ai 节点。 */
export function aiNodeConfig(config: KernelConfig, nodeId?: string): AiNodeConfig {
  const node = nodeId !== undefined
    ? config.nodes.find((n) => n.id === nodeId)
    : config.nodes.find((n) => n.type === "ai");
  if (node === undefined) throw new Error(`内核配置缺少 AI 节点 ${nodeId ?? ""}`);
  return node.config as AiNodeConfig;
}

export function contextConfig(config: KernelConfig): ContextNodeConfig {
  return requireKernelNode(config, "context").config;
}
export function validateConfig(config: KernelConfig): ValidateNodeConfig {
  return requireKernelNode(config, "validate").config;
}

/* ---------------- 默认图 ---------------- */

const REQUIRED_CONTEXT_BOOL_KEYS = [
  "includeMeta",
  "includeFacts",
  "includeKnowledge",
  "knowledgeIncludeSource",
  "includeCommitments",
  "commitmentsActiveOnly",
  "includeAttractors",
  "attractorsIncludePrerequisites",
  "includeScene",
  "includeItems",
  "includeActorIdentity",
  "includeGoals",
  "includeMotivation",
  "includeEmotion",
  "includeAttitudes",
  "includeCustomState",
] as const;

export const DEFAULT_CONTEXT: ContextNodeConfig = {
  includeMeta: true,
  includeFacts: true,
  includeVisibleEvents: true,
  visibleEventsWindow: 12,
  routerContextScope: "public",
  directorContextScope: "omniscient",
  includeKnowledge: true,
  knowledgeIncludeSource: true,
  includeCommitments: true,
  commitmentsActiveOnly: false,
  includeAttractors: true,
  attractorsIncludePrerequisites: true,
  includeScene: true,
  includeItems: true,
  includeActorIdentity: true,
  includeGoals: true,
  includeMotivation: true,
  includeEmotion: true,
  includeAttitudes: true,
  includeCustomState: true,
};

export const DEFAULT_VALIDATE: ValidateNodeConfig = {
  checkRevision: true,
  checkAction: true,
  checkEffectPermission: true,
  checkTargetPermission: true,
  checkObservation: true,
  checkAttractorPrerequisite: true,
  checkCommitmentLifecycle: true,
  checkItemOwnership: true,
};

function aiConfig(prompt = "", jsonOnly = true): AiNodeConfig {
  return {
    prompt,
    temperature: 0.2,
    maxOutputTokens: 2048,
    thinking: "disabled",
    jsonOnly,
  };
}

/**
 * 默认管线配置：8 阶段透明可编程管线
 * input → context → router → director → ai → parse → validate → commit。
 */
export function defaultKernelConfig(): KernelConfig {
  const y = 140;
  const nodes: KernelNode[] = [
    { id: "n.input", type: "input", name: "玩家输入", x: 60, y, config: {} },
    { id: "n.context", type: "context", name: "记忆与上下文投影", x: 300, y, config: { ...DEFAULT_CONTEXT } },
    { id: "n.router", type: "router", name: "选择回应者", x: 560, y, config: aiConfig() },
    { id: "n.director", type: "director", name: "剧情导演", x: 820, y, config: aiConfig() },
    { id: "n.ai", type: "ai", name: "角色演绎", x: 1080, y, config: aiConfig() },
    {
      id: "n.parse",
      type: "parse",
      name: "意图解析",
      x: 1340,
      y,
      config: { stripCodeFence: true, lenientRepair: true, maxRetries: 1 },
    },
    { id: "n.validate", type: "validate", name: "规则裁决", x: 1600, y, config: { ...DEFAULT_VALIDATE } },
    { id: "n.commit", type: "commit", name: "原子提交", x: 1860, y, config: { atomic: true } },
  ];
  const pairs: ReadonlyArray<[string, string]> = [
    ["n.input", "n.router"], ["n.context", "n.router"],
    ["n.input", "n.director"], ["n.context", "n.director"], ["n.router", "n.director"],
    ["n.context", "n.ai"], ["n.router", "n.ai"], ["n.director", "n.ai"],
    ["n.ai", "n.parse"], ["n.parse", "n.validate"], ["n.validate", "n.commit"],
  ];
  const edges: KernelEdge[] = pairs.map(([from, to], i) => ({
    id: `e.${i}`, from, to,
  }));
  return { schemaVersion: 1, id: "default-kernel", nodes, edges };
}

/* ---------------- 结构校验 ---------------- */

function fail(message: string): never {
  throw new WorldEngineError("INVALID_TEXT", message);
}

const MAX_NODES = 60;
const MAX_EDGES = 200;

function isBool(value: unknown): value is boolean {
  return typeof value === "boolean";
}

/** 拓扑排序（Kahn）；返回执行顺序，存在环或节点不可达时抛错。 */
export function topoOrder(config: KernelConfig): string[] {
  const indegree = new Map<string, number>(
    config.nodes.map((n) => [n.id, 0]),
  );
  for (const edge of config.edges) {
    indegree.set(edge.to, (indegree.get(edge.to) ?? 0) + 1);
  }
  const queue = config.nodes
    .filter((n) => (indegree.get(n.id) ?? 0) === 0)
    .map((n) => n.id);
  const order: string[] = [];
  while (queue.length) {
    const id = queue.shift()!;
    order.push(id);
    for (const edge of config.edges.filter((e) => e.from === id)) {
      const next = (indegree.get(edge.to) ?? 0) - 1;
      indegree.set(edge.to, next);
      if (next === 0) queue.push(edge.to);
    }
  }
  if (order.length !== config.nodes.length) {
    fail("存在循环连线。请将多轮交互展开成有限轮次的节点");
  }
  return order;
}

/** 纯结构校验：节点/连线合法、DAG 无环、主链不可绕过、参数合法。不依赖运行时状态。 */
export function validateKernelConfig(config: KernelConfig): void {
  if (config === null || typeof config !== "object") fail("内核配置必须是对象");
  if (config.schemaVersion !== 1) fail("内核配置 schemaVersion 必须为 1");
  if (typeof config.id !== "string" || config.id.trim() === "") {
    fail("内核配置 id 必须是非空字符串");
  }
  if (!Array.isArray(config.nodes) || !Array.isArray(config.edges)) {
    fail("内核配置的 nodes / edges 必须是数组");
  }
  if (config.nodes.length < 1 || config.nodes.length > MAX_NODES) {
    fail(`节点数量需要在 1–${MAX_NODES} 之间`);
  }
  if (config.edges.length > MAX_EDGES) fail(`连线最多 ${MAX_EDGES} 条`);

  const byType = new Map<KernelNodeType, number>();
  const nodeIds = new Set<string>();
  for (const node of config.nodes) {
    if (!ALL_NODE_TYPES.includes(node.type)) fail(`未知节点类型：${String(node.type)}`);
    byType.set(node.type, (byType.get(node.type) ?? 0) + 1);
    if (typeof node.id !== "string" || node.id.trim() === "") fail("节点 id 必须非空");
    if (nodeIds.has(node.id)) fail(`节点 id 重复：${node.id}`);
    nodeIds.add(node.id);
    if (typeof node.name !== "string" || node.name.trim() === "") {
      fail(`节点 ${node.id} 名称必须非空`);
    }
    if (!Number.isFinite(node.x) || !Number.isFinite(node.y)) {
      fail(`节点 ${node.id} 坐标必须是数字`);
    }
  }
  for (const type of SINGLETON_NODE_TYPES) {
    if (byType.get(type) !== 1) fail(`节点类型 ${type} 必须恰好出现一次`);
  }
  if ((byType.get("ai") ?? 0) < 1) fail("至少需要一个 ai 角色节点");

  const edgeIds = new Set<string>();
  const edgePairs = new Set<string>();
  for (const edge of config.edges) {
    if (typeof edge.id !== "string" || edge.id.trim() === "") fail("连线 id 必须非空");
    if (edgeIds.has(edge.id)) fail(`连线 id 重复：${edge.id}`);
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.from)) fail(`连线 ${edge.id} 的起点未知：${edge.from}`);
    if (!nodeIds.has(edge.to)) fail(`连线 ${edge.id} 的终点未知：${edge.to}`);
    if (edge.from === edge.to) fail("连线不能连接节点自身");
    const pair = edge.from + ">" + edge.to;
    if (edgePairs.has(pair)) fail(`连线重复：${pair}`);
    edgePairs.add(pair);
  }

  topoOrder(config);

  const incoming = (id: string) =>
    config.edges.filter((e) => e.to === id).map((e) =>
      config.nodes.find((n) => n.id === e.from)!,
    );
  const outgoing = (id: string) =>
    config.edges.filter((e) => e.from === id).map((e) =>
      config.nodes.find((n) => n.id === e.to)!,
    );

  const input = requireKernelNode(config, "input");
  const context = requireKernelNode(config, "context");
  const router = requireKernelNode(config, "router");
  const director = requireKernelNode(config, "director");
  const parse = requireKernelNode(config, "parse");
  const validate = requireKernelNode(config, "validate");
  const commit = requireKernelNode(config, "commit");

  if (incoming(input.id).length || incoming(context.id).length) {
    fail("input / context 是数据源，不能有入边");
  }
  if (outgoing(commit.id).length) fail("commit 是末端节点，不能有出边");

  const routerIn = incoming(router.id);
  if (!routerIn.length) fail("router 至少需要一条入边");
  if (routerIn.some((n) => n.type !== "input" && n.type !== "context")) {
    fail("router 只能由 input / context 喂入");
  }
  if (!incoming(director.id).some((n) => n.type === "router")) {
    fail("director 必须接入 router");
  }
  if (!incoming(parse.id).some((n) => n.type === "ai")) {
    fail("parse 必须由 ai 角色节点喂入");
  }
  if (!incoming(validate.id).some((n) => n.id === parse.id)) {
    fail("validate 必须接 parse");
  }
  if (!incoming(commit.id).some((n) => n.id === validate.id)) {
    fail("commit 必须接 validate");
  }

  const ctxCfg = context.config as unknown as Record<string, unknown>;
  for (const key of REQUIRED_CONTEXT_BOOL_KEYS) {
    if (!isBool(ctxCfg[key])) fail(`上下文投影参数 ${key} 必须是布尔值`);
  }
  if (ctxCfg.includeVisibleEvents !== undefined && !isBool(ctxCfg.includeVisibleEvents)) {
    fail("上下文投影参数 includeVisibleEvents 必须是布尔值");
  }
  if (
    ctxCfg.visibleEventsWindow !== undefined &&
    (!Number.isInteger(ctxCfg.visibleEventsWindow) ||
      (ctxCfg.visibleEventsWindow as number) < 0 ||
      (ctxCfg.visibleEventsWindow as number) > 200)
  ) {
    fail("上下文投影参数 visibleEventsWindow 必须是 0–200 的整数");
  }
  if (
    ctxCfg.routerContextScope !== undefined &&
    ctxCfg.routerContextScope !== "public" &&
    ctxCfg.routerContextScope !== "omniscient"
  ) {
    fail("routerContextScope 必须是 public 或 omniscient");
  }
  if (
    ctxCfg.directorContextScope !== undefined &&
    ctxCfg.directorContextScope !== "public" &&
    ctxCfg.directorContextScope !== "omniscient"
  ) {
    fail("directorContextScope 必须是 public 或 omniscient");
  }

  for (const node of config.nodes) {
    if (node.type === "router" || node.type === "director" || node.type === "ai") {
      const c = node.config as AiNodeConfig;
      if (typeof c.prompt !== "string") fail(`节点 ${node.id} 的 prompt 必须是字符串`);
      if (typeof c.temperature !== "number" || c.temperature < 0 || c.temperature > 2) {
        fail(`节点 ${node.id} 的 temperature 必须在 0–2 之间`);
      }
      if (typeof c.maxOutputTokens !== "number" || c.maxOutputTokens < 1) {
        fail(`节点 ${node.id} 的 maxOutputTokens 必须是正整数`);
      }
      if (c.thinking !== "enabled" && c.thinking !== "disabled") {
        fail(`节点 ${node.id} 的 thinking 取值非法`);
      }
      if (!isBool(c.jsonOnly)) fail(`节点 ${node.id} 的 jsonOnly 必须是布尔值`);
      if ((node.type === "router" || node.type === "director") && c.jsonOnly !== true) {
        fail(`${node.type} 节点必须强制 JSON 输出`);
      }
    }
  }

  const parseCfg = parse.config;
  if (!isBool(parseCfg.stripCodeFence) || !isBool(parseCfg.lenientRepair)) {
    fail("parse 的 stripCodeFence / lenientRepair 必须是布尔值");
  }
  if (!Number.isInteger(parseCfg.maxRetries) ||
    parseCfg.maxRetries < 0 || parseCfg.maxRetries > 3) {
    fail("parse.maxRetries 必须是 0–3 的整数");
  }

  const validateCfg = validate.config as unknown as Record<string, unknown>;
  for (const key of Object.keys(DEFAULT_VALIDATE)) {
    if (!isBool(validateCfg[key])) fail(`校验开关 ${key} 必须是布尔值`);
  }

  if (commit.config.atomic !== true) fail("原子提交节点不可关闭");
}
