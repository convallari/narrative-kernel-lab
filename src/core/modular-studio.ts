import { WorldEngineError } from "./errors.ts";
import type { ActorId, JsonValue, WorldProposal, WorldState } from "./types.ts";

/**
 * Modular Studio Blueprint（表层可视化积木 + 逐层下钻全代码覆写）
 *
 * 设计核心：
 * 1. 表层简洁：MemorySlotSpec（记忆槽卡片）+ PipelineStepSpec（运行时流程积木）；
 * 2. 底层完全白盒且无限可编程：
 *    - 任何记忆槽（包括内置三槽与任意自定义 JSON 槽）均可查看底层实现源码、改写提示词契约 promptGuide、
 *      并挂载检索投影函数 projectCode、写入校验函数 validateCode、状态演化与遗忘函数 reduceCode；
 *    - 任何管线积木（包括读取上下文、AI 节点、规则护栏、原子提交）均可点击查看内核机制源码，
 *      并挂载上下文变换 code、动态提示词 promptCode、自定义输出解析 parseCode、校验规则与状态派生代码。
 */

/* ================= 一、模块化可编程记忆槽（Memory Slots） ================= */

export type MemorySlotKind =
  | "builtin_events"       // 内置：近期亲历对话与行动流
  | "builtin_knowledge"    // 内置：关键认知记忆（带来源事件溯源）
  | "builtin_commitments"  // 内置：承诺契约与角色四维内心状态
  | "scalar"               // 自定义：数值量表（如怀疑度 0~100、好感度、理智值）
  | "tags"                 // 自定义：印象/线索标签流（支持超窗自动遗忘旧条目）
  | "kv"                   // 自定义：结构化键值表（如证言记录、关系字典）
  | "summary"              // 自定义：滚动长程摘要（常配合「回合后记忆反思 AI」自动提炼）
  | "json";                // 自定义：任意自由 JSON 数据结构（配合自定义 JS 检索与演化代码）

export type MemoryVisibility =
  | "private"              // 仅角色自己可见（严格认知隔离）
  | "scene_shared"         // 当前同场景在场角色共享可见
  | "public";              // 全世界公开可见

export type MemoryWriteMode =
  | "actor_turn"           // 角色回应时可直接提案更新
  | "reflector_only"       // 仅允许回合后「记忆反思器」整理更新
  | "readonly";            // 锁定只读（只能由初始化或派生代码写入）

export interface MemorySlotWriteRule {
  readonly mode: MemoryWriteMode;
  /** 是否要求角色亲历观察本事件才能写入。 */
  readonly requireObservation: boolean;
  /** scalar 类型的合法下界（内核确定性拦截越界提案）。 */
  readonly min?: number | undefined;
  /** scalar 类型的合法上界。 */
  readonly max?: number | undefined;
  /** scalar 类型的默认初始值。 */
  readonly initialNumber?: number | undefined;
  /** json / kv / tags / summary 的自定义初始 JSON 值。 */
  readonly initialJson?: JsonValue | undefined;
}

export interface BuiltinSlotOptions {
  /** builtin_knowledge: 是否向模型展示每条知识的来源事件 ID */
  readonly includeSource?: boolean | undefined;
  /** builtin_commitments: 是否仅投影尚未终结 (active) 的契约 */
  readonly commitmentsActiveOnly?: boolean | undefined;
  readonly includeCommitments?: boolean | undefined;
  readonly includeGoals?: boolean | undefined;
  readonly includeMotivation?: boolean | undefined;
  readonly includeEmotion?: boolean | undefined;
  readonly includeAttitudes?: boolean | undefined;
}

export interface MemorySlotSpec {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly kind: MemorySlotKind;
  readonly enabled: boolean;
  readonly visibility: MemoryVisibility;
  /** 容量与遗忘滑窗：0 表示不限条数；正整数 N 表示仅保留最近 N 条。 */
  readonly windowSize: number;
  readonly writeRule: MemorySlotWriteRule;
  /** 内置记忆槽精细字段开关。 */
  readonly builtinOptions?: BuiltinSlotOptions | undefined;
  /** 覆写注入给 AI 的该记忆槽读写规范提示词（留空则使用透明展示的默认契约）。 */
  readonly promptGuide?: string | undefined;
  /**
   * 记忆检索与上下文投影 JS 纯函数：(ctx) => projectedValue
   * ctx = { state, actorId, playerInput, presentActors, slot, defaultValue, env }
   * 返回值将作为该槽实际注入给角色的记忆数据（返回 null 则本轮隐藏该槽）。
   */
  readonly projectCode?: string | undefined;
  /**
   * 记忆写入确定性校验 JS 纯函数：(ctx) => Array<{ code: string, message: string }>
   * ctx = { state, proposal, phase, slot, effects, env }
   * 返回非空数组时当场拦截并整笔原子回滚。
   */
  readonly validateCode?: string | undefined;
  /**
   * 记忆提交演化与遗忘裁剪 JS 纯函数（针对自定义槽 mem.<id>）：(ctx) => nextSlotValue
   * ctx = { state, proposal, actorId, slot, prevValue, nextValue, env }
   */
  readonly reduceCode?: string | undefined;
}

export function customSlotDomain(slotId: string): string {
  return `mem.${slotId}`;
}

export function isBuiltinSlot(kind: MemorySlotKind): boolean {
  return (
    kind === "builtin_events" ||
    kind === "builtin_knowledge" ||
    kind === "builtin_commitments"
  );
}

/** 默认预置的 3 张核心记忆槽：表层清爽，点开即可下钻修改字段或挂载自定义检索/校验 JS。 */
export function defaultMemorySlots(): MemorySlotSpec[] {
  return [
    {
      id: "recent_events",
      name: "近期亲历对话",
      description: "记录角色亲眼所见、亲耳所闻的对话与行动，不在场的事完全不知情。",
      kind: "builtin_events",
      enabled: true,
      visibility: "private",
      windowSize: 8,
      writeRule: { mode: "actor_turn", requireObservation: true },
    },
    {
      id: "core_knowledge",
      name: "关键认知记忆",
      description: "角色从事件中提炼出的重要结论与线索，每条自动绑定来源事件。",
      kind: "builtin_knowledge",
      enabled: true,
      visibility: "private",
      windowSize: 0,
      writeRule: { mode: "actor_turn", requireObservation: true },
      builtinOptions: { includeSource: true },
    },
    {
      id: "commitments_mind",
      name: "承诺与心境关系",
      description: "角色许下的承诺状态机（待履行/已履行/违约）以及目标、动机、情绪与对他人态度。",
      kind: "builtin_commitments",
      enabled: true,
      visibility: "private",
      windowSize: 0,
      writeRule: { mode: "actor_turn", requireObservation: false },
      builtinOptions: {
        commitmentsActiveOnly: false,
        includeCommitments: true,
        includeGoals: true,
        includeMotivation: true,
        includeEmotion: true,
        includeAttitudes: true,
      },
    },
  ];
}

/* ================= 二、可拔插可编程管线积木（Pluggable Pipeline） ================= */

export type PipelineBlockKind =
  | "context_read"       // 上下文与记忆槽装配（支持挂载上下文整形 JS）
  | "context_transform"  // 可选代码块：自由改写/增强发给模型的世界与记忆上下文 JSON
  | "router"             // 可选 AI 块：智能选角器（支持 prompt / promptCode / parseCode）
  | "director"           // 可选 AI 块：群像多拍导演（支持 prompt / promptCode / parseCode）
  | "actor_reply"        // 核心 AI 块：角色演绎与提案（支持 prompt / promptCode / parseCode）
  | "memory_reflector"   // 可选 AI 块：回合后记忆反思提炼（支持 prompt / promptCode / parseCode）
  | "rule_gate"          // 确定性规则闸门（5 大护栏开关 + 可挂载附加校验 JS）
  | "custom_rule"        // 可选代码块：自定义纯函数校验规则 (ctx) => violations
  | "custom_reducer"     // 可选代码块：自定义纯函数状态派生 (ctx) => statePatch
  | "atomic_commit";     // 原子提交与快照底座（透明展示摘要哈希与快照机制 + 可挂载提交后派生 JS）

export interface PipelineStepSpec {
  readonly id: string;
  readonly kind: PipelineBlockKind;
  readonly name: string;
  readonly enabled: boolean;
  /** 静态提示词模板（支持 {{presentActors}} / {{sceneName}} / {{revision}} / {{playerInput}}）。 */
  readonly prompt?: string | undefined;
  /** 动态提示词生成 JS 纯函数：(ctx) => string。非空时在基础提示词之上动态计算最终 System Prompt。 */
  readonly promptCode?: string | undefined;
  /** 自定义模型输出解析 JS 纯函数：(ctx) => parsedJsonObject。用于支持自定义 DSL/XML/简写输出格式。 */
  readonly parseCode?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly scope?: "public" | "omniscient" | undefined;
  readonly maxBeats?: number | undefined;
  readonly maxRetries?: number | undefined;
  /** memory_reflector 目标写入的记忆槽 ID（为空则可写任意启用记忆槽）。 */
  readonly targetSlotId?: string | undefined;
  /** rule_gate 内置护栏开关。 */
  readonly guards?: {
    readonly checkObservation: boolean;
    readonly checkItemOwnership: boolean;
    readonly checkCommitmentLifecycle: boolean;
    readonly checkAttractorPrerequisite: boolean;
    readonly checkEffectPermission: boolean;
  } | undefined;
  /**
   * 确定性纯函数 JS 源码：
   * - context_read / context_transform: (ctx) => nextActorWorld
   * - rule_gate / custom_rule: (ctx) => ExtensionViolation[]
   * - custom_reducer / atomic_commit: (ctx) => Partial<AppliedStatePatch>
   */
  readonly code?: string | undefined;
}

export interface StudioBlueprint {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly presetId?: "minimal" | "dramatic" | "reflective" | "custom" | undefined;
  readonly memorySlots: readonly MemorySlotSpec[];
  readonly pipeline: readonly PipelineStepSpec[];
}

export const DEFAULT_GUARDS: NonNullable<PipelineStepSpec["guards"]> = {
  checkObservation: true,
  checkItemOwnership: true,
  checkCommitmentLifecycle: true,
  checkAttractorPrerequisite: true,
  checkEffectPermission: true,
};

/** 预设管线 1：⚡ 极简 3 步直连管线（仅 1 次 AI 调用，最快、最直观）。 */
export function minimalPipelineSteps(): PipelineStepSpec[] {
  return [
    { id: "step.context", kind: "context_read", name: "读取场景与记忆槽", enabled: true },
    {
      id: "step.actor",
      kind: "actor_reply",
      name: "角色直接回应",
      enabled: true,
      prompt: "",
      temperature: 0.3,
      maxOutputTokens: 1536,
      maxRetries: 1,
    },
    {
      id: "step.rules",
      kind: "rule_gate",
      name: "确定性规则护栏",
      enabled: true,
      guards: { ...DEFAULT_GUARDS },
    },
    { id: "step.commit", kind: "atomic_commit", name: "原子写入与快照", enabled: true },
  ];
}

/** 预设管线 2：🎭 群像导演多拍管线（选角 + 多角色交锋）。 */
export function dramaticPipelineSteps(): PipelineStepSpec[] {
  return [
    { id: "step.context", kind: "context_read", name: "读取场景与记忆槽", enabled: true },
    {
      id: "step.router",
      kind: "router",
      name: "智能选角器",
      enabled: true,
      prompt: "",
      temperature: 0.2,
      maxOutputTokens: 512,
      scope: "public",
    },
    {
      id: "step.director",
      kind: "director",
      name: "导演多拍调度",
      enabled: true,
      prompt: "",
      temperature: 0.3,
      maxOutputTokens: 1024,
      scope: "omniscient",
      maxBeats: 3,
    },
    {
      id: "step.actor",
      kind: "actor_reply",
      name: "角色第一人称演绎",
      enabled: true,
      prompt: "",
      temperature: 0.3,
      maxOutputTokens: 2048,
      maxRetries: 1,
    },
    {
      id: "step.rules",
      kind: "rule_gate",
      name: "确定性规则护栏",
      enabled: true,
      guards: { ...DEFAULT_GUARDS },
    },
    { id: "step.commit", kind: "atomic_commit", name: "原子写入与快照", enabled: true },
  ];
}

/** 预设管线 3：🧠 深度反思记忆管线（角色回应后自动提炼长程记忆摘要）。 */
export function reflectivePipelineSteps(): PipelineStepSpec[] {
  return [
    { id: "step.context", kind: "context_read", name: "读取场景与记忆槽", enabled: true },
    {
      id: "step.router",
      kind: "router",
      name: "智能选角器",
      enabled: true,
      prompt: "",
      temperature: 0.2,
      maxOutputTokens: 512,
      scope: "public",
    },
    {
      id: "step.actor",
      kind: "actor_reply",
      name: "角色第一人称回应",
      enabled: true,
      prompt: "",
      temperature: 0.3,
      maxOutputTokens: 1536,
      maxRetries: 1,
    },
    {
      id: "step.reflector",
      kind: "memory_reflector",
      name: "回合后记忆反思提炼",
      enabled: true,
      prompt: "",
      temperature: 0.2,
      maxOutputTokens: 1024,
      targetSlotId: "long_summary",
    },
    {
      id: "step.rules",
      kind: "rule_gate",
      name: "确定性规则护栏",
      enabled: true,
      guards: { ...DEFAULT_GUARDS },
    },
    { id: "step.commit", kind: "atomic_commit", name: "原子写入与快照", enabled: true },
  ];
}

export function defaultStudioBlueprint(): StudioBlueprint {
  return {
    schemaVersion: 1,
    id: "studio-default",
    presetId: "dramatic",
    memorySlots: defaultMemorySlots(),
    pipeline: dramaticPipelineSteps(),
  };
}

/* ================= 三、蓝图校验与自定义记忆槽运行逻辑 ================= */

function fail(msg: string): never {
  throw new WorldEngineError("INVALID_TEXT", msg);
}

const VALID_SLOT_KINDS = new Set<MemorySlotKind>([
  "builtin_events",
  "builtin_knowledge",
  "builtin_commitments",
  "scalar",
  "tags",
  "kv",
  "summary",
  "json",
]);

const VALID_BLOCK_KINDS = new Set<PipelineBlockKind>([
  "context_read",
  "context_transform",
  "router",
  "director",
  "actor_reply",
  "memory_reflector",
  "rule_gate",
  "custom_rule",
  "custom_reducer",
  "atomic_commit",
]);

export function validateStudioBlueprint(bp: StudioBlueprint): void {
  if (!bp || typeof bp !== "object") fail("蓝图必须是对象");
  if (bp.schemaVersion !== 1) fail("蓝图 schemaVersion 必须为 1");
  if (!Array.isArray(bp.memorySlots) || !Array.isArray(bp.pipeline)) {
    fail("memorySlots 与 pipeline 必须是数组");
  }

  const slotIds = new Set<string>();
  for (const s of bp.memorySlots) {
    if (!s.id || !/^[a-zA-Z0-9_.-]{1,64}$/.test(s.id)) {
      fail(`记忆槽 ID 不合法：${String(s.id)}（仅允许英文、数字、下划线、点或连字符）`);
    }
    if (slotIds.has(s.id)) fail(`记忆槽 ID 重复：${s.id}`);
    slotIds.add(s.id);
    if (!s.name?.trim()) fail(`记忆槽 ${s.id} 名称不能为空`);
    if (!VALID_SLOT_KINDS.has(s.kind)) fail(`未知记忆槽类型：${String(s.kind)}`);
    if (!Number.isInteger(s.windowSize) || s.windowSize < 0 || s.windowSize > 500) {
      fail(`记忆槽 ${s.id} 的容量窗口需为 0–500 的整数`);
    }
    if (s.kind === "scalar") {
      const min = s.writeRule.min;
      const max = s.writeRule.max;
      if (min !== undefined && max !== undefined && min > max) {
        fail(`数值记忆槽 ${s.name} 的最小值不能大于最大值`);
      }
    }
  }

  const stepIds = new Set<string>();
  for (const st of bp.pipeline) {
    if (!st.id?.trim()) fail("管线积木缺少 ID");
    if (stepIds.has(st.id)) fail(`管线积木 ID 重复：${st.id}`);
    stepIds.add(st.id);
    if (!VALID_BLOCK_KINDS.has(st.kind)) fail(`未知管线积木类型：${String(st.kind)}`);
  }

  if (!bp.pipeline.some((s) => s.kind === "actor_reply" && s.enabled)) {
    fail("管线中至少需要保留一个启用状态的「角色回应 (actor_reply)」积木");
  }
  if (!bp.pipeline.some((s) => s.kind === "atomic_commit")) {
    fail("管线必须保留末端「原子写入 (atomic_commit)」安全底座");
  }
}

/** 读取某角色在某个自定义记忆槽中的当前值（未写入时返回类型默认值或 initialJson）。 */
export function readCustomSlotValue(
  state: WorldState,
  slot: MemorySlotSpec,
  actorId: ActorId,
): JsonValue {
  const domain = customSlotDomain(slot.id);
  const stored = state.customState[domain]?.[actorId];
  if (stored !== undefined) {
    if (slot.kind === "tags" && Array.isArray(stored) && slot.windowSize > 0 && stored.length > slot.windowSize) {
      return stored.slice(stored.length - slot.windowSize);
    }
    return stored;
  }
  if (slot.writeRule.initialJson !== undefined) {
    return slot.writeRule.initialJson;
  }
  switch (slot.kind) {
    case "scalar":
      return slot.writeRule.initialNumber ?? 0;
    case "tags":
      return [];
    case "kv":
      return {};
    case "summary":
      return "";
    case "json":
      return {};
    default:
      return null;
  }
}

/** 按记忆槽的可见性（private / scene_shared / public）为指定角色装配自定义记忆视图。 */
export function projectCustomSlotsForActor(
  state: WorldState,
  slots: readonly MemorySlotSpec[],
  viewerActorId: ActorId | null,
  omniscient = false,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const present = new Set(state.activeScene?.presentActorIds ?? []);
  const viewerPolicy = viewerActorId
    ? state.actors.find((a) => a.actorId === viewerActorId)?.perception
    : undefined;
  const observableOthers = new Set(viewerPolicy?.observableActorIds ?? []);

  for (const slot of slots) {
    if (!slot.enabled || isBuiltinSlot(slot.kind)) continue;
    if (omniscient || slot.visibility === "public") {
      out[slot.id] = {
        name: slot.name,
        kind: slot.kind,
        valuesByActor: Object.fromEntries(
          state.actors.map((a) => [a.actorId, readCustomSlotValue(state, slot, a.actorId)]),
        ),
      };
      continue;
    }
    if (viewerActorId === null) continue;

    if (slot.visibility === "scene_shared") {
      const visibleActors = state.actors.filter(
        (a) => a.actorId === viewerActorId || present.has(a.actorId) || observableOthers.has(a.actorId),
      );
      out[slot.id] = {
        name: slot.name,
        kind: slot.kind,
        valuesByActor: Object.fromEntries(
          visibleActors.map((a) => [a.actorId, readCustomSlotValue(state, slot, a.actorId)]),
        ),
      };
      continue;
    }

    const selfVal = readCustomSlotValue(state, slot, viewerActorId);
    if (observableOthers.size === 0) {
      out[slot.id] = {
        name: slot.name,
        kind: slot.kind,
        value: selfVal,
      };
    } else {
      const map: Record<string, JsonValue> = { [viewerActorId]: selfVal };
      for (const otherId of observableOthers) {
        map[otherId] = readCustomSlotValue(state, slot, otherId);
      }
      out[slot.id] = { name: slot.name, kind: slot.kind, valuesByActor: map };
    }
  }
  return out;
}

/** 生成单个记忆槽默认注入给 AI 的明文提示词契约（UI 直接展示，用户可一键复制覆写）。 */
export function defaultSlotPromptGuide(
  slot: MemorySlotSpec,
  phase: "actor_turn" | "reflector" = "actor_turn",
): string {
  if (slot.kind === "builtin_events") {
    const win = slot.windowSize > 0 ? `最近 ${slot.windowSize} 条` : "全部";
    return `- 近期亲历对话槽「${slot.name}」(world.visibleEvents)：仅包含该角色亲眼目睹或听闻的${win}事件，严禁凭空编造未出现在 visibleEvents 中的场外对话。`;
  }
  if (slot.kind === "builtin_knowledge") {
    return `- 关键认知记忆槽「${slot.name}」(actor.knowledge)：当角色在本轮亲自观察到值得长期铭记的新事实时，可在 effects 加入 {"type":"add_knowledge","actor":本人ID,"statement":"简明事实结论"}。`;
  }
  if (slot.kind === "builtin_commitments") {
    return `- 承诺与心境槽「${slot.name}」(actor.commitments / actor.mind)：立下承诺用 create_commitment，履行/违约用 transition_commitment；内心发生真实转变时可用 set_emotion / set_motivation / update_goal / update_attitude（必填 reason）。`;
  }

  const dom = customSlotDomain(slot.id);
  const canWrite =
    phase === "actor_turn"
      ? slot.writeRule.mode === "actor_turn"
      : slot.writeRule.mode === "reflector_only" || slot.writeRule.mode === "actor_turn";

  if (!canWrite) {
    return `- 只读参考记忆槽「${slot.name}」(world.memorySlots.${slot.id})：${slot.description}（当前阶段只读，不可写入）。`;
  }

  if (slot.kind === "scalar") {
    const range =
      slot.writeRule.min !== undefined || slot.writeRule.max !== undefined
        ? `（合法范围 ${slot.writeRule.min ?? "-∞"} ~ ${slot.writeRule.max ?? "+∞"}）`
        : "";
    return `- 数值记忆槽「${slot.name}」：${slot.description}${range}。更新时在 effects 加入 {"type":"custom_state","actor":本人ID,"domain":"${dom}","key":本人ID,"op":"set","value":数字,"reason":"变化依据"}`;
  }
  if (slot.kind === "tags") {
    const win = slot.windowSize > 0 ? `（最多保留最近 ${slot.windowSize} 条，超窗自动遗忘旧条）` : "";
    return `- 标签流记忆槽「${slot.name}」：${slot.description}${win}。追加新印象时输出 {"type":"custom_state","actor":本人ID,"domain":"${dom}","key":本人ID,"op":"append","value":"简短印象文本","reason":"依据"}`;
  }
  if (slot.kind === "summary") {
    return `- 滚动摘要记忆槽「${slot.name}」：${slot.description}。更新摘要时输出 {"type":"custom_state","actor":本人ID,"domain":"${dom}","key":本人ID,"op":"set","value":"最新整合摘要文本","reason":"整合依据"}`;
  }
  if (slot.kind === "json") {
    return `- 自定义 JSON 记忆槽「${slot.name}」：${slot.description}。写入时输出 {"type":"custom_state","actor":本人ID,"domain":"${dom}","key":本人ID,"op":"set"|"merge"|"append","value":任意合法JSON,"reason":"依据"}`;
  }
  return `- 键值记忆槽「${slot.name}」：${slot.description}。合并键值时输出 {"type":"custom_state","actor":本人ID,"domain":"${dom}","key":本人ID,"op":"merge","value":{"键":"值"},"reason":"依据"}`;
}

/** 汇总所有已启用记忆槽的提示词契约（优先采用用户在槽上自定义的 promptGuide）。 */
export function buildCustomSlotPromptGuide(
  slots: readonly MemorySlotSpec[],
  phase: "actor_turn" | "reflector",
): string {
  const lines: string[] = [];
  for (const s of slots) {
    if (!s.enabled) continue;
    if (s.promptGuide && s.promptGuide.trim()) {
      lines.push(s.promptGuide.trim());
      continue;
    }
    if (isBuiltinSlot(s.kind)) continue;
    const writable =
      phase === "actor_turn"
        ? s.writeRule.mode === "actor_turn"
        : s.writeRule.mode === "reflector_only" || s.writeRule.mode === "actor_turn";
    if (writable) {
      lines.push(defaultSlotPromptGuide(s, phase));
    }
  }
  if (lines.length === 0) return "";
  return `\n【记忆槽读写契约】\n${lines.join("\n")}`;
}

/** 确定性校验自定义记忆槽的写入权限、类型与数值边界（在 validate 阶段执行）。 */
export function validateCustomSlotEffects(
  slots: readonly MemorySlotSpec[],
  proposal: WorldProposal,
  phase: "actor_turn" | "reflector",
): void {
  const byDomain = new Map(
    slots.filter((s) => !isBuiltinSlot(s.kind)).map((s) => [customSlotDomain(s.id), s]),
  );

  for (const ef of proposal.effects) {
    if (ef.kind !== "custom_state") continue;
    const slot = byDomain.get(ef.domain);
    if (!slot) continue;

    if (!slot.enabled) {
      throw new WorldEngineError(
        "EFFECT_NOT_ALLOWED",
        `记忆槽「${slot.name}」当前已停用，禁止写入`,
      );
    }
    if (slot.writeRule.mode === "readonly") {
      throw new WorldEngineError(
        "EFFECT_NOT_ALLOWED",
        `记忆槽「${slot.name}」设为只读锁定，禁止写入`,
      );
    }
    if (phase === "actor_turn" && slot.writeRule.mode === "reflector_only") {
      throw new WorldEngineError(
        "EFFECT_NOT_ALLOWED",
        `记忆槽「${slot.name}」仅允许回合后记忆反思器更新`,
      );
    }
    if (
      slot.writeRule.requireObservation &&
      !proposal.event.public &&
      proposal.event.primaryActorId !== ef.actorId &&
      !proposal.event.audienceIds.includes(ef.actorId) &&
      !proposal.event.witnessIds.includes(ef.actorId)
    ) {
      throw new WorldEngineError(
        "KNOWLEDGE_WITHOUT_OBSERVATION",
        `记忆槽「${slot.name}」要求亲历观察才能写入`,
      );
    }

    if (slot.kind === "scalar") {
      if (ef.op !== "set" || typeof ef.value !== "number" || !Number.isFinite(ef.value)) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `数值记忆槽「${slot.name}」必须以 op="set" 写入有限数字`,
        );
      }
      if (slot.writeRule.min !== undefined && ef.value < slot.writeRule.min) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `数值记忆槽「${slot.name}」(${ef.value}) 不能低于下限 ${slot.writeRule.min}`,
        );
      }
      if (slot.writeRule.max !== undefined && ef.value > slot.writeRule.max) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `数值记忆槽「${slot.name}」(${ef.value}) 不能超过上限 ${slot.writeRule.max}`,
        );
      }
    }

    if (slot.kind === "summary" && ef.op !== "remove") {
      if (ef.op !== "set" || typeof ef.value !== "string") {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `摘要记忆槽「${slot.name}」必须以 op="set" 写入文本字符串`,
        );
      }
    }
  }
}

/** 提交阶段对带滑窗上限的自定义 tags 记忆槽执行确定性超窗遗忘裁剪。 */
export function trimCustomSlotWindows(
  slots: readonly MemorySlotSpec[],
  customState: WorldState["customState"],
): WorldState["customState"] {
  let mutated = false;
  const nextRoot: Record<string, Record<string, JsonValue>> = {};

  for (const [dom, kv] of Object.entries(customState)) {
    nextRoot[dom] = { ...kv };
  }

  for (const slot of slots) {
    if (slot.kind !== "tags" || slot.windowSize <= 0) continue;
    const dom = customSlotDomain(slot.id);
    const domainMap = nextRoot[dom];
    if (!domainMap) continue;
    for (const [k, v] of Object.entries(domainMap)) {
      if (Array.isArray(v) && v.length > slot.windowSize) {
        domainMap[k] = v.slice(v.length - slot.windowSize);
        mutated = true;
      }
    }
  }

  return mutated ? nextRoot : customState;
}

/* ================= 四、透明内核底层源码与可覆写 JS 钩子模板库 ================= */

export const MECHANISM_REFERENCE = {
  slotKernelSource: {
    builtin_events: `// 内核源码映射：src/kernel/intent-prompt.ts -> classifyObserveReason + visibleEventsWindow
function projectVisibleEvents(state, actorId, windowSize) {
  const actor = state.actors.find((a) => a.actorId === actorId);
  const memIds = new Set(actor.memoryEventIds);
  // 硬认知隔离铁律：仅公开事件、本人主导、受众、现场目击或显式记入 memoryEventIds 的事件可见
  const visible = [...state.eventLog]
    .sort((a, b) => a.revision - b.revision)
    .filter((ev) =>
      ev.public ||
      ev.primaryActorId === actorId ||
      ev.audienceIds.includes(actorId) ||
      ev.witnessIds.includes(actorId) ||
      memIds.has(ev.eventId)
    );
  return windowSize > 0 && visible.length > windowSize
    ? visible.slice(visible.length - windowSize)
    : visible;
}`,
    builtin_knowledge: `// 内核源码映射：src/core/engine.ts -> validateMemoryEffects (add_knowledge)
function validateAddKnowledge(state, proposal, effect, checkObservation) {
  // 1. 每条知识强制绑定触发它的真实事件 sourceEventId = proposal.event.eventId
  // 2. 亲历观察校验：不在现场且非公开事件，严禁隔空偷学知识
  const ev = proposal.event;
  const observed =
    ev.public ||
    ev.primaryActorId === effect.actorId ||
    ev.audienceIds.includes(effect.actorId) ||
    ev.witnessIds.includes(effect.actorId);
  if (checkObservation && !observed) {
    throw new WorldEngineError("KNOWLEDGE_WITHOUT_OBSERVATION", "不在场角色不得获知私密事件");
  }
}`,
    builtin_commitments: `// 内核源码映射：src/core/engine.ts -> commitment 单向状态机 & mind 硬所有权
// 1. 承诺状态机：active -> fulfilled | broken | released（终态不可逆、仅立诺本人可流转）
// 2. 四维心理硬所有权：effect.actorId !== proposal.event.primaryActorId 时直接抛 MIND_OWNERSHIP_MISMATCH
function validateCommitmentAndMind(proposal, effect, existingCommitment) {
  if (effect.kind === "transition_commitment" && existingCommitment.status !== "active") {
    throw new WorldEngineError("ILLEGAL_COMMITMENT_TRANSITION", "终态承诺不可再次改写");
  }
  if (isMindEffect(effect) && effect.actorId !== proposal.event.primaryActorId) {
    throw new WorldEngineError("MIND_OWNERSHIP_MISMATCH", "角色只能演化自己的内心");
  }
}`,
    custom: `// 内核源码映射：src/core/modular-studio.ts -> projectCustomSlotsForActor & validateCustomSlotEffects
// 存储路径：WorldState.customState["mem." + slot.id][actorId]
// 1. 可见性投影：
//    - "private":      仅本人可见 { value }
//    - "scene_shared": 同场景在场角色互见 { valuesByActor }
//    - "public":       全员可见 { valuesByActor }
// 2. 写入闸门：硬所有权（actorId === primaryActorId）+ writeRule.mode + scalar [min, max] 边界校验
// 3. 提交演化：trimCustomSlotWindows 或用户自定义 reduceCode(ctx)`,
  },

  blockKernelSource: {
    context_read: `// 内核源码映射：src/kernel/modular-runner.ts -> assembleActorMemoryContext
// 按当前场景与全部已启用 MemorySlotSpec 组装 user.world：
// 1. 先按硬可见性裁剪公共/受限事实、在场角色外在信息、本人记忆槽
// 2. 依次运行每个记忆槽上的 projectCode(ctx) 检索/重排/衰减钩子
// 3. 运行本积木挂载的 code(ctx) 上下文整形函数，产出最终注入给 AI 的 world JSON`,
    context_transform: `// 纯函数上下文变换器：在发给 AI 之前对组装好的 world JSON 做任意二次计算、派生摘要或字段裁剪
// 签名：(ctx) => nextWorldObject
// ctx = { state, actorId, playerInput, presentActors, baseWorld, env }`,
    router: `// 内核源码映射：src/kernel/modular-runner.ts -> Router Block
// 输入：{ playerInput, world: projectSystemWorld(state, scope) }
// 输出契约：{"selectedActor": "<presentActorId>", "reason": "<选角理由>"}
// 若移除或停用本积木：引擎自动通过 resolveDirectActor 按玩家台词点名直连在场角色（0 LLM 调用）`,
    director: `// 内核源码映射：src/kernel/modular-runner.ts -> Director Block
// 输入：{ playerInput, world, selectedActor }
// 输出契约：{"beats": [{"actorId": "...", "beat": "本拍戏剧动作", "tone": "语气", "notes": "调度提示"}]}
// 若移除或停用本积木：引擎直接生成单拍回应，减少 1 次模型往返延迟`,
    actor_reply: `// 内核源码映射：src/kernel/modular-runner.ts -> Actor Reply Loop
// 按导演编排的每一拍（或极简模式单拍），严格以该角色独立隔离后的 memoryContext 发起第一人称演绎：
// 1. 组装 System Prompt = 角色规则 + 记忆槽读写契约 + 角色专属设定 (+ promptCode 动态覆写)
// 2. 解析输出 JSON (+ parseCode 自定义解析器) -> parseIntentDraft
// 3. 送入确定性内核校验；若违规且 maxRetries > 0，将精确错误码反馈给模型做单拍修正重试`,
    memory_reflector: `// 内核源码映射：src/kernel/modular-runner.ts -> Post-Turn Memory Reflector
// 在主对话成功提交后触发，以角色视角复盘刚刚发生的对话（justHappened）与当前记忆：
// 允许写入 writeRule.mode === "reflector_only" 的长程摘要槽或提炼新认知，经同一套确定性内核原子提交`,
    rule_gate: `// 内核源码映射：src/core/engine.ts -> validateProposal
// 确定性硬护栏按顺序核验（任一失败立即抛 WorldEngineError，绝不污染原状态）：
// 1. checkEffectPermission:      检查 scene.actions 白名单授权与目标范围
// 2. checkObservation:           检查 add_knowledge / 受限事实受众是否亲历本事件
// 3. checkItemOwnership:         检查实物持有权与交接双方同场性（杜绝口头凭空变物）
// 4. checkCommitmentLifecycle:   检查契约单向终态不可逆与立诺人所有权
// 5. checkAttractorPrerequisite: 检查 hard 剧情节点前置依赖链是否齐备
// 6. validateCustomSlotEffects:  检查自定义记忆槽读写权限与数值上下界`,
    custom_rule: `// 确定性 V8 隔离沙盒校验器（禁用 Date / Math.random / fetch / process）
// 签名：(ctx) => Array<{ code: string, message: string }>
// ctx = { state, proposal, env }，返回非空违规数组即触发 EXTENSION_VIOLATION 整笔回滚`,
    custom_reducer: `// 确定性 V8 隔离沙盒状态派生器（在原子提交阶段对每个合法 effect 触发）
// 签名：(ctx) => Partial<{ facts, factVisibility, actors, attractors, items, customState }>
// ctx = { state, effect, proposal, applied, env }`,
    atomic_commit: `// 内核源码映射：src/core/engine.ts -> commitProposal + canonical-json sha256
// 1. 基于旧不可变 WorldState 纯函数构造新状态快照 revision = state.revision + 1
// 2. 执行所有记忆槽滑窗裁剪 trimCustomSlotWindows 与 reduceCode / custom_reducer 派生补丁
// 3. 写入修订历史栈 snapshots.set(revision, nextState)，支持任意时刻 O(1) 时光回退与确定性重放校验`,
  },

  hookTemplates: {
    slotProjectEvents: `(ctx) => {
  // ctx.defaultValue 是当前角色可见的亲历事件数组；ctx.playerInput 是玩家本轮输入
  // 示例：关联检索——优先保留与玩家当前提问词相关的历史事件 + 最近 3 条对话
  const recent = ctx.defaultValue.slice(-3);
  const keywords = (ctx.playerInput || "").trim().slice(0, 8);
  const matched = keywords
    ? ctx.defaultValue.filter((ev) => ev.summary.includes(keywords))
    : [];
  const merged = [...new Map([...matched, ...recent].map((e) => [e.eventId, e])).values()];
  return merged;
}`,
    slotProjectGeneric: `(ctx) => {
  // ctx = { state, actorId, playerInput, presentActors, slot, defaultValue, env }
  // 可在此对注入给模型的该记忆槽数据做检索过滤、权重排序或格式化包装
  return ctx.defaultValue;
}`,
    slotValidate: `(ctx) => {
  // ctx = { state, proposal, phase, slot, effects, env }
  const violations = [];
  // 示例：单回合内数值记忆槽跳变幅度不得超过 30
  for (const ef of ctx.effects) {
    if (ef.kind === "custom_state" && typeof ef.value === "number") {
      const prev = ctx.state.customState[ef.domain]?.[ef.key] ?? (ctx.slot.writeRule.initialNumber ?? 0);
      if (typeof prev === "number" && Math.abs(ef.value - prev) > 30) {
        violations.push({
          code: "slot.delta_too_large",
          message: \`记忆槽「\${ctx.slot.name}」单轮变化幅度不能超过 30（当前 \${prev} -> \${ef.value}）\`,
        });
      }
    }
  }
  return violations;
}`,
    slotReduce: `(ctx) => {
  // ctx = { state, proposal, actorId, slot, prevValue, nextValue, env }
  // 示例：标签去重，或对数值槽施加随回合的自然冷却衰减
  if (Array.isArray(ctx.nextValue)) {
    return [...new Set(ctx.nextValue)];
  }
  return ctx.nextValue;
}`,
    contextTransform: `(ctx) => {
  // ctx = { state, actorId, playerInput, presentActors, baseWorld, env }
  const world = { ...ctx.baseWorld };
  // 示例：向角色上下文注入自定义派生环境张力指标
  world.runtimeMeta = {
    turnRevision: ctx.state.revision,
    presentCount: ctx.presentActors.length,
  };
  return world;
}`,
    promptCode: `(ctx) => {
  // ctx = { state, actorId, playerInput, presentActors, basePrompt, world, step, env }
  // 在组装好的默认 System Prompt 基础上动态追加或改写指令
  return ctx.basePrompt + "\\n\\n【代码级动态约束】台词需贴合当场局势，绝不重复上一轮已说过的话。";
}`,
    parseCode: `(ctx) => {
  // ctx = { raw, normalizedRaw, state, actorId, playerInput, presentActors, step, env }
  // 默认解析归一化后的 JSON；你也可以在此把自定义 XML / 简写标签编译为标准提案 JSON 对象
  const obj = JSON.parse(ctx.normalizedRaw);
  return obj;
}`,
    ruleCode: `(ctx) => {
  // ctx = { state, proposal, env }
  const violations = [];
  // 示例：自定义世界铁律——未查验银匣前，任何人不得公开指控他人盗银
  // if (ctx.proposal.event.public && ctx.proposal.event.summary.includes("盗银")) {
  //   violations.push({ code: "premature_accusation", message: "尚未查验银匣，不得公开指控盗银" });
  // }
  return violations;
}`,
    reducerCode: `(ctx) => {
  // ctx = { state, effect, proposal, applied, env }
  // 返回增量状态补丁 Partial<{ facts, customState, actors, items, attractors }>
  return {};
}`,
  },
} as const;
