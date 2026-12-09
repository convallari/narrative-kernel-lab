import { chatCompletion } from "../lab/gateway.ts";
import type { CallRecord, ModelSettings } from "../lab/types.ts";
import {
  aiNodeConfig,
  contextConfig,
  requireKernelNode,
  validateKernelConfig,
  type KernelConfig,
  type KernelNodeType,
  type ParseNodeConfig,
} from "../core/kernel-config.ts";
import type { ActorId, WorldState } from "../core/types.ts";
import type { ExtraApply, ExtraValidate } from "../core/engine.ts";
import {
  applyPlaceholders,
  buildTemplateVars,
  defaultDirectorPrompt,
  defaultRouterPrompt,
  defaultSystemPrompt,
  projectActorWorld,
  projectSystemWorld,
} from "./intent-prompt.ts";
import { normalizeModelOutput, preprocessModelText } from "./intent-parse.ts";
import { parseIntentDraft } from "./intent-adapter.ts";
import { runKernelTurn, type KernelTurnResult } from "./turn.ts";
import { computeStateDiff, explainTurn, type AdjudicationCheck, type StateDiffEntry } from "./explain.ts";
import type { IntentDraft } from "./intent.ts";
import type { ExtensionModule } from "../extensions/extension-points.ts";
import {
  createControlledEnvironment,
  runApplyExtensions,
  runParseExtensions,
  runProjectExtensions,
  runPromptExtensions,
  runValidateExtensions,
  type ExtensionExecutionRecord,
} from "../extensions/run-extensions.ts";

export interface StageTraceEntry {
  readonly stage: KernelNodeType;
  readonly nodeId: string;
  readonly title: string;
  readonly status: "done" | "rejected" | "skipped";
  readonly summary: string;
  readonly detail: Record<string, unknown>;
}

export interface BeatTraceEntry {
  readonly beatIndex: number;
  readonly actorId: ActorId;
  readonly nodeId: string;
  readonly direction: DirectorBeat;
  readonly systemPrompt: string;
  readonly projectedWorld: Record<string, unknown>;
  readonly rawResponses: readonly string[];
  readonly draft: IntentDraft;
  readonly status: "accepted" | "rejected";
  readonly revisionBefore: number;
  readonly revisionAfter: number;
  readonly errorCode?: string | undefined;
  readonly errorMessage?: string | undefined;
  readonly checks: readonly AdjudicationCheck[];
  readonly diff: readonly StateDiffEntry[];
}

export interface GraphRunTrace {
  /** 每个节点的真实输出，键为节点 id；ai 节点为各节拍 IntentDraft 数组。 */
  nodeOutput: Record<string, unknown>;
  /** 本回合全部 LLM 调用记录（router/director/ai，含重试）。 */
  calls: CallRecord[];
  /** 8 阶段透明执行记录（输入→记忆投影→选角→导演→角色多拍→解析→校验→提交）。 */
  stages: StageTraceEntry[];
  /** 每个角色节拍的完整解剖（系统提示词、局部记忆投影、原始输出、裁决与状态 Diff）。 */
  beats: BeatTraceEntry[];
  /** 本回合触发执行的全部确定性代码扩展记录（project/prompt/parse/validate/apply）。 */
  extensionRuns: ExtensionExecutionRecord[];
  /** 本回合提交前后（rStart → rEnd）的总状态变更 Diff。 */
  totalDiff: StateDiffEntry[];
}

export interface GraphRunResult {
  /** 兼容字段：第一个节拍（单拍时即唯一）的内核结果。 */
  turn: KernelTurnResult;
  /** 各节拍的内核结果，长度等于本回合实际提交的角色节拍数。 */
  turns: readonly KernelTurnResult[];
  trace: GraphRunTrace;
}

type ChatMessage = { role: "system" | "user"; content: string };

/** 可注入的聊天函数：默认实现走真实网关，测试可替换为确定性 fake。 */
export type ChatFn = (
  nodeId: string,
  config: KernelConfig,
  messages: ChatMessage[],
  signal: AbortSignal,
) => Promise<{ text: string; record: CallRecord }>;

function makeChat(settings: ModelSettings): ChatFn {
  return async (nodeId, config, messages, signal) => {
    const cfg = aiNodeConfig(config, nodeId);
    return chatCompletion(
      settings,
      {
        temperature: cfg.temperature,
        maxOutputTokens: cfg.maxOutputTokens,
        thinking: cfg.thinking,
      },
      messages,
      signal,
      cfg.jsonOnly,
    );
  };
}

/** 一个回合允许的最大节拍数，防止失控与成本爆炸。 */
export const MAX_BEATS = 4;

export interface DirectorBeat {
  actorId: ActorId;
  beat: string;
  tone: string;
  notes: string;
}

function buildRouterSystem(
  state: WorldState,
  config: KernelConfig,
  nodeId: string,
  present: readonly ActorId[],
  extensions: readonly ExtensionModule[],
  extTrace: ExtensionExecutionRecord[],
): string {
  const custom = aiNodeConfig(config, nodeId).prompt.trim();
  const base = custom !== ""
    ? applyPlaceholders(custom, buildTemplateVars(state, present))
    : defaultRouterPrompt(present);
  const env = createControlledEnvironment(state.revision, state.revision + 11);
  return runPromptExtensions(
    extensions,
    state,
    present,
    base,
    env,
    { nodeType: "router", actorId: null },
    extTrace,
  );
}

function buildDirectorSystem(
  state: WorldState,
  config: KernelConfig,
  nodeId: string,
  present: readonly ActorId[],
  extensions: readonly ExtensionModule[],
  extTrace: ExtensionExecutionRecord[],
): string {
  const custom = aiNodeConfig(config, nodeId).prompt.trim();
  const base = custom !== ""
    ? applyPlaceholders(custom, buildTemplateVars(state, present))
    : defaultDirectorPrompt(MAX_BEATS);
  const env = createControlledEnvironment(state.revision, state.revision + 13);
  return runPromptExtensions(
    extensions,
    state,
    present,
    base,
    env,
    { nodeType: "director", actorId: null },
    extTrace,
  );
}

function resolveAiNodeForActor(
  config: KernelConfig,
  actorId: ActorId,
): string {
  const aiNodes = config.nodes.filter((n) => n.type === "ai");
  if (aiNodes.length === 0) throw new Error("内核配置缺少 ai 节点");
  // 若存在专门命名匹配该 actorId 的 ai 节点（如名称含角色 id），优先选用它，否则使用主 ai 节点
  const specific = aiNodes.find(
    (n) => n.id === `n.ai.${actorId}` || n.name.toLowerCase().includes(actorId.toLowerCase()),
  );
  return (specific ?? aiNodes[0]!).id;
}

function buildActorSystem(
  state: WorldState,
  config: KernelConfig,
  nodeId: string,
  actorId: ActorId,
  present: readonly ActorId[],
  extensions: readonly ExtensionModule[],
  extTrace: ExtensionExecutionRecord[],
): string {
  const custom = aiNodeConfig(config, nodeId).prompt.trim();
  let base = custom !== ""
    ? applyPlaceholders(custom, buildTemplateVars(state, present))
    : defaultSystemPrompt(present);
  const actor = state.actors.find((a) => a.actorId === actorId);
  if (actor?.identity?.customPrompt?.trim()) {
    base += `\n\n【角色专属附加指令（${actorId}）】\n${actor.identity.customPrompt.trim()}`;
  }
  const env = createControlledEnvironment(state.revision, state.revision + 17);
  return runPromptExtensions(
    extensions,
    state,
    present,
    base,
    env,
    { nodeType: "ai", actorId },
    extTrace,
  );
}

/** 解析导演输出：兼容旧单拍 {beat,tone,notes} 与新多拍 {beats:[...]}。 */
function parseDirectorBeats(
  directorText: string,
  parseCfg: ParseNodeConfig,
  routerSelected: ActorId,
  present: readonly ActorId[],
): DirectorBeat[] {
  const parsed = normalizeModelOutput(directorText, parseCfg) as Record<string, unknown>;
  let rawBeats: unknown[];
  if (Array.isArray(parsed.beats)) {
    rawBeats = parsed.beats;
  } else {
    rawBeats = [{
      actorId: routerSelected,
      beat: parsed.beat ?? "",
      tone: parsed.tone ?? "",
      notes: parsed.notes ?? "",
    }];
  }

  const beats: DirectorBeat[] = [];
  for (const raw of rawBeats) {
    if (typeof raw !== "object" || raw === null) throw new Error("导演节拍必须是对象");
    const b = raw as Record<string, unknown>;
    const actorId = String(b.actorId ?? routerSelected);
    if (!present.includes(actorId)) {
      throw new Error(`导演安排了不在场角色：${actorId}`);
    }
    beats.push({
      actorId,
      beat: String(b.beat ?? ""),
      tone: String(b.tone ?? ""),
      notes: String(b.notes ?? ""),
    });
  }
  if (beats.length === 0) throw new Error("导演至少要给出一个节拍");
  if (beats.length > MAX_BEATS) throw new Error(`一个回合最多 ${MAX_BEATS} 个节拍`);
  return beats;
}

/** 跑单个角色节拍：代入该角色，走全链路 5 扩展点，解析失败或内核拒绝带反馈重试。 */
async function runOneBeat(params: {
  beatIndex: number;
  playerInput: string;
  currentState: WorldState;
  beat: DirectorBeat;
  priorBeats: ReadonlyArray<{ actorId: ActorId; summary: string }>;
  config: KernelConfig;
  aiNodeId: string;
  present: readonly ActorId[];
  parseCfg: ParseNodeConfig;
  rules: ReturnType<typeof requireKernelNode<"validate">>["config"];
  runChat: ChatFn;
  abort: AbortSignal;
  calls: CallRecord[];
  extensions: readonly ExtensionModule[];
  extTrace: ExtensionExecutionRecord[];
  extraValidate?: ExtraValidate | undefined;
}): Promise<{ turn: KernelTurnResult; draft: IntentDraft; beatTrace: BeatTraceEntry }> {
  const {
    beatIndex, playerInput, currentState, beat, priorBeats, config, aiNodeId, present,
    parseCfg, rules, runChat, abort, calls, extensions, extTrace, extraValidate,
  } = params;

  const ctxCfg = contextConfig(config);
  const projEnv = createControlledEnvironment(currentState.revision, currentState.revision + 23);
  const baseActorWorld = projectActorWorld(currentState, beat.actorId, ctxCfg);
  const world = runProjectExtensions(
    extensions,
    currentState,
    ctxCfg,
    baseActorWorld,
    projEnv,
    beat.actorId,
    extTrace,
  );

  const sysPrompt = buildActorSystem(
    currentState,
    config,
    aiNodeId,
    beat.actorId,
    present,
    extensions,
    extTrace,
  );

  const messages: ChatMessage[] = [
    { role: "system", content: sysPrompt },
    {
      role: "user",
      content: JSON.stringify({
        playerInput,
        world,
        selectedActor: beat.actorId,
        direction: beat,
        priorBeats,
      }),
    },
  ];

  const combinedValidate: ExtraValidate = (s, proposal) => {
    extraValidate?.(s, proposal);
    if (extensions.length > 0) {
      const valEnv = createControlledEnvironment(s.revision, s.revision + 1);
      runValidateExtensions(extensions, s, proposal, valEnv, extTrace);
    }
  };

  const combinedApply: ExtraApply | undefined =
    extensions.some((m) => m.point === "apply" && m.enabled !== false)
      ? (s, proposal, baseApplied) => {
          const appEnv = createControlledEnvironment(s.revision, s.revision + 29);
          return runApplyExtensions(extensions, s, proposal, baseApplied, appEnv, extTrace);
        }
      : undefined;

  let lastTurn: KernelTurnResult | null = null;
  let lastDraft: IntentDraft | null = null;
  const rawResponses: string[] = [];

  for (let attempt = 0; attempt <= parseCfg.maxRetries; attempt++) {
    const aiRes = await runChat(aiNodeId, config, messages, abort);
    calls.push(aiRes.record);
    rawResponses.push(aiRes.text);
    try {
      const parseEnv = createControlledEnvironment(currentState.revision, currentState.revision + 31 + attempt);
      const customParsed = runParseExtensions(
        extensions,
        aiRes.text,
        preprocessModelText(aiRes.text, parseCfg),
        parseCfg,
        parseEnv,
        extTrace,
      );
      const parsed = customParsed !== undefined
        ? customParsed
        : normalizeModelOutput(aiRes.text, parseCfg);
      const draft = parseIntentDraft(JSON.stringify(parsed), present);
      lastDraft = draft;
      if (draft.primaryActor !== beat.actorId) {
        throw new Error(`必须代入指定角色 ${beat.actorId}，模型却用了 ${draft.primaryActor}`);
      }
      const turn = runKernelTurn(
        currentState,
        draft,
        undefined,
        rules,
        combinedValidate,
        combinedApply,
      );
      lastTurn = turn;
      if (turn.status === "accepted") {
        const checks = explainTurn(currentState, turn.proposal, turn);
        return {
          turn,
          draft,
          beatTrace: {
            beatIndex,
            actorId: beat.actorId,
            nodeId: aiNodeId,
            direction: beat,
            systemPrompt: sysPrompt,
            projectedWorld: world,
            rawResponses,
            draft,
            status: "accepted",
            revisionBefore: currentState.revision,
            revisionAfter: turn.revision,
            checks,
            diff: turn.diff,
          },
        };
      }
      messages.push({
        role: "user",
        content: `上一个提案被内核拒绝（${turn.errorCode}）：${turn.message}。请修正后只重新输出一个合法 JSON 对象。`,
      });
    } catch (error) {
      messages.push({
        role: "user",
        content: `上一次输出无法被处理：${(error as Error).message}。请只输出一个合法 JSON 对象，不要解释、不要 Markdown。`,
      });
    }
  }
  if (lastTurn === null || lastDraft === null) {
    throw new Error(`角色节拍 ${beat.actorId} 始终无法产出合法意图`);
  }
  const checks = explainTurn(currentState, lastTurn.proposal, lastTurn);
  return {
    turn: lastTurn,
    draft: lastDraft,
    beatTrace: {
      beatIndex,
      actorId: beat.actorId,
      nodeId: aiNodeId,
      direction: beat,
      systemPrompt: sysPrompt,
      projectedWorld: world,
      rawResponses,
      draft: lastDraft,
      status: lastTurn.status,
      revisionBefore: currentState.revision,
      revisionAfter: lastTurn.revision,
      ...(lastTurn.status === "rejected"
        ? { errorCode: lastTurn.errorCode, errorMessage: lastTurn.message }
        : {}),
      checks,
      diff: lastTurn.status === "accepted" ? lastTurn.diff : [],
    },
  };
}

/**
 * 按 8 阶段透明可编程管线执行一个完整回合：
 * ① input → ② context (四层记忆投影 + project 钩子) → ③ router 选角 → ④ director 多节拍编排
 * → ⑤ ai 各角色依次代入 → ⑥ parse 解析 (+ parse 钩子) → ⑦ validate 裁决 (+ validate 钩子)
 * → ⑧ commit 原子提交 (+ apply 钩子)。
 */
export async function runGraphTurn(
  settings: ModelSettings,
  state: WorldState,
  playerInput: string,
  config: KernelConfig,
  signal?: AbortSignal,
  chat?: ChatFn,
  extraValidate?: ExtraValidate,
  extensions: readonly ExtensionModule[] = [],
): Promise<GraphRunResult> {
  validateKernelConfig(config);
  const runChat = chat ?? makeChat(settings);
  const abort = signal ?? AbortSignal.timeout(120000);
  const present = state.activeScene?.presentActorIds ?? [];
  const ctxCfg = contextConfig(config);
  const parseNode = requireKernelNode(config, "parse");
  const validateNode = requireKernelNode(config, "validate");
  const commitNode = requireKernelNode(config, "commit");
  const parseCfg = parseNode.config;
  const rules = validateNode.config;

  const calls: CallRecord[] = [];
  const nodeOutput: Record<string, unknown> = {};
  const stages: StageTraceEntry[] = [];
  const beatTraces: BeatTraceEntry[] = [];
  const extTrace: ExtensionExecutionRecord[] = [];

  // Stage 1: input
  const inputNode = requireKernelNode(config, "input");
  nodeOutput[inputNode.id] = playerInput;
  stages.push({
    stage: "input",
    nodeId: inputNode.id,
    title: inputNode.name,
    status: "done",
    summary: `玩家输入 ${playerInput.length} 字`,
    detail: { playerInput, sceneId: state.playerLocationId, presentActors: present },
  });

  // Stage 2: context
  const contextNode = requireKernelNode(config, "context");
  const routerScope = ctxCfg.routerContextScope ?? "public";
  const directorScope = ctxCfg.directorContextScope ?? "omniscient";
  const projEnv = createControlledEnvironment(state.revision, state.revision + 5);
  const routerWorld = runProjectExtensions(
    extensions,
    state,
    ctxCfg,
    projectSystemWorld(state, ctxCfg, routerScope),
    projEnv,
    null,
    extTrace,
  );
  const directorWorld =
    directorScope === routerScope
      ? routerWorld
      : runProjectExtensions(
          extensions,
          state,
          ctxCfg,
          projectSystemWorld(state, ctxCfg, directorScope),
          projEnv,
          null,
          extTrace,
        );
  nodeOutput[contextNode.id] = directorWorld;
  stages.push({
    stage: "context",
    nodeId: contextNode.id,
    title: contextNode.name,
    status: "done",
    summary: `事件窗口 ${ctxCfg.visibleEventsWindow ?? 12} · Router(${routerScope}) / Director(${directorScope})`,
    detail: {
      routerContextScope: routerScope,
      directorContextScope: directorScope,
      includeVisibleEvents: ctxCfg.includeVisibleEvents ?? true,
      visibleEventsWindow: ctxCfg.visibleEventsWindow ?? 12,
      routerWorldPreview: routerWorld,
    },
  });

  // Stage 3: router
  const routerNode = requireKernelNode(config, "router");
  const routerPrompt = buildRouterSystem(state, config, routerNode.id, present, extensions, extTrace);
  const routerMessages: ChatMessage[] = [
    { role: "system", content: routerPrompt },
    { role: "user", content: JSON.stringify({ playerInput, world: routerWorld }) },
  ];
  const routerRes = await runChat(routerNode.id, config, routerMessages, abort);
  calls.push(routerRes.record);
  const routerParsed = normalizeModelOutput(routerRes.text, parseCfg) as Record<string, unknown>;
  const selectedActor = String(routerParsed.actorId);
  if (!present.includes(selectedActor)) {
    throw new Error(`router 选中了不在场角色：${selectedActor}`);
  }
  const routerOut = { actorId: selectedActor, reason: String(routerParsed.reason ?? "") };
  nodeOutput[routerNode.id] = routerOut;
  stages.push({
    stage: "router",
    nodeId: routerNode.id,
    title: routerNode.name,
    status: "done",
    summary: `选中首要回应者：${selectedActor}`,
    detail: {
      selectedActor,
      reason: routerOut.reason,
      systemPrompt: routerPrompt,
      durationMs: routerRes.record.durationMs,
    },
  });

  // Stage 4: director
  const directorNode = requireKernelNode(config, "director");
  const directorPrompt = buildDirectorSystem(state, config, directorNode.id, present, extensions, extTrace);
  const directorMessages: ChatMessage[] = [
    { role: "system", content: directorPrompt },
    { role: "user", content: JSON.stringify({ playerInput, world: directorWorld, selectedActor }) },
  ];
  const directorRes = await runChat(directorNode.id, config, directorMessages, abort);
  calls.push(directorRes.record);
  const beats = parseDirectorBeats(directorRes.text, parseCfg, selectedActor, present);
  nodeOutput[directorNode.id] = beats;
  stages.push({
    stage: "director",
    nodeId: directorNode.id,
    title: directorNode.name,
    status: "done",
    summary: `编排 ${beats.length} 个节拍：${beats.map((b) => b.actorId).join(" → ")}`,
    detail: {
      beats,
      systemPrompt: directorPrompt,
      durationMs: directorRes.record.durationMs,
    },
  });

  // Stage 5-8: Actor Beats → Parse → Validate → Commit
  let currentState = state;
  const turns: KernelTurnResult[] = [];
  const draftsByNode = new Map<string, IntentDraft[]>();
  const priorBeats: Array<{ actorId: ActorId; summary: string }> = [];

  for (let i = 0; i < beats.length; i++) {
    const beat = beats[i]!;
    const aiNodeId = resolveAiNodeForActor(config, beat.actorId);
    const { turn, draft, beatTrace } = await runOneBeat({
      beatIndex: i + 1,
      playerInput,
      currentState,
      beat,
      priorBeats: [...priorBeats],
      config,
      aiNodeId,
      present,
      parseCfg,
      rules,
      runChat,
      abort,
      calls,
      extensions,
      extTrace,
      extraValidate,
    });
    turns.push(turn);
    beatTraces.push(beatTrace);
    const list = draftsByNode.get(aiNodeId) ?? [];
    list.push(draft);
    draftsByNode.set(aiNodeId, list);

    if (turn.status !== "accepted") break;
    currentState = turn.state;
    priorBeats.push({ actorId: beat.actorId, summary: draft.summary });
  }

  for (const [nid, list] of draftsByNode) {
    nodeOutput[nid] = list;
  }

  const aiNodes = config.nodes.filter((n) => n.type === "ai");
  const primaryAiNode = aiNodes[0]!;
  const acceptedCount = turns.filter((t) => t.status === "accepted").length;
  const rejectedTurn = turns.find((t) => t.status === "rejected");
  const totalEffects = beatTraces.reduce((n, b) => n + b.draft.effects.length, 0);

  nodeOutput[parseNode.id] = beatTraces.map((b) => b.draft);
  nodeOutput[validateNode.id] = beatTraces.map((b) => ({
    actorId: b.actorId,
    status: b.status,
    errorCode: b.errorCode,
    checks: b.checks,
  }));
  const totalDiff = computeStateDiff(state, currentState);
  nodeOutput[commitNode.id] = {
    revisionBefore: state.revision,
    revisionAfter: currentState.revision,
    acceptedBeats: acceptedCount,
    totalDiff,
  };

  stages.push({
    stage: "ai",
    nodeId: primaryAiNode.id,
    title: primaryAiNode.name,
    status: "done",
    summary: `演绎 ${beatTraces.length} 拍，提出 ${totalEffects} 项效果草案`,
    detail: {
      beatsExecuted: beatTraces.map((b) => ({
        beatIndex: b.beatIndex,
        actorId: b.actorId,
        nodeId: b.nodeId,
        summary: b.draft.summary,
        effectsCount: b.draft.effects.length,
      })),
    },
  });

  stages.push({
    stage: "parse",
    nodeId: parseNode.id,
    title: parseNode.name,
    status: "done",
    summary: `解析 ${beatTraces.length} 份结构化意图 JSON（最大重试 ${parseCfg.maxRetries}）`,
    detail: { config: parseCfg, drafts: beatTraces.map((b) => b.draft) },
  });

  stages.push({
    stage: "validate",
    nodeId: validateNode.id,
    title: validateNode.name,
    status: rejectedTurn ? "rejected" : "done",
    summary: rejectedTurn
      ? `拦截驳回：${rejectedTurn.errorCode}`
      : `全部 ${acceptedCount} 拍通过确定性规则与扩展校验`,
    detail: {
      rules,
      rejectedError: rejectedTurn ? { code: rejectedTurn.errorCode, message: rejectedTurn.message } : null,
      checksPerBeat: beatTraces.map((b) => ({ actorId: b.actorId, status: b.status, checks: b.checks })),
    },
  });

  stages.push({
    stage: "commit",
    nodeId: commitNode.id,
    title: commitNode.name,
    status: acceptedCount > 0 ? "done" : "rejected",
    summary: acceptedCount > 0
      ? `原子提交 r${state.revision} → r${currentState.revision}（${totalDiff.length} 项状态更新）`
      : `零提交，保留有效世界 r${state.revision}`,
    detail: {
      revisionBefore: state.revision,
      revisionAfter: currentState.revision,
      diff: totalDiff,
    },
  });

  return {
    turn: turns[0]!,
    turns,
    trace: {
      nodeOutput,
      calls,
      stages,
      beats: beatTraces,
      extensionRuns: extTrace,
      totalDiff,
    },
  };
}
