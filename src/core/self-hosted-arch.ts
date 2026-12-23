import { WorldEngineError } from "./errors.ts";
import type { JsonValue, WorldState } from "./types.ts";

/**
 * Self-Hosted Architecture Graph（自举式真源码记忆模块 + 开放动作协议 + 数据流画布契约）
 *
 * 核心设计准则：
 * 1. 所见即真源码（Zero Override / Zero Hidden Blackbox）：
 *    出厂内置机制本身就是写在模块里的真实可执行 JS 与完整 Prompt。用户打开看到的就是正在运行的代码，直接就地修改即改变架构。
 * 2. 解除固定 15 类 Effect 束缚（Open State & Open Action Protocol）：
 *    每个模块可自由定义任意角色状态结构（initCode）、任意检索与筛选算法（retrieveCode）、
 *    以及任意自定义动作类型与演化逻辑（applyActionCode + promptFragment）。
 * 3. 纯粹架构实验（Autonomous Architecture-under-Test）：
 *    不提供人为篡改角色记忆的后门；一切状态只由架构代码在玩家游玩过程中确定性自动演化。
 */

export type CanvasNodeCategory =
  | "memory_module"    // 角色记忆与状态模块（定义状态、检索筛选、开放动作与状态演化）
  | "context_stage"    // 上下文组装与整形阶段
  | "llm_stage"        // 模型推理阶段（选角 / 导演 / 演绎 / 回合后反思）
  | "guard_stage"      // 确定性校验护栏阶段
  | "commit_stage"     // 原子演化与快照提交阶段
  | "world_stage";     // 世界时钟、Storylet 叙事节拍、场外 NPC 自治与宏观世界导演阶段

export interface CanvasPosition {
  readonly x: number;
  readonly y: number;
}

/**
 * 自举式记忆/状态模块节点：
 * 每个模块同时拥有：
 * - initCode:        (ctx) => initialStateValue   定义每个角色在此模块下的初始状态结构
 * - retrieveCode:    (ctx) => { data, items? }    定义每次推理前如何从状态中检索/过滤/裁剪出喂给模型的上下文，并产出筛入/剔除追踪明细
 * - applyActionCode: (ctx) => { ok, nextState?, code?, message? }  处理本模块声明的任意开放动作（Open Actions）或回合后自动衰减演化
 * - promptFragment:  直接拼接到角色 System Prompt 中的明文读写契约与开放动作 JSON 示例
 */
export interface SelfHostedMemoryModule {
  readonly id: string;
  readonly name: string;
  readonly icon: string;
  readonly color: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly position: CanvasPosition;
  /** 出厂模板 ID（用于对比 Diff 与一键恢复出厂源码；用户新建模块为空或自定义模板名）。 */
  readonly factoryId?: string | undefined;
  /** 该模块处理的开放动作类型名列表（如 ["raise_suspicion", "clear_suspicion"]），仅作画布可视化标记，实际分发对所有启用模块开放。 */
  readonly handledActions: readonly string[];
  /** (ctx) => JsonValue | null；ctx = { state, actorId } */
  readonly initCode: string;
  /**
   * (ctx) => { data: JsonValue, items?: Array<{ id?: string, label: string, included: boolean, reason: string }> } | JsonValue
   * ctx = { state, actorId, playerInput, presentActors, moduleState, env }
   */
  readonly retrieveCode: string;
  /**
   * (ctx) => { ok: boolean, nextState?: JsonValue, code?: string, message?: string }
   * ctx = { state, actorId, phase, event, action, moduleState, presentActors, env }
   */
  readonly applyActionCode: string;
  /** 明文注入给角色 AI 的该模块说明与开放动作输出格式契约。 */
  readonly promptFragment: string;
}

export type PipelineNodeRole =
  | "context_assembler"
  | "js_processor"
  | "custom_llm"
  | "router"
  | "director"
  | "actor_turn"
  | "reflector"
  | "validator"
  | "committer"
  | "world_pulse"
  | "offscreen_agent"
  | "world_director";

export interface ArchitectureEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

/**
 * 自举式运行时管线节点：
 * 没有空框，每个节点直接承载当前正在执行的真实代码与完整 System Prompt。
 */
export interface SelfHostedPipelineNode {
  readonly id: string;
  readonly role: PipelineNodeRole;
  readonly category: Exclude<CanvasNodeCategory, "memory_module">;
  readonly name: string;
  readonly icon: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly position: CanvasPosition;
  readonly factoryId?: string | undefined;
  readonly temperature?: number | undefined;
  readonly maxOutputTokens?: number | undefined;
  readonly maxRetries?: number | undefined;
  readonly maxBeats?: number | undefined;
  /** AI 节点的完整鲜活 System Prompt（支持 {{presentActors}} / {{sceneName}} / {{revision}} / {{playerInput}} / {{modulePrompts}}）。 */
  readonly prompt?: string | undefined;
  /**
   * 节点的真实执行 JS 源码：
   * - context_assembler: (ctx) => assembledContextObject
   * - router (当 enabled=false 时走 fallback，enabled=true 时解析输出): (ctx) => { selectedActor, reason }
   * - director:          (ctx) => { beats: [...] }
   * - actor_turn:        (ctx) => parsedTurnDraftObject（开放动作解析编译器，允许任意自定义动作 type！）
   * - reflector:         (ctx) => parsedTurnDraftObject
   * - validator:         (ctx) => Array<{ code: string, message: string }>（包含观察铁律、实物持有、因果前置等真实可改源码！）
   * - committer:         (ctx) => Partial<AppliedStatePatch>（提交阶段全局联动演化）
   */
  readonly scriptCode: string;
}

export interface ArchitectureBlueprint {
  readonly schemaVersion: 2;
  readonly id: string;
  readonly name: string;
  readonly note?: string | undefined;
  readonly memoryModules: readonly SelfHostedMemoryModule[];
  readonly pipelineNodes: readonly SelfHostedPipelineNode[];
  /** 画布有向数据流连线（为空数组时表示全部断开；未提供时自动按默认拓扑推导以保持向后兼容）。 */
  readonly edges?: readonly ArchitectureEdge[] | undefined;
}

export interface SavedArchitectureSnapshot {
  readonly snapshotId: string;
  readonly probes?: readonly unknown[];
  readonly label: string;
  readonly savedAt: string;
  readonly blueprint: ArchitectureBlueprint;
}

export function archModuleDomain(moduleId: string): string {
  return `arch.${moduleId}`;
}

/* ================= 出厂自举真源码库（所见即实际运行代码，零隐藏默认） ================= */

export function factoryMemoryModules(): SelfHostedMemoryModule[] {
  return [
    {
      id: "episodic_events",
      factoryId: "episodic_events",
      name: "亲历事件与对话记忆",
      icon: "💬",
      color: "#4ea8de",
      description: "按在场认知隔离边界筛选角色亲眼所见、亲耳所闻的事件，并执行工作记忆滑窗或关键词关联召回。",
      enabled: true,
      position: { x: 40, y: 36 },
      handledActions: [],
      initCode: `(ctx) => {
  // 亲历事件直接源自由权威事件日志 state.eventLog 构成的不可变时间线
  return { windowSize: 6 };
}`,
      retrieveCode: `(ctx) => {
  const actor = ctx.state.actors.find((a) => a.actorId === ctx.actorId);
  const recordedIds = new Set(actor ? actor.memoryEventIds : []);
  const windowSize = ctx.moduleState?.windowSize ?? 6;
  const query = (ctx.playerInput || "").trim();

  // 1. 先逐条判定角色是否有权知晓该事件（硬认知隔离）
  const observable = [];
  const auditItems = [];
  const sorted = [...ctx.state.eventLog].sort((a, b) => a.revision - b.revision);

  for (const ev of sorted) {
    const canSee =
      ev.public ||
      ev.primaryActorId === ctx.actorId ||
      ev.audienceIds.includes(ctx.actorId) ||
      ev.witnessIds.includes(ctx.actorId) ||
      recordedIds.has(ev.eventId);

    if (!canSee) {
      auditItems.push({
        id: ev.eventId,
        label: \`[r\${ev.revision}] \${ev.summary}\`,
        included: false,
        reason: "非公开事件，角色未参与、未见证，也没有该事件的记忆记录",
      });
      continue;
    }
    observable.push(ev);
  }

  // 2. 滑窗截断 + 关键词联想召回（可直接修改此处算法测试不同遗忘/检索策略！）
  const recentSet = new Set(
    (windowSize > 0 ? observable.slice(-windowSize) : observable).map((e) => e.eventId)
  );

  const selected = [];
  for (const ev of observable) {
    const inWindow = recentSet.has(ev.eventId);
    const keywordHit = query.length >= 2 && ev.summary.includes(query.slice(0, 4));
    if (inWindow || keywordHit) {
      selected.push({
        revision: ev.revision,
        actor: ev.primaryActorId,
        kind: ev.kind,
        public: ev.public,
        summary: ev.summary,
      });
      auditItems.push({
        id: ev.eventId,
        label: \`[r\${ev.revision}] \${ev.summary}\`,
        included: true,
        reason: inWindow ? \`近期滑窗内 (近 \${windowSize} 条)\` : "早期记忆经关键词联想唤醒",
      });
    } else {
      auditItems.push({
        id: ev.eventId,
        label: \`[r\${ev.revision}] \${ev.summary}\`,
        included: false,
        reason: \`超出近期滑窗上限 (\${windowSize} 条) 被自动遗忘\`,
      });
    }
  }

  return { data: selected, items: auditItems };
}`,
      applyActionCode: `(ctx) => {
  // 对话事件本身由回合主提案自动记入 eventLog，此处无需额外拦截
  return { ok: true, nextState: ctx.moduleState };
}`,
      promptFragment: `- 【亲历对话记忆 (memory.episodic_events)】：这里列出了你亲眼目睹或听闻的对话与行动。未出现在其中的场外私密事件你绝对不知情，严禁开了天眼似地引用。`,
    },

    {
      id: "semantic_knowledge",
      factoryId: "semantic_knowledge",
      name: "长期语义认知库",
      icon: "💡",
      color: "#5fbf93",
      description: "存储角色从亲历事件中提炼出的关键事实结论，校验『未亲历不得偷学』。",
      enabled: true,
      position: { x: 40, y: 176 },
      handledActions: ["add_knowledge", "forget_knowledge"],
      initCode: `(ctx) => {
  return { extraNotes: [] };
}`,
      retrieveCode: `(ctx) => {
  const actor = ctx.state.actors.find((a) => a.actorId === ctx.actorId);
  const coreKn = (actor ? actor.knowledge : []).map((k) => ({
    statement: k.statement,
    sourceEventId: k.sourceEventId,
  }));
  const extra = Array.isArray(ctx.moduleState?.extraNotes) ? ctx.moduleState.extraNotes : [];
  const all = [...coreKn, ...extra];

  return {
    data: all,
    items: all.map((k, idx) => ({
      id: \`kn_\${idx}\`,
      label: k.statement,
      included: true,
      reason: k.sourceEventId ? \`源自事件 \${k.sourceEventId}\` : "自定义认知条目",
    })),
  };
}`,
      applyActionCode: `(ctx) => {
  const act = ctx.action;
  const cur = ctx.moduleState && typeof ctx.moduleState === "object"
    ? ctx.moduleState
    : { extraNotes: [] };

  // 支持开放动作 forget_knowledge：允许架构清理过时或被证伪的认知笔记
  if (act.type === "forget_knowledge") {
    const keyword = String(act.keyword || "").trim();
    const prev = Array.isArray(cur.extraNotes) ? cur.extraNotes : [];
    return {
      ok: true,
      nextState: {
        ...cur,
        extraNotes: keyword ? prev.filter((n) => !String(n.statement).includes(keyword)) : prev,
      },
    };
  }
  return { ok: true, nextState: cur };
}`,
      promptFragment: `- 【长期认知记忆 (memory.semantic_knowledge)】：当你在本轮亲自观察到值得长期铭记的新线索时，可在 effects 中输出 {"type":"add_knowledge","actor":本人ID,"statement":"简明事实结论"}。`,
    },

    {
      id: "commitments_mind",
      factoryId: "commitments_mind",
      name: "承诺契约与内心动机",
      icon: "🕯️",
      color: "#e3b864",
      description: "管理角色的承诺单向状态机（active -> fulfilled/broken/released）及目标、动机、情绪与态度。",
      enabled: true,
      position: { x: 40, y: 316 },
      handledActions: [
        "create_commitment",
        "transition_commitment",
        "set_emotion",
        "set_motivation",
        "update_goal",
        "update_attitude",
      ],
      initCode: `(ctx) => ({})`,
      retrieveCode: `(ctx) => {
  const actor = ctx.state.actors.find((a) => a.actorId === ctx.actorId);
  if (!actor) return { data: null, items: [] };

  const items = [
    {
      id: "mind_emo",
      label: \`当前情绪：\${actor.mind.emotion || "平静"} ｜ 动机：\${actor.mind.motivation || "无"}\`,
      included: true,
      reason: "角色自身内在状态",
    },
    ...actor.mind.goals.map((g) => ({
      id: g.goalId,
      label: \`目标 [\${g.status}]：\${g.text}\`,
      included: true,
      reason: "核心目标驱动",
    })),
    ...actor.commitments.map((c) => ({
      id: c.commitmentId,
      label: \`承诺 [\${c.status}] 对 \${c.madeToActorId}：\${c.summary}\`,
      included: true,
      reason: "契约约束",
    })),
  ];

  return {
    data: {
      mind: actor.mind,
      commitments: actor.commitments,
    },
    items,
  };
}`,
      applyActionCode: `(ctx) => ({ ok: true, nextState: ctx.moduleState })`,
      promptFragment: `- 【承诺与内心状态 (memory.commitments_mind)】：
  * 立下新承诺：{"type":"create_commitment","issuer":本人ID,"recipient":"player"或在场角色ID,"summary":"具体承诺内容"}
  * 履行/违约/解除承诺：{"type":"transition_commitment","actor":本人ID,"commitment":承诺ID,"status":"fulfilled"|"broken"|"released"}
  * 更新自身情绪/动机：{"type":"set_emotion","actor":本人ID,"emotion":"新情绪","reason":"触发原因"} 或 {"type":"set_motivation","actor":本人ID,"motivation":"新动机","reason":"原因"}`,
    },

    {
      id: "social_ledger",
      factoryId: "social_ledger",
      name: "怀疑与信任动态账本（开放动作示例）",
      icon: "⚖️",
      color: "#b69df8",
      description: "完全由自举 JS 定义的开放状态与开放动作模块：维护角色对各方的信任/怀疑量表与动摇记录，无需受限于内置动作类型。",
      enabled: true,
      position: { x: 40, y: 456 },
      handledActions: ["shift_trust", "flag_contradiction"],
      initCode: `(ctx) => ({
  trustTowardsPlayer: 50,
  contradictions: [],
})`,
      retrieveCode: `(ctx) => {
  const s = ctx.moduleState || { trustTowardsPlayer: 50, contradictions: [] };
  const trust = typeof s.trustTowardsPlayer === "number" ? s.trustTowardsPlayer : 50;
  const stance =
    trust >= 75 ? "高度信任，愿意吐露隐情" :
    trust <= 30 ? "高度戒备怀疑，言辞防御" :
    "审慎观望，看证据说话";

  const list = Array.isArray(s.contradictions) ? s.contradictions : [];
  return {
    data: {
      trustTowardsPlayer: trust,
      stanceHint: stance,
      recentContradictions: list.slice(-4),
    },
    items: [
      {
        id: "trust_val",
        label: \`对玩家信任度：\${trust}/100（\${stance}）\`,
        included: true,
        reason: "实时社交态度量表",
      },
      ...list.map((c, i) => ({
        id: \`contra_\${i}\`,
        label: \`记录矛盾点：\${c}\`,
        included: i >= Math.max(0, list.length - 4),
        reason: i >= Math.max(0, list.length - 4) ? "近期活跃疑点" : "早期疑点已折叠",
      })),
    ],
  };
}`,
      applyActionCode: `(ctx) => {
  const act = ctx.action;
  const cur = ctx.moduleState || { trustTowardsPlayer: 50, contradictions: [] };

  // 开放自定义动作 1：shift_trust（自带单轮变化幅度护栏）
  if (act.type === "shift_trust") {
    const delta = Number(act.delta);
    if (!Number.isFinite(delta) || Math.abs(delta) > 40) {
      return {
        ok: false,
        code: "TRUST_DELTA_OUT_OF_BOUNDS",
        message: \`shift_trust 单轮变化幅度 delta 必须在 [-40, 40] 之间，收到：\${String(act.delta)}\`,
      };
    }
    const nextTrust = Math.max(0, Math.min(100, (cur.trustTowardsPlayer ?? 50) + delta));
    return {
      ok: true,
      nextState: { ...cur, trustTowardsPlayer: nextTrust },
    };
  }

  // 开放自定义动作 2：flag_contradiction（记录玩家或他人话语中的漏洞）
  if (act.type === "flag_contradiction") {
    const note = String(act.note || "").trim();
    if (!note) {
      return { ok: false, code: "EMPTY_CONTRADICTION", message: "flag_contradiction 必须提供非空 note" };
    }
    const prev = Array.isArray(cur.contradictions) ? cur.contradictions : [];
    return {
      ok: true,
      nextState: {
        ...cur,
        contradictions: [...new Set([...prev, note])].slice(-8),
      },
    };
  }

  return { ok: true, nextState: cur };
}`,
      promptFragment: `- 【信任与矛盾账本 (memory.social_ledger)】：请根据 trustTowardsPlayer 调整说话防备心。
  * 若对方出示可靠证据或言辞诚恳/可疑，可输出开放动作：{"type":"shift_trust","delta":-25到+25之间的整数,"reason":"信任变化原因"}
  * 若发现对方证词前后矛盾，可输出开放动作：{"type":"flag_contradiction","note":"简明指出矛盾点"}`,
    },
  ];
}

export function factoryPipelineNodes(mode: "minimal" | "dramatic" | "reflective" = "dramatic"): SelfHostedPipelineNode[] {
  const ctxNode: SelfHostedPipelineNode = {
    id: "node.context",
    factoryId: "node.context",
    role: "context_assembler",
    category: "context_stage",
    name: "上下文组装器",
    icon: "📦",
    description: "将场景公开事实、角色静态身份卡与所有连线接入的记忆模块输出组装为最终喂给模型的 world 对象。",
    enabled: true,
    position: { x: 355, y: 195 },
    scriptCode: `(ctx) => {
  // ctx = { state, actorId, playerInput, presentActors, baseWorld, moduleOutputs, upstream, env }
  // moduleOutputs 仅包含当前在画布上通过连线接入本节点的记忆模块输出！断开连线即刻移出 Context。
  const selfActor = ctx.state.actors.find((a) => a.actorId === ctx.actorId);
  return {
    revision: ctx.state.revision,
    currentLocation: ctx.state.playerLocationId,
    presentActors: ctx.presentActors,
    selfIdentity: selfActor ? {
      actorId: selfActor.actorId,
      locationId: selfActor.locationId,
      identity: selfActor.identity,
    } : null,
    facts: ctx.baseWorld.facts,
    itemsInSceneOrHeld: (ctx.baseWorld.items || []).filter(
      (it) =>
        it.ownerId === ctx.actorId ||
        it.ownerId === "player" ||
        (it.ownerKind === "location" && it.ownerId === ctx.state.playerLocationId)
    ),
    attractors: ctx.baseWorld.attractors,
    memory: ctx.moduleOutputs,
    ...(Object.keys(ctx.upstream || {}).length > 0 ? { upstream: ctx.upstream } : {}),
  };
}`,
  };

  const routerNode: SelfHostedPipelineNode = {
    id: "node.router",
    factoryId: "node.router",
    role: "router",
    category: "llm_stage",
    name: "选角路由器",
    icon: "🎯",
    description: "开启时由 AI 在多名在场角色中选择最该接话的人；关闭或删去本节点时自动按台词点名直连。",
    enabled: true,
    position: { x: 650, y: 50 },
    temperature: 0.2,
    maxOutputTokens: 400,
    prompt: `你是互动叙事场景的「选角路由器」。
当前场景在场角色：{{presentActors}}。
请根据玩家输入与公共局势，从在场角色中选出最应该立刻回应的一位。
只输出合法 JSON 对象：
{"selectedActor":"<必须是上述在场角色ID之一>","reason":"<一句简短选角理由>"}`,
    scriptCode: `(ctx) => {
  if (ctx.aiEnabled && ctx.normalizedRaw) {
    const parsed = JSON.parse(ctx.normalizedRaw);
    if (ctx.presentActors.includes(parsed.selectedActor)) {
      return { selectedActor: parsed.selectedActor, reason: parsed.reason || "AI 选角" };
    }
  }
  const input = String(ctx.playerInput || "");
  for (const id of ctx.presentActors) {
    const cn = ctx.actorNames?.[id] || "";
    if ((cn && input.includes(cn)) || input.toLowerCase().includes(id.toLowerCase())) {
      return { selectedActor: id, reason: \`台词点名直连「\${cn || id}」\` };
    }
  }
  return { selectedActor: ctx.presentActors[0], reason: "默认首位在场角色接话" };
}`,
  };

  const directorNode: SelfHostedPipelineNode = {
    id: "node.director",
    factoryId: "node.director",
    role: "director",
    category: "llm_stage",
    name: "群像多拍导演",
    icon: "🎬",
    description: "编排同场景 1~3 名角色连续插话交锋；删去或旁路本节点即为单拍极速回应。",
    enabled: true,
    position: { x: 650, y: 170 },
    temperature: 0.3,
    maxOutputTokens: 900,
    maxBeats: 3,
    prompt: `你是互动戏剧的「群像场面调度导演」。
当前在场角色：{{presentActors}}。
请根据玩家输入与各角色立场冲突，安排 1 到 {{maxBeats}} 个连续戏剧节拍（单人对话排 1 拍即可；若涉及多方对质或打断，可安排第 2、3 拍其他在场角色接话反驳）。
只输出合法 JSON：
{"beats":[{"actorId":"<在场角色ID>","beat":"<本拍核心动作/回应意图>","tone":"<语气>","notes":"<表演提示>"}]}`,
    scriptCode: `(ctx) => {
  if (!ctx.aiEnabled || !ctx.normalizedRaw) {
    return {
      beats: [{ actorId: ctx.selectedActor, beat: "自然直接回应玩家的话语与行动", tone: "", notes: "" }],
    };
  }
  const parsed = JSON.parse(ctx.normalizedRaw);
  const list = Array.isArray(parsed.beats) ? parsed.beats : [parsed];
  const maxB = ctx.maxBeats || 3;
  const beats = list.slice(0, maxB).map((b) => ({
    actorId: ctx.presentActors.includes(b.actorId) ? b.actorId : ctx.selectedActor,
    beat: String(b.beat || "回应玩家"),
    tone: String(b.tone || ""),
    notes: String(b.notes || ""),
  }));
  return { beats: beats.length ? beats : [{ actorId: ctx.selectedActor, beat: "回应玩家", tone: "", notes: "" }] };
}`,
  };

  const actorNode: SelfHostedPipelineNode = {
    id: "node.actor",
    factoryId: "node.actor",
    role: "actor_turn",
    category: "llm_stage",
    name: "角色第一人称演绎",
    icon: "🗣️",
    description: "核心角色推理节点：注入上游连线流入的隔离记忆与自定义推理结果，编译产出结构化动作提案。",
    enabled: true,
    position: { x: 650, y: mode === "minimal" ? 195 : 295 },
    temperature: 0.35,
    maxOutputTokens: 1800,
    maxRetries: 1,
    prompt: `你正在扮演互动世界中的角色（当前指定角色见 user.selectedActor，身份设定见 user.world.selfIdentity）。
当前场景：{{sceneName}}（修订版本 r{{revision}}），同场角色：{{presentActors}}。

【演绎与边界准则】
1. 严格以 user.selectedActor 的性格、语气与当前记忆状态做出真实反应，summary 字段直接写角色说出的台词与神态动作（不要写成机械摘要）。
2. 只能使用 user.world 中实际可见的信息（若上游推理节点在 user.upstream 中提供了潜台词或局势分析，请一并参考）；实物交接（show_item / transfer_item）必须真实持有该物品；剧情因果节点（satisfy_attractor）必须前置条件已满足。

【当前连线接入的记忆模块与开放动作契约】
{{modulePrompts}}

【通用世界动作（按需选用）】
- 出示持有物品：{"type":"show_item","item":物品ID,"fromOwnerKind":"actor"|"player","fromOwnerId":持有者ID}
- 移交持有物品：{"type":"transfer_item","item":物品ID,"fromOwnerKind":"actor","fromOwnerId":本人ID,"toOwnerKind":"player"|"actor","toOwnerId":接收者ID}
- 角色自主跨场景移动：{"type":"move_actor","actor":本人ID,"location":"目标地点ID"}（当你在对话中决定动身前往其他地点，如回自己常驻店铺、赴约或避嫌离开时使用）
- 更改公共事实：{"type":"set_fact","key":"事实名","value":布尔或字符串或数字}
- 推进剧情节点：{"type":"satisfy_attractor","attractor":节点ID}

只输出一个合法 JSON 对象，格式如下（effects 可为空数组，也可包含上述任意内置动作或模块开放动作）：
{
  "primaryActor": "<必须等于 user.selectedActor>",
  "kind": "dialogue",
  "summary": "<角色生动的台词与动作表现>",
  "isPublic": false,
  "audience": ["player"],
  "witnesses": [],
  "effects": []
}`,
    scriptCode: `(ctx) => {
  const obj = JSON.parse(ctx.normalizedRaw);
  return {
    primaryActor: String(obj.primaryActor || ctx.actorId),
    kind: obj.kind === "action" ? "action" : "dialogue",
    summary: String(obj.summary || "").trim(),
    isPublic: Boolean(obj.isPublic),
    audience: Array.isArray(obj.audience) ? obj.audience.map(String) : ["player"],
    witnesses: Array.isArray(obj.witnesses) ? obj.witnesses.map(String) : [],
    effects: Array.isArray(obj.effects)
      ? obj.effects
      : Array.isArray(obj.actions)
        ? obj.actions
        : [],
  };
}`,
  };

  const reflectorNode: SelfHostedPipelineNode = {
    id: "node.reflector",
    factoryId: "node.reflector",
    role: "reflector",
    category: "llm_stage",
    name: "回合后记忆反思器",
    icon: "🧠",
    description: "后置自主记忆整合器：在主对话落定后自动复盘提炼新认知或触发开放记忆整理动作。",
    enabled: true,
    position: { x: 650, y: 425 },
    temperature: 0.2,
    maxOutputTokens: 1000,
    prompt: `你是角色「{{selectedActor}}」的回合后自主记忆反思器。
审视刚刚发生的对话（user.justHappened）与角色当前记忆（user.world.memory）：
若本轮出现了新的矛盾、重要结论或值得调整的信任度，请在 effects 中输出相应的记忆模块动作；若只是寻常寒暄无需整理，effects 输出 []。

{{modulePrompts}}

只输出合法 JSON：
{"primaryActor":"{{selectedActor}}","kind":"action","summary":"（内心复盘整理）","isPublic":false,"audience":[],"witnesses":[],"effects":[]}`,
    scriptCode: `(ctx) => {
  const obj = JSON.parse(ctx.normalizedRaw);
  return {
    primaryActor: String(obj.primaryActor || ctx.actorId),
    kind: "action",
    summary: String(obj.summary || "（内心复盘整理）"),
    isPublic: false,
    audience: [],
    witnesses: [],
    effects: Array.isArray(obj.effects) ? obj.effects : [],
  };
}`,
  };

  const validatorNode: SelfHostedPipelineNode = {
    id: "node.validator",
    factoryId: "node.validator",
    role: "validator",
    category: "guard_stage",
    name: "因果与规则护栏",
    icon: "🛡️",
    description: "确定性裁决器：校验在场权限、亲历观察、实物守恒与自定义世界法则，任一违规即整回合原子回滚。",
    enabled: true,
    position: { x: 955, y: 145 },
    scriptCode: `(ctx) => {
  // ctx = { state, actorId, draft, coreEffects, openActions, presentActors, env }
  const coreGuards = {
    checkObservation: true,
    checkItemOwnership: true,
    checkCommitmentLifecycle: true,
    checkAttractorPrerequisite: true,
    checkEffectPermission: true,
  };

  const violations = [];
  if (!ctx.presentActors.includes(ctx.draft.primaryActor)) {
    violations.push({
      code: "ACTOR_NOT_PRESENT",
      message: \`角色 \${ctx.draft.primaryActor} 当前不在场景内，无法发言或行动\`,
    });
  }
  if (!ctx.draft.summary || ctx.draft.summary.length < 2) {
    violations.push({
      code: "EMPTY_SUMMARY",
      message: "角色回应台词或动作描述不能为空",
    });
  }

  return { coreGuards, violations };
}`,
  };

  const committerNode: SelfHostedPipelineNode = {
    id: "node.committer",
    factoryId: "node.committer",
    role: "committer",
    category: "commit_stage",
    name: "原子状态提交器",
    icon: "💾",
    description: "将主事件、内置状态变更与所有记忆模块的开放动作演化一次性原子写入不可变世界快照 r(N+1)。",
    enabled: true,
    position: { x: 955, y: 295 },
    scriptCode: `(ctx) => {
  // ctx = { state, draft, openActions, appliedPatch, env }
  return {};
}`,
  };

  const worldPulseNode: SelfHostedPipelineNode = {
    id: "node.world_pulse",
    factoryId: "node.world_pulse",
    role: "world_pulse",
    category: "world_stage",
    name: "世界时钟与 Storylet 节拍器",
    icon: "🌍",
    description: "零模型开销确定性世界脉搏：推进离散逻辑时钟（Tick），运行环境倒计时规则，并自动评估触发满足条件的主线 Storylets（散会归位、涨水警报、鸣钟召集等）。",
    enabled: true,
    position: { x: 1260, y: 95 },
    scriptCode: `(ctx) => {
  // ctx = { state, prevTick, nextTick, storyletsCount, env }
  // 1. advanceTick: 推进 1 刻世界逻辑时钟
  // 2. evaluateStorylets: 自动评估并触发「世界与角色」页声明的条件叙事节拍
  // 3. setFacts / environmentEvent: 直接用纯 JS 编写每刻必跑的环境倒计时或资源演化法则
  const setFacts = {};
  if (ctx.state.facts.floodImminent && ctx.nextTick >= 5 && !ctx.state.facts.truthRevealed) {
    setFacts.waterLevel = Math.min(10, ctx.nextTick - 2);
  }
  return {
    advanceTick: true,
    evaluateStorylets: true,
    maxStoryletsPerTick: 2,
    setFacts,
    environmentEvent: null,
  };
}`,
  };

  const offscreenAgentNode: SelfHostedPipelineNode = {
    id: "node.offscreen_agent",
    factoryId: "node.offscreen_agent",
    role: "offscreen_agent",
    category: "world_stage",
    name: "场外焦点 NPC 自主行动",
    icon: "🕵️",
    description: "有界场外自治：每刻按紧迫度评分唤醒至多 1 名不在玩家身边的 NPC，根据其隔离记忆自主跨场景走动、私下串供或整理状态（写入 public:false 私密事件）。",
    enabled: true,
    position: { x: 1260, y: 255 },
    temperature: 0.35,
    maxOutputTokens: 1200,
    prompt: `你正在驱动场外角色「{{selectedActor}}」的自主行动（当前世界第 {{worldTick}} 刻）。
你此刻身处物理地点：「{{actorLocation}}」（玩家当前在「{{playerLocation}}」，不在你身边！）。
与你同处该地点的其他角色：{{coLocatedActors}}。
全地图可前往的物理地点列表：{{allLocations}}。

【场外自主行动准则】
1. 审视你当前的内心紧迫目标（user.world.memory）与承诺。如果目标驱使你去找其他角色（如探口风、串供、求助、核对线索）且对方不在当前地点，请输出 move_actor 动身前往对方常驻地点！
2. 如果当前地点已有其他角色在场，你可以与其进行私下交谈或交接物品（玩家和其他地点的人绝对听不见）。
3. summary 请用生动的叙事描写你在场外做的事或私下说的话。所有场外行动默认对玩家保密（isPublic: false）。

{{modulePrompts}}

【可用世界动作】
- 动身前往其他地点：{"type":"move_actor","actor":"{{selectedActor}}","location":"目标地点ID"}
- 记录新认知：{"type":"add_knowledge","actor":"{{selectedActor}}","statement":"场外获知或决断的结论"}
- 更新情绪/动机：{"type":"set_emotion","actor":"{{selectedActor}}","emotion":"新情绪","reason":"原因"}
- 与同场角色交接物品：{"type":"transfer_item","item":物品ID,"fromOwnerKind":"actor","fromOwnerId":"{{selectedActor}}","toOwnerKind":"actor"|"location","toOwnerId":目标ID}

只输出一个合法 JSON 对象：
{
  "primaryActor": "{{selectedActor}}",
  "kind": "action",
  "summary": "<场外自主行动或私密对话描写>",
  "isPublic": false,
  "audience": [],
  "witnesses": [],
  "effects": []
}`,
    scriptCode: `(ctx) => {
  // 阶段 1 (select)：对所有不在玩家当前地点的场外 NPC 打分，仅当最高紧迫度 >= 50 时唤醒 1 人（否则 0 模型调用）
  if (ctx.phase === "select") {
    const candidates = ctx.offscreenActors.map((a) => {
      let urgency = 0;
      const reasons = [];
      const activeCms = (a.commitments || []).filter((c) => c.status === "active");
      if (activeCms.length > 0) {
        urgency += 45 * activeCms.length;
        reasons.push(\`背负 \${activeCms.length} 项活跃承诺\`);
      }
      const activeGoals = ((a.mind && a.mind.goals) || []).filter((g) => g.status === "active");
      const urgentGoal = activeGoals.find(
        (g) => /趁|悄悄|急|赶在|串供|立刻|连夜/.test(g.text)
      );
      if (urgentGoal) {
        urgency += 40;
        reasons.push(\`紧迫目标：\${urgentGoal.text}\`);
      } else if (activeGoals.length > 0) {
        urgency += 15;
      }
      if (activeGoals.length >= 3) {
        urgency += 20;
        reasons.push("新增突发目标驱使");
      }
      const emo = (a.mind && a.mind.emotion) || "";
      if (/焦|急|虚|慌|不安/.test(emo)) {
        urgency += 15;
        reasons.push(\`情绪：\${emo}\`);
      }
      return {
        actorId: a.actorId,
        locationId: a.locationId,
        urgency,
        reason: reasons.join("；") || "场外日常待命",
      };
    });
    candidates.sort((a, b) => b.urgency - a.urgency);
    const top = candidates[0];
    return top && top.urgency >= 50 ? top : null;
  }

  // 阶段 2 (parse)：解析场外行动提案，硬性锁定 isPublic: false 与场外同场受众，杜绝玩家千里顺风耳
  const obj = JSON.parse(ctx.normalizedRaw);
  const peersHere = (ctx.coLocatedActors || []).filter((id) => id !== ctx.actorId);
  const rawAud = Array.isArray(obj.audience) ? obj.audience.map(String) : peersHere;
  const safeAudience = [...new Set([...peersHere, ...rawAud.filter((id) => peersHere.includes(id))])];

  return {
    primaryActor: String(obj.primaryActor || ctx.actorId),
    kind: obj.kind === "dialogue" && safeAudience.length > 0 ? "dialogue" : "action",
    summary: String(obj.summary || "").trim(),
    isPublic: false,
    audience: safeAudience,
    witnesses: [],
    effects: Array.isArray(obj.effects) ? obj.effects : [],
  };
}`,
  };

  const worldDirectorNode: SelfHostedPipelineNode = {
    id: "node.world_director",
    factoryId: "node.world_director",
    role: "world_director",
    category: "world_stage",
    name: "宏观世界导演 AI（可选）",
    icon: "🎭",
    description: "动态节奏与氛围调控节点（默认待命，随时可在节点开关上一键启用）：审视全局戏剧张力与进展停滞度，动态投放环境氛围事件、微调角色动机或调度 NPC 登场施压。",
    enabled: false,
    position: { x: 1260, y: 425 },
    temperature: 0.4,
    maxOutputTokens: 900,
    prompt: `你是互动叙事世界的「宏观世界导演 AI」（当前第 {{worldTick}} 刻，玩家位于「{{playerLocation}}」）。
请审视 user.macroWorld 中的全局因果进度、各角色位置与最近事件节奏：
- 若当前冲突紧凑自然，无需强行干预，输出 {"action":"hold","reason":"节奏良好"}；
- 若玩家调查陷入停滞、场面过于平淡或需要制造戏剧压力，可输出一次动态世界调度（环境氛围事件、调度某位 NPC 走进玩家所在场景、或强化某角色的紧迫目标）。

只输出合法 JSON：
{
  "action": "intervene" | "hold",
  "reason": "<导演判断依据>",
  "summary": "<当 action=intervene 时写入世界日志的环境或登场描写>",
  "visibilityLocationId": "public" | "<特定地点ID>",
  "relocateActor": { "actorId": "<可选角色ID>", "toLocationId": "<目标地点ID>" } | null,
  "nudgeMind": { "actorId": "<可选角色ID>", "goalText": "<可选新目标>", "emotion": "<可选新情绪>" } | null,
  "setFacts": {}
}`,
    scriptCode: `(ctx) => {
  // 阶段 1 (should_run)：可按需配置每 N 刻触发一次（默认启用时每刻审视）
  if (ctx.phase === "should_run") {
    return true;
  }
  // 阶段 2 (parse)：解析世界导演调控指令
  const obj = JSON.parse(ctx.normalizedRaw);
  if (!obj || obj.action === "hold" || !obj.summary) {
    return { action: "hold", reason: String(obj?.reason || "保持当前叙事节奏") };
  }
  return {
    action: "intervene",
    reason: String(obj.reason || "导演动态控场"),
    summary: String(obj.summary).trim(),
    visibilityLocationId: obj.visibilityLocationId || "public",
    relocateActor: obj.relocateActor && obj.relocateActor.actorId && obj.relocateActor.toLocationId
      ? { actorId: String(obj.relocateActor.actorId), toLocationId: String(obj.relocateActor.toLocationId) }
      : null,
    nudgeMind: obj.nudgeMind && obj.nudgeMind.actorId
      ? {
          actorId: String(obj.nudgeMind.actorId),
          goalText: obj.nudgeMind.goalText ? String(obj.nudgeMind.goalText) : "",
          emotion: obj.nudgeMind.emotion ? String(obj.nudgeMind.emotion) : "",
        }
      : null,
    setFacts: obj.setFacts && typeof obj.setFacts === "object" && !Array.isArray(obj.setFacts) ? obj.setFacts : {},
  };
}`,
  };

  if (mode === "minimal") {
    return [ctxNode, actorNode, validatorNode, committerNode];
  }
  if (mode === "reflective") {
    return [
      ctxNode,
      routerNode,
      actorNode,
      reflectorNode,
      validatorNode,
      committerNode,
      worldPulseNode,
      offscreenAgentNode,
    ];
  }
  return [
    ctxNode,
    routerNode,
    directorNode,
    actorNode,
    validatorNode,
    committerNode,
    worldPulseNode,
    offscreenAgentNode,
    worldDirectorNode,
  ];
}

/** 为一组模块与管线节点推导标准有向图连线。 */
export function buildDefaultEdges(
  modules: readonly SelfHostedMemoryModule[],
  nodes: readonly SelfHostedPipelineNode[],
): ArchitectureEdge[] {
  const edges: ArchitectureEdge[] = [];
  const add = (from: string, to: string) => {
    edges.push({ id: `e:${from}->${to}`, from, to });
  };

  const ctx = nodes.find((n) => n.role === "context_assembler");
  const router = nodes.find((n) => n.role === "router");
  const director = nodes.find((n) => n.role === "director");
  const actor = nodes.find((n) => n.role === "actor_turn");
  const reflector = nodes.find((n) => n.role === "reflector");
  const validators = nodes.filter((n) => n.role === "validator");
  const committer = nodes.find((n) => n.role === "committer");
  const worldPulse = nodes.find((n) => n.role === "world_pulse");
  const offscreenAgents = nodes.filter((n) => n.role === "offscreen_agent");
  const worldDirectors = nodes.filter((n) => n.role === "world_director");

  const memTarget = ctx ?? actor;
  if (memTarget) {
    for (const m of modules) add(m.id, memTarget.id);
  }

  // 主推理与世界演化链：
  // context -> [router] -> [director] -> actor -> [reflector] -> [validators...] -> committer -> [world_pulse] -> [offscreen_agent] -> [world_director]
  const chain = [
    ctx,
    router,
    director,
    actor,
    reflector,
    ...validators,
    committer,
    worldPulse,
    ...offscreenAgents,
    ...worldDirectors,
  ].filter((x): x is SelfHostedPipelineNode => Boolean(x));

  for (let i = 0; i < chain.length - 1; i++) {
    add(chain[i]!.id, chain[i + 1]!.id);
  }
  return edges;
}

/** 获取架构当前的有效连线列表（若蓝图已显式持有 edges 数组则严格以用户连线为准）。 */
export function resolveArchitectureEdges(arch: ArchitectureBlueprint): ArchitectureEdge[] {
  if (Array.isArray(arch.edges)) {
    const validIds = new Set([
      ...arch.memoryModules.map((m) => m.id),
      ...arch.pipelineNodes.map((n) => n.id),
    ]);
    return arch.edges.filter((e) => e && validIds.has(e.from) && validIds.has(e.to) && e.from !== e.to);
  }
  return buildDefaultEdges(arch.memoryModules, arch.pipelineNodes);
}

/** 检测有向图是否存在环（用于在画布拉线与保存校验时阻止死循环连线）。 */
export function hasGraphCycle(edges: readonly ArchitectureEdge[]): boolean {
  const adj = new Map<string, string[]>();
  const nodes = new Set<string>();
  for (const e of edges) {
    nodes.add(e.from);
    nodes.add(e.to);
    const list = adj.get(e.from) ?? [];
    list.push(e.to);
    adj.set(e.from, list);
  }
  const state = new Map<string, 0 | 1 | 2>(); // 1=visiting, 2=done
  const dfs = (u: string): boolean => {
    state.set(u, 1);
    for (const v of adj.get(u) ?? []) {
      const st = state.get(v) ?? 0;
      if (st === 1) return true;
      if (st === 0 && dfs(v)) return true;
    }
    state.set(u, 2);
    return false;
  };
  for (const n of nodes) {
    if ((state.get(n) ?? 0) === 0 && dfs(n)) return true;
  }
  return false;
}

export function defaultArchitectureBlueprint(
  preset: "minimal" | "dramatic" | "reflective" = "dramatic",
): ArchitectureBlueprint {
  const names = {
    minimal: "极简直连架构（1 次 AI + 自举四模块）",
    dramatic: "群像与活态世界架构（多拍导演 + Storylet + 场外自治）",
    reflective: "深度反思与活态世界架构（回合后复盘 + 场外自治）",
  };
  const memoryModules = factoryMemoryModules();
  const pipelineNodes = factoryPipelineNodes(preset);
  return {
    schemaVersion: 2,
    id: `arch-${preset}`,
    name: names[preset],
    memoryModules,
    pipelineNodes,
    edges: buildDefaultEdges(memoryModules, pipelineNodes),
  };
}

export function validateArchitectureBlueprint(arch: ArchitectureBlueprint): void {
  if (!arch || typeof arch !== "object") {
    throw new WorldEngineError("INVALID_TEXT", "架构蓝图必须是对象");
  }
  if (arch.schemaVersion !== 2) {
    throw new WorldEngineError("INVALID_TEXT", "架构蓝图 schemaVersion 必须为 2");
  }
  if (!Array.isArray(arch.memoryModules) || !Array.isArray(arch.pipelineNodes)) {
    throw new WorldEngineError("INVALID_TEXT", "memoryModules 与 pipelineNodes 必须是数组");
  }

  const modIds = new Set<string>();
  for (const m of arch.memoryModules) {
    if (!m.id || !/^[a-zA-Z0-9_.-]{1,64}$/.test(m.id)) {
      throw new WorldEngineError("INVALID_TEXT", `模块 ID 不合法：${String(m.id)}`);
    }
    if (modIds.has(m.id)) throw new WorldEngineError("INVALID_TEXT", `模块 ID 重复：${m.id}`);
    modIds.add(m.id);
    if (!m.name?.trim()) throw new WorldEngineError("INVALID_TEXT", `模块 ${m.id} 名称不能为空`);
    if (typeof m.retrieveCode !== "string" || !m.retrieveCode.trim()) {
      throw new WorldEngineError("INVALID_TEXT", `模块「${m.name}」的检索源码 retrieveCode 不能为空`);
    }
    if (typeof m.applyActionCode !== "string" || !m.applyActionCode.trim()) {
      throw new WorldEngineError("INVALID_TEXT", `模块「${m.name}」的动作演化源码 applyActionCode 不能为空`);
    }
  }

  const nodeIds = new Set<string>();
  for (const n of arch.pipelineNodes) {
    if (!n.id?.trim()) throw new WorldEngineError("INVALID_TEXT", "管线节点缺少 ID");
    if (nodeIds.has(n.id)) throw new WorldEngineError("INVALID_TEXT", `管线节点 ID 重复：${n.id}`);
    nodeIds.add(n.id);
    if (typeof n.scriptCode !== "string" || !n.scriptCode.trim()) {
      throw new WorldEngineError("INVALID_TEXT", `管线节点「${n.name}」的源码 scriptCode 不能为空`);
    }
  }

  if (!arch.pipelineNodes.some((n) => n.role === "actor_turn" && n.enabled)) {
    throw new WorldEngineError("INVALID_TEXT", "管线中必须保留启用状态的「角色第一人称演绎 (actor_turn)」节点");
  }
  if (!arch.pipelineNodes.some((n) => n.role === "committer")) {
    throw new WorldEngineError("INVALID_TEXT", "管线必须包含「原子状态提交器 (committer)」节点");
  }
  const resolvedEdges = resolveArchitectureEdges(arch);
  if (hasGraphCycle(resolvedEdges)) {
    throw new WorldEngineError("INVALID_TEXT", "架构画布连线不能包含死循环回路（Cycle）");
  }
}

/** 读取角色在某自举记忆模块下的当前状态（未写入过时动态运行该模块的 initCode 计算初始状态）。 */
export function resolveModuleLiveState(
  state: WorldState,
  mod: SelfHostedMemoryModule,
  actorId: string,
  evalInit: (code: string, ctx: { state: WorldState; actorId: string }) => JsonValue,
): JsonValue {
  const dom = archModuleDomain(mod.id);
  const stored = state.customState[dom]?.[actorId];
  if (stored !== undefined) return stored;
  if (!mod.initCode?.trim()) return {};
  return evalInit(mod.initCode, { state, actorId });
}
