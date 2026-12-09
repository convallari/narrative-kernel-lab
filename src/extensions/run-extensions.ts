import { WorldEngineError } from "../core/errors.ts";
import type { ActorId, JsonValue, WorldProposal, WorldState } from "../core/types.ts";
import type { ContextNodeConfig, ParseNodeConfig } from "../core/kernel-config.ts";
import { invokeHook } from "./extension-sandbox.ts";
import type {
  AppliedStatePatch,
  ApplyHookInput,
  ControlledEnvironment,
  ExtensionModule,
  ExtensionPoint,
  ExtensionViolation,
  ParseHookInput,
  ProjectHookInput,
  PromptHookInput,
  ValidateHookInput,
} from "./extension-points.ts";

/**
 * 确定性扩展运行层（覆盖全部 5 个扩展点：project / prompt / parse / validate / apply）
 *
 * 所有钩子均在 V8 隔离沙盒中运行，注入由世界 revision 决定的时钟与伪随机源，
 * 确保任意扩展执行都具备确定性可回放保证。
 */

export interface ExtensionExecutionRecord {
  readonly moduleId: string;
  readonly name: string;
  readonly point: ExtensionPoint;
  readonly version: number;
  readonly status: "ok" | "violation" | "failed";
  readonly detail?: string | undefined;
}

/** mulberry32 确定性伪随机源：给定种子，next 序列固定，保证回放一致。 */
function createRng(seed: number): ControlledEnvironment["rng"] {
  let cursor = seed >>> 0;
  return {
    next: () => {
      cursor = (cursor + 0x6d2b79f5) >>> 0;
      let t = cursor;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
  };
}

/** 构造受控环境：clock 与 rng 种子由内核给定，确保回放一致。 */
export function createControlledEnvironment(
  clockNow: number,
  rngSeed: number,
): ControlledEnvironment {
  return { clock: { now: clockNow }, rng: createRng(rngSeed) };
}

function isActiveModule(m: ExtensionModule, point: ExtensionPoint): boolean {
  return m.point === point && m.enabled !== false;
}

/** 1. 运行全部启用的 project 扩展（上下文投影增强/过滤）。 */
export function runProjectExtensions(
  modules: readonly ExtensionModule[],
  state: WorldState,
  config: ContextNodeConfig,
  baseProjected: Record<string, unknown>,
  env: ControlledEnvironment,
  actorId: ActorId | null = null,
  trace?: ExtensionExecutionRecord[],
): Record<string, unknown> {
  let current: Record<string, unknown> = baseProjected;
  for (const module of modules) {
    if (!isActiveModule(module, "project")) continue;
    try {
      const next = invokeHook<ProjectHookInput, Record<string, JsonValue>>(
        module.source,
        { state, config, env, baseProjected: current, actorId },
      );
      if (next === null || typeof next !== "object" || Array.isArray(next)) {
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `投影扩展 ${module.id} 必须返回普通 JSON 对象`,
        );
      }
      current = next as Record<string, unknown>;
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "project",
        version: module.version,
        status: "ok",
        detail: `输出键：${Object.keys(current).join(", ") || "（空）"}`,
      });
    } catch (error) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "project",
        version: module.version,
        status: "failed",
        detail: (error as Error).message,
      });
      if (error instanceof WorldEngineError && error.code === "EXTENSION_FAILED") throw error;
      throw new WorldEngineError(
        "EXTENSION_FAILED",
        `投影扩展 ${module.id} 执行失败：${(error as Error).message}`,
      );
    }
  }
  return current;
}

/** 2. 运行全部启用的 prompt 扩展（系统提示词改写/追加）。 */
export function runPromptExtensions(
  modules: readonly ExtensionModule[],
  state: WorldState,
  presentActors: readonly ActorId[],
  basePrompt: string,
  env: ControlledEnvironment,
  meta?: { nodeType?: "router" | "director" | "ai"; actorId?: ActorId | null },
  trace?: ExtensionExecutionRecord[],
): string {
  let current = basePrompt;
  for (const module of modules) {
    if (!isActiveModule(module, "prompt")) continue;
    try {
      const next = invokeHook<PromptHookInput, string>(
        module.source,
        {
          state,
          presentActors,
          env,
          basePrompt: current,
          nodeType: meta?.nodeType,
          actorId: meta?.actorId ?? null,
        },
      );
      if (typeof next !== "string" || !next.trim()) {
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `提示词扩展 ${module.id} 必须返回非空字符串`,
        );
      }
      current = next;
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "prompt",
        version: module.version,
        status: "ok",
        detail: `作用阶段 ${meta?.nodeType ?? "ai"}（长度 ${current.length} 字符）`,
      });
    } catch (error) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "prompt",
        version: module.version,
        status: "failed",
        detail: (error as Error).message,
      });
      if (error instanceof WorldEngineError && error.code === "EXTENSION_FAILED") throw error;
      throw new WorldEngineError(
        "EXTENSION_FAILED",
        `提示词扩展 ${module.id} 执行失败：${(error as Error).message}`,
      );
    }
  }
  return current;
}

/** 3. 运行全部启用的 parse 扩展（模型输出自定义解析）；无启用扩展时返回 undefined。 */
export function runParseExtensions(
  modules: readonly ExtensionModule[],
  raw: string,
  normalizedRaw: string,
  config: ParseNodeConfig,
  env: ControlledEnvironment,
  trace?: ExtensionExecutionRecord[],
): unknown | undefined {
  const active = modules.filter((m) => isActiveModule(m, "parse"));
  if (active.length === 0) return undefined;

  let currentRaw = raw;
  let lastParsed: unknown = undefined;
  for (const module of active) {
    try {
      const out = invokeHook<ParseHookInput, unknown>(
        module.source,
        { raw: currentRaw, normalizedRaw, config, env },
      );
      if (out === null || typeof out !== "object" || Array.isArray(out)) {
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `解析扩展 ${module.id} 必须返回意图 JSON 对象`,
        );
      }
      lastParsed = out;
      currentRaw = JSON.stringify(out);
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "parse",
        version: module.version,
        status: "ok",
        detail: "自定义解析成功",
      });
    } catch (error) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "parse",
        version: module.version,
        status: "failed",
        detail: (error as Error).message,
      });
      if (error instanceof WorldEngineError && error.code === "EXTENSION_FAILED") throw error;
      throw new WorldEngineError(
        "EXTENSION_FAILED",
        `解析扩展 ${module.id} 执行失败：${(error as Error).message}`,
      );
    }
  }
  return lastParsed;
}

/** 4. 运行全部启用的 validate 扩展；任一返回非空违规即抛 EXTENSION_VIOLATION 拒绝。 */
export function runValidateExtensions(
  modules: readonly ExtensionModule[],
  state: WorldState,
  proposal: WorldProposal,
  env: ControlledEnvironment,
  trace?: ExtensionExecutionRecord[],
): void {
  for (const module of modules) {
    if (!isActiveModule(module, "validate")) continue;

    let violations: ExtensionViolation[];
    try {
      violations = invokeHook<ValidateHookInput, ExtensionViolation[]>(
        module.source,
        { state, proposal, env },
      );
    } catch (error) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "validate",
        version: module.version,
        status: "failed",
        detail: (error as Error).message,
      });
      if (error instanceof WorldEngineError) {
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `校验扩展 ${module.id} 执行失败：${error.message}`,
        );
      }
      throw error;
    }

    if (!Array.isArray(violations)) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "validate",
        version: module.version,
        status: "failed",
        detail: "返回值不是数组",
      });
      throw new WorldEngineError(
        "EXTENSION_FAILED",
        `校验扩展 ${module.id} 必须返回违规数组`,
      );
    }
    const first = violations[0];
    if (first !== undefined) {
      trace?.push({
        moduleId: module.id,
        name: module.name,
        point: "validate",
        version: module.version,
        status: "violation",
        detail: `${first.code}: ${first.message}`,
      });
      throw new WorldEngineError(
        "EXTENSION_VIOLATION",
        `${module.id}: ${first.code} ${first.message}`,
      );
    }
    trace?.push({
      moduleId: module.id,
      name: module.name,
      point: "validate",
      version: module.version,
      status: "ok",
      detail: "0 项违规，放行",
    });
  }
}

/** 5. 运行全部启用的 apply 扩展（在原子提交阶段合并受控派生状态补丁）。 */
export function runApplyExtensions(
  modules: readonly ExtensionModule[],
  state: WorldState,
  proposal: WorldProposal,
  baseApplied: AppliedStatePatch,
  env: ControlledEnvironment,
  trace?: ExtensionExecutionRecord[],
): AppliedStatePatch {
  const active = modules.filter((m) => isActiveModule(m, "apply"));
  if (active.length === 0) return baseApplied;

  let current: AppliedStatePatch = baseApplied;
  // 若本回合无 effects，仍以一条占位调用或跳过？按契约 apply 接收 effect，
  // 对 proposal.effects 逐条触发；若 effects 为空则不触发 effect 级 reducer，但记录 0 条。
  for (const module of active) {
    let patchedKeys = new Set<string>();
    for (const effect of proposal.effects) {
      let patch: Partial<AppliedStatePatch>;
      try {
        patch = invokeHook<ApplyHookInput, Partial<AppliedStatePatch>>(
          module.source,
          { state, effect, proposal, applied: current, env },
        );
      } catch (error) {
        trace?.push({
          moduleId: module.id,
          name: module.name,
          point: "apply",
          version: module.version,
          status: "failed",
          detail: (error as Error).message,
        });
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `提交扩展 ${module.id} 执行失败：${(error as Error).message}`,
        );
      }
      if (patch === null || typeof patch !== "object" || Array.isArray(patch)) {
        trace?.push({
          moduleId: module.id,
          name: module.name,
          point: "apply",
          version: module.version,
          status: "failed",
          detail: "返回值不是补丁对象",
        });
        throw new WorldEngineError(
          "EXTENSION_FAILED",
          `提交扩展 ${module.id} 必须返回状态补丁对象`,
        );
      }
      for (const k of ["facts", "factVisibility", "actors", "attractors", "items", "customState"] as const) {
        if (patch[k] !== undefined) patchedKeys.add(k);
      }
      current = {
        facts: patch.facts !== undefined ? { ...current.facts, ...patch.facts } : current.facts,
        factVisibility:
          patch.factVisibility !== undefined
            ? { ...current.factVisibility, ...patch.factVisibility }
            : current.factVisibility,
        actors: patch.actors !== undefined ? patch.actors : current.actors,
        attractors: patch.attractors !== undefined ? patch.attractors : current.attractors,
        items: patch.items !== undefined ? patch.items : current.items,
        customState:
          patch.customState !== undefined
            ? { ...current.customState, ...patch.customState }
            : current.customState,
      };
    }
    trace?.push({
      moduleId: module.id,
      name: module.name,
      point: "apply",
      version: module.version,
      status: "ok",
      detail:
        proposal.effects.length === 0
          ? "本回合无 effect，无需派生"
          : patchedKeys.size > 0
            ? `已派生更新：${[...patchedKeys].join(", ")}`
            : "已扫描 effects，无额外补丁",
    });
  }
  return current;
}
