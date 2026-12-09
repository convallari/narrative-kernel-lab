import { chatCompletion } from "../lab/gateway.ts";
import type { CallRecord, ModelSettings } from "../lab/types.ts";
import { DEFAULT_CONTEXT, DEFAULT_VALIDATE, type ContextNodeConfig, type ValidateNodeConfig } from "../core/kernel-config.ts";
import type { ActorId, JsonValue, WorldEffect, WorldProposal, WorldState } from "../core/types.ts";
import type { ExtraApply, ExtraValidate } from "../core/engine.ts";
import {
  buildCustomSlotPromptGuide,
  customSlotDomain,
  DEFAULT_GUARDS,
  defaultSlotPromptGuide,
  isBuiltinSlot,
  projectCustomSlotsForActor,
  readCustomSlotValue,
  trimCustomSlotWindows,
  validateCustomSlotEffects,
  validateStudioBlueprint,
  type MemorySlotSpec,
  type PipelineBlockKind,
  type PipelineStepSpec,
  type StudioBlueprint,
} from "../core/modular-studio.ts";
import {
  applyPlaceholders,
  buildTemplateVars,
  classifyObserveReason,
  defaultDirectorPrompt,
  defaultRouterPrompt,
  defaultSystemPrompt,
  projectActorWorld,
  projectSystemWorld,
} from "./intent-prompt.ts";
import { normalizeModelOutput, stripCodeFence } from "./intent-parse.ts";
import { parseIntentDraft } from "./intent-adapter.ts";
import { runKernelTurn, type KernelTurnResult } from "./turn.ts";
import { computeStateDiff, explainTurn, type AdjudicationCheck, type StateDiffEntry } from "./explain.ts";
import type { IntentDraft } from "./intent.ts";
import { invokeHook } from "../extensions/extension-sandbox.ts";
import { createControlledEnvironment } from "../extensions/run-extensions.ts";
import type { AppliedStatePatch, ExtensionViolation } from "../extensions/extension-points.ts";
import { WorldEngineError } from "../core/errors.ts";

export interface BlockTraceItem {
  readonly stepId: string;
  readonly kind: PipelineBlockKind;
  readonly name: string;
  readonly status: "done" | "skipped" | "rejected";
  readonly durationMs: number;
  readonly summary: string;
  readonly hasCodeHook?: boolean | undefined;
  readonly detail?: Record<string, unknown> | undefined;
}

export interface ModularBeatTrace {
  readonly beatIndex: number;
  readonly phase: "actor_reply" | "memory_reflector";
  readonly actorId: ActorId;
  readonly summary: string;
  readonly systemPrompt?: string | undefined;
  readonly projectedWorld: Record<string, unknown>;
  readonly draft: IntentDraft;
  readonly status: "accepted" | "rejected";
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly errorCode?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly checks: readonly AdjudicationCheck[];
  readonly diff: readonly StateDiffEntry[];
}

export interface ModularRunResult {
  readonly turn: KernelTurnResult;
  readonly turns: readonly KernelTurnResult[];
  readonly blockTrace: readonly BlockTraceItem[];
  readonly beats: readonly ModularBeatTrace[];
  readonly calls: readonly CallRecord[];
  readonly totalDiff: readonly StateDiffEntry[];
}

export type ModularChatFn = (
  step: PipelineStepSpec,
  messages: Array<{ role: "system" | "user"; content: string }>,
  signal: AbortSignal,
) => Promise<{ text: string; record: CallRecord }>;

function makeModularChat(settings: ModelSettings): ModularChatFn {
  return async (step, messages, signal) => {
    return chatCompletion(
      settings,
      {
        temperature: step.temperature ?? 0.3,
        maxOutputTokens: step.maxOutputTokens ?? 1536,
        thinking: "disabled",
      },
      messages,
      signal,
      true,
    );
  };
}

/** 将 StudioBlueprint 中的记忆槽（含 builtinOptions）映射为底层 ContextNodeConfig。 */
export function contextConfigFromSlots(slots: readonly MemorySlotSpec[]): ContextNodeConfig {
  const eventsSlot = slots.find((s) => s.kind === "builtin_events");
  const knowSlot = slots.find((s) => s.kind === "builtin_knowledge");
  const commitSlot = slots.find((s) => s.kind === "builtin_commitments");
  const cOpts = commitSlot?.builtinOptions;

  return {
    ...DEFAULT_CONTEXT,
    includeVisibleEvents: eventsSlot ? eventsSlot.enabled : false,
    visibleEventsWindow: eventsSlot ? eventsSlot.windowSize : 8,
    includeKnowledge: knowSlot ? knowSlot.enabled : false,
    knowledgeIncludeSource: knowSlot?.builtinOptions?.includeSource ?? true,
    commitmentsActiveOnly: cOpts?.commitmentsActiveOnly ?? false,
    includeCommitments: commitSlot ? commitSlot.enabled && (cOpts?.includeCommitments ?? true) : false,
    includeGoals: commitSlot ? commitSlot.enabled && (cOpts?.includeGoals ?? true) : false,
    includeMotivation: commitSlot ? commitSlot.enabled && (cOpts?.includeMotivation ?? true) : false,
    includeEmotion: commitSlot ? commitSlot.enabled && (cOpts?.includeEmotion ?? true) : false,
    includeAttitudes: commitSlot ? commitSlot.enabled && (cOpts?.includeAttitudes ?? true) : false,
    includeCustomState: false,
  };
}

/**
 * 为指定角色生成融合内置记忆槽、自定义记忆槽、槽级 projectCode 检索函数
 * 以及管线 context_read / context_transform 代码钩子的完整投影上下文。
 */
export function assembleActorMemoryContext(
  state: WorldState,
  blueprint: StudioBlueprint,
  actorId: ActorId,
  playerInput = "",
): Record<string, unknown> {
  const ctxCfg = contextConfigFromSlots(blueprint.memorySlots);
  const base = projectActorWorld(state, actorId, ctxCfg);
  const presentActors = state.activeScene?.presentActorIds ?? [];

  const knowSlot = blueprint.memorySlots.find((s) => s.kind === "builtin_knowledge" && s.enabled);
  if (knowSlot && knowSlot.windowSize > 0 && Array.isArray(base.actors)) {
    base.actors = (base.actors as Array<Record<string, unknown>>).map((a) => {
      if (a.actorId === actorId && Array.isArray(a.knowledge) && a.knowledge.length > knowSlot.windowSize) {
        return { ...a, knowledge: a.knowledge.slice(a.knowledge.length - knowSlot.windowSize) };
      }
      return a;
    });
  }

  const customSlots = projectCustomSlotsForActor(state, blueprint.memorySlots, actorId, false);

  // 执行每个启用记忆槽上的自定义检索/投影 JS 函数 projectCode
  for (const slot of blueprint.memorySlots) {
    if (!slot.enabled || !slot.projectCode?.trim()) continue;
    const env = createControlledEnvironment(state.revision, state.revision + 11);

    if (slot.kind === "builtin_events") {
      const defVal = base.visibleEvents ?? [];
      const nextVal = invokeHook(slot.projectCode, {
        state,
        actorId,
        playerInput,
        presentActors,
        slot,
        defaultValue: defVal,
        env,
      });
      if (nextVal === null || nextVal === undefined) delete base.visibleEvents;
      else base.visibleEvents = nextVal;
    } else if (slot.kind === "builtin_knowledge" && Array.isArray(base.actors)) {
      base.actors = (base.actors as Array<Record<string, unknown>>).map((a) => {
        if (a.actorId !== actorId) return a;
        const nextKn = invokeHook(slot.projectCode!, {
          state,
          actorId,
          playerInput,
          presentActors,
          slot,
          defaultValue: a.knowledge ?? [],
          env,
        });
        return nextKn === null || nextKn === undefined ? a : { ...a, knowledge: nextKn };
      });
    } else if (slot.kind === "builtin_commitments" && Array.isArray(base.actors)) {
      base.actors = (base.actors as Array<Record<string, unknown>>).map((a) => {
        if (a.actorId !== actorId) return a;
        const nextCm = invokeHook<Record<string, unknown>, Record<string, unknown> | null>(slot.projectCode!, {
          state,
          actorId,
          playerInput,
          presentActors,
          slot,
          defaultValue: { commitments: a.commitments, mind: a.mind },
          env,
        });
        if (!nextCm || typeof nextCm !== "object") return a;
        return {
          ...a,
          ...("commitments" in nextCm ? { commitments: nextCm.commitments } : {}),
          ...("mind" in nextCm ? { mind: nextCm.mind } : {}),
        };
      });
    } else if (!isBuiltinSlot(slot.kind)) {
      const defVal = customSlots[slot.id];
      const nextVal = invokeHook(slot.projectCode, {
        state,
        actorId,
        playerInput,
        presentActors,
        slot,
        defaultValue: defVal,
        env,
      });
      if (nextVal === null || nextVal === undefined) delete customSlots[slot.id];
      else customSlots[slot.id] = nextVal;
    }
  }

  if (Object.keys(customSlots).length > 0) {
    base.memorySlots = customSlots;
  }

  // 执行管线上启用的 context_read.code 与 context_transform.code
  let currentWorld: Record<string, unknown> = base;
  for (const step of blueprint.pipeline) {
    if (!step.enabled || !step.code?.trim()) continue;
    if (step.kind !== "context_read" && step.kind !== "context_transform") continue;
    const env = createControlledEnvironment(state.revision, state.revision + 17);
    const out = invokeHook<Record<string, unknown>, Record<string, unknown>>(step.code, {
      state,
      actorId,
      playerInput,
      presentActors,
      baseWorld: currentWorld,
      env,
    });
    if (!out || typeof out !== "object" || Array.isArray(out)) {
      throw new WorldEngineError("EXTENSION_FAILED", `上下文积木「${step.name}」必须返回 JSON 对象`);
    }
    currentWorld = out;
  }

  return currentWorld;
}

export interface ActorSlotSnapshot {
  readonly slotId: string;
  readonly name: string;
  readonly kind: MemorySlotSpec["kind"];
  readonly enabled: boolean;
  readonly visibility: MemorySlotSpec["visibility"];
  readonly windowSize: number;
  readonly countOrValueSummary: string;
  readonly itemsOrValue: unknown;
  readonly defaultPromptGuide: string;
  readonly activePromptGuide: string;
  readonly activeCodeHooks: readonly string[];
}

export function inspectActorMemorySlots(
  state: WorldState,
  blueprint: StudioBlueprint,
  actorId: ActorId,
  playerInput = "",
): {
  readonly actorId: ActorId;
  readonly revision: number;
  readonly slots: readonly ActorSlotSnapshot[];
  readonly maskedEventsCount: number;
  readonly assembledPayload: Record<string, unknown>;
} {
  const actor = state.actors.find((a) => a.actorId === actorId);
  if (!actor) throw new WorldEngineError("UNKNOWN_ACTOR", `未知角色 ${actorId}`);

  const memIds = new Set(actor.memoryEventIds);
  const sortedEvents = [...state.eventLog].sort((a, b) => a.revision - b.revision);
  const visibleEvents = sortedEvents.filter((ev) => classifyObserveReason(ev, actorId, memIds) !== null);
  const maskedEventsCount = sortedEvents.length - visibleEvents.length;

  const snapshots: ActorSlotSnapshot[] = blueprint.memorySlots.map((slot) => {
    const defGuide = defaultSlotPromptGuide(slot, "actor_turn");
    const actGuide = slot.promptGuide?.trim() || defGuide;
    const hooks: string[] = [];
    if (slot.projectCode?.trim()) hooks.push("projectCode");
    if (slot.validateCode?.trim()) hooks.push("validateCode");
    if (slot.reduceCode?.trim()) hooks.push("reduceCode");

    if (slot.kind === "builtin_events") {
      const sliced = slot.windowSize > 0 && visibleEvents.length > slot.windowSize
        ? visibleEvents.slice(visibleEvents.length - slot.windowSize)
        : visibleEvents;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        enabled: slot.enabled,
        visibility: slot.visibility,
        windowSize: slot.windowSize,
        countOrValueSummary: `${sliced.length} 条对话/行动${visibleEvents.length > sliced.length ? `（已遗忘早期 ${visibleEvents.length - sliced.length} 条）` : ""}`,
        itemsOrValue: sliced.map((e) => ({ revision: e.revision, actor: e.primaryActorId, summary: e.summary })),
        defaultPromptGuide: defGuide,
        activePromptGuide: actGuide,
        activeCodeHooks: hooks,
      };
    }
    if (slot.kind === "builtin_knowledge") {
      const list = slot.windowSize > 0 && actor.knowledge.length > slot.windowSize
        ? actor.knowledge.slice(actor.knowledge.length - slot.windowSize)
        : actor.knowledge;
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        enabled: slot.enabled,
        visibility: slot.visibility,
        windowSize: slot.windowSize,
        countOrValueSummary: `${list.length} 条认知结论`,
        itemsOrValue: list.map((k) => k.statement),
        defaultPromptGuide: defGuide,
        activePromptGuide: actGuide,
        activeCodeHooks: hooks,
      };
    }
    if (slot.kind === "builtin_commitments") {
      return {
        slotId: slot.id,
        name: slot.name,
        kind: slot.kind,
        enabled: slot.enabled,
        visibility: slot.visibility,
        windowSize: slot.windowSize,
        countOrValueSummary: `情绪「${actor.mind.emotion || "平静"}」· 承诺 ${actor.commitments.length} 项 · 目标 ${actor.mind.goals.length} 项`,
        itemsOrValue: {
          emotion: actor.mind.emotion,
          motivation: actor.mind.motivation,
          goals: actor.mind.goals,
          attitudes: actor.mind.attitudes,
          commitments: actor.commitments,
        },
        defaultPromptGuide: defGuide,
        activePromptGuide: actGuide,
        activeCodeHooks: hooks,
      };
    }

    const val = readCustomSlotValue(state, slot, actorId);
    let summary = "";
    if (slot.kind === "scalar") {
      const range = slot.writeRule.max !== undefined ? ` / ${slot.writeRule.max}` : "";
      summary = `当前值：${String(val)}${range}`;
    } else if (slot.kind === "tags") {
      summary = `${Array.isArray(val) ? val.length : 0} 条标签${slot.windowSize > 0 ? `（上限 ${slot.windowSize}）` : ""}`;
    } else if (slot.kind === "summary") {
      summary = typeof val === "string" && val.trim() ? `摘要 ${val.length} 字` : "尚无摘要";
    } else if (slot.kind === "json") {
      summary = `自定义 JSON (${Array.isArray(val) ? `数组 ${val.length} 项` : typeof val})`;
    } else {
      summary = `键值 ${val && typeof val === "object" ? Object.keys(val).length : 0} 项`;
    }

    return {
      slotId: slot.id,
      name: slot.name,
      kind: slot.kind,
      enabled: slot.enabled,
      visibility: slot.visibility,
      windowSize: slot.windowSize,
      countOrValueSummary: summary,
      itemsOrValue: val,
      defaultPromptGuide: defGuide,
      activePromptGuide: actGuide,
      activeCodeHooks: hooks,
    };
  });

  return {
    actorId,
    revision: state.revision,
    slots: snapshots,
    maskedEventsCount,
    assembledPayload: assembleActorMemoryContext(state, blueprint, actorId, playerInput),
  };
}

/** 无 Router 选角积木时的零延迟直接选角：若玩家点名了某在场角色则选他，否则选首位在场角色。 */
export function resolveDirectActor(
  playerInput: string,
  present: readonly ActorId[],
  actorNames?: Readonly<Record<string, string>>,
  preferredActorId?: ActorId,
): ActorId {
  if (present.length === 0) throw new Error("当前场景没有可回应的在场角色");
  if (preferredActorId && present.includes(preferredActorId)) return preferredActorId;
  for (const id of present) {
    const cnName = actorNames?.[id];
    if ((cnName && playerInput.includes(cnName)) || playerInput.toLowerCase().includes(id.toLowerCase())) {
      return id;
    }
  }
  return present[0]!;
}

/** 公开的回合后记忆反思器内置 System Prompt，零隐藏魔法。 */
export function defaultReflectorPrompt(
  actorId: ActorId,
  slots: readonly MemorySlotSpec[],
  targetSlotId?: string,
): string {
  const targetHint = targetSlotId
    ? `优先整理更新记忆槽 "${targetSlotId}"（domain="mem.${targetSlotId}"）。`
    : "按需提炼关键认知或更新自定义记忆槽。";
  return `你是角色「${actorId}」的「回合后记忆反思与提炼器」。
刚刚一轮互动已经结束，请审视最新发生的对话与角色当前记忆，决定是否需要提炼长期认知或更新滚动摘要。
${targetHint}
${buildCustomSlotPromptGuide(slots, "reflector")}
若需要写入提炼结果，输出一个合法 JSON 对象：
{"primaryActor":"${actorId}","kind":"action","summary":"（内心整理记忆）","isPublic":false,"audience":[],"witnesses":[],"effects":[...]}
若本轮只是寒暄、无需额外记忆整理，effects 输出空数组 []。只输出 JSON，不要 Markdown。`;
}

function effectsForSlot(slot: MemorySlotSpec, effects: readonly WorldEffect[]): WorldEffect[] {
  if (slot.kind === "builtin_knowledge") {
    return effects.filter((e) => e.kind === "add_knowledge");
  }
  if (slot.kind === "builtin_commitments") {
    return effects.filter((e) =>
      [
        "create_commitment",
        "transition_commitment",
        "update_goal",
        "set_motivation",
        "set_emotion",
        "update_attitude",
      ].includes(e.kind),
    );
  }
  if (slot.kind === "builtin_events") {
    return [...effects];
  }
  const dom = customSlotDomain(slot.id);
  return effects.filter((e) => e.kind === "custom_state" && e.domain === dom);
}

/**
 * 构建与当前 StudioBlueprint 完全对齐的确定性校验器与提交派生器
 * （供真实 AI 回合与无模型 JSON 草案直测器共享同一套确定性代码管线）。
 */
export function buildBlueprintExecutionGates(blueprint: StudioBlueprint): {
  readonly validateRules: ValidateNodeConfig;
  readonly makeValidator: (phase: "actor_turn" | "reflector") => ExtraValidate;
  readonly makeApplier: () => ExtraApply;
} {
  const ruleGateStep = blueprint.pipeline.find((s) => s.kind === "rule_gate");
  const guards = ruleGateStep && ruleGateStep.enabled
    ? (ruleGateStep.guards ?? DEFAULT_GUARDS)
    : {
        checkObservation: false,
        checkItemOwnership: false,
        checkCommitmentLifecycle: false,
        checkAttractorPrerequisite: false,
        checkEffectPermission: false,
      };
  const validateRules: ValidateNodeConfig = {
    ...DEFAULT_VALIDATE,
    checkObservation: guards.checkObservation,
    checkItemOwnership: guards.checkItemOwnership,
    checkCommitmentLifecycle: guards.checkCommitmentLifecycle,
    checkAttractorPrerequisite: guards.checkAttractorPrerequisite,
    checkEffectPermission: guards.checkEffectPermission,
  };

  const ruleCodeBlocks = blueprint.pipeline.filter(
    (s) => (s.kind === "custom_rule" || s.kind === "rule_gate") && s.enabled && s.code?.trim(),
  );
  const reducerCodeBlocks = blueprint.pipeline.filter(
    (s) => (s.kind === "custom_reducer" || s.kind === "atomic_commit") && s.enabled && s.code?.trim(),
  );

  const makeValidator = (phase: "actor_turn" | "reflector"): ExtraValidate => (s, proposal) => {
    validateCustomSlotEffects(blueprint.memorySlots, proposal, phase);

    // 1. 记忆槽级自定义校验函数 slot.validateCode
    for (const slot of blueprint.memorySlots) {
      if (!slot.enabled || !slot.validateCode?.trim()) continue;
      const slotEffects = effectsForSlot(slot, proposal.effects);
      const env = createControlledEnvironment(s.revision, s.revision + 5);
      const violations = invokeHook<Record<string, unknown>, ExtensionViolation[]>(slot.validateCode, {
        state: s,
        proposal,
        phase,
        slot,
        effects: slotEffects,
        env,
      });
      if (!Array.isArray(violations)) {
        throw new WorldEngineError("EXTENSION_FAILED", `记忆槽「${slot.name}」的 validateCode 必须返回违规数组`);
      }
      if (violations[0]) {
        throw new WorldEngineError(
          "EXTENSION_VIOLATION",
          `记忆槽[${slot.name}]: [${violations[0].code}] ${violations[0].message}`,
        );
      }
    }

    // 2. 管线积木级自定义校验函数 (rule_gate.code / custom_rule.code)
    for (const ruleBlock of ruleCodeBlocks) {
      const env = createControlledEnvironment(s.revision, s.revision + 1);
      const violations = invokeHook<
        { state: WorldState; proposal: WorldProposal; env: typeof env },
        ExtensionViolation[]
      >(ruleBlock.code!, { state: s, proposal, env });
      if (!Array.isArray(violations)) {
        throw new WorldEngineError("EXTENSION_FAILED", `规则积木「${ruleBlock.name}」必须返回违规数组`);
      }
      if (violations[0]) {
        throw new WorldEngineError(
          "EXTENSION_VIOLATION",
          `${ruleBlock.name}: [${violations[0].code}] ${violations[0].message}`,
        );
      }
    }
  };

  const makeApplier = (): ExtraApply => (s, proposal, baseApplied) => {
    let nextCustom = trimCustomSlotWindows(blueprint.memorySlots, baseApplied.customState);

    // 1. 记忆槽级自定义演化与遗忘函数 slot.reduceCode
    for (const slot of blueprint.memorySlots) {
      if (!slot.enabled || isBuiltinSlot(slot.kind) || !slot.reduceCode?.trim()) continue;
      const dom = customSlotDomain(slot.id);
      const nextDomMap = nextCustom[dom];
      if (!nextDomMap) continue;
      const env = createControlledEnvironment(s.revision, s.revision + 23);
      const updatedDom: Record<string, JsonValue> = { ...nextDomMap };
      let changed = false;
      for (const [actorKey, nextVal] of Object.entries(nextDomMap)) {
        const prevVal = readCustomSlotValue(s, slot, actorKey);
        const reduced = invokeHook<Record<string, unknown>, JsonValue>(slot.reduceCode, {
          state: s,
          proposal,
          actorId: actorKey,
          slot,
          prevValue: prevVal,
          nextValue: nextVal,
          env,
        });
        updatedDom[actorKey] = reduced;
        changed = true;
      }
      if (changed) {
        nextCustom = { ...nextCustom, [dom]: updatedDom };
      }
    }

    let current: AppliedStatePatch = {
      ...baseApplied,
      customState: nextCustom,
    };

    // 2. 管线积木级状态派生函数 (custom_reducer.code / atomic_commit.code)
    for (const redBlock of reducerCodeBlocks) {
      const env = createControlledEnvironment(s.revision, s.revision + 29);
      const effectsToRun = proposal.effects.length > 0 ? proposal.effects : [null];
      for (const ef of effectsToRun) {
        const patch = invokeHook<Record<string, unknown>, Partial<AppliedStatePatch>>(redBlock.code!, {
          state: s,
          effect: ef,
          proposal,
          applied: current,
          env,
        });
        if (patch && typeof patch === "object" && !Array.isArray(patch)) {
          current = {
            facts: patch.facts ? { ...current.facts, ...patch.facts } : current.facts,
            factVisibility: patch.factVisibility ? { ...current.factVisibility, ...patch.factVisibility } : current.factVisibility,
            actors: patch.actors ?? current.actors,
            attractors: patch.attractors ?? current.attractors,
            items: patch.items ?? current.items,
            customState: patch.customState ? { ...current.customState, ...patch.customState } : current.customState,
          };
        }
      }
    }
    return current;
  };

  return { validateRules, makeValidator, makeApplier };
}

function resolveStepSystemPrompt(
  step: PipelineStepSpec,
  basePrompt: string,
  ctx: {
    state: WorldState;
    actorId: ActorId | null;
    playerInput: string;
    presentActors: readonly ActorId[];
    world: Record<string, unknown>;
  },
): string {
  if (!step.promptCode?.trim()) return basePrompt;
  const env = createControlledEnvironment(ctx.state.revision, ctx.state.revision + 31);
  const out = invokeHook<Record<string, unknown>, string>(step.promptCode, {
    ...ctx,
    basePrompt,
    step,
    env,
  });
  if (typeof out !== "string" || !out.trim()) {
    throw new WorldEngineError("EXTENSION_FAILED", `积木「${step.name}」的 promptCode 必须返回非空字符串`);
  }
  return out;
}

function parseStepModelOutput(
  step: PipelineStepSpec,
  rawText: string,
  parseCfg: { stripCodeFence: boolean; lenientRepair: boolean; maxRetries: number },
  ctx: {
    state: WorldState;
    actorId: ActorId | null;
    playerInput: string;
    presentActors: readonly ActorId[];
  },
): Record<string, unknown> {
  if (step.parseCode?.trim()) {
    const env = createControlledEnvironment(ctx.state.revision, ctx.state.revision + 37);
    const softNormalized = stripCodeFence(rawText).trim();
    const out = invokeHook<Record<string, unknown>, Record<string, unknown>>(step.parseCode, {
      raw: rawText,
      normalizedRaw: softNormalized,
      ...ctx,
      step,
      env,
    });
    if (!out || typeof out !== "object" || Array.isArray(out)) {
      throw new WorldEngineError("EXTENSION_FAILED", `积木「${step.name}」的 parseCode 必须返回 JSON 对象`);
    }
    return out;
  }
  return normalizeModelOutput(rawText, parseCfg) as Record<string, unknown>;
}

/**
 * 白盒实时请求包解剖器：无需发起真实模型请求，即时计算此刻发送给 AI 的完整 System Prompt、User JSON、
 * Token 估算与所有处于激活状态的自定义 JS 代码钩子列表。
 */
export function inspectLiveTurnPacket(
  state: WorldState,
  blueprint: StudioBlueprint,
  options?: {
    actorId?: ActorId;
    playerInput?: string;
    actorNames?: Readonly<Record<string, string>>;
  },
) {
  const present = state.activeScene?.presentActorIds ?? [];
  const sampleInput = options?.playerInput ?? "（示例输入）说说你昨晚看到了什么？";
  const targetActor =
    (options?.actorId && state.actors.some((a) => a.actorId === options.actorId) ? options.actorId : undefined) ??
    (present[0] ?? state.actors[0]?.actorId ?? "");

  const actorWorld = targetActor
    ? assembleActorMemoryContext(state, blueprint, targetActor, sampleInput)
    : {};

  const actorStep =
    blueprint.pipeline.find((s) => s.kind === "actor_reply" && s.enabled) ??
    blueprint.pipeline.find((s) => s.kind === "actor_reply");

  const vars = {
    ...buildTemplateVars(state, present),
    playerInput: sampleInput,
  };

  let baseActorSys = actorStep?.prompt?.trim()
    ? applyPlaceholders(actorStep.prompt.trim(), vars)
    : defaultSystemPrompt(present);
  baseActorSys += buildCustomSlotPromptGuide(blueprint.memorySlots, "actor_turn");
  const actorObj = state.actors.find((a) => a.actorId === targetActor);
  if (actorObj?.identity?.customPrompt?.trim()) {
    baseActorSys += `\n\n【角色专属附加设定】\n${actorObj.identity.customPrompt.trim()}`;
  }

  const finalActorSys = actorStep
    ? resolveStepSystemPrompt(actorStep, baseActorSys, {
        state,
        actorId: targetActor,
        playerInput: sampleInput,
        presentActors: present,
        world: actorWorld,
      })
    : baseActorSys;

  const userPayload = {
    playerInput: sampleInput,
    world: actorWorld,
    selectedActor: targetActor,
    direction: { actorId: targetActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" },
    priorBeats: [],
  };
  const userJsonText = JSON.stringify(userPayload, null, 2);

  const activeSlotHooks = blueprint.memorySlots
    .filter((s) => s.enabled)
    .flatMap((s) => {
      const list: string[] = [];
      if (s.promptGuide?.trim()) list.push(`槽[${s.name}].promptGuide`);
      if (s.projectCode?.trim()) list.push(`槽[${s.name}].projectCode`);
      if (s.validateCode?.trim()) list.push(`槽[${s.name}].validateCode`);
      if (s.reduceCode?.trim()) list.push(`槽[${s.name}].reduceCode`);
      return list;
    });

  const activeBlockHooks = blueprint.pipeline
    .filter((s) => s.enabled)
    .flatMap((s) => {
      const list: string[] = [];
      if (s.prompt?.trim()) list.push(`块[${s.name}].prompt`);
      if (s.promptCode?.trim()) list.push(`块[${s.name}].promptCode`);
      if (s.parseCode?.trim()) list.push(`块[${s.name}].parseCode`);
      if (s.code?.trim()) list.push(`块[${s.name}].code`);
      return list;
    });

  const directorStep = blueprint.pipeline.find((s) => s.kind === "director");
  const reflectorStep = blueprint.pipeline.find((s) => s.kind === "memory_reflector");

  return {
    revision: state.revision,
    sceneId: state.playerLocationId,
    presentActors: present,
    selectedActor: targetActor,
    defaultPrompts: {
      router: defaultRouterPrompt(present),
      director: defaultDirectorPrompt(directorStep?.maxBeats ?? 3),
      actor_reply: defaultSystemPrompt(present) + buildCustomSlotPromptGuide(blueprint.memorySlots, "actor_turn"),
      memory_reflector: defaultReflectorPrompt(
        targetActor || "actor_id",
        blueprint.memorySlots,
        reflectorStep?.targetSlotId,
      ),
    },
    actorMessages: [
      { role: "system" as const, content: finalActorSys },
      { role: "user" as const, content: userJsonText },
    ],
    userPayload,
    stats: {
      systemChars: finalActorSys.length,
      userChars: userJsonText.length,
      totalChars: finalActorSys.length + userJsonText.length,
      estimatedTokens: Math.ceil((finalActorSys.length + userJsonText.length) / 2.6),
      activeSlotHooks,
      activeBlockHooks,
    },
  };
}

/**
 * 执行可拔插可编程模块化管线。
 */
export async function runModularTurn(
  settings: ModelSettings,
  state: WorldState,
  playerInput: string,
  blueprint: StudioBlueprint,
  options?: {
    signal?: AbortSignal;
    chat?: ModularChatFn;
    actorNames?: Readonly<Record<string, string>>;
    preferredActorId?: ActorId;
  },
): Promise<ModularRunResult> {
  validateStudioBlueprint(blueprint);
  const runChat = options?.chat ?? makeModularChat(settings);
  const abort = options?.signal ?? AbortSignal.timeout(120000);
  const present = state.activeScene?.presentActorIds ?? [];
  if (present.length === 0) throw new Error("当前场景没有在场角色，请先前往有角色的场景");

  const parseCfg = { stripCodeFence: true, lenientRepair: true, maxRetries: 1 };
  const ctxCfg = contextConfigFromSlots(blueprint.memorySlots);
  const tplVars = { ...buildTemplateVars(state, present), playerInput };

  const calls: CallRecord[] = [];
  const blockTrace: BlockTraceItem[] = [];
  const beatsTrace: ModularBeatTrace[] = [];
  const turns: KernelTurnResult[] = [];

  // 1. Context Read & Context Transform Blocks Trace
  const ctxStep = blueprint.pipeline.find((s) => s.kind === "context_read");
  if (ctxStep) {
    const activeSlots = blueprint.memorySlots.filter((s) => s.enabled);
    const slotHookCount = activeSlots.filter((s) => s.projectCode?.trim()).length;
    blockTrace.push({
      stepId: ctxStep.id,
      kind: "context_read",
      name: ctxStep.name,
      status: ctxStep.enabled ? "done" : "skipped",
      durationMs: 0,
      hasCodeHook: Boolean(ctxStep.code?.trim() || slotHookCount > 0),
      summary: `装配 ${activeSlots.length}/${blueprint.memorySlots.length} 个记忆槽${slotHookCount > 0 ? `（含 ${slotHookCount} 个自定义检索 JS）` : ""}${ctxStep.code?.trim() ? " + 上下文整形 JS" : ""}`,
      detail: { activeSlots: activeSlots.map((s) => s.name) },
    });
  }
  for (const tfStep of blueprint.pipeline.filter((s) => s.kind === "context_transform")) {
    blockTrace.push({
      stepId: tfStep.id,
      kind: "context_transform",
      name: tfStep.name,
      status: tfStep.enabled ? "done" : "skipped",
      durationMs: 0,
      hasCodeHook: Boolean(tfStep.code?.trim()),
      summary: tfStep.enabled ? "已执行自定义上下文变换 JS" : "已跳过上下文变换",
    });
  }

  // 2. Optional Router Block
  const routerStep = blueprint.pipeline.find((s) => s.kind === "router");
  let selectedActor: ActorId;
  if (routerStep && routerStep.enabled) {
    const t0 = performance.now();
    const scope = routerStep.scope ?? "public";
    const world = projectSystemWorld(state, ctxCfg, scope);
    const baseSys = routerStep.prompt?.trim()
      ? applyPlaceholders(routerStep.prompt.trim(), tplVars)
      : defaultRouterPrompt(present);
    const sys = resolveStepSystemPrompt(routerStep, baseSys, {
      state,
      actorId: null,
      playerInput,
      presentActors: present,
      world,
    });
    const res = await runChat(
      routerStep,
      [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify({ playerInput, world }) },
      ],
      abort,
    );
    calls.push(res.record);
    const parsed = parseStepModelOutput(routerStep, res.text, parseCfg, {
      state,
      actorId: null,
      playerInput,
      presentActors: present,
    });
    const picked = String(parsed.selectedActor ?? "");
    selectedActor = present.includes(picked)
      ? picked
      : resolveDirectActor(playerInput, present, options?.actorNames, options?.preferredActorId);
    blockTrace.push({
      stepId: routerStep.id,
      kind: "router",
      name: routerStep.name,
      status: "done",
      durationMs: Math.round(performance.now() - t0),
      hasCodeHook: Boolean(routerStep.promptCode?.trim() || routerStep.parseCode?.trim()),
      summary: `选中回应角色：${options?.actorNames?.[selectedActor] ?? selectedActor}`,
      detail: { selectedActor, reason: parsed.reason },
    });
  } else {
    selectedActor = resolveDirectActor(playerInput, present, options?.actorNames, options?.preferredActorId);
    if (routerStep && !routerStep.enabled) {
      blockTrace.push({
        stepId: routerStep.id,
        kind: "router",
        name: routerStep.name,
        status: "skipped",
        durationMs: 0,
        summary: `已跳过选角 AI，直连角色：${options?.actorNames?.[selectedActor] ?? selectedActor}`,
      });
    }
  }

  // 3. Optional Director Block
  const directorStep = blueprint.pipeline.find((s) => s.kind === "director");
  let plannedBeats: Array<{ actorId: ActorId; beat: string; tone: string; notes: string }>;
  if (directorStep && directorStep.enabled) {
    const t0 = performance.now();
    const scope = directorStep.scope ?? "omniscient";
    const maxBeats = Math.min(4, Math.max(1, directorStep.maxBeats ?? 3));
    const world = {
      ...projectSystemWorld(state, ctxCfg, scope),
      memorySlots: projectCustomSlotsForActor(state, blueprint.memorySlots, null, scope === "omniscient"),
    };
    const baseSys = directorStep.prompt?.trim()
      ? applyPlaceholders(directorStep.prompt.trim(), tplVars)
      : defaultDirectorPrompt(maxBeats);
    const sys = resolveStepSystemPrompt(directorStep, baseSys, {
      state,
      actorId: selectedActor,
      playerInput,
      presentActors: present,
      world,
    });
    const res = await runChat(
      directorStep,
      [
        { role: "system", content: sys },
        { role: "user", content: JSON.stringify({ playerInput, world, selectedActor }) },
      ],
      abort,
    );
    calls.push(res.record);
    const parsed = parseStepModelOutput(directorStep, res.text, parseCfg, {
      state,
      actorId: selectedActor,
      playerInput,
      presentActors: present,
    });
    const rawList = Array.isArray(parsed.beats) ? parsed.beats : [parsed];
    plannedBeats = rawList
      .slice(0, maxBeats)
      .map((item) => {
        const b = (item && typeof item === "object" ? item : {}) as Record<string, unknown>;
        const aid = String(b.actorId ?? selectedActor);
        return {
          actorId: present.includes(aid) ? aid : selectedActor,
          beat: String(b.beat ?? "回应玩家并推进自身目标"),
          tone: String(b.tone ?? ""),
          notes: String(b.notes ?? ""),
        };
      });
    if (plannedBeats.length === 0) {
      plannedBeats = [{ actorId: selectedActor, beat: "回应玩家", tone: "", notes: "" }];
    }
    blockTrace.push({
      stepId: directorStep.id,
      kind: "director",
      name: directorStep.name,
      status: "done",
      durationMs: Math.round(performance.now() - t0),
      hasCodeHook: Boolean(directorStep.promptCode?.trim() || directorStep.parseCode?.trim()),
      summary: `编排 ${plannedBeats.length} 拍：${plannedBeats.map((b) => options?.actorNames?.[b.actorId] ?? b.actorId).join(" → ")}`,
      detail: { beats: plannedBeats },
    });
  } else {
    plannedBeats = [{ actorId: selectedActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" }];
    if (directorStep && !directorStep.enabled) {
      blockTrace.push({
        stepId: directorStep.id,
        kind: "director",
        name: directorStep.name,
        status: "skipped",
        durationMs: 0,
        summary: "已跳过导演多拍，采用单拍极速直回",
      });
    }
  }

  const { validateRules, makeValidator, makeApplier } = buildBlueprintExecutionGates(blueprint);

  // 4. Actor Reply Block(s)
  const actorSteps = blueprint.pipeline.filter((s) => s.kind === "actor_reply" && s.enabled);
  const primaryActorStep = actorSteps[0]!;
  const maxRetries = Math.min(3, Math.max(0, primaryActorStep.maxRetries ?? 1));

  let currentState = state;
  const priorBeats: Array<{ actorId: ActorId; summary: string }> = [];
  const tActorStart = performance.now();

  for (let i = 0; i < plannedBeats.length; i++) {
    const beat = plannedBeats[i]!;
    const actorWorld = assembleActorMemoryContext(currentState, blueprint, beat.actorId, playerInput);
    const beatVars = { ...buildTemplateVars(currentState, present), playerInput };
    let baseSys = primaryActorStep.prompt?.trim()
      ? applyPlaceholders(primaryActorStep.prompt.trim(), beatVars)
      : defaultSystemPrompt(present);
    baseSys += buildCustomSlotPromptGuide(blueprint.memorySlots, "actor_turn");

    const actorObj = currentState.actors.find((a) => a.actorId === beat.actorId);
    if (actorObj?.identity?.customPrompt?.trim()) {
      baseSys += `\n\n【角色专属附加设定】\n${actorObj.identity.customPrompt.trim()}`;
    }

    const sys = resolveStepSystemPrompt(primaryActorStep, baseSys, {
      state: currentState,
      actorId: beat.actorId,
      playerInput,
      presentActors: present,
      world: actorWorld,
    });

    const messages: Array<{ role: "system" | "user"; content: string }> = [
      { role: "system", content: sys },
      {
        role: "user",
        content: JSON.stringify({
          playerInput,
          world: actorWorld,
          selectedActor: beat.actorId,
          direction: beat,
          priorBeats,
        }),
      },
    ];

    let beatTurn: KernelTurnResult | null = null;
    let beatDraft: IntentDraft | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await runChat(primaryActorStep, messages, abort);
      calls.push(res.record);
      try {
        const parsed = parseStepModelOutput(primaryActorStep, res.text, parseCfg, {
          state: currentState,
          actorId: beat.actorId,
          playerInput,
          presentActors: present,
        });
        const draft = parseIntentDraft(JSON.stringify(parsed), present);
        beatDraft = draft;
        if (draft.primaryActor !== beat.actorId) {
          throw new Error(`应以角色 ${beat.actorId} 身份回应，却输出了 ${draft.primaryActor}`);
        }
        const turn = runKernelTurn(
          currentState,
          draft,
          undefined,
          validateRules,
          makeValidator("actor_turn"),
          makeApplier(),
        );
        beatTurn = turn;
        if (turn.status === "accepted") break;
        messages.push({
          role: "user",
          content: `提案被规则护栏拦截（${turn.errorCode}）：${turn.message}。请修正后只重新输出合法结果。`,
        });
      } catch (err) {
        messages.push({
          role: "user",
          content: `输出格式不合法：${(err as Error).message}。请按约定格式重新输出。`,
        });
      }
    }

    if (!beatTurn || !beatDraft) {
      throw new Error(`角色 ${beat.actorId} 未能生成合法回应`);
    }

    const checks = explainTurn(currentState, beatTurn.proposal, beatTurn);
    turns.push(beatTurn);
    beatsTrace.push({
      beatIndex: i + 1,
      phase: "actor_reply",
      actorId: beat.actorId,
      summary: beatDraft.summary,
      systemPrompt: sys,
      projectedWorld: actorWorld,
      draft: beatDraft,
      status: beatTurn.status,
      revisionBefore: currentState.revision,
      revisionAfter: beatTurn.revision,
      ...(beatTurn.status === "rejected"
        ? { errorCode: beatTurn.errorCode, errorMessage: beatTurn.message }
        : {}),
      checks,
      diff: beatTurn.status === "accepted" ? beatTurn.diff : [],
    });

    if (beatTurn.status !== "accepted") break;
    currentState = beatTurn.state;
    priorBeats.push({ actorId: beat.actorId, summary: beatDraft.summary });
  }

  const anyAccepted = turns.some((t) => t.status === "accepted");
  const rejectedTurn = turns.find((t) => t.status === "rejected");

  blockTrace.push({
    stepId: primaryActorStep.id,
    kind: "actor_reply",
    name: primaryActorStep.name,
    status: rejectedTurn && !anyAccepted ? "rejected" : "done",
    durationMs: Math.round(performance.now() - tActorStart),
    hasCodeHook: Boolean(primaryActorStep.promptCode?.trim() || primaryActorStep.parseCode?.trim()),
    summary: `完成 ${beatsTrace.length} 拍角色演绎`,
  });

  // 5. Optional Post-Turn Memory Reflector AI Block
  const reflectorStep = blueprint.pipeline.find((s) => s.kind === "memory_reflector");
  if (reflectorStep && reflectorStep.enabled && anyAccepted) {
    const tRef = performance.now();
    const targetActor = priorBeats[priorBeats.length - 1]?.actorId ?? selectedActor;
    const refWorld = assembleActorMemoryContext(currentState, blueprint, targetActor, playerInput);
    const baseSys =
      reflectorStep.prompt?.trim()
        ? applyPlaceholders(reflectorStep.prompt.trim(), { ...buildTemplateVars(currentState, present), playerInput })
        : defaultReflectorPrompt(targetActor, blueprint.memorySlots, reflectorStep.targetSlotId);
    const sys = resolveStepSystemPrompt(reflectorStep, baseSys, {
      state: currentState,
      actorId: targetActor,
      playerInput,
      presentActors: present,
      world: refWorld,
    });

    const refRes = await runChat(
      reflectorStep,
      [
        { role: "system", content: sys },
        {
          role: "user",
          content: JSON.stringify({
            playerInput,
            justHappened: priorBeats,
            actorMemoryNow: refWorld,
          }),
        },
      ],
      abort,
    );
    calls.push(refRes.record);

    try {
      const parsed = parseStepModelOutput(reflectorStep, refRes.text, parseCfg, {
        state: currentState,
        actorId: targetActor,
        playerInput,
        presentActors: present,
      });
      const refDraft = parseIntentDraft(JSON.stringify(parsed), present);
      if (refDraft.effects.length > 0 && refDraft.primaryActor === targetActor) {
        const refTurn = runKernelTurn(
          currentState,
          refDraft,
          undefined,
          validateRules,
          makeValidator("reflector"),
          makeApplier(),
        );
        if (refTurn.status === "accepted") {
          const refChecks = explainTurn(currentState, refTurn.proposal, refTurn);
          beatsTrace.push({
            beatIndex: beatsTrace.length + 1,
            phase: "memory_reflector",
            actorId: targetActor,
            summary: `【记忆提炼】${refDraft.summary}`,
            systemPrompt: sys,
            projectedWorld: refWorld,
            draft: refDraft,
            status: "accepted",
            revisionBefore: currentState.revision,
            revisionAfter: refTurn.revision,
            checks: refChecks,
            diff: refTurn.diff,
          });
          currentState = refTurn.state;
          blockTrace.push({
            stepId: reflectorStep.id,
            kind: "memory_reflector",
            name: reflectorStep.name,
            status: "done",
            durationMs: Math.round(performance.now() - tRef),
            hasCodeHook: Boolean(reflectorStep.promptCode?.trim() || reflectorStep.parseCode?.trim()),
            summary: `已为 ${options?.actorNames?.[targetActor] ?? targetActor} 提炼写入 ${refDraft.effects.length} 项长程记忆`,
          });
        } else {
          blockTrace.push({
            stepId: reflectorStep.id,
            kind: "memory_reflector",
            name: reflectorStep.name,
            status: "rejected",
            durationMs: Math.round(performance.now() - tRef),
            summary: `反思提案被护栏拦截：${refTurn.errorCode}`,
          });
        }
      } else {
        blockTrace.push({
          stepId: reflectorStep.id,
          kind: "memory_reflector",
          name: reflectorStep.name,
          status: "done",
          durationMs: Math.round(performance.now() - tRef),
          summary: "本轮对话无需额外长程提炼",
        });
      }
    } catch (err) {
      blockTrace.push({
        stepId: reflectorStep.id,
        kind: "memory_reflector",
        name: reflectorStep.name,
        status: "skipped",
        durationMs: Math.round(performance.now() - tRef),
        summary: `跳过反思解析：${(err as Error).message}`,
      });
    }
  } else if (reflectorStep && !reflectorStep.enabled) {
    blockTrace.push({
      stepId: reflectorStep.id,
      kind: "memory_reflector",
      name: reflectorStep.name,
      status: "skipped",
      durationMs: 0,
      summary: "已停用回合后反思",
    });
  }

  // 6. Rule Gate & Custom Blocks Trace
  const ruleGateStep = blueprint.pipeline.find((s) => s.kind === "rule_gate");
  if (ruleGateStep) {
    blockTrace.push({
      stepId: ruleGateStep.id,
      kind: "rule_gate",
      name: ruleGateStep.name,
      status: !ruleGateStep.enabled ? "skipped" : rejectedTurn ? "rejected" : "done",
      durationMs: 0,
      hasCodeHook: Boolean(ruleGateStep.code?.trim()),
      summary: !ruleGateStep.enabled
        ? "内置护栏已停用"
        : rejectedTurn
          ? `拦截违规：${rejectedTurn.errorCode}`
          : "全部确定性护栏校验通过",
    });
  }
  for (const cr of blueprint.pipeline.filter((s) => s.kind === "custom_rule" && s.enabled)) {
    blockTrace.push({
      stepId: cr.id,
      kind: "custom_rule",
      name: cr.name,
      status: rejectedTurn?.errorCode === "EXTENSION_VIOLATION" ? "rejected" : "done",
      durationMs: 0,
      hasCodeHook: true,
      summary: rejectedTurn?.errorCode === "EXTENSION_VIOLATION" ? rejectedTurn.message : "自定义规则放行",
    });
  }
  for (const red of blueprint.pipeline.filter((s) => s.kind === "custom_reducer" && s.enabled)) {
    blockTrace.push({
      stepId: red.id,
      kind: "custom_reducer",
      name: red.name,
      status: anyAccepted ? "done" : "skipped",
      durationMs: 0,
      hasCodeHook: true,
      summary: anyAccepted ? "已执行自定义状态派生" : "未提交，跳过派生",
    });
  }

  // 7. Atomic Commit Block
  const commitStep = blueprint.pipeline.find((s) => s.kind === "atomic_commit");
  const totalDiff = computeStateDiff(state, currentState);
  if (commitStep) {
    blockTrace.push({
      stepId: commitStep.id,
      kind: "atomic_commit",
      name: commitStep.name,
      status: anyAccepted ? "done" : "rejected",
      durationMs: 0,
      hasCodeHook: Boolean(commitStep.code?.trim()),
      summary: anyAccepted
        ? `提交 r${state.revision} → r${currentState.revision}（更新 ${totalDiff.length} 项状态）`
        : `整笔回滚，世界保持 r${state.revision}`,
    });
  }

  const finalAccepted: KernelTurnResult =
    anyAccepted
      ? {
          status: "accepted",
          revision: currentState.revision,
          state: currentState,
          proposal: turns[turns.length - 1]!.proposal,
          warnings: [],
          diff: totalDiff,
        }
      : turns[0]!;

  return {
    turn: finalAccepted,
    turns,
    blockTrace,
    beats: beatsTrace,
    calls,
    totalDiff,
  };
}
