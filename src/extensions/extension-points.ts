import type {
  ActorId,
  JsonValue,
  WorldEffect,
  WorldProposal,
  WorldState,
} from "../core/types.ts";
import type {
  ContextNodeConfig,
  ParseNodeConfig,
} from "../core/kernel-config.ts";
import type { IntentDraft } from "../kernel/intent.ts";

/**
 * 扩展点契约（Extension Point Contract）
 *
 * 创作者的自定义逻辑挂接到内核预留的 5 个纯函数式扩展点，由确定性沙盒执行：
 * 1. project  — 改写/追加暴露给模型的上下文投影视图
 * 2. prompt   — 改写/追加系统提示词（支持按 router / director / ai 区分）
 * 3. parse    — 自定义模型输出文本到意图草稿对象的解析逻辑
 * 4. validate — 在内核固定校验之上追加业务规则约束（只能更严，不可放行非法提案）
 * 5. apply    — 在原子提交阶段追加不可变状态派生补丁（自定义 reducer）
 */

export type ExtensionPoint =
  | "project"
  | "prompt"
  | "parse"
  | "validate"
  | "apply";

export const ALL_EXTENSION_POINTS: readonly ExtensionPoint[] = [
  "project", "prompt", "parse", "validate", "apply",
];

export interface ExtensionHookMap {
  project: ProjectHook;
  prompt: PromptHook;
  parse: ParseHook;
  validate: ValidateHook;
  apply: ApplyHook;
}

export interface ControlledEnvironment {
  /** 逻辑时钟（由内核按 revision 确定性提供）；扩展不得调用 Date。 */
  readonly clock: { readonly now: number };
  /** 确定性伪随机源（给定内核种子可精确回放）；替代 Math.random。 */
  readonly rng: { readonly next: () => number };
}

/* ================= 1. project（上下文投影） ================= */

export interface ProjectHookInput {
  readonly state: WorldState;
  readonly config: ContextNodeConfig;
  readonly env: ControlledEnvironment;
  /** 内核已按四层记忆规则生成的默认投影对象，便于增量扩展或过滤。 */
  readonly baseProjected?: Readonly<Record<string, unknown>> | undefined;
  /** 当前投影面向的角色 ID；系统视角时为 null。 */
  readonly actorId?: ActorId | null | undefined;
}

export type ProjectHook = (input: ProjectHookInput) => Record<string, JsonValue>;

/* ================= 2. prompt（系统提示词） ================= */

export interface PromptHookInput {
  readonly state: WorldState;
  readonly presentActors: readonly ActorId[];
  readonly env: ControlledEnvironment;
  /** 当前阶段组装好的基础提示词，便于在末尾追加规则或局部替换。 */
  readonly basePrompt?: string | undefined;
  /** 当前调用所属的管线阶段类型。 */
  readonly nodeType?: "router" | "director" | "ai" | undefined;
  /** 角色演绎阶段当前代入的角色 ID。 */
  readonly actorId?: ActorId | null | undefined;
}

export type PromptHook = (input: PromptHookInput) => string;

/* ================= 3. parse（意图解析） ================= */

export interface ParseHookInput {
  readonly raw: string;
  /** 经代码块剥离/宽松修复预处理后的文本（若启用）。 */
  readonly normalizedRaw?: string | undefined;
  readonly config: ParseNodeConfig;
  readonly env: ControlledEnvironment;
}

export type ParseHook = (input: ParseHookInput) => IntentDraft | Record<string, unknown>;

/* ================= 4. validate（追加校验） ================= */

export interface ExtensionViolation {
  readonly code: string;
  readonly message: string;
  readonly effectIndex?: number | undefined;
}

export interface ValidateHookInput {
  readonly state: WorldState;
  readonly proposal: WorldProposal;
  readonly env: ControlledEnvironment;
}

export type ValidateHook = (input: ValidateHookInput) => ExtensionViolation[];

/* ================= 5. apply（自定义 reducer） ================= */

export interface ApplyHookInput {
  readonly state: WorldState;
  readonly effect: WorldEffect;
  readonly proposal?: WorldProposal | undefined;
  readonly applied?: AppliedStatePatch | undefined;
  readonly env: ControlledEnvironment;
}

export type AppliedStatePatch = Pick<
  WorldState,
  | "facts"
  | "factVisibility"
  | "actors"
  | "attractors"
  | "items"
  | "customState"
>;

export type ApplyHook = (input: ApplyHookInput) => Partial<AppliedStatePatch>;

export type ExtensionHook =
  | ProjectHook
  | PromptHook
  | ParseHook
  | ValidateHook
  | ApplyHook;

/* ================= 扩展模块（持久化 / 传输形态） ================= */

export interface ExtensionModule {
  readonly id: string;
  readonly name: string;
  readonly point: ExtensionPoint;
  readonly version: number;
  readonly source: string;
  readonly contentHash: string;
  /** 是否启用（默认 true）；支持在实验台一键启停做对照实验。 */
  readonly enabled?: boolean | undefined;
  readonly description?: string | undefined;
}

/* ================= 确定性禁用清单 ================= */

export const FORBIDDEN_GLOBAL_NAMES: readonly string[] = [
  "Date",
  "setTimeout",
  "setInterval",
  "setImmediate",
  "clearTimeout",
  "clearInterval",
  "fetch",
  "XMLHttpRequest",
  "WebSocket",
  "EventSource",
  "process",
  "require",
  "global",
  "globalThis",
  "localStorage",
  "sessionStorage",
  "indexedDB",
];

export const FORBIDDEN_MEMBER_CALLS: readonly string[] = [
  "Math.random",
];

export const FORBIDDEN_REPLACEMENT: Readonly<Record<string, string>> = {
  Date: "使用内核注入的 env.clock.now",
  "Math.random": "使用内核注入的 env.rng.next()",
  fetch: "受控内核不允许网络副作用，请把外部数据在设计期写入世界",
  process: "受控内核不允许访问进程环境",
};
