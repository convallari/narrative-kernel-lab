import type { ActorId, EffectKind, NarrativeEvent, WorldState } from "../core/types.ts";
import { WorldEngineError } from "../core/errors.ts";
import type {
  ContextNodeConfig,
  KernelConfig,
  SystemContextScope,
  ValidateNodeConfig,
} from "../core/kernel-config.ts";
import { aiNodeConfig, contextConfig, validateConfig } from "../core/kernel-config.ts";

/**
 * effect schema 的单一事实来源：提示词与前端透视面板中的全部效果签名只在此处维护。
 */
export const EFFECT_SIGNATURES: ReadonlyArray<{
  kind: EffectKind;
  layer: "fact" | "memory" | "mind" | "item" | "world" | "custom";
  signature: string;
  note?: string;
}> = [
  { kind: "set_fact", layer: "fact", signature: '{"type":"set_fact","key":"...","value":...,"audience":[...可选]}', note: "省略 audience 为公共事实；填写 audience 为受限事实（仅受众角色可见）" },
  { kind: "add_knowledge", layer: "memory", signature: '{"type":"add_knowledge","actor":"在场角色id","statement":"..."}', note: "actor 只能是注册角色，且必须亲历观察到本事件（checkObservation）" },
  { kind: "create_commitment", layer: "memory", signature: '{"type":"create_commitment","issuer":"...","recipient":"player 或角色id","summary":"..."}', note: "recipient 必须在本回合 audience 中被当面告知" },
  { kind: "transition_commitment", layer: "memory", signature: '{"type":"transition_commitment","actor":"...","commitment":"...","status":"fulfilled|released|broken"}', note: "只有发起人能转态，且终态不可再转（checkCommitmentLifecycle）" },
  { kind: "move_actor", layer: "world", signature: '{"type":"move_actor","actor":"...","location":"..."}' },
  { kind: "satisfy_attractor", layer: "world", signature: '{"type":"satisfy_attractor","attractor":"..."}', note: "受节点前置依赖与 hard/elastic/free 强度控制" },
  { kind: "create_item", layer: "item", signature: '{"type":"create_item","item":"...","itemType":"...","name":"...","ownerKind":"player|actor|location","ownerId":"..."}' },
  { kind: "transfer_item", layer: "item", signature: '{"type":"transfer_item","item":"...","fromOwnerKind":"...","fromOwnerId":"...","toOwnerKind":"...","toOwnerId":"..."}' },
  { kind: "show_item", layer: "item", signature: '{"type":"show_item","item":"...","fromOwnerKind":"...","fromOwnerId":"..."}', note: "出示实物证据，校验真实持有但不改变归属" },
  { kind: "consume_item", layer: "item", signature: '{"type":"consume_item","item":"...","fromOwnerKind":"...","fromOwnerId":"..."}' },
  { kind: "update_goal", layer: "mind", signature: '{"type":"update_goal","actor":"...","op":"add|achieve|abandon","goalId":"...","text":"...","reason":"..."}', note: "硬所有权：actor 必须是行动者本人；add 给 text，achieve/abandon 引用已有 goalId" },
  { kind: "set_motivation", layer: "mind", signature: '{"type":"set_motivation","actor":"...","motivation":"...","reason":"..."}', note: "硬所有权：actor 必须是本人，reason 必填" },
  { kind: "set_emotion", layer: "mind", signature: '{"type":"set_emotion","actor":"...","emotion":"...","reason":"..."}', note: "硬所有权：actor 必须是本人，reason 必填" },
  { kind: "update_attitude", layer: "mind", signature: '{"type":"update_attitude","actor":"...","targetActor":"...","label":"...","reason":"..."}', note: "硬所有权：actor 必须是本人，reason 必填" },
  { kind: "custom_state", layer: "custom", signature: '{"type":"custom_state","actor":"...","domain":"...","key":"...","op":"set|merge|append|remove","value":...,"reason":"..."}', note: "硬所有权：actor 必须是本人；remove 不带 value，其余带 value" },
];

export const EFFECT_KINDS: readonly EffectKind[] = [
  "set_fact", "add_knowledge", "create_commitment", "transition_commitment",
  "move_actor", "satisfy_attractor", "create_item", "transfer_item",
  "show_item", "consume_item",
  "update_goal", "set_motivation", "set_emotion", "update_attitude",
  "custom_state",
];

function assertEffectSignatures(): void {
  const covered = EFFECT_SIGNATURES.map((s) => s.kind);
  if (new Set(covered).size !== covered.length) {
    throw new Error("EFFECT_SIGNATURES 存在重复 kind");
  }
  for (const kind of EFFECT_KINDS) {
    if (!covered.includes(kind)) throw new Error(`EFFECT_SIGNATURES 缺少 ${kind}`);
  }
}
assertEffectSignatures();

export function effectSchemaText(): string {
  return EFFECT_SIGNATURES.map((s) =>
    `   - ${s.signature}${s.note ? `（${s.note}）` : ""}`,
  ).join("\n");
}

export function defaultRouterPrompt(presentActors: readonly ActorId[]): string {
  const list = presentActors.length > 0 ? presentActors.join(", ") : "（当前无在场角色）";
  return `你是互动叙事系统的「选角器」。根据玩家输入与当前世界上下文，从当前场景在场角色中选出本回合最该做出反应的首要角色。
只输出 JSON，不要解释或 Markdown：{"actorId":"...","reason":"..."}。
actorId 必须是在场角色之一：${list}。
依据角色身份、位置、当前对话相关性来选择，不要每次机械选同一个角色。`;
}

export function defaultDirectorPrompt(maxBeats = 4): string {
  return `你是互动叙事系统的「导演」。基于玩家输入、世界上下文和选角器选出的首要回应者，安排本回合先后发生的剧情节拍。
只输出 JSON，不要解释或 Markdown：{"beats":[{"actorId":"...","beat":"...","tone":"...","notes":"..."}]}。
要求：
1. beats 是本回合先后发生的 1 到 ${maxBeats} 个节拍，每个节拍的 actorId 必须是当前场景在场角色。
2. 第一个节拍通常是选角器选中的角色；若需要其他角色当场回应、反驳或作证，就追加节拍，让多个角色在同一回合形成真实交锋，而不是轮流单口。
3. 每个 beat 用一句话说明该角色应做什么，让它主动推进自己的目标、符合其身份，而不是被动复述玩家。
4. 同一角色不要在相邻节拍重复出场；没有多人互动必要时只给一个节拍。`;
}

export function defaultSystemPrompt(
  presentActors: readonly ActorId[],
): string {
  const actorList = presentActors.length > 0 ? presentActors.join(", ") : "（当前无在场角色）";
  return `你是互动叙事世界的「角色演绎器」。你不是在转述或复述玩家的话，而是在扮演场景中真实存在的角色，让剧情像戏剧一样当场发生。

规则：
1. 只依据注入的「角色局部世界与记忆视图（world）」推理。你只能知道 world.visibleEvents（亲历事件流）、你自己的 knowledge / commitments / mind 以及可见的 facts / items；未出现在 world 中的他人私密与场外事件视为你完全不知情。
2. 本回合由 primaryActor 主导行动，它必须是当前场景中在场的角色之一：${actorList}。让该角色以符合其身份与性格的方式第一人称说话、做事，绝不用第三人称旁白描述"玩家试图做什么"。
3. audience 是能听到这段事件的角色，可包含 "player"；witnesses 是现场见证人；isPublic 表示是否对全镇所有人公开。
4. 角色说的话写在 summary，谁能听到写在 audience；亲历对话会自动进入受众的 visibleEvents 事件流，只有需要提炼为关键长期结论时才用 add_knowledge。
5. effects 只描述真正的世界状态变更，只能使用下列类型，字段名严格保持英文：
${effectSchemaText()}
6. 玩家只是口头"声称"拥有某物，不改变世界；只有真实持有该物品并明确"出示 / 给予 / 使用"时，才用 show_item / transfer_item / consume_item，内核会校验真实归属。玩家说法与事实矛盾时，角色应当面质疑，effects 留空。
7. 承诺有四种状态：active 待履行、fulfilled 已履行、released 已解除、broken 已违约；只有承诺发起者能用 transition_commitment 转态，终态不可再转。
8. 当角色的内心因本回合事件发生变化时，用 update_goal / set_motivation / set_emotion / update_attitude 更新"行动者本人"的心理，并在 reason 写明触发依据；只能改 primaryActor 自己，不能改他人内心。
9. 没有真实世界变更时，effects 输出空数组。
10. 当上述效果无法表达某个业务变量（如声望、阵营、计数）时，用 custom_state 写入自定义状态通道（domain / key / op: set|merge|append|remove）。
11. 只输出一个 JSON 对象，不要解释或 Markdown 代码块。根字段严格为：primaryActor, kind, summary, isPublic, audience, witnesses, effects。`;
}

/** 占位符可用变量；自定义模板用 {{key}} 引用。 */
export function buildTemplateVars(
  state: WorldState,
  presentActors: readonly ActorId[],
): Record<string, string> {
  return {
    presentActors: presentActors.length > 0 ? presentActors.join(", ") : "（当前无在场角色）",
    revision: String(state.revision),
    playerLocation: state.playerLocationId,
    effectSchema: effectSchemaText(),
  };
}

/** 替换模板中的 {{var}}；未知占位符保留原样。 */
export function applyPlaceholders(template: string, vars: Record<string, string>): string {
  return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (whole, key: string) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return vars[key]!;
    return whole;
  });
}

export type ObserveReason = "self" | "audience" | "witness" | "public" | "recorded";

export function classifyObserveReason(
  event: NarrativeEvent,
  actorId: ActorId,
  memoryIds?: ReadonlySet<string>,
): ObserveReason | null {
  if (event.primaryActorId === actorId) return "self";
  if (event.audienceIds.includes(actorId)) return "audience";
  if (event.witnessIds.includes(actorId)) return "witness";
  if (event.public) return "public";
  if (memoryIds?.has(event.eventId)) return "recorded";
  return null;
}

function sliceByWindow<T>(items: readonly T[], windowSize: number | undefined): T[] {
  const win = windowSize ?? 12;
  if (win <= 0 || items.length <= win) return [...items];
  return items.slice(items.length - win);
}

export interface ProjectedEventItem {
  readonly eventId: string;
  readonly revision: number;
  readonly kind: NarrativeEvent["kind"];
  readonly actor: string;
  readonly summary: string;
  readonly public: boolean;
  readonly observeReason: ObserveReason | "omniscient";
}

function formatEventItem(
  ev: NarrativeEvent,
  observeReason: ObserveReason | "omniscient",
): ProjectedEventItem {
  return {
    eventId: ev.eventId,
    revision: ev.revision,
    kind: ev.kind,
    actor: ev.primaryActorId,
    summary: ev.summary,
    public: ev.public,
    observeReason,
  };
}

/**
 * 全知视角世界投影（用于 directorContextScope="omniscient" 等全知系统节点）。
 */
export function projectedWorld(
  state: WorldState,
  cfg: ContextNodeConfig,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (cfg.includeMeta) {
    out.revision = state.revision;
    out.playerLocation = state.playerLocationId;
  }
  if (cfg.includeFacts) out.facts = state.facts;

  if (cfg.includeVisibleEvents ?? true) {
    const sorted = [...state.eventLog].sort((a, b) => a.revision - b.revision);
    out.visibleEvents = sliceByWindow(sorted, cfg.visibleEventsWindow).map((ev) =>
      formatEventItem(ev, "omniscient"),
    );
  }

  const includeActorBlock =
    cfg.includeKnowledge || cfg.includeCommitments ||
    cfg.includeActorIdentity || cfg.includeGoals ||
    cfg.includeMotivation || cfg.includeEmotion || cfg.includeAttitudes;
  if (includeActorBlock) {
    out.actors = state.actors.map((actor) => {
      const projected: Record<string, unknown> = {
        actorId: actor.actorId,
        locationId: actor.locationId,
      };
      if (cfg.includeActorIdentity) {
        projected.identity = actor.identity ?? null;
      }
      projectInnerState(actor, cfg, projected);
      return projected;
    });
  }

  projectSharedBlocks(state, cfg, out);

  if (cfg.includeCustomState) {
    out.customState = state.customState;
  }
  return out;
}

/** 公共世界结构（节点/物品/场景）：角色与公共视角共用，按字段开关投影。 */
function projectSharedBlocks(
  state: WorldState,
  cfg: ContextNodeConfig,
  out: Record<string, unknown>,
): void {
  if (cfg.includeAttractors) {
    out.attractors = state.attractors.map((attractor) => {
      const item: Record<string, unknown> = {
        attractorId: attractor.attractorId,
        status: attractor.status,
      };
      if (cfg.attractorsIncludePrerequisites) {
        item.prerequisites = attractor.prerequisiteIds;
      }
      return item;
    });
  }
  if (cfg.includeItems) {
    out.items = state.items.map((item) => ({
      itemId: item.itemId,
      itemType: item.itemType,
      name: item.name,
      ownerKind: item.ownerKind,
      ownerId: item.ownerId,
    }));
  }
  if (cfg.includeScene) {
    out.scene = state.activeScene === null
      ? null
      : {
        sceneId: state.activeScene.sceneId,
        present: state.activeScene.presentActorIds,
      };
  }
}

/** 投影单个角色的内在状态（知识/承诺/心理），按字段开关。 */
function projectInnerState(
  actor: WorldState["actors"][number],
  cfg: ContextNodeConfig,
  projected: Record<string, unknown>,
): void {
  if (cfg.includeKnowledge) {
    projected.knowledge = actor.knowledge.map((knowledge) => {
      const item: Record<string, unknown> = { statement: knowledge.statement };
      if (cfg.knowledgeIncludeSource) item.sourceEvent = knowledge.sourceEventId;
      return item;
    });
  }
  if (cfg.includeCommitments) {
    let commitments = actor.commitments;
    if (cfg.commitmentsActiveOnly) {
      commitments = commitments.filter((commitment) => commitment.status === "active");
    }
    projected.commitments = commitments.map((commitment) => ({
      commitmentId: commitment.commitmentId,
      summary: commitment.summary,
      status: commitment.status,
      madeTo: commitment.madeToActorId,
    }));
  }
  if (cfg.includeGoals) projected.goals = actor.mind.goals;
  if (cfg.includeMotivation) projected.motivation = actor.mind.motivation;
  if (cfg.includeEmotion) projected.emotion = actor.mind.emotion;
  if (cfg.includeAttitudes) projected.attitudes = actor.mind.attitudes;
}

const includeAnyInner = (cfg: ContextNodeConfig): boolean =>
  cfg.includeKnowledge || cfg.includeCommitments || cfg.includeGoals ||
  cfg.includeMotivation || cfg.includeEmotion || cfg.includeAttitudes;

/**
 * 角色视角世界与四层记忆投影：
 * 1. 强制内核硬可见性（公开/本人/受众/见证 + 事实可见性）；
 * 2. 叠加该角色显式配置的 PerceptionPolicy 放宽；
 * 3. 按滑动窗口投影亲历事件流 visibleEvents（Episodic Memory）；
 * 4. 投影自身（及被授权观察角色）的知识、承诺与四维心理。
 */
export function projectActorWorld(
  state: WorldState,
  actorId: ActorId,
  cfg: ContextNodeConfig,
): Record<string, unknown> {
  const self = state.actors.find((actor) => actor.actorId === actorId);
  if (self === undefined) {
    throw new WorldEngineError("UNKNOWN_ACTOR", `unknown actor ${actorId}`);
  }
  const policy = self.perception;
  const observable = new Set(policy.observableActorIds);
  const extraFacts = new Set(policy.extraFactKeys);
  const customDomains = new Set(policy.customStateDomains);
  const memoryIds = new Set(self.memoryEventIds);

  const out: Record<string, unknown> = {};
  if (cfg.includeMeta) {
    out.revision = state.revision;
    out.playerLocation = state.playerLocationId;
  }
  if (cfg.includeFacts) {
    out.facts = Object.fromEntries(
      Object.entries(state.facts).filter(([key]) => {
        const visibility = state.factVisibility[key] ?? "public";
        if (visibility === "public") return true;
        return visibility.includes(actorId) || extraFacts.has(key);
      }),
    );
  }

  if (cfg.includeVisibleEvents ?? true) {
    const observableEvents: ProjectedEventItem[] = [];
    const sorted = [...state.eventLog].sort((a, b) => a.revision - b.revision);
    for (const ev of sorted) {
      const reason = classifyObserveReason(ev, actorId, memoryIds);
      if (reason !== null) {
        observableEvents.push(formatEventItem(ev, reason));
      }
    }
    out.visibleEvents = sliceByWindow(observableEvents, cfg.visibleEventsWindow);
  }

  const includeActorBlock =
    cfg.includeActorIdentity || includeAnyInner(cfg);
  if (includeActorBlock) {
    out.actors = state.actors.map((actor) => {
      const isSelf = actor.actorId === actorId;
      const canReadInner = isSelf || observable.has(actor.actorId);
      const projected: Record<string, unknown> = {
        actorId: actor.actorId,
        locationId: actor.locationId,
      };
      if (cfg.includeActorIdentity) {
        projected.identity = actor.identity ?? null;
      }
      if (canReadInner && includeAnyInner(cfg)) {
        projectInnerState(actor, cfg, projected);
      }
      return projected;
    });
  }

  projectSharedBlocks(state, cfg, out);
  if (cfg.includeCustomState) {
    out.customState = Object.fromEntries(
      Object.entries(state.customState).filter(([domain]) => customDomains.has(domain)),
    );
  }
  return out;
}

/**
 * 公共视角投影：不含任何角色的内在私密，只给公共事实、公开事件、角色外在身份/位置与公共世界结构。
 */
export function projectPublicWorld(
  state: WorldState,
  cfg: ContextNodeConfig,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (cfg.includeMeta) {
    out.revision = state.revision;
    out.playerLocation = state.playerLocationId;
  }
  if (cfg.includeFacts) {
    out.facts = Object.fromEntries(
      Object.entries(state.facts).filter(([key]) => {
        const visibility = state.factVisibility[key] ?? "public";
        return visibility === "public";
      }),
    );
  }
  if (cfg.includeVisibleEvents ?? true) {
    const publicEvents = [...state.eventLog]
      .sort((a, b) => a.revision - b.revision)
      .filter((ev) => ev.public)
      .map((ev) => formatEventItem(ev, "public"));
    out.visibleEvents = sliceByWindow(publicEvents, cfg.visibleEventsWindow);
  }
  if (cfg.includeActorIdentity) {
    out.actors = state.actors.map((actor) => ({
      actorId: actor.actorId,
      locationId: actor.locationId,
      identity: actor.identity ?? null,
    }));
  }
  projectSharedBlocks(state, cfg, out);
  return out;
}

/** 按系统节点配置的视野（public / omniscient）投影世界。 */
export function projectSystemWorld(
  state: WorldState,
  cfg: ContextNodeConfig,
  scope: SystemContextScope,
): Record<string, unknown> {
  return scope === "public"
    ? projectPublicWorld(state, cfg)
    : projectedWorld(state, cfg);
}

/**
 * 构造意图消息：系统提示词（节点自定义或默认）+ 投影后的世界。
 */
export function buildIntentMessages(
  state: WorldState,
  playerInput: string,
  config: KernelConfig,
  nodeId?: string,
): Array<{ role: "system" | "user"; content: string }> {
  const aiCfg = aiNodeConfig(config, nodeId);
  const custom = aiCfg.prompt.trim();
  const presentActors = state.activeScene?.presentActorIds ?? [];
  const systemContent = custom !== ""
    ? applyPlaceholders(custom, buildTemplateVars(state, presentActors))
    : defaultSystemPrompt(presentActors);
  return [
    { role: "system", content: systemContent },
    {
      role: "user",
      content: JSON.stringify({
        playerInput,
        world: projectPublicWorld(state, contextConfig(config)),
      }),
    },
  ];
}

/* ================= 四层记忆机制透视器（零黑盒） ================= */

export type MemoryInspectionTarget =
  | { readonly kind: "actor"; readonly actorId: ActorId }
  | { readonly kind: "system"; readonly role: "router" | "director" };

export interface MaskedEntry {
  readonly category: "event" | "fact" | "actor_mind" | "custom_domain";
  readonly id: string;
  readonly summary: string;
  readonly reason: string;
}

export interface FourLayerMemoryReport {
  readonly target: MemoryInspectionTarget;
  readonly revision: number;
  readonly layer1_perception: {
    readonly mode: "actor_isolated" | "system_public" | "system_omniscient";
    readonly hardRules: readonly string[];
    readonly policy: {
      readonly extraFactKeys: readonly string[];
      readonly observableActorIds: readonly string[];
      readonly customStateDomains: readonly string[];
    } | null;
    readonly systemScope: SystemContextScope | null;
    readonly visibleSummary: {
      readonly visibleEventsCount: number;
      readonly maskedEventsCount: number;
      readonly visibleFactsCount: number;
      readonly maskedFactsCount: number;
      readonly readableActorsCount: number;
      readonly maskedActorsCount: number;
    };
    readonly maskedItems: readonly MaskedEntry[];
  };
  readonly layer2_storage: {
    readonly episodicEvents: ReadonlyArray<ProjectedEventItem>;
    readonly semanticKnowledge: ReadonlyArray<{
      readonly knowledgeId: string;
      readonly statement: string;
      readonly sourceEventId: string;
      readonly sourceSummary: string | null;
    }>;
    readonly commitments: ReadonlyArray<{
      readonly commitmentId: string;
      readonly relation: "issued" | "received" | "system_view";
      readonly issuerId: string;
      readonly madeToActorId: string;
      readonly summary: string;
      readonly status: string;
      readonly sourceEventId: string;
      readonly resolutionEventId: string | null;
    }>;
    readonly mind: {
      readonly identity: WorldState["actors"][number]["identity"] | null;
      readonly goals: WorldState["actors"][number]["mind"]["goals"];
      readonly motivation: string;
      readonly emotion: string;
      readonly attitudes: WorldState["actors"][number]["mind"]["attitudes"];
    } | null;
  };
  readonly layer3_projection: {
    readonly includeVisibleEvents: boolean;
    readonly visibleEventsWindow: number;
    readonly totalObservableEvents: number;
    readonly projectedEventsCount: number;
    readonly truncatedOldEventsCount: number;
    readonly enabledChannels: readonly string[];
    readonly disabledChannels: readonly string[];
    readonly projectedPayload: Record<string, unknown>;
  };
  readonly layer4_writeGates: {
    readonly activeSceneId: string | null;
    readonly isPresentInActiveScene: boolean;
    readonly allowedEffects: readonly EffectKind[];
    readonly blockedEffects: readonly EffectKind[];
    readonly activeValidationGuards: ReadonlyArray<{
      readonly key: keyof ValidateNodeConfig | "mindOwnership" | "atomicCommit";
      readonly enabled: boolean;
      readonly description: string;
    }>;
  };
}

const CHANNEL_NAMES: ReadonlyArray<[keyof ContextNodeConfig, string]> = [
  ["includeMeta", "元信息 (revision/playerLocation)"],
  ["includeFacts", "世界事实 (facts)"],
  ["includeVisibleEvents", "亲历事件流 (visibleEvents)"],
  ["includeKnowledge", "语义知识 (knowledge)"],
  ["knowledgeIncludeSource", "知识来源事件 ID"],
  ["includeCommitments", "承诺状态机 (commitments)"],
  ["commitmentsActiveOnly", "仅活跃承诺过滤"],
  ["includeActorIdentity", "静态身份卡 (identity)"],
  ["includeGoals", "心理·目标 (goals)"],
  ["includeMotivation", "心理·动机 (motivation)"],
  ["includeEmotion", "心理·情绪 (emotion)"],
  ["includeAttitudes", "心理·态度 (attitudes)"],
  ["includeAttractors", "因果节点 (attractors)"],
  ["attractorsIncludePrerequisites", "节点前置依赖"],
  ["includeItems", "实物归属 (items)"],
  ["includeScene", "当前场景 (scene)"],
  ["includeCustomState", "自定义状态 (customState)"],
];

export function inspectMemoryMechanism(
  state: WorldState,
  config: KernelConfig,
  target: MemoryInspectionTarget,
  projectedOverride?: Record<string, unknown>,
): FourLayerMemoryReport {
  const ctxCfg = contextConfig(config);
  const valCfg = validateConfig(config);
  const includeEv = ctxCfg.includeVisibleEvents ?? true;
  const winSize = ctxCfg.visibleEventsWindow ?? 12;

  const enabledChannels: string[] = [];
  const disabledChannels: string[] = [];
  for (const [k, label] of CHANNEL_NAMES) {
    const val = k === "includeVisibleEvents" ? includeEv : Boolean(ctxCfg[k]);
    if (val) enabledChannels.push(label);
    else disabledChannels.push(label);
  }

  const guards: FourLayerMemoryReport["layer4_writeGates"]["activeValidationGuards"] = [
    { key: "checkObservation", enabled: valCfg.checkObservation, description: "未亲历观察的事件不得写入 add_knowledge（防凭空获知）" },
    { key: "checkCommitmentLifecycle", enabled: valCfg.checkCommitmentLifecycle, description: "仅承诺发起人可转态，终态不可逆转" },
    { key: "mindOwnership", enabled: true, description: "硬底座：心理变更（目标/动机/情绪/态度）只能修改行动者本人，且必须附带事件依据 reason" },
    { key: "checkEffectPermission", enabled: valCfg.checkEffectPermission, description: "角色只能提交当前场景动作授权矩阵内的 Effect 类型" },
    { key: "checkTargetPermission", enabled: valCfg.checkTargetPermission, description: "效果目标必须在动作允许的 target 角色范围内" },
    { key: "checkItemOwnership", enabled: valCfg.checkItemOwnership, description: "出示/转移/消耗物品必须校验真实持有归属（口头声称不改状态）" },
    { key: "checkAttractorPrerequisite", enabled: valCfg.checkAttractorPrerequisite, description: "因果节点推进需检查前置依赖（hard 驳回 / elastic 警告 / free 放行）" },
    { key: "checkRevision", enabled: valCfg.checkRevision, description: "乐观锁修订号校验与防事件重放" },
    { key: "atomicCommit", enabled: true, description: "硬底座：任一规则或扩展违规即整笔事务回滚，绝不产生半写入脏状态" },
  ];

  const sortedEvents = [...state.eventLog].sort((a, b) => a.revision - b.revision);
  const eventMap = new Map(sortedEvents.map((e) => [e.eventId, e]));

  if (target.kind === "system") {
    const scope: SystemContextScope =
      target.role === "router"
        ? (ctxCfg.routerContextScope ?? "public")
        : (ctxCfg.directorContextScope ?? "omniscient");
    const payload = projectedOverride ?? projectSystemWorld(state, ctxCfg, scope);
    const observableEvents = scope === "public"
      ? sortedEvents.filter((ev) => ev.public).map((ev) => formatEventItem(ev, "public"))
      : sortedEvents.map((ev) => formatEventItem(ev, "omniscient"));
    const projectedEventsCount = includeEv
      ? sliceByWindow(observableEvents, winSize).length
      : 0;

    const maskedItems: MaskedEntry[] = [];
    if (scope === "public") {
      for (const ev of sortedEvents) {
        if (!ev.public) {
          maskedItems.push({
            category: "event",
            id: ev.eventId,
            summary: `r${ev.revision} · ${ev.summary}`,
            reason: "系统节点设为 public 视野，私有对话/行动对其遮蔽",
          });
        }
      }
      for (const key of Object.keys(state.facts)) {
        const vis = state.factVisibility[key] ?? "public";
        if (vis !== "public") {
          maskedItems.push({
            category: "fact",
            id: key,
            summary: `受限事实 ${key}`,
            reason: `仅对 [${vis.join(", ")}] 可见，public 视野遮蔽`,
          });
        }
      }
      for (const actor of state.actors) {
        maskedItems.push({
          category: "actor_mind",
          id: actor.actorId,
          summary: `${actor.actorId} 的知识/承诺/心理`,
          reason: "public 视野仅暴露外在位置与静态身份卡，不暴露角色内心",
        });
      }
    }

    const totalFacts = Object.keys(state.facts).length;
    const maskedFactsCount = maskedItems.filter((m) => m.category === "fact").length;
    return {
      target,
      revision: state.revision,
      layer1_perception: {
        mode: scope === "public" ? "system_public" : "system_omniscient",
        hardRules: scope === "public"
          ? ["仅读取 public=true 的公开事件与公共事实", "仅读取角色外在位置与静态身份卡，隔离所有角色私密心理与私有知识"]
          : ["全知系统视野：可读取全部事件、事实与在场角色的目标/动机，用于编排戏剧冲突，但自身无权直接修改世界状态"],
        policy: null,
        systemScope: scope,
        visibleSummary: {
          visibleEventsCount: observableEvents.length,
          maskedEventsCount: sortedEvents.length - observableEvents.length,
          visibleFactsCount: totalFacts - maskedFactsCount,
          maskedFactsCount,
          readableActorsCount: scope === "omniscient" ? state.actors.length : 0,
          maskedActorsCount: scope === "omniscient" ? 0 : state.actors.length,
        },
        maskedItems,
      },
      layer2_storage: {
        episodicEvents: observableEvents,
        semanticKnowledge: scope === "omniscient"
          ? state.actors.flatMap((a) =>
              a.knowledge.map((k) => ({
                knowledgeId: k.knowledgeId,
                statement: `[${a.actorId}] ${k.statement}`,
                sourceEventId: k.sourceEventId,
                sourceSummary: eventMap.get(k.sourceEventId)?.summary ?? null,
              })),
            )
          : [],
        commitments: scope === "omniscient"
          ? state.actors.flatMap((a) =>
              a.commitments.map((c) => ({
                commitmentId: c.commitmentId,
                relation: "system_view" as const,
                issuerId: c.issuerId,
                madeToActorId: c.madeToActorId,
                summary: c.summary,
                status: c.status,
                sourceEventId: c.sourceEventId,
                resolutionEventId: c.resolutionEventId,
              })),
            )
          : [],
        mind: null,
      },
      layer3_projection: {
        includeVisibleEvents: includeEv,
        visibleEventsWindow: winSize,
        totalObservableEvents: observableEvents.length,
        projectedEventsCount,
        truncatedOldEventsCount: Math.max(0, observableEvents.length - projectedEventsCount),
        enabledChannels,
        disabledChannels,
        projectedPayload: payload,
      },
      layer4_writeGates: {
        activeSceneId: state.activeScene?.sceneId ?? null,
        isPresentInActiveScene: true,
        allowedEffects: [],
        blockedEffects: [...EFFECT_KINDS],
        activeValidationGuards: guards,
      },
    };
  }

  // Actor target
  const actor = state.actors.find((a) => a.actorId === target.actorId);
  if (!actor) {
    throw new WorldEngineError("UNKNOWN_ACTOR", `unknown actor ${target.actorId}`);
  }
  const policy = actor.perception;
  const memoryIds = new Set(actor.memoryEventIds);
  const observableActors = new Set(policy.observableActorIds);
  const extraFacts = new Set(policy.extraFactKeys);
  const customDomains = new Set(policy.customStateDomains);

  const episodicEvents: ProjectedEventItem[] = [];
  const maskedItems: MaskedEntry[] = [];

  for (const ev of sortedEvents) {
    const reason = classifyObserveReason(ev, actor.actorId, memoryIds);
    if (reason !== null) {
      episodicEvents.push(formatEventItem(ev, reason));
    } else {
      maskedItems.push({
        category: "event",
        id: ev.eventId,
        summary: `r${ev.revision} · ${ev.summary}`,
        reason: `非公开事件，且 ${actor.actorId} 既非执行者(${ev.primaryActorId})，也不在受众[${ev.audienceIds.join(",")}]或见证人[${ev.witnessIds.join(",")}]中`,
      });
    }
  }

  let visibleFactsCount = 0;
  let maskedFactsCount = 0;
  for (const key of Object.keys(state.facts)) {
    const vis = state.factVisibility[key] ?? "public";
    if (vis === "public" || vis.includes(actor.actorId) || extraFacts.has(key)) {
      visibleFactsCount++;
    } else {
      maskedFactsCount++;
      maskedItems.push({
        category: "fact",
        id: key,
        summary: `受限事实 ${key}`,
        reason: `仅对 [${vis.join(", ")}] 可见，且未在 extraFactKeys 中放宽`,
      });
    }
  }

  let readableActorsCount = 1; // self
  let maskedActorsCount = 0;
  for (const other of state.actors) {
    if (other.actorId === actor.actorId) continue;
    if (observableActors.has(other.actorId)) {
      readableActorsCount++;
    } else {
      maskedActorsCount++;
      maskedItems.push({
        category: "actor_mind",
        id: other.actorId,
        summary: `${other.actorId} 的内心（知识 ${other.knowledge.length} / 承诺 ${other.commitments.length} / 心理）`,
        reason: "内在认知默认私有隔离，未在 observableActorIds 中放行",
      });
    }
  }

  for (const domain of Object.keys(state.customState)) {
    if (!customDomains.has(domain)) {
      maskedItems.push({
        category: "custom_domain",
        id: domain,
        summary: `自定义状态域 ${domain}`,
        reason: "自定义状态域默认隔离，未在 customStateDomains 中放行",
      });
    }
  }

  const receivedCommitments = state.actors
    .filter((a) => a.actorId !== actor.actorId)
    .flatMap((a) => a.commitments)
    .filter((c) => {
      if (c.madeToActorId !== actor.actorId) return false;
      const src = eventMap.get(c.sourceEventId);
      return src ? classifyObserveReason(src, actor.actorId, memoryIds) !== null : true;
    });

  const payload = projectedOverride ?? projectActorWorld(state, actor.actorId, ctxCfg);
  const projectedEventsCount = includeEv
    ? sliceByWindow(episodicEvents, winSize).length
    : 0;

  const isPresent = state.activeScene?.presentActorIds.includes(actor.actorId) ?? false;
  const actorActions = state.activeScene?.allowedActions.filter((act) => act.actorId === actor.actorId) ?? [];
  const allowedSet = new Set<EffectKind>(actorActions.flatMap((act) => act.allowedEffectKinds));
  const allowedEffects = EFFECT_KINDS.filter((k) => allowedSet.has(k));
  const blockedEffects = EFFECT_KINDS.filter((k) => !allowedSet.has(k));

  return {
    target,
    revision: state.revision,
    layer1_perception: {
      mode: "actor_isolated",
      hardRules: [
        "事件可见条件：public=true，或角色本人是 primaryActor / audience / witness，或已记录于 memoryEventIds",
        "事实可见条件：factVisibility 为 public，或包含该角色 ID，或由 extraFactKeys 显式放行",
        "内在状态隔离：自身知识/承诺/四维心理全量可见；其他角色内在默认不可见，除非 observableActorIds 显式放行",
      ],
      policy: {
        extraFactKeys: [...policy.extraFactKeys],
        observableActorIds: [...policy.observableActorIds],
        customStateDomains: [...policy.customStateDomains],
      },
      systemScope: null,
      visibleSummary: {
        visibleEventsCount: episodicEvents.length,
        maskedEventsCount: sortedEvents.length - episodicEvents.length,
        visibleFactsCount,
        maskedFactsCount,
        readableActorsCount,
        maskedActorsCount,
      },
      maskedItems,
    },
    layer2_storage: {
      episodicEvents,
      semanticKnowledge: actor.knowledge.map((k) => ({
        knowledgeId: k.knowledgeId,
        statement: k.statement,
        sourceEventId: k.sourceEventId,
        sourceSummary: eventMap.get(k.sourceEventId)?.summary ?? null,
      })),
      commitments: [
        ...actor.commitments.map((c) => ({
          commitmentId: c.commitmentId,
          relation: "issued" as const,
          issuerId: c.issuerId,
          madeToActorId: c.madeToActorId,
          summary: c.summary,
          status: c.status,
          sourceEventId: c.sourceEventId,
          resolutionEventId: c.resolutionEventId,
        })),
        ...receivedCommitments.map((c) => ({
          commitmentId: c.commitmentId,
          relation: "received" as const,
          issuerId: c.issuerId,
          madeToActorId: c.madeToActorId,
          summary: c.summary,
          status: c.status,
          sourceEventId: c.sourceEventId,
          resolutionEventId: c.resolutionEventId,
        })),
      ],
      mind: {
        identity: actor.identity ?? null,
        goals: actor.mind.goals,
        motivation: actor.mind.motivation,
        emotion: actor.mind.emotion,
        attitudes: actor.mind.attitudes,
      },
    },
    layer3_projection: {
      includeVisibleEvents: includeEv,
      visibleEventsWindow: winSize,
      totalObservableEvents: episodicEvents.length,
      projectedEventsCount,
      truncatedOldEventsCount: Math.max(0, episodicEvents.length - projectedEventsCount),
      enabledChannels,
      disabledChannels,
      projectedPayload: payload,
    },
    layer4_writeGates: {
      activeSceneId: state.activeScene?.sceneId ?? null,
      isPresentInActiveScene: isPresent,
      allowedEffects,
      blockedEffects,
      activeValidationGuards: guards,
    },
  };
}

/**
 * 导出全部内置默认提示词与输出契约，供前端直接透明展示、一键复制微调。
 */
export function builtinStagePrompts(
  state: WorldState,
  _config: KernelConfig,
  maxBeats = 4,
): {
  readonly presentActors: readonly ActorId[];
  readonly templateVars: Record<string, string>;
  readonly router: { readonly defaultPrompt: string; readonly contract: string };
  readonly director: { readonly defaultPrompt: string; readonly contract: string };
  readonly ai: { readonly defaultPrompt: string; readonly contract: string };
  readonly effectSignatures: typeof EFFECT_SIGNATURES;
} {
  const present = state.activeScene?.presentActorIds ?? [];
  return {
    presentActors: present,
    templateVars: buildTemplateVars(state, present),
    router: {
      defaultPrompt: defaultRouterPrompt(present),
      contract: '{"actorId": "在场角色ID", "reason": "选角理由"}',
    },
    director: {
      defaultPrompt: defaultDirectorPrompt(maxBeats),
      contract: '{"beats": [{"actorId": "在场角色ID", "beat": "本拍行动推进", "tone": "语气", "notes": "表演提示"}]}',
    },
    ai: {
      defaultPrompt: defaultSystemPrompt(present),
      contract: '{"primaryActor": "...", "kind": "dialogue|action", "summary": "角色第一人称台词或行动", "isPublic": false, "audience": ["player", ...], "witnesses": [...], "effects": [...]}',
    },
    effectSignatures: EFFECT_SIGNATURES,
  };
}
