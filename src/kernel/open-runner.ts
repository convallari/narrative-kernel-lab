import { chatCompletion } from "../lab/gateway.ts";
import type { CallRecord, ModelSettings } from "../lab/types.ts";
import { DEFAULT_CONTEXT, DEFAULT_VALIDATE, type ValidateNodeConfig } from "../core/kernel-config.ts";
import type { ActorId, FactVisibility, JsonValue, WorldState } from "../core/types.ts";
import {
  restorePlayerActiveScene,
  scopeStateToPhysicalLocation,
  type ExtraApply,
  type ExtraValidate,
} from "../core/engine.ts";
import type { StoryletSpec } from "../core/scenario-spec.ts";
import { evaluateAndApplyStorylets, type TriggeredStoryletRecord } from "../core/storylets.ts";
import type { CompileEventMeta } from "./compiler.ts";
import { WorldEngineError } from "../core/errors.ts";
import { actorCanObserve } from "../core/projection.ts";
import {
  archModuleDomain,
  resolveArchitectureEdges,
  resolveModuleLiveState,
  validateArchitectureBlueprint,
  type ArchitectureBlueprint,
  type ArchitectureEdge,
  type PipelineNodeRole,
  type SelfHostedMemoryModule,
  type SelfHostedPipelineNode,
} from "../core/self-hosted-arch.ts";
import { applyPlaceholders, buildTemplateVars, projectActorWorld, projectSystemWorld } from "./intent-prompt.ts";
import { extractJsonBlock, repairJson, stripCodeFence } from "./intent-parse.ts";
import { parseIntentDraft } from "./intent-adapter.ts";
import { runKernelTurn, type KernelTurnResult } from "./turn.ts";
import { computeStateDiff, explainTurn, type AdjudicationCheck, type StateDiffEntry } from "./explain.ts";
import type { IntentDraft } from "./intent.ts";
import { invokeHook } from "../extensions/extension-sandbox.ts";
import { createControlledEnvironment } from "../extensions/run-extensions.ts";
import type { AppliedStatePatch, ExtensionViolation } from "../extensions/extension-points.ts";

const CORE_EFFECT_TYPES = new Set([
  "set_fact",
  "add_knowledge",
  "create_commitment",
  "transition_commitment",
  "move_actor",
  "satisfy_attractor",
  "create_item",
  "transfer_item",
  "show_item",
  "consume_item",
  "update_goal",
  "set_motivation",
  "set_emotion",
  "update_attitude",
  "custom_state",
]);

export interface OpenActionPayload {
  readonly type: string;
  readonly [key: string]: JsonValue;
}

export interface OpenTurnDraft {
  readonly primaryActor: ActorId;
  readonly kind: "dialogue" | "action";
  readonly summary: string;
  readonly isPublic: boolean;
  readonly audience: readonly string[];
  readonly witnesses: readonly string[];
  readonly effects: readonly Record<string, unknown>[];
}

export interface RetrievalAuditItem {
  readonly id: string;
  readonly label: string;
  readonly included: boolean;
  readonly reason: string;
}

export interface ModuleDryRunReport {
  readonly moduleId: string;
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly enabled: boolean;
  /** 是否在画布上通过启用状态的连线真正接入了下游推理/上下文管线。 */
  readonly connected: boolean;
  readonly liveModuleState: JsonValue;
  readonly projectedData: JsonValue;
  readonly auditItems: readonly RetrievalAuditItem[];
  readonly includedCount: number;
  readonly excludedCount: number;
  readonly chars: number;
  readonly tokens: number;
  readonly error?: string | undefined;
}

export interface WirePayloadSummary {
  readonly edgeId: string;
  readonly from: string;
  readonly to: string;
  readonly active: boolean;
  readonly chars: number;
  readonly tokens: number;
  readonly summary: string;
  readonly preview: unknown;
}

export interface ContextBudgetSegment {
  readonly id: string;
  readonly label: string;
  readonly color: string;
  readonly chars: number;
  readonly tokens: number;
  readonly pct: number;
}

export interface ArchitectureDryRunResult {
  readonly revision: number;
  readonly sceneId: string;
  readonly selectedActor: ActorId;
  readonly presentActors: readonly ActorId[];
  readonly playerInput: string;
  readonly edges: readonly ArchitectureEdge[];
  readonly modules: readonly ModuleDryRunReport[];
  readonly nodeOutputs: Readonly<Record<string, unknown>>;
  readonly wirePayloads: Readonly<Record<string, WirePayloadSummary>>;
  readonly connectedNodeIds: readonly string[];
  readonly assembledWorld: Record<string, unknown>;
  readonly systemPrompt: string;
  readonly userPayload: Record<string, unknown>;
  readonly contextSegments: readonly ContextBudgetSegment[];
  readonly totalChars: number;
  readonly totalTokens: number;
  readonly contextError?: string | undefined;
}

export interface OpenNodeTrace {
  readonly nodeId: string;
  readonly role: PipelineNodeRole;
  readonly name: string;
  readonly status: "done" | "skipped" | "rejected";
  readonly durationMs: number;
  readonly summary: string;
  readonly detail?: Record<string, unknown> | undefined;
}

export interface OpenBeatTrace {
  readonly beatIndex: number;
  readonly phase: "actor_turn" | "reflector" | "world_pulse" | "offscreen_agent" | "world_director";
  readonly actorId: ActorId | "environment";
  readonly summary: string;
  readonly systemPrompt: string;
  readonly projectedWorld: Record<string, unknown>;
  readonly coreEffects: readonly Record<string, unknown>[];
  readonly openActions: readonly OpenActionPayload[];
  readonly status: "accepted" | "rejected";
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly originLocationId?: string | undefined;
  readonly errorCode?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly checks: readonly AdjudicationCheck[];
  readonly diff: readonly StateDiffEntry[];
}

export interface OpenRunResult {
  readonly turn: KernelTurnResult;
  readonly turns: readonly KernelTurnResult[];
  readonly nodeTrace: readonly OpenNodeTrace[];
  readonly beats: readonly OpenBeatTrace[];
  readonly calls: readonly CallRecord[];
  readonly totalDiff: readonly StateDiffEntry[];
  /** 回合与场外演化过程中产出的所有有序状态快照（便于服务端把中间每个 Storylet/场外行动 revision 登记入时光机）。 */
  readonly intermediateStates?: readonly WorldState[] | undefined;
  readonly triggeredStorylets?: readonly TriggeredStoryletRecord[] | undefined;
}

export type OpenChatFn = (
  node: SelfHostedPipelineNode,
  messages: Array<{ role: "system" | "user"; content: string }>,
  signal: AbortSignal,
) => Promise<{ text: string; record: CallRecord }>;

function makeOpenChat(settings: ModelSettings): OpenChatFn {
  return async (node, messages, signal) =>
    chatCompletion(
      settings,
      {
        temperature: node.temperature ?? 0.3,
        maxOutputTokens: node.maxOutputTokens ?? 1536,
        thinking: "disabled",
      },
      messages,
      signal,
      true,
    );
}

const estTokens = (chars: number) => (chars <= 0 ? 0 : Math.max(1, Math.ceil(chars / 2.6)));

function softNormalizeRaw(raw: string): string {
  const unfenced = stripCodeFence(raw).trim();
  const block = extractJsonBlock(unfenced);
  try {
    return repairJson(block);
  } catch {
    return unfenced;
  }
}

/* ---------------- 有向图拓扑分析器（使画布上的每一根连线都真实决定数据流向） ---------------- */

function analyzeTopology(arch: ArchitectureBlueprint) {
  const edges = resolveArchitectureEdges(arch);
  const enabledIds = new Set<string>();
  for (const m of arch.memoryModules) if (m.enabled) enabledIds.add(m.id);
  for (const n of arch.pipelineNodes) if (n.enabled) enabledIds.add(n.id);

  const outMap = new Map<string, string[]>();
  const inMap = new Map<string, string[]>();
  for (const e of edges) {
    outMap.set(e.from, [...(outMap.get(e.from) ?? []), e.to]);
    inMap.set(e.to, [...(inMap.get(e.to) ?? []), e.from]);
  }

  // 沿已启用节点判断 startId 是否存在有效有向路径到达 targetId
  const canReachEnabled = (startId: string, targetId: string): boolean => {
    if (!enabledIds.has(startId) || !enabledIds.has(targetId)) return false;
    if (startId === targetId) return true;
    const visited = new Set<string>([startId]);
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nxt of outMap.get(cur) ?? []) {
        if (!enabledIds.has(nxt) || visited.has(nxt)) continue;
        if (nxt === targetId) return true;
        visited.add(nxt);
        queue.push(nxt);
      }
    }
    return false;
  };

  // 无视节点中间某一步临时旁路（如 router.enabled=false 时信号顺着其连线直通下游），用于管线连接性判断
  const canReachStructural = (startId: string, targetId: string): boolean => {
    if (startId === targetId) return true;
    const visited = new Set<string>([startId]);
    const queue = [startId];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const nxt of outMap.get(cur) ?? []) {
        if (visited.has(nxt)) continue;
        if (nxt === targetId) return true;
        visited.add(nxt);
        queue.push(nxt);
      }
    }
    return false;
  };

  // Kahn 拓扑排序
  const allIds = [
    ...arch.memoryModules.map((m) => m.id),
    ...arch.pipelineNodes.map((n) => n.id),
  ];
  const indeg = new Map<string, number>(allIds.map((id) => [id, 0]));
  for (const e of edges) {
    if (indeg.has(e.to)) indeg.set(e.to, (indeg.get(e.to) ?? 0) + 1);
  }
  const q = allIds.filter((id) => (indeg.get(id) ?? 0) === 0);
  const topoOrder: string[] = [];
  while (q.length > 0) {
    const u = q.shift()!;
    topoOrder.push(u);
    for (const v of outMap.get(u) ?? []) {
      const nd = (indeg.get(v) ?? 1) - 1;
      indeg.set(v, nd);
      if (nd === 0) q.push(v);
    }
  }
  for (const id of allIds) {
    if (!topoOrder.includes(id)) topoOrder.push(id);
  }

  const incomingSources = (id: string) => inMap.get(id) ?? [];

  return {
    edges,
    enabledIds,
    topoOrder,
    incomingSources,
    canReachEnabled,
    canReachStructural,
  };
}

function buildModulePromptSection(
  modules: readonly SelfHostedMemoryModule[],
  connectedModuleIds: ReadonlySet<string>,
): string {
  const active = modules.filter(
    (m) => m.enabled && connectedModuleIds.has(m.id) && m.promptFragment?.trim(),
  );
  if (active.length === 0) return "（当前未通过连线接入任何记忆模块动作契约）";
  return active.map((m) => m.promptFragment.trim()).join("\n");
}

function fillNodePrompt(
  rawPrompt: string,
  state: WorldState,
  presentActors: readonly ActorId[],
  extraVars: Record<string, string>,
): string {
  const baseVars = {
    ...buildTemplateVars(state, presentActors),
    ...extraVars,
  };
  let out = applyPlaceholders(rawPrompt, baseVars);
  for (const [k, v] of Object.entries(extraVars)) {
    out = out.replaceAll(`{{${k}}}`, v);
  }
  return out;
}

function autoDeriveAuditItems(data: JsonValue): RetrievalAuditItem[] {
  if (Array.isArray(data)) {
    return data.map((item, idx) => ({
      id: `item_${idx}`,
      label: typeof item === "string" ? item : JSON.stringify(item),
      included: true,
      reason: "模块检索返回",
    }));
  }
  if (data && typeof data === "object") {
    return Object.entries(data).map(([k, v]) => ({
      id: `kv_${k}`,
      label: `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`,
      included: true,
      reason: "模块状态字段",
    }));
  }
  if (data === null || data === undefined) return [];
  return [{ id: "val", label: String(data), included: true, reason: "模块标量值" }];
}

/**
 * 毫秒级拓扑驱动干跑预览（无需 API Key）：
 * 严格按照画布上的真实连线 `arch.edges` 计算哪些记忆模块与 JS 处理节点流入 Context，
 * 并产出每一根连线上的实时数据包摘要（wirePayloads），支持点击连线直接透视数据流。
 */
export function dryRunArchitecturePreview(
  state: WorldState,
  arch: ArchitectureBlueprint,
  options?: {
    actorId?: ActorId;
    playerInput?: string;
    actorNames?: Readonly<Record<string, string>>;
  },
): ArchitectureDryRunResult {
  const present = state.activeScene?.presentActorIds ?? [];
  const sampleInput = options?.playerInput ?? "";
  const targetActor =
    (options?.actorId && state.actors.some((a) => a.actorId === options.actorId) ? options.actorId : undefined) ??
    (present[0] ?? state.actors[0]?.actorId ?? "");

  const topo = analyzeTopology(arch);
  const actorNode = arch.pipelineNodes.find((n) => n.role === "actor_turn" && n.enabled)
    ?? arch.pipelineNodes.find((n) => n.role === "actor_turn");
  const ctxNode = arch.pipelineNodes.find((n) => n.role === "context_assembler" && n.enabled);
  const committerNode = arch.pipelineNodes.find((n) => n.role === "committer");

  const env = createControlledEnvironment(state.revision, state.revision + 7);
  const moduleReports: ModuleDryRunReport[] = [];
  const rawModuleOutputs: Record<string, JsonValue> = {};
  const nodeOutputs: Record<string, unknown> = {};
  const connectedModuleIds = new Set<string>();

  for (const mod of arch.memoryModules) {
    // 模块必须处于启用状态，且在画布上存在有效连线路径通向 context_assembler 或 actor_turn 才算接入管线！
    const reachesCtx = ctxNode ? topo.canReachEnabled(mod.id, ctxNode.id) : false;
    const reachesActor = actorNode ? topo.canReachStructural(mod.id, actorNode.id) && mod.enabled : false;
    const isConnected = Boolean(mod.enabled && (reachesCtx || reachesActor));
    if (isConnected) connectedModuleIds.add(mod.id);

    let liveModState: JsonValue = {};
    try {
      liveModState = resolveModuleLiveState(state, mod, targetActor, (code, ctx) =>
        invokeHook<typeof ctx, JsonValue>(code, ctx),
      );
    } catch (err) {
      moduleReports.push({
        moduleId: mod.id,
        name: mod.name,
        icon: mod.icon,
        color: mod.color,
        enabled: mod.enabled,
        connected: isConnected,
        liveModuleState: null,
        projectedData: null,
        auditItems: [],
        includedCount: 0,
        excludedCount: 0,
        chars: 0,
        tokens: 0,
        error: `initCode 错误：${(err as Error).message}`,
      });
      continue;
    }

    if (!mod.enabled) {
      moduleReports.push({
        moduleId: mod.id,
        name: mod.name,
        icon: mod.icon,
        color: mod.color,
        enabled: false,
        connected: false,
        liveModuleState: liveModState,
        projectedData: null,
        auditItems: [],
        includedCount: 0,
        excludedCount: 0,
        chars: 0,
        tokens: 0,
      });
      continue;
    }

    try {
      const rawOut = invokeHook<Record<string, unknown>, unknown>(mod.retrieveCode, {
        state,
        actorId: targetActor,
        playerInput: sampleInput,
        presentActors: present,
        moduleState: liveModState,
        env,
      });

      let projected: JsonValue;
      let items: RetrievalAuditItem[];

      if (
        rawOut &&
        typeof rawOut === "object" &&
        !Array.isArray(rawOut) &&
        "data" in (rawOut as Record<string, unknown>)
      ) {
        const wrapped = rawOut as { data: JsonValue; items?: unknown[] };
        projected = wrapped.data ?? null;
        if (Array.isArray(wrapped.items)) {
          items = wrapped.items.map((it, idx) => {
            const obj = (it && typeof it === "object" ? it : {}) as Record<string, unknown>;
            return {
              id: String(obj.id ?? `it_${idx}`),
              label: String(obj.label ?? JSON.stringify(it)),
              included: Boolean(obj.included),
              reason: String(obj.reason ?? ""),
            };
          });
        } else {
          items = autoDeriveAuditItems(projected);
        }
      } else {
        projected = (rawOut as JsonValue) ?? null;
        items = autoDeriveAuditItems(projected);
      }

      // Existing saved blueprints only return the reply. Attach the player's
      // words to recalled entries, never to the entire cast's context.
      if (mod.id === "episodic_events" && Array.isArray(projected)) {
        const exchanges = new Map(state.eventLog
          .filter(e => e.conversation && actorCanObserve(e, targetActor))
          .map(e => [e.revision, e]));
        projected = projected.map(entry => {
          if (!entry || typeof entry !== "object" || Array.isArray(entry) || typeof entry.revision !== "number") return entry;
          const event = exchanges.get(entry.revision);
          return event?.conversation && event.summary === entry.summary
            ? { ...entry, playerInput: event.conversation.input } : entry;
        });
      }
      rawModuleOutputs[mod.id] = projected;
      nodeOutputs[mod.id] = projected;

      const serialized = JSON.stringify(projected) ?? "";
      const chars = isConnected ? serialized.length : 0;
      const includedCount = items.filter((x) => x.included).length;
      const excludedCount = items.filter((x) => !x.included).length;

      moduleReports.push({
        moduleId: mod.id,
        name: mod.name,
        icon: mod.icon,
        color: mod.color,
        enabled: true,
        connected: isConnected,
        liveModuleState: liveModState,
        projectedData: projected,
        auditItems: items,
        includedCount,
        excludedCount,
        chars,
        tokens: estTokens(chars),
      });
    } catch (err) {
      moduleReports.push({
        moduleId: mod.id,
        name: mod.name,
        icon: mod.icon,
        color: mod.color,
        enabled: true,
        connected: isConnected,
        liveModuleState: liveModState,
        projectedData: null,
        auditItems: [],
        includedCount: 0,
        excludedCount: 0,
        chars: 0,
        tokens: 0,
        error: `retrieveCode 错误：${(err as Error).message}`,
      });
    }
  }

  const minimalBaseCfg = {
    ...DEFAULT_CONTEXT,
    includeVisibleEvents: false,
    includeKnowledge: false,
    includeCommitments: false,
    includeGoals: false,
    includeMotivation: false,
    includeEmotion: false,
    includeAttitudes: false,
    includeCustomState: false,
  };
  const baseWorld = targetActor ? projectActorWorld(state, targetActor, minimalBaseCfg) : {};

  // 仅将已连线接入的记忆模块送入上下文组装器
  const wiredModuleOutputs: Record<string, JsonValue> = {};
  for (const modId of connectedModuleIds) {
    if (modId in rawModuleOutputs) {
      wiredModuleOutputs[modId] = rawModuleOutputs[modId]!;
    }
  }

  let assembledWorld: Record<string, unknown> = { ...baseWorld, memory: wiredModuleOutputs };
  let contextError: string | undefined;
  const upstreamForActor: Record<string, unknown> = {};

  // 按拓扑顺序执行 context_assembler 与所有连在推理链上的 js_processor 节点
  const nodeById = new Map(arch.pipelineNodes.map((n) => [n.id, n]));
  for (const nid of topo.topoOrder) {
    const node = nodeById.get(nid);
    if (!node || !node.enabled) continue;

    const incoming = Object.fromEntries(
      topo
        .incomingSources(node.id)
        .filter((src) => src in nodeOutputs)
        .map((src) => [src, nodeOutputs[src]]),
    );

    if (node.role === "context_assembler") {
      try {
        const assembled = invokeHook<Record<string, unknown>, Record<string, unknown>>(node.scriptCode, {
          state,
          actorId: targetActor,
          playerInput: sampleInput,
          presentActors: present,
          baseWorld,
          moduleOutputs: wiredModuleOutputs,
          upstream: incoming,
          env,
        });
        if (assembled && typeof assembled === "object" && !Array.isArray(assembled)) {
          assembledWorld = assembled;
          nodeOutputs[node.id] = assembledWorld;
        } else {
          contextError = "context_assembler 必须返回 JSON 对象";
        }
      } catch (err) {
        contextError = `context_assembler 错误：${(err as Error).message}`;
      }
    } else if (node.role === "js_processor") {
      try {
        const procOut = invokeHook<Record<string, unknown>, unknown>(node.scriptCode, {
          state,
          actorId: targetActor,
          playerInput: sampleInput,
          presentActors: present,
          baseWorld,
          world: assembledWorld,
          inputs: incoming,
          env,
        });
        nodeOutputs[node.id] = procOut;
        if (actorNode && topo.canReachStructural(node.id, actorNode.id)) {
          // 若 JS 处理器返回包含 memory 与 revision 的完整 world 对象，则直接替换 assembledWorld；否则挂入 upstream
          if (
            procOut &&
            typeof procOut === "object" &&
            !Array.isArray(procOut) &&
            "memory" in (procOut as Record<string, unknown>) &&
            "revision" in (procOut as Record<string, unknown>)
          ) {
            assembledWorld = procOut as Record<string, unknown>;
          } else {
            upstreamForActor[node.id] = procOut;
          }
        }
      } catch (err) {
        contextError = `JS 节点「${node.name}」错误：${(err as Error).message}`;
      }
    }
  }

  const modulePrompts = buildModulePromptSection(arch.memoryModules, connectedModuleIds);
  let systemPrompt = fillNodePrompt(actorNode?.prompt ?? "", state, present, {
    playerInput: sampleInput,
    selectedActor: targetActor,
    modulePrompts,
    maxBeats: "3",
  });
  const actorObj = state.actors.find((a) => a.actorId === targetActor);
  if (actorObj?.identity?.customPrompt?.trim()) {
    systemPrompt += `\n\n【角色专属附加设定】\n${actorObj.identity.customPrompt.trim()}`;
  }

  const userPayload: Record<string, unknown> = {
    playerInput: sampleInput,
    selectedActor: targetActor,
    direction: { actorId: targetActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" },
    priorBeats: [],
    world: assembledWorld,
    ...(Object.keys(upstreamForActor).length > 0 ? { upstream: upstreamForActor } : {}),
  };

  if (actorNode) {
    nodeOutputs[actorNode.id] = { systemPromptChars: systemPrompt.length, userPayload };
  }

  // 计算哪些节点处于有效主干拓扑内（以便画布高亮未连线的孤立节点）
  const connectedNodeSet = new Set<string>(connectedModuleIds);
  for (const n of arch.pipelineNodes) {
    const reachesActor = actorNode ? topo.canReachStructural(n.id, actorNode.id) : false;
    const fromActor = actorNode ? topo.canReachStructural(actorNode.id, n.id) : false;
    const reachesCommit = committerNode ? topo.canReachStructural(n.id, committerNode.id) : false;
    if (reachesActor || fromActor || reachesCommit || n.id === actorNode?.id || n.id === committerNode?.id) {
      connectedNodeSet.add(n.id);
    }
  }

  // 计算每根连线上的实时传输数据包预览
  const wirePayloads: Record<string, WirePayloadSummary> = {};
  for (const e of topo.edges) {
    const active =
      topo.enabledIds.has(e.from) &&
      topo.enabledIds.has(e.to) &&
      connectedNodeSet.has(e.from) &&
      connectedNodeSet.has(e.to);
    const payload = nodeOutputs[e.from] ?? (e.from === ctxNode?.id ? assembledWorld : null);
    const text = payload !== undefined && payload !== null ? JSON.stringify(payload) : "";
    const chars = active ? text.length : 0;
    const tokens = estTokens(chars);
    wirePayloads[e.id] = {
      edgeId: e.id,
      from: e.from,
      to: e.to,
      active,
      chars,
      tokens,
      summary: active
        ? (tokens > 0 ? `实时流转 ~${tokens} Tokens (${chars} chars)` : "控制流已连通")
        : "连线两端存在已旁路或未接入主干的节点",
      preview: payload,
    };
  }

  // 计算可视化 Context Window 预算构成条（严格只统计已连线接入的模块！）
  const sysChars = systemPrompt.length;
  const worldWithoutMem = { ...assembledWorld };
  delete worldWithoutMem.memory;
  const baseChars = JSON.stringify({ ...userPayload, world: worldWithoutMem }).length;

  const rawSegments: Array<{ id: string; label: string; color: string; chars: number }> = [
    { id: actorNode?.id ?? "node.actor", label: "系统指令与动作契约", color: "#6c8ead", chars: sysChars },
    { id: ctxNode?.id ?? "node.context", label: "场景事实与角色身份", color: "#3d7a8a", chars: baseChars },
    ...moduleReports
      .filter((m) => m.enabled && m.connected && m.chars > 0)
      .map((m) => ({
        id: m.moduleId,
        label: `${m.icon} ${m.name}`,
        color: m.color,
        chars: m.chars,
      })),
  ];

  const totalChars = Math.max(1, rawSegments.reduce((acc, s) => acc + s.chars, 0));
  const totalTokens = estTokens(totalChars);
  const contextSegments: ContextBudgetSegment[] = rawSegments.map((s) => ({
    id: s.id,
    label: s.label,
    color: s.color,
    chars: s.chars,
    tokens: estTokens(s.chars),
    pct: Number(((s.chars * 100) / totalChars).toFixed(1)),
  }));

  return {
    revision: state.revision,
    sceneId: state.playerLocationId,
    selectedActor: targetActor,
    presentActors: present,
    playerInput: sampleInput,
    edges: topo.edges,
    modules: moduleReports,
    nodeOutputs,
    wirePayloads,
    connectedNodeIds: [...connectedNodeSet],
    assembledWorld,
    systemPrompt,
    userPayload,
    contextSegments,
    totalChars,
    totalTokens,
    ...(contextError ? { contextError } : {}),
  };
}

function humanizeArchDiff(
  before: WorldState,
  after: WorldState,
  arch: ArchitectureBlueprint,
): StateDiffEntry[] {
  const rawDiff = computeStateDiff(before, after);
  const modNameByDomain = new Map(
    arch.memoryModules.map((m) => [archModuleDomain(m.id), `${m.icon} ${m.name}`]),
  );

  return rawDiff.map((d) => {
    if (d.category !== "custom_state") return d;
    for (const [dom, friendly] of modNameByDomain.entries()) {
      if (d.summary.includes(dom)) {
        return {
          ...d,
          summary: d.summary.replace(dom, friendly),
        };
      }
    }
    return d;
  });
}

/**
 * 开放动作执行器：支持多个连线串联的 validator / committer 节点与所有启用的自举模块开放动作。
 */
export function executeOpenTurnDraft(
  state: WorldState,
  arch: ArchitectureBlueprint,
  openDraft: OpenTurnDraft,
  phase: "actor_turn" | "reflector" | "offscreen_agent" = "actor_turn",
  eventMeta?: CompileEventMeta,
): {
  readonly turn: KernelTurnResult;
  readonly coreEffects: readonly Record<string, unknown>[];
  readonly openActions: readonly OpenActionPayload[];
  readonly checks: readonly AdjudicationCheck[];
  readonly diff: readonly StateDiffEntry[];
} {
  const present = state.activeScene?.presentActorIds ?? [];
  if (eventMeta?.conversation) {
    const here = actorsHere(state);
    if (!here.includes(openDraft.primaryActor)) throw new Error("对话对象不在当前场景");
    const listeners = eventMeta.conversation.scope === "private" ? [openDraft.primaryActor] : here;
    openDraft = limitConversation(openDraft, listeners);
    eventMeta = { ...eventMeta, locationId: state.playerLocationId };
  }
  const coreRawEffects: Record<string, unknown>[] = [];
  const openActions: OpenActionPayload[] = [];

  for (const ef of openDraft.effects ?? []) {
    if (!ef || typeof ef !== "object") continue;
    const t = String((ef as Record<string, unknown>).type ?? "").trim();
    if (!t) continue;
    if (CORE_EFFECT_TYPES.has(t)) {
      coreRawEffects.push(ef);
    } else {
      openActions.push(ef as unknown as OpenActionPayload);
    }
  }

  const topo = analyzeTopology(arch);
  const actorNode = arch.pipelineNodes.find((n) => n.role === "actor_turn");
  const committerNodes = arch.pipelineNodes.filter((n) => n.role === "committer" && n.enabled);

  // 按拓扑顺序执行所有已连接并启用的 validator 节点
  const activeValidators = arch.pipelineNodes.filter(
    (n) =>
      n.role === "validator" &&
      n.enabled &&
      (!actorNode || topo.canReachStructural(actorNode.id, n.id)),
  );

  let coreGuards: ValidateNodeConfig = { ...DEFAULT_VALIDATE };
  const archViolations: ExtensionViolation[] = [];

  if (activeValidators.length > 0) {
    for (const validatorNode of activeValidators) {
      const env = createControlledEnvironment(state.revision, state.revision + 13);
      const valOut = invokeHook<
        Record<string, unknown>,
        { coreGuards?: Partial<ValidateNodeConfig>; violations?: ExtensionViolation[] } | ExtensionViolation[]
      >(validatorNode.scriptCode, {
        state,
        actorId: openDraft.primaryActor,
        phase,
        draft: openDraft,
        coreEffects: coreRawEffects,
        openActions,
        presentActors: present,
        env,
      });

      if (Array.isArray(valOut)) {
        archViolations.push(...valOut);
      } else if (valOut && typeof valOut === "object") {
        if (valOut.coreGuards) {
          coreGuards = { ...coreGuards, ...valOut.coreGuards };
        }
        if (Array.isArray(valOut.violations)) {
          archViolations.push(...valOut.violations);
        }
      }
    }
  } else {
    coreGuards = {
      ...DEFAULT_VALIDATE,
      checkObservation: false,
      checkItemOwnership: false,
      checkCommitmentLifecycle: false,
      checkAttractorPrerequisite: false,
      checkEffectPermission: false,
    };
  }

  const coreIntentJson = JSON.stringify({
    primaryActor: openDraft.primaryActor,
    kind: openDraft.kind,
    summary: openDraft.summary || "…",
    isPublic: openDraft.isPublic,
    audience: openDraft.audience,
    witnesses: openDraft.witnesses,
    effects: coreRawEffects,
  });
  const coreIntent: IntentDraft = parseIntentDraft(coreIntentJson, present);

  let stagedModulePatches: Record<string, Record<string, JsonValue>> = {};

  const extraValidate: ExtraValidate = (s, proposal) => {
    if (archViolations[0]) {
      throw new WorldEngineError(
        "EXTENSION_VIOLATION",
        `[${archViolations[0].code}] ${archViolations[0].message}`,
      );
    }

    const nextPatches: Record<string, Record<string, JsonValue>> = {};
    const activeMods = arch.memoryModules.filter((m) => m.enabled);

    for (const mod of activeMods) {
      const dom = archModuleDomain(mod.id);
      let modStateForActor = resolveModuleLiveState(s, mod, openDraft.primaryActor, (code, ctx) =>
        invokeHook<typeof ctx, JsonValue>(code, ctx),
      );
      let touched = false;

      for (const act of openActions) {
        const env = createControlledEnvironment(s.revision, s.revision + 19);
        const res = invokeHook<
          Record<string, unknown>,
          { ok?: boolean; nextState?: JsonValue; code?: string; message?: string }
        >(mod.applyActionCode, {
          state: s,
          actorId: openDraft.primaryActor,
          phase,
          event: proposal.event,
          action: act,
          moduleState: modStateForActor,
          presentActors: present,
          env,
        });

        if (res && typeof res === "object") {
          if (res.ok === false) {
            throw new WorldEngineError(
              "EXTENSION_VIOLATION",
              `模块「${mod.name}」拦截动作 ${act.type}：[${res.code || "ACTION_REJECTED"}] ${res.message || "未通过模块校验"}`,
            );
          }
          if (res.nextState !== undefined && JSON.stringify(res.nextState) !== JSON.stringify(modStateForActor)) {
            modStateForActor = res.nextState;
            touched = true;
          }
        }
      }

      if (touched) {
        nextPatches[dom] = {
          ...(s.customState[dom] ?? {}),
          [openDraft.primaryActor]: modStateForActor,
        };
      }
    }

    stagedModulePatches = nextPatches;
  };

  const extraApply: ExtraApply = (s, proposal, baseApplied) => {
    let current: AppliedStatePatch = {
      ...baseApplied,
      customState: {
        ...baseApplied.customState,
        ...stagedModulePatches,
      },
    };

    for (const committerNode of committerNodes) {
      if (!committerNode.scriptCode?.trim()) continue;
      const env = createControlledEnvironment(s.revision, s.revision + 41);
      const patch = invokeHook<Record<string, unknown>, Partial<AppliedStatePatch>>(committerNode.scriptCode, {
        state: s,
        draft: openDraft,
        proposal,
        openActions,
        appliedPatch: current,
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

    return current;
  };

  const turn = runKernelTurn(state, coreIntent, undefined, coreGuards, extraValidate, extraApply, eventMeta);
  const baseChecks = explainTurn(state, turn.proposal, turn);
  const openCheck: AdjudicationCheck[] =
    openActions.length > 0
      ? [
          {
            code: "OPEN_MODULE_ACTIONS",
            label: "自举模块开放动作核验",
            status: turn.status === "accepted" ? "pass" : turn.errorCode === "EXTENSION_VIOLATION" ? "fail" : "skip",
            detail:
              turn.status === "accepted"
                ? `已校验并演化 ${openActions.length} 项开放动作 (${openActions.map((a) => a.type).join(", ")})`
                : turn.message,
          },
        ]
      : [];

  const checks = [...baseChecks, ...openCheck];
  const diff = turn.status === "accepted" ? humanizeArchDiff(state, turn.state, arch) : [];
  const enrichedTurn: KernelTurnResult = turn.status === "accepted" ? { ...turn, diff } : turn;

  return {
    turn: enrichedTurn,
    coreEffects: coreRawEffects,
    openActions,
    checks,
    diff,
  };
}

function actorsHere(state: WorldState) {
  // Abstract scenes such as the demo council have a roster but no map location.
  if (!state.locations.includes(state.playerLocationId)) return state.activeScene?.presentActorIds ?? [];
  const local = new Set(state.actors.filter(a => a.locationId === state.playerLocationId).map(a => a.actorId));
  return (state.activeScene?.presentActorIds ?? []).filter(id => local.has(id));
}

// Freeze the audience before applying moves. A model may not broadcast a
// conversation through a public flag, a witness list, or a secondary fact.
function limitConversation(draft: OpenTurnDraft, listeners: readonly string[], reflection = false): OpenTurnDraft {
  const effects = draft.effects.flatMap(ef => {
    if (!ef || typeof ef !== "object") return [ef];
    if (ef.type === "set_fact") {
      const requested = Array.isArray(ef.audience) ? ef.audience : [];
      const audience = listeners.filter(id => !requested.length || requested.includes(id));
      return audience.length ? [{ ...ef, audience }] : [];
    }
    if (typeof ef.actor === "string" && !listeners.includes(ef.actor)) return [];
    if (ef.type === "create_commitment" && (!listeners.includes(String(ef.issuer)) ||
      (ef.recipient !== "player" && !listeners.includes(String(ef.recipient))))) return [];
    return [ef];
  });
  return {
    ...draft, isPublic: false, witnesses: [], effects,
    audience: reflection ? [] : ["player", ...listeners.filter(id => id !== draft.primaryActor)],
  };
}

function matchActorByName(
  playerInput: string,
  present: readonly ActorId[],
  actorNames?: Readonly<Record<string, string>>,
  preferredActorId?: ActorId,
): ActorId {
  if (preferredActorId && present.includes(preferredActorId)) return preferredActorId;
  for (const id of present) {
    const cn = actorNames?.[id];
    if ((cn && playerInput.includes(cn)) || playerInput.toLowerCase().includes(id.toLowerCase())) {
      return id;
    }
  }
  return present[0]!;
}

/**
 * 严格遵循画布有向图拓扑执行完整回合（支持自由增删节点、自定义 custom_llm 与 js_processor 节点连线）。
 */
/**
 * 第五阶段（与独立世界步进复用）：执行画布尾端的世界编排节点
 * - world_pulse：推进离散逻辑时钟 Tick + 运行确定性规则 + 评估触发条件叙事节拍 Storylets
 * - offscreen_agent：按紧迫度预算唤醒至多 1 名不在玩家身边的场外 NPC，基于其认知隔离记忆执行跨场景移动或私下行动
 * - world_director：可选的宏观世界导演 AI，审视全局张力动态投放氛围事件或调度 NPC 登场
 */
async function executeWorldOrchestrationNodes(params: {
  initialState: WorldState;
  arch: ArchitectureBlueprint;
  topo: ReturnType<typeof analyzeTopology>;
  anchorNodeId?: string | undefined;
  storylets: readonly StoryletSpec[];
  allowLlm: boolean;
  alreadyAdvancedTick?: boolean | undefined;
  runChat?: OpenChatFn | undefined;
  abort?: AbortSignal | undefined;
  actorNames?: Readonly<Record<string, string>> | undefined;
  nodeTrace: OpenNodeTrace[];
  beatsTrace: OpenBeatTrace[];
  calls: CallRecord[];
  intermediateStates: WorldState[];
}): Promise<{
  readonly state: WorldState;
  readonly triggeredStorylets: readonly TriggeredStoryletRecord[];
}> {
  let currentState = params.initialState;
  const allTriggeredStorylets: TriggeredStoryletRecord[] = [];
  const nodeById = new Map(params.arch.pipelineNodes.map((n) => [n.id, n]));
  const worldRoles = new Set<PipelineNodeRole>(["world_pulse", "offscreen_agent", "world_director"]);

  const recordStepState = (next: WorldState) => {
    if (next.revision !== currentState.revision || (next.tick ?? 0) !== (currentState.tick ?? 0)) {
      currentState = next;
      params.intermediateStates.push(next);
    }
  };

  for (const nid of params.topo.topoOrder) {
    const node = nodeById.get(nid);
    if (!node || !worldRoles.has(node.role)) continue;

    const connected = params.anchorNodeId
      ? params.topo.canReachStructural(params.anchorNodeId, node.id)
      : true;

    if (!connected) {
      params.nodeTrace.push({
        nodeId: node.id,
        role: node.role,
        name: node.name,
        status: "skipped",
        durationMs: 0,
        summary: "未通过连线接入主干，已跳过",
      });
      continue;
    }

    if (!node.enabled) {
      params.nodeTrace.push({
        nodeId: node.id,
        role: node.role,
        name: node.name,
        status: "skipped",
        durationMs: 0,
        summary: "节点开关未启用，已跳过",
      });
      continue;
    }

    // 1. 确定性世界脉搏与 Storylet 演化器
    if (node.role === "world_pulse") {
      const t0 = performance.now();
      const prevTick = currentState.tick ?? 0;
      const proposedNextTick = params.alreadyAdvancedTick ? prevTick : prevTick + 1;
      const env = createControlledEnvironment(currentState.revision, currentState.revision + 61);
      const pulseCfg = invokeHook<
        Record<string, unknown>,
        {
          advanceTick?: boolean;
          evaluateStorylets?: boolean;
          maxStoryletsPerTick?: number;
          setFacts?: Record<string, JsonValue>;
          environmentEvent?: { summary?: string; visibilityLocationId?: string } | null;
        }
      >(node.scriptCode, {
        state: currentState,
        prevTick,
        nextTick: proposedNextTick,
        storyletsCount: params.storylets.length,
        env,
      });

      let working = currentState;
      if (!params.alreadyAdvancedTick && pulseCfg?.advanceTick !== false) {
        working = { ...working, tick: prevTick + 1 };
      }

      if (pulseCfg?.setFacts && typeof pulseCfg.setFacts === "object" && !Array.isArray(pulseCfg.setFacts)) {
        const nextFacts: Record<string, JsonValue> = { ...working.facts };
        const nextVis: Record<string, FactVisibility> = { ...working.factVisibility };
        for (const [k, v] of Object.entries(pulseCfg.setFacts)) {
          nextFacts[k] = v;
          nextVis[k] = "public";
        }
        working = { ...working, facts: nextFacts, factVisibility: nextVis };
      }

      if (pulseCfg?.environmentEvent?.summary?.trim()) {
        const customEnvRes = evaluateAndApplyStorylets(
          working,
          [
            {
              id: `pulse.env.r${working.revision}.t${working.tick}`,
              name: "世界脉搏环境事件",
              enabled: true,
              repeatable: true,
              when: {},
              then: {
                summary: pulseCfg.environmentEvent.summary.trim(),
                visibilityLocationId: pulseCfg.environmentEvent.visibilityLocationId ?? "public",
              },
            },
          ],
          1,
          "storylet",
          false,
        );
        working = customEnvRes.state;
      }

      recordStepState(working);

      let firedHere: readonly TriggeredStoryletRecord[] = [];
      if (pulseCfg?.evaluateStorylets !== false && params.storylets.length > 0) {
        const maxSt = Math.max(1, Math.min(5, pulseCfg?.maxStoryletsPerTick ?? 2));
        // 逐个应用以便每个触发的 Storylet 都能记下精确前后快照与 beatTrace
        let loopState = currentState;
        const localFired: TriggeredStoryletRecord[] = [];
        for (let stepIdx = 0; stepIdx < maxSt; stepIdx++) {
          const single = evaluateAndApplyStorylets(loopState, params.storylets, 1);
          if (single.triggered.length === 0) break;
          const trig = single.triggered[0]!;
          const diff = humanizeArchDiff(loopState, single.state, params.arch);
          params.beatsTrace.push({
            beatIndex: params.beatsTrace.length + 1,
            phase: "world_pulse",
            actorId: "environment",
            summary: `⚡【叙事节拍 · ${trig.name}】${trig.summary}`,
            systemPrompt: node.scriptCode,
            projectedWorld: { tick: single.state.tick, triggeredStorylet: trig },
            coreEffects: [],
            openActions: [],
            status: "accepted",
            revisionBefore: loopState.revision,
            revisionAfter: single.state.revision,
            checks: [
              {
                code: "STORYLET_TRIGGER",
                label: `条件触发 · ${trig.name}`,
                status: "pass",
                detail:
                  trig.relocatedActors.length > 0
                    ? `触发并执行空间调度：${trig.relocatedActors.map((r) => `${r.actorId}(${r.fromLocationId}→${r.toLocationId})`).join(", ")}`
                    : "条件满足，已原子写入世界事件日志",
              },
            ],
            diff,
          });
          loopState = single.state;
          recordStepState(loopState);
          localFired.push(trig);
          allTriggeredStorylets.push(trig);
        }
        firedHere = localFired;
      }

      // 确保哪怕没升 revision 但 tick 变了，currentState 也更新为最新 tick
      currentState = working.revision > currentState.revision ? working : { ...currentState, tick: working.tick, facts: working.facts, factVisibility: working.factVisibility };
      if (params.intermediateStates.length > 0 && params.intermediateStates[params.intermediateStates.length - 1]!.revision === currentState.revision) {
        params.intermediateStates[params.intermediateStates.length - 1] = currentState;
      }

      params.nodeTrace.push({
        nodeId: node.id,
        role: "world_pulse",
        name: node.name,
        status: "done",
        durationMs: Math.round(performance.now() - t0),
        summary:
          firedHere.length > 0
            ? `推进至第 ${currentState.tick} 刻 · 触发 ${firedHere.length} 个 Storylet（${firedHere.map((f) => f.name).join("、")}）`
            : `推进至第 ${currentState.tick} 刻 · 当前无新满足条件的 Storylet`,
        detail: { tick: currentState.tick, triggeredStorylets: firedHere },
      });
      continue;
    }

    // 2. 有界场外焦点 NPC 自主行动（至多 1 人）
    if (node.role === "offscreen_agent") {
      if (!params.allowLlm || !params.runChat) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "offscreen_agent",
          name: node.name,
          status: "skipped",
          durationMs: 0,
          summary: "纯确定性移动步进不消耗场外 AI 调用",
        });
        continue;
      }
      const t0 = performance.now();
      const offscreenActors = currentState.actors.filter(
        (a) => a.locationId !== currentState.playerLocationId,
      );
      if (offscreenActors.length === 0) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "offscreen_agent",
          name: node.name,
          status: "done",
          durationMs: 0,
          summary: "全体角色均在玩家当前场景，本刻无场外角色",
        });
        continue;
      }

      const env = createControlledEnvironment(currentState.revision, currentState.revision + 67);
      const picked = invokeHook<
        Record<string, unknown>,
        { actorId?: string; locationId?: string; urgency?: number; reason?: string } | null
      >(node.scriptCode, {
        phase: "select",
        state: currentState,
        tick: currentState.tick ?? 0,
        playerLocationId: currentState.playerLocationId,
        offscreenActors,
        env,
      });

      const pickedActor = picked?.actorId
        ? offscreenActors.find((a) => a.actorId === picked.actorId)
        : undefined;

      if (!pickedActor) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "offscreen_agent",
          name: node.name,
          status: "done",
          durationMs: Math.round(performance.now() - t0),
          summary: "场外角色紧迫度均未达唤醒阈值（0 次模型调用）",
        });
        continue;
      }

      const originLoc = pickedActor.locationId;
      const savedPlayerActiveScene = currentState.activeScene;
      const scopedState = scopeStateToPhysicalLocation(currentState, originLoc);
      const coLocated = scopedState.activeScene?.presentActorIds ?? [pickedActor.actorId];
      const offPreview = dryRunArchitecturePreview(scopedState, params.arch, {
        actorId: pickedActor.actorId,
        playerInput: `（场外自主时刻：${picked?.reason ?? "审视自身处境与目标"}）`,
        ...(params.actorNames ? { actorNames: params.actorNames } : {}),
      });
      const connectedMods = new Set(
        offPreview.modules.filter((m) => m.enabled && m.connected).map((m) => m.moduleId),
      );
      const sysPrompt = fillNodePrompt(node.prompt ?? "", scopedState, coLocated, {
        selectedActor: pickedActor.actorId,
        worldTick: String(currentState.tick ?? 0),
        actorLocation: originLoc,
        playerLocation: currentState.playerLocationId,
        coLocatedActors: coLocated.join(", ") || pickedActor.actorId,
        allLocations: currentState.locations.join(", "),
        modulePrompts: buildModulePromptSection(params.arch.memoryModules, connectedMods),
      });

      const res = await params.runChat(
        node,
        [
          { role: "system", content: sysPrompt },
          {
            role: "user",
            content: JSON.stringify({
              selectedActor: pickedActor.actorId,
              urgencyReason: picked?.reason ?? "",
              currentLocation: originLoc,
              coLocatedActors: coLocated,
              availableLocations: currentState.locations,
              world: offPreview.assembledWorld,
            }),
          },
        ],
        params.abort ?? AbortSignal.timeout(90000),
      );
      params.calls.push(res.record);

      try {
        const parseEnv = createControlledEnvironment(currentState.revision, currentState.revision + 71);
        const rawDraft = invokeHook<Record<string, unknown>, OpenTurnDraft>(node.scriptCode, {
          phase: "parse",
          raw: res.text,
          normalizedRaw: softNormalizeRaw(res.text),
          actorId: pickedActor.actorId,
          locationId: originLoc,
          coLocatedActors: coLocated,
          state: scopedState,
          env: parseEnv,
        });

        const peersHere = coLocated.filter((id) => id !== pickedActor.actorId);
        const safeDraft: OpenTurnDraft = {
          primaryActor: pickedActor.actorId,
          kind: rawDraft.kind === "dialogue" && peersHere.length > 0 ? "dialogue" : "action",
          summary: String(rawDraft.summary || "").trim() || `${pickedActor.actorId} 在场外暗自盘算对策。`,
          // 场外铁律：强制 isPublic: false 且绝不包含不在该地点的 player 或远方角色
          isPublic: false,
          audience: Array.isArray(rawDraft.audience)
            ? [...new Set(rawDraft.audience.filter((id) => id !== "player" && peersHere.includes(id)))]
            : peersHere,
          witnesses: [],
          effects: Array.isArray(rawDraft.effects) ? rawDraft.effects : [],
        };

        const ran = executeOpenTurnDraft(scopedState, params.arch, safeDraft, "offscreen_agent", {
          origin: "offscreen",
          locationId: originLoc,
        });

        if (ran.turn.status === "accepted") {
          const restored = restorePlayerActiveScene(ran.turn.state, savedPlayerActiveScene);
          const diff = humanizeArchDiff(currentState, restored, params.arch);
          params.beatsTrace.push({
            beatIndex: params.beatsTrace.length + 1,
            phase: "offscreen_agent",
            actorId: pickedActor.actorId,
            originLocationId: originLoc,
            summary: `🕵️【场外自治 @ ${originLoc}】${safeDraft.summary}`,
            systemPrompt: sysPrompt,
            projectedWorld: offPreview.assembledWorld,
            coreEffects: ran.coreEffects,
            openActions: ran.openActions,
            status: "accepted",
            revisionBefore: currentState.revision,
            revisionAfter: restored.revision,
            checks: ran.checks,
            diff,
          });
          recordStepState(restored);
          const actorCn = params.actorNames?.[pickedActor.actorId] ?? pickedActor.actorId;
          const afterLoc = restored.actors.find((a) => a.actorId === pickedActor.actorId)?.locationId ?? originLoc;
          params.nodeTrace.push({
            nodeId: node.id,
            role: "offscreen_agent",
            name: node.name,
            status: "done",
            durationMs: Math.round(performance.now() - t0),
            summary:
              afterLoc !== originLoc
                ? `唤醒场外「${actorCn}」：由 ${originLoc} 自主移动至 ${afterLoc}`
                : `唤醒场外「${actorCn}」(@ ${originLoc}) 执行私密行动`,
            detail: { actorId: pickedActor.actorId, from: originLoc, to: afterLoc, reason: picked?.reason },
          });
        } else {
          params.nodeTrace.push({
            nodeId: node.id,
            role: "offscreen_agent",
            name: node.name,
            status: "rejected",
            durationMs: Math.round(performance.now() - t0),
            summary: `场外行动被规则护栏拦截 [${ran.turn.errorCode}]：${ran.turn.message}`,
          });
        }
      } catch (err) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "offscreen_agent",
          name: node.name,
          status: "skipped",
          durationMs: Math.round(performance.now() - t0),
          summary: `场外行动解析跳过：${(err as Error).message}`,
        });
      }
      continue;
    }

    // 3. 可选的宏观世界导演 AI
    if (node.role === "world_director") {
      if (!params.allowLlm || !params.runChat) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "world_director",
          name: node.name,
          status: "skipped",
          durationMs: 0,
          summary: "纯确定性步进不调用世界导演 AI",
        });
        continue;
      }
      const t0 = performance.now();
      const env = createControlledEnvironment(currentState.revision, currentState.revision + 73);
      const shouldRun = invokeHook<Record<string, unknown>, unknown>(node.scriptCode, {
        phase: "should_run",
        state: currentState,
        tick: currentState.tick ?? 0,
        env,
      });
      if (!shouldRun) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "world_director",
          name: node.name,
          status: "skipped",
          durationMs: 0,
          summary: "按节点频率策略本刻静默",
        });
        continue;
      }

      const macroWorld = {
        revision: currentState.revision,
        tick: currentState.tick ?? 0,
        playerLocationId: currentState.playerLocationId,
        locations: currentState.locations,
        facts: currentState.facts,
        attractors: currentState.attractors.map((a) => ({ id: a.attractorId, status: a.status })),
        actors: currentState.actors.map((a) => ({
          actorId: a.actorId,
          locationId: a.locationId,
          homeLocationId: a.homeLocationId,
          emotion: a.mind.emotion,
          activeGoals: a.mind.goals.filter((g) => g.status === "active").map((g) => g.text),
        })),
        recentEvents: currentState.eventLog.slice(-5).map((e) => ({
          revision: e.revision,
          actor: e.primaryActorId,
          public: e.public,
          summary: e.summary,
        })),
      };

      const sysPrompt = fillNodePrompt(node.prompt ?? "", currentState, currentState.activeScene?.presentActorIds ?? [], {
        worldTick: String(currentState.tick ?? 0),
        playerLocation: currentState.playerLocationId,
        modulePrompts: "",
      });

      const res = await params.runChat(
        node,
        [
          { role: "system", content: sysPrompt },
          { role: "user", content: JSON.stringify({ macroWorld }) },
        ],
        params.abort ?? AbortSignal.timeout(90000),
      );
      params.calls.push(res.record);

      try {
        const dirDecision = invokeHook<
          Record<string, unknown>,
          {
            action?: "intervene" | "hold";
            reason?: string;
            summary?: string;
            visibilityLocationId?: string;
            relocateActor?: { actorId: string; toLocationId: string } | null;
            nudgeMind?: { actorId: string; goalText?: string; emotion?: string } | null;
            setFacts?: Record<string, JsonValue>;
          }
        >(node.scriptCode, {
          phase: "parse",
          raw: res.text,
          normalizedRaw: softNormalizeRaw(res.text),
          state: currentState,
          env,
        });

        if (!dirDecision || dirDecision.action !== "intervene" || !dirDecision.summary?.trim()) {
          params.nodeTrace.push({
            nodeId: node.id,
            role: "world_director",
            name: node.name,
            status: "done",
            durationMs: Math.round(performance.now() - t0),
            summary: `保持节奏（${dirDecision?.reason ?? "无需强行干预"}）`,
          });
          continue;
        }

        const dirStorylet: StoryletSpec = {
          id: `director.beat.r${currentState.revision}`,
          name: "世界导演动态控场",
          enabled: true,
          repeatable: true,
          when: {},
          then: {
            summary: dirDecision.summary.trim(),
            visibilityLocationId: dirDecision.visibilityLocationId ?? "public",
            ...(dirDecision.setFacts ? { setFacts: dirDecision.setFacts } : {}),
            ...(dirDecision.relocateActor ? { relocateActors: [dirDecision.relocateActor] } : {}),
            ...(dirDecision.nudgeMind
              ? {
                  actorMindUpdates: [
                    {
                      actorId: dirDecision.nudgeMind.actorId,
                      ...(dirDecision.nudgeMind.goalText
                        ? {
                            addGoal: {
                              goalId: `goal.director.r${currentState.revision}.${dirDecision.nudgeMind.actorId}`,
                              text: dirDecision.nudgeMind.goalText,
                            },
                          }
                        : {}),
                      ...(dirDecision.nudgeMind.emotion ? { emotion: dirDecision.nudgeMind.emotion } : {}),
                    },
                  ],
                }
              : {}),
          },
        };

        const appliedDir = evaluateAndApplyStorylets(
          currentState,
          [dirStorylet],
          1,
          "world_director",
          false,
        );
        const diff = humanizeArchDiff(currentState, appliedDir.state, params.arch);
        params.beatsTrace.push({
          beatIndex: params.beatsTrace.length + 1,
          phase: "world_director",
          actorId: "environment",
          summary: `🎭【世界导演】${dirDecision.summary.trim()}`,
          systemPrompt: sysPrompt,
          projectedWorld: macroWorld,
          coreEffects: [],
          openActions: [],
          status: "accepted",
          revisionBefore: currentState.revision,
          revisionAfter: appliedDir.state.revision,
          checks: [
            {
              code: "WORLD_DIRECTOR_BEAT",
              label: "宏观世界导演控场",
              status: "pass",
              detail: dirDecision.reason ?? "已原子注入动态世界节拍",
            },
          ],
          diff,
        });
        recordStepState(appliedDir.state);
        params.nodeTrace.push({
          nodeId: node.id,
          role: "world_director",
          name: node.name,
          status: "done",
          durationMs: Math.round(performance.now() - t0),
          summary: `导演干预：${dirDecision.summary.trim().slice(0, 36)}`,
          detail: { reason: dirDecision.reason },
        });
      } catch (err) {
        params.nodeTrace.push({
          nodeId: node.id,
          role: "world_director",
          name: node.name,
          status: "skipped",
          durationMs: Math.round(performance.now() - t0),
          summary: `导演输出解析跳过：${(err as Error).message}`,
        });
      }
    }
  }

  return {
    state: currentState,
    triggeredStorylets: allTriggeredStorylets,
  };
}

/**
 * 独立推演一步世界脉搏（用于玩家跨场景移动时的零延迟 Storylet 结算，或工作台/调试模式手动推进 `+1 世界时刻`）。
 */
export async function runStandaloneWorldPulse(
  settings: ModelSettings,
  state: WorldState,
  arch: ArchitectureBlueprint,
  options?: {
    storylets?: readonly StoryletSpec[];
    allowLlm?: boolean;
    alreadyAdvancedTick?: boolean;
    chat?: OpenChatFn;
    actorNames?: Readonly<Record<string, string>>;
    signal?: AbortSignal;
  },
): Promise<{
  readonly state: WorldState;
  readonly intermediateStates: readonly WorldState[];
  readonly triggeredStorylets: readonly TriggeredStoryletRecord[];
  readonly nodeTrace: readonly OpenNodeTrace[];
  readonly beats: readonly OpenBeatTrace[];
  readonly calls: readonly CallRecord[];
  readonly totalDiff: readonly StateDiffEntry[];
}> {
  const topo = analyzeTopology(arch);
  const comNode = arch.pipelineNodes.find((n) => n.role === "committer");
  const actorNode = arch.pipelineNodes.find((n) => n.role === "actor_turn");
  const nodeTrace: OpenNodeTrace[] = [];
  const beats: OpenBeatTrace[] = [];
  const calls: CallRecord[] = [];
  const intermediateStates: WorldState[] = [];
  const allowLlm = options?.allowLlm !== false;
  const runChat = allowLlm ? (options?.chat ?? makeOpenChat(settings)) : undefined;

  // 若当前架构没有任何启用且连接的 world_pulse 节点（如 minimal 预设），在显式推进时仍做一次基础 Storylets 评估
  const hasConnectedPulse = arch.pipelineNodes.some(
    (n) =>
      n.role === "world_pulse" &&
      n.enabled &&
      (!(comNode ?? actorNode) || topo.canReachStructural((comNode ?? actorNode)!.id, n.id)),
  );

  let workingState = state;
  const allTriggered: TriggeredStoryletRecord[] = [];

  if (!hasConnectedPulse) {
    if (!options?.alreadyAdvancedTick) {
      workingState = { ...workingState, tick: (workingState.tick ?? 0) + 1 };
    }
    if (options?.storylets && options.storylets.length > 0) {
      const stRes = evaluateAndApplyStorylets(workingState, options.storylets, 2);
      workingState = stRes.state;
      allTriggered.push(...stRes.triggered);
      if (workingState.revision !== state.revision) {
        intermediateStates.push(workingState);
      }
    }
  }

  const ran = await executeWorldOrchestrationNodes({
    initialState: workingState,
    arch,
    topo,
    anchorNodeId: (comNode ?? actorNode)?.id,
    storylets: options?.storylets ?? [],
    allowLlm,
    alreadyAdvancedTick: !hasConnectedPulse ? true : options?.alreadyAdvancedTick,
    runChat,
    abort: options?.signal ?? AbortSignal.timeout(90000),
    actorNames: options?.actorNames,
    nodeTrace,
    beatsTrace: beats,
    calls,
    intermediateStates,
  });

  allTriggered.push(...ran.triggeredStorylets);
  const totalDiff = humanizeArchDiff(state, ran.state, arch);

  return {
    state: ran.state,
    intermediateStates,
    triggeredStorylets: allTriggered,
    nodeTrace,
    beats,
    calls,
    totalDiff,
  };
}

export async function runOpenArchitectureTurn(
  settings: ModelSettings,
  state: WorldState,
  playerInput: string,
  arch: ArchitectureBlueprint,
  options?: {
    signal?: AbortSignal;
    chat?: OpenChatFn;
    actorNames?: Readonly<Record<string, string>>;
    preferredActorId?: ActorId;
    /** Only an explicit whisper restricts who hears the exchange. */
    privateTo?: ActorId;
    storylets?: readonly StoryletSpec[];
  },
): Promise<OpenRunResult> {
  validateArchitectureBlueprint(arch);
  const runChat = options?.chat ?? makeOpenChat(settings);
  const abort = options?.signal ?? AbortSignal.timeout(120000);
  const present = actorsHere(state);
  if (present.length === 0) throw new Error("当前场景没有在场角色，请先前往有角色的场景");
  const line = playerInput.trimStart();
  const privateTo = options?.privateTo;
  const direct = privateTo ?? options?.preferredActorId ?? (present.length === 1 ? present[0] :
    present.find(id => {
      const name = options?.actorNames?.[id];
      return name && line.startsWith(name) && /^[，,：:！!？?\s]|^$/.test(line.slice(name.length));
    }));
  if (direct && !present.includes(direct)) throw new Error("对话对象不在当前场景，请重新选择");

  const topo = analyzeTopology(arch);
  const nodeById = new Map(arch.pipelineNodes.map((n) => [n.id, n]));
  const actorNode = arch.pipelineNodes.find((n) => n.role === "actor_turn" && n.enabled)!;

  const calls: CallRecord[] = [];
  const nodeTrace: OpenNodeTrace[] = [];
  const beatsTrace: OpenBeatTrace[] = [];
  const turns: KernelTurnResult[] = [];
  const intermediateStates: WorldState[] = [];
  const runtimeOutputs: Record<string, unknown> = {};

  let selectedActor: ActorId = matchActorByName(
    playerInput,
    present,
    options?.actorNames,
    direct,
  );
  let plannedBeats: Array<{ actorId: ActorId; beat: string; tone: string; notes: string }> = [
    { actorId: selectedActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" },
  ];

  // 第一阶段：按拓扑顺序执行位于 actor_turn 上游且与 actor_turn 连通的所有前置节点
  for (const nid of topo.topoOrder) {
    if (nid === actorNode.id) break;
    const node = nodeById.get(nid);
    if (!node) continue;
    if (!topo.canReachStructural(node.id, actorNode.id)) continue;

    if (node.role === "context_assembler") {
      const preview = dryRunArchitecturePreview(state, arch, {
        actorId: selectedActor,
        playerInput,
        ...(options?.actorNames ? { actorNames: options.actorNames } : {}),
      });
      const wiredCount = preview.modules.filter((m) => m.enabled && m.connected).length;
      runtimeOutputs[node.id] = preview.assembledWorld;
      nodeTrace.push({
        nodeId: node.id,
        role: "context_assembler",
        name: node.name,
        status: node.enabled ? "done" : "skipped",
        durationMs: 0,
        summary: `连线汇入 ${wiredCount}/${arch.memoryModules.length} 个记忆模块 (~${preview.totalTokens}t)`,
      });
      continue;
    }

    if (node.role === "js_processor") {
      if (!node.enabled) {
        nodeTrace.push({ nodeId: node.id, role: "js_processor", name: node.name, status: "skipped", durationMs: 0, summary: "已旁路 JS 处理节点" });
        continue;
      }
      const t0 = performance.now();
      const incoming = Object.fromEntries(
        topo.incomingSources(node.id).filter((s) => s in runtimeOutputs).map((s) => [s, runtimeOutputs[s]]),
      );
      const env = createControlledEnvironment(state.revision, state.revision + 9);
      const out = invokeHook<Record<string, unknown>, unknown>(node.scriptCode, {
        state,
        actorId: selectedActor,
        playerInput,
        presentActors: present,
        inputs: incoming,
        env,
      });
      runtimeOutputs[node.id] = out;
      nodeTrace.push({
        nodeId: node.id,
        role: "js_processor",
        name: node.name,
        status: "done",
        durationMs: Math.round(performance.now() - t0),
        summary: "已执行 JS 数据变换并传向下游连线",
      });
      continue;
    }

    if (node.role === "router") {
      const t0 = performance.now();
      let rawOut = "";
      let normOut = "";
      if (node.enabled && !direct) {
        const pubWorld = projectSystemWorld(state, DEFAULT_CONTEXT, "public");
        const sys = fillNodePrompt(node.prompt ?? "", state, present, { playerInput, modulePrompts: "" });
        const res = await runChat(
          node,
          [
            { role: "system", content: sys },
            { role: "user", content: JSON.stringify({ playerInput, world: pubWorld }) },
          ],
          abort,
        );
        calls.push(res.record);
        rawOut = res.text;
        normOut = softNormalizeRaw(res.text);
      }
      const env = createControlledEnvironment(state.revision, state.revision + 3);
      const routed = invokeHook<Record<string, unknown>, { selectedActor?: string; reason?: string }>(
        node.scriptCode,
        {
          aiEnabled: Boolean(node.enabled && !direct),
          rawOutput: rawOut,
          normalizedRaw: normOut,
          playerInput,
          presentActors: present,
          actorNames: options?.actorNames ?? {},
          env,
        },
      );
      if (direct) {
        selectedActor = direct;
      } else if (routed?.selectedActor && present.includes(routed.selectedActor)) {
        selectedActor = routed.selectedActor;
      }
      plannedBeats = [{ actorId: selectedActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" }];
      runtimeOutputs[node.id] = { selectedActor, reason: routed?.reason };
      nodeTrace.push({
        nodeId: node.id,
        role: "router",
        name: node.name,
        status: node.enabled ? "done" : "skipped",
        durationMs: Math.round(performance.now() - t0),
        summary: `${options?.actorNames?.[selectedActor] ?? selectedActor}（${routed?.reason ?? "选角完成"}）`,
      });
      continue;
    }

    if (node.role === "director") {
      const t0 = performance.now();
      if (direct) {
        nodeTrace.push({ nodeId: node.id, role: node.role, name: node.name, status: "skipped",
          durationMs: 0, summary: privateTo ? "私聊，仅对方听见并回应" : "由指定角色回应，其他在场者可听见" });
        continue;
      }
      let rawOut = "";
      let normOut = "";
      const maxBeats = Math.min(4, Math.max(1, node.maxBeats ?? 3));
      if (node.enabled) {
        const sharedWorld = projectSystemWorld(state, DEFAULT_CONTEXT, "public");
        const sys = fillNodePrompt(node.prompt ?? "", state, present, {
          playerInput,
          selectedActor,
          maxBeats: String(maxBeats),
          modulePrompts: "",
        });
        const res = await runChat(
          node,
          [
            { role: "system", content: sys },
            { role: "user", content: JSON.stringify({ playerInput, selectedActor, world: sharedWorld }) },
          ],
          abort,
        );
        calls.push(res.record);
        rawOut = res.text;
        normOut = softNormalizeRaw(res.text);
      }
      const env = createControlledEnvironment(state.revision, state.revision + 5);
      const dirOut = invokeHook<
        Record<string, unknown>,
        { beats?: Array<{ actorId: string; beat: string; tone?: string; notes?: string }> }
      >(node.scriptCode, {
        aiEnabled: node.enabled,
        rawOutput: rawOut,
        normalizedRaw: normOut,
        selectedActor,
        presentActors: present,
        maxBeats,
        env,
      });
      if (Array.isArray(dirOut?.beats) && dirOut.beats.length > 0) {
        plannedBeats = dirOut.beats.slice(0, maxBeats).map((b) => ({
          actorId: present.includes(b.actorId) ? b.actorId : selectedActor,
          beat: String(b.beat || "回应玩家"),
          tone: String(b.tone || ""),
          notes: String(b.notes || ""),
        }));
      }
      runtimeOutputs[node.id] = { beats: plannedBeats };
      nodeTrace.push({
        nodeId: node.id,
        role: "director",
        name: node.name,
        status: node.enabled ? "done" : "skipped",
        durationMs: Math.round(performance.now() - t0),
        summary: node.enabled
          ? `编排 ${plannedBeats.length} 拍：${plannedBeats.map((b) => options?.actorNames?.[b.actorId] ?? b.actorId).join(" → ")}`
          : "已跳过多拍导演，采用单拍直回",
      });
      continue;
    }

    if (node.role === "custom_llm") {
      if (!node.enabled) {
        nodeTrace.push({ nodeId: node.id, role: "custom_llm", name: node.name, status: "skipped", durationMs: 0, summary: "已旁路自定义 AI 节点" });
        continue;
      }
      const t0 = performance.now();
      const preview = dryRunArchitecturePreview(state, arch, { actorId: selectedActor, playerInput });
      const incoming = Object.fromEntries(
        topo.incomingSources(node.id).filter((s) => s in runtimeOutputs).map((s) => [s, runtimeOutputs[s]]),
      );
      const sys = fillNodePrompt(node.prompt ?? "", state, present, {
        playerInput,
        selectedActor,
        modulePrompts: "",
      });
      const res = await runChat(
        node,
        [
          { role: "system", content: sys },
          {
            role: "user",
            content: JSON.stringify({
              playerInput,
              selectedActor,
              world: preview.assembledWorld,
              upstream: incoming,
            }),
          },
        ],
        abort,
      );
      calls.push(res.record);
      const env = createControlledEnvironment(state.revision, state.revision + 21);
      const parsedCustom = invokeHook<Record<string, unknown>, unknown>(node.scriptCode, {
        raw: res.text,
        normalizedRaw: softNormalizeRaw(res.text),
        actorId: selectedActor,
        playerInput,
        presentActors: present,
        state,
        env,
      });
      runtimeOutputs[node.id] = parsedCustom;
      nodeTrace.push({
        nodeId: node.id,
        role: "custom_llm",
        name: node.name,
        status: "done",
        durationMs: Math.round(performance.now() - t0),
        summary: `自定义推理完成，结果已注入下游连线`,
        detail: { output: parsedCustom },
      });
    }
  }

  // 第二阶段：核心角色演绎节点 actor_turn
  const maxRetries = Math.min(3, Math.max(0, actorNode.maxRetries ?? 1));
  let currentState = state;
  const priorBeats: Array<{ actorId: ActorId; summary: string }> = [];
  const tActor = performance.now();

  // 汇总连向 actor_turn 的所有自定义节点输出（custom_llm / js_processor）
  const customUpstreamForActor: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(runtimeOutputs)) {
    const n = nodeById.get(k);
    if (n && (n.role === "custom_llm" || n.role === "js_processor") && topo.canReachEnabled(k, actorNode.id)) {
      customUpstreamForActor[k] = v;
    }
  }

  for (let i = 0; i < plannedBeats.length; i++) {
    const beat = plannedBeats[i]!;
    if (!actorsHere(currentState).includes(beat.actorId)) continue;
    const preview = dryRunArchitecturePreview(currentState, arch, {
      actorId: beat.actorId,
      playerInput,
      ...(options?.actorNames ? { actorNames: options.actorNames } : {}),
    });

    const userObj: Record<string, unknown> = {
      playerInput,
      selectedActor: beat.actorId,
      direction: beat,
      priorBeats,
      world: preview.assembledWorld,
      ...(Object.keys(customUpstreamForActor).length > 0 ? { upstream: customUpstreamForActor } : {}),
    };

    const actorPrompt = preview.systemPrompt + "\n本轮对话限于当前场景，isPublic 必须为 false。"
      + (privateTo || present.length === 1 ? "只有你与玩家听见，audience 仅含 player，witnesses 为空。"
        : "在场的人都听得见你和玩家的话。即使玩家点名，也只是请你回答。")
      + "不要替其他人说话或改写他们的内心。";
    const messages: Array<{ role: "system" | "user"; content: string }> = [
      { role: "system", content: actorPrompt },
      { role: "user", content: JSON.stringify(userObj) },
    ];

    let execOut: ReturnType<typeof executeOpenTurnDraft> | null = null;
    let parsedOpenDraft: OpenTurnDraft | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      const res = await runChat(actorNode, messages, abort);
      calls.push(res.record);
      try {
        const env = createControlledEnvironment(currentState.revision, currentState.revision + 29);
        const draftObj = invokeHook<Record<string, unknown>, OpenTurnDraft>(actorNode.scriptCode, {
          raw: res.text,
          normalizedRaw: softNormalizeRaw(res.text),
          actorId: beat.actorId,
          playerInput,
          presentActors: present,
          state: currentState,
          upstream: customUpstreamForActor,
          env,
        });
        if (!draftObj || typeof draftObj !== "object") {
          throw new Error("actor_turn 解析脚本未返回有效提案对象");
        }
        if (draftObj.primaryActor !== beat.actorId) {
          throw new Error(`必须以角色 ${beat.actorId} 回应，却输出了 ${draftObj.primaryActor}`);
        }
        parsedOpenDraft = draftObj;
        const ran = executeOpenTurnDraft(currentState, arch, draftObj, "actor_turn", {
          conversation: { input: playerInput, scope: privateTo ? "private" : "scene" },
        });
        execOut = ran;
        if (ran.turn.status === "accepted") break;
        messages.push({
          role: "user",
          content: `提案未通过确定性护栏（${ran.turn.errorCode}）：${ran.turn.message}。请修正后重新输出。`,
        });
      } catch (err) {
        messages.push({
          role: "user",
          content: `输出解析或校验失败：${(err as Error).message}。请按格式重新输出。`,
        });
      }
    }

    if (!execOut || !parsedOpenDraft) {
      throw new Error(`角色 ${beat.actorId} 未能生成合法回应`);
    }

    turns.push(execOut.turn);
    beatsTrace.push({
      beatIndex: i + 1,
      phase: "actor_turn",
      actorId: beat.actorId,
      summary: parsedOpenDraft.summary,
      systemPrompt: actorPrompt,
      projectedWorld: preview.assembledWorld,
      coreEffects: execOut.coreEffects,
      openActions: execOut.openActions,
      status: execOut.turn.status,
      revisionBefore: currentState.revision,
      revisionAfter: execOut.turn.revision,
      ...(execOut.turn.status === "rejected"
        ? { errorCode: execOut.turn.errorCode, errorMessage: execOut.turn.message }
        : {}),
      checks: execOut.checks,
      diff: execOut.diff,
    });

    if (execOut.turn.status !== "accepted") break;
    currentState = execOut.turn.state;
    intermediateStates.push(currentState);
    priorBeats.push({ actorId: beat.actorId, summary: parsedOpenDraft.summary });
  }

  const anyAccepted = turns.some((t) => t.status === "accepted");
  const rejectedTurn = turns.find((t) => t.status === "rejected");

  nodeTrace.push({
    nodeId: actorNode.id,
    role: "actor_turn",
    name: actorNode.name,
    status: rejectedTurn && !anyAccepted ? "rejected" : "done",
    durationMs: Math.round(performance.now() - tActor),
    summary: `执行 ${beatsTrace.length} 拍演绎`,
  });

  // 第三阶段：位于 actor_turn 下游的已连接 reflector 节点
  const reflectorNodes = arch.pipelineNodes.filter(
    (n) => n.role === "reflector" && topo.canReachStructural(actorNode.id, n.id),
  );
  for (const reflectorNode of reflectorNodes) {
    if (reflectorNode.enabled && anyAccepted) {
      const tRef = performance.now();
      const targetActor = priorBeats[priorBeats.length - 1]?.actorId ?? selectedActor;
      const refPreview = dryRunArchitecturePreview(currentState, arch, {
        actorId: targetActor,
        playerInput,
      });
      const connectedMods = new Set(
        refPreview.modules.filter((m) => m.enabled && m.connected).map((m) => m.moduleId),
      );
      const sys = fillNodePrompt(reflectorNode.prompt ?? "", currentState, present, {
        playerInput,
        selectedActor: targetActor,
        modulePrompts: buildModulePromptSection(arch.memoryModules, connectedMods),
      });

      const refRes = await runChat(
        reflectorNode,
        [
          { role: "system", content: sys },
          {
            role: "user",
            content: JSON.stringify({
              playerInput,
              selectedActor: targetActor,
              justHappened: priorBeats,
              world: refPreview.assembledWorld,
            }),
          },
        ],
        abort,
      );
      calls.push(refRes.record);

      try {
        const env = createControlledEnvironment(currentState.revision, currentState.revision + 31);
        const refDraft = invokeHook<Record<string, unknown>, OpenTurnDraft>(reflectorNode.scriptCode, {
          raw: refRes.text,
          normalizedRaw: softNormalizeRaw(refRes.text),
          actorId: targetActor,
          playerInput,
          presentActors: present,
          state: currentState,
          env,
        });
        if (refDraft && Array.isArray(refDraft.effects) && refDraft.effects.length > 0) {
          if (refDraft.primaryActor !== targetActor) throw new Error("不能替其他角色写入反思");
          const refExec = executeOpenTurnDraft(currentState, arch, limitConversation(refDraft, [targetActor], true), "reflector");
          if (refExec.turn.status === "accepted") {
            beatsTrace.push({
              beatIndex: beatsTrace.length + 1,
              phase: "reflector",
              actorId: targetActor,
              summary: `【反思整合】${refDraft.summary}`,
              systemPrompt: sys,
              projectedWorld: refPreview.assembledWorld,
              coreEffects: refExec.coreEffects,
              openActions: refExec.openActions,
              status: "accepted",
              revisionBefore: currentState.revision,
              revisionAfter: refExec.turn.revision,
              checks: refExec.checks,
              diff: refExec.diff,
            });
            currentState = refExec.turn.state;
            intermediateStates.push(currentState);
            nodeTrace.push({
              nodeId: reflectorNode.id,
              role: "reflector",
              name: reflectorNode.name,
              status: "done",
              durationMs: Math.round(performance.now() - tRef),
              summary: `已自动整合 ${refDraft.effects.length} 项记忆动作`,
            });
          } else {
            nodeTrace.push({
              nodeId: reflectorNode.id,
              role: "reflector",
              name: reflectorNode.name,
              status: "rejected",
              durationMs: Math.round(performance.now() - tRef),
              summary: `反思动作被拦截：${refExec.turn.errorCode}`,
            });
          }
        } else {
          nodeTrace.push({
            nodeId: reflectorNode.id,
            role: "reflector",
            name: reflectorNode.name,
            status: "done",
            durationMs: Math.round(performance.now() - tRef),
            summary: "本轮无需额外记忆提炼",
          });
        }
      } catch (err) {
        nodeTrace.push({
          nodeId: reflectorNode.id,
          role: "reflector",
          name: reflectorNode.name,
          status: "skipped",
          durationMs: Math.round(performance.now() - tRef),
          summary: `跳过反思：${(err as Error).message}`,
        });
      }
    } else if (!reflectorNode.enabled) {
      nodeTrace.push({
        nodeId: reflectorNode.id,
        role: "reflector",
        name: reflectorNode.name,
        status: "skipped",
        durationMs: 0,
        summary: "未启用回合后反思",
      });
    }
  }

  // 第四阶段：已连接的 validator 与 committer 轨迹汇总
  for (const valNode of arch.pipelineNodes.filter((n) => n.role === "validator")) {
    const connected = topo.canReachStructural(actorNode.id, valNode.id);
    nodeTrace.push({
      nodeId: valNode.id,
      role: "validator",
      name: valNode.name,
      status: !valNode.enabled || !connected ? "skipped" : rejectedTurn ? "rejected" : "done",
      durationMs: 0,
      summary: !connected
        ? "未连线接入主干，已跳过"
        : !valNode.enabled
          ? "已关闭护栏"
          : rejectedTurn
            ? `拦截 [${rejectedTurn.errorCode}]：${rejectedTurn.message}`
            : "内置铁律与自举模块护栏全部通过",
    });
  }

  const preWorldDiff = humanizeArchDiff(state, currentState, arch);
  const comNode = arch.pipelineNodes.find((n) => n.role === "committer");
  if (comNode) {
    nodeTrace.push({
      nodeId: comNode.id,
      role: "committer",
      name: comNode.name,
      status: anyAccepted ? "done" : "rejected",
      durationMs: 0,
      summary: anyAccepted
        ? `提交 r${state.revision} → r${currentState.revision}（主对话变更 ${preWorldDiff.length} 项）`
        : `原子回滚，保持 r${state.revision}`,
    });
  }

  let triggeredStorylets: readonly TriggeredStoryletRecord[] = [];
  if (anyAccepted) {
    const worldRes = await executeWorldOrchestrationNodes({
      initialState: currentState,
      arch,
      topo,
      anchorNodeId: (comNode ?? actorNode).id,
      storylets: options?.storylets ?? [],
      allowLlm: true,
      runChat,
      abort,
      actorNames: options?.actorNames,
      nodeTrace,
      beatsTrace,
      calls,
      intermediateStates,
    });
    currentState = worldRes.state;
    triggeredStorylets = worldRes.triggeredStorylets;
  }

  const totalDiff = humanizeArchDiff(state, currentState, arch);

  const finalTurn: KernelTurnResult = anyAccepted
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
    turn: finalTurn,
    turns,
    nodeTrace,
    beats: beatsTrace,
    calls,
    totalDiff,
    intermediateStates,
    triggeredStorylets,
  };
}

/**
 * 时光分叉 A/B 平行对照实验。
 */
export async function runParallelAbFork(
  settings: ModelSettings,
  frozenState: WorldState,
  playerInput: string,
  archA: ArchitectureBlueprint,
  archB: ArchitectureBlueprint,
  options?: {
    dryRunOnly?: boolean;
    actorId?: ActorId;
    chat?: OpenChatFn;
    actorNames?: Readonly<Record<string, string>>;
  },
) {
  const previewOpts = {
    playerInput,
    ...(options?.actorId ? { actorId: options.actorId } : {}),
    ...(options?.actorNames ? { actorNames: options.actorNames } : {}),
  };
  const previewA = dryRunArchitecturePreview(frozenState, archA, previewOpts);
  const previewB = dryRunArchitecturePreview(frozenState, archB, previewOpts);

  if (options?.dryRunOnly) {
    return {
      baseRevision: frozenState.revision,
      playerInput,
      dryRunOnly: true,
      branchA: { archName: archA.name, preview: previewA, run: null },
      branchB: { archName: archB.name, preview: previewB, run: null },
    };
  }

  const runOpts = {
    ...(options?.chat ? { chat: options.chat } : {}),
    ...(options?.actorNames ? { actorNames: options.actorNames } : {}),
    ...(options?.actorId ? { preferredActorId: options.actorId } : {}),
  };

  const [runA, runB] = await Promise.all([
    runOpenArchitectureTurn(settings, frozenState, playerInput, archA, runOpts),
    runOpenArchitectureTurn(settings, frozenState, playerInput, archB, runOpts),
  ]);

  return {
    baseRevision: frozenState.revision,
    playerInput,
    dryRunOnly: false,
    branchA: {
      archName: archA.name,
      preview: previewA,
      run: {
        status: runA.turn.status,
        llmCalls: runA.calls.length,
        durationMs: runA.calls.reduce((acc, c) => acc + c.durationMs, 0),
        beats: runA.beats,
        nodeTrace: runA.nodeTrace,
        totalDiff: runA.totalDiff,
        ...(runA.turn.status === "rejected" ? { errorCode: runA.turn.errorCode, message: runA.turn.message } : {}),
      },
    },
    branchB: {
      archName: archB.name,
      preview: previewB,
      run: {
        status: runB.turn.status,
        llmCalls: runB.calls.length,
        durationMs: runB.calls.reduce((acc, c) => acc + c.durationMs, 0),
        beats: runB.beats,
        nodeTrace: runB.nodeTrace,
        totalDiff: runB.totalDiff,
        ...(runB.turn.status === "rejected" ? { errorCode: runB.turn.errorCode, message: runB.turn.message } : {}),
      },
    },
  };
}
