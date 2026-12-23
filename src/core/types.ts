export type ActorId = string;
export type EventId = string;
export type ProposalId = string;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type CommitmentStatus =
  | "active"
  | "fulfilled"
  | "released"
  | "broken";

export interface KnowledgeMemory {
  readonly knowledgeId: string;
  readonly statement: string;
  readonly sourceEventId: EventId;
}

export interface CommitmentMemory {
  readonly commitmentId: string;
  readonly issuerId: ActorId;
  readonly madeToActorId: ActorId | "player";
  readonly summary: string;
  readonly status: CommitmentStatus;
  readonly sourceEventId: EventId;
  readonly resolutionEventId: EventId | null;
}

/** 角色静态身份卡：设计期设定、相对稳定，由 ScenarioSpec 带入。 */
export interface ActorIdentity {
  readonly role: string;
  readonly background: string;
  readonly personality: string;
  readonly speechStyle: string;
  readonly customPrompt: string;
}

/** 角色当前目标，随事件演化。 */
export interface GoalState {
  readonly goalId: string;
  readonly text: string;
  readonly status: "active" | "achieved" | "abandoned";
}

/** 角色对他人的关系/态度。 */
export interface AttitudeState {
  readonly targetActorId: ActorId;
  readonly label: string;
}

/** 角色动态心理状态：随世界演化、原子提交、可回放。 */
export interface ActorMind {
  readonly goals: readonly GoalState[];
  readonly motivation: string;
  readonly emotion: string;
  readonly attitudes: readonly AttitudeState[];
}

/**
 * 角色感知策略：在内核硬可见性（事件公开/受众/见证 + 事实可见性）之上，
 * 显式声明该角色额外能感知的信息。所有放宽都显式列出、可追溯，
 * 不允许静默扩大认知边界；默认空策略 = 只依赖硬可见性。
 */
export interface PerceptionPolicy {
  /** 硬可见性之外额外可见的受限事实 key。 */
  readonly extraFactKeys: readonly string[];
  /** 可读取其内在状态（知识/承诺/心理）的其他角色 id。 */
  readonly observableActorIds: readonly ActorId[];
  /** 额外可见的自定义状态 domain。 */
  readonly customStateDomains: readonly string[];
}

export interface ActorState {
  readonly actorId: ActorId;
  readonly locationId: string;
  /** 角色常驻地锚点（缺省等于初始 locationId，用于集会散场或日常归位）。 */
  readonly homeLocationId?: string | undefined;
  readonly knowledge: readonly KnowledgeMemory[];
  readonly commitments: readonly CommitmentMemory[];
  readonly memoryEventIds: readonly EventId[];
  /** 静态身份卡，缺省表示未设定。 */
  readonly identity?: ActorIdentity | undefined;
  /** 动态心理状态，运行时始终存在。 */
  readonly mind: ActorMind;
  /** 角色感知策略，运行时始终存在，默认空（纯硬可见性）。 */
  readonly perception: PerceptionPolicy;
}

export type NarrativeEventOrigin =
  | "turn"
  | "move"
  | "storylet"
  | "offscreen"
  | "world_director";

export interface NarrativeEvent {
  readonly eventId: EventId;
  readonly revision: number;
  readonly kind: "dialogue" | "action" | "environment" | "player_input";
  readonly primaryActorId: ActorId | "player" | "environment";
  readonly audienceIds: readonly (ActorId | "player")[];
  readonly witnessIds: readonly ActorId[];
  readonly public: boolean;
  readonly summary: string;
  /** 玩家原话和角色回应共享同一条事件及其可见范围。 */
  readonly conversation?: {
    readonly input: string;
    readonly scope: "private" | "scene";
    readonly presentActorIds: readonly ActorId[];
  };
  /** 事件发生时的物理地点（可选，用于场外事件与空间轨迹透视）。 */
  readonly locationId?: string | undefined;
  /** 事件触发源标记（可选，用于在调试时间线区分常规对话 / Storylet / 场外自治 / 世界导演）。 */
  readonly origin?: NarrativeEventOrigin | undefined;
}

export interface AttractorState {
  readonly attractorId: string;
  readonly strength: "hard" | "elastic" | "free";
  readonly prerequisiteIds: readonly string[];
  readonly status: "pending" | "satisfied";
  readonly satisfiedByEventId: EventId | null;
}

/** 物品归属：玩家持有、某角色持有，或落在某地点。 */
export type ItemOwnerKind = "player" | "actor" | "location";

export interface ItemState {
  readonly itemId: string;
  readonly itemType: string;
  readonly name: string;
  readonly ownerKind: ItemOwnerKind;
  readonly ownerId: string;
}

export type EffectKind =
  | "set_fact"
  | "add_knowledge"
  | "create_commitment"
  | "transition_commitment"
  | "move_actor"
  | "satisfy_attractor"
  | "create_item"
  | "transfer_item"
  | "show_item"
  | "consume_item"
  | "update_goal"
  | "set_motivation"
  | "set_emotion"
  | "update_attitude"
  | "custom_state";

export interface AllowedAction {
  readonly actionId: string;
  readonly actorId: ActorId;
  readonly allowedEffectKinds: readonly EffectKind[];
  readonly allowedTargetActorIds: readonly ActorId[];
  readonly allowedAttractorIds: readonly string[];
}

export interface ScenePlan {
  readonly sceneId: string;
  readonly presentActorIds: readonly ActorId[];
  readonly allowedActions: readonly AllowedAction[];
}

export interface SetFactEffect {
  readonly kind: "set_fact";
  readonly key: string;
  readonly value: JsonValue;
  /** 受限事实的可见受众；省略或为空时为公共事实，所有角色可见。 */
  readonly audienceIds?: readonly ActorId[];
}

/** 事实可见性："public" 对所有角色公开；数组表示仅这些角色可见。 */
export type FactVisibility = "public" | readonly ActorId[];

export interface AddKnowledgeEffect {
  readonly kind: "add_knowledge";
  readonly actorId: ActorId;
  readonly knowledgeId: string;
  readonly statement: string;
}

export interface CreateCommitmentEffect {
  readonly kind: "create_commitment";
  readonly actorId: ActorId;
  readonly commitmentId: string;
  readonly madeToActorId: ActorId | "player";
  readonly summary: string;
}

export interface TransitionCommitmentEffect {
  readonly kind: "transition_commitment";
  readonly actorId: ActorId;
  readonly commitmentId: string;
  readonly status: Exclude<CommitmentStatus, "active">;
}

export interface MoveActorEffect {
  readonly kind: "move_actor";
  readonly actorId: ActorId;
  readonly locationId: string;
}

export interface SatisfyAttractorEffect {
  readonly kind: "satisfy_attractor";
  readonly attractorId: string;
}

export interface CreateItemEffect {
  readonly kind: "create_item";
  readonly itemId: string;
  readonly itemType: string;
  readonly name: string;
  readonly ownerKind: ItemOwnerKind;
  readonly ownerId: string;
}

export interface TransferItemEffect {
  readonly kind: "transfer_item";
  readonly itemId: string;
  readonly fromOwnerKind: ItemOwnerKind;
  readonly fromOwnerId: string;
  readonly toOwnerKind: ItemOwnerKind;
  readonly toOwnerId: string;
}

export interface ShowItemEffect {
  readonly kind: "show_item";
  readonly itemId: string;
  readonly fromOwnerKind: ItemOwnerKind;
  readonly fromOwnerId: string;
}

export interface ConsumeItemEffect {
  readonly kind: "consume_item";
  readonly itemId: string;
  readonly fromOwnerKind: ItemOwnerKind;
  readonly fromOwnerId: string;
}

export interface UpdateGoalEffect {
  readonly kind: "update_goal";
  readonly actorId: ActorId;
  readonly op: "add" | "achieve" | "abandon";
  /** add 时由编译器生成，achieve/abandon 引用已有目标。 */
  readonly goalId: string;
  /** add 时必填的目标文本。 */
  readonly text?: string | undefined;
  /** 事件依据：非空，引用本回合事件。 */
  readonly reason: string;
}

export interface SetMotivationEffect {
  readonly kind: "set_motivation";
  readonly actorId: ActorId;
  readonly motivation: string;
  readonly reason: string;
}

export interface SetEmotionEffect {
  readonly kind: "set_emotion";
  readonly actorId: ActorId;
  readonly emotion: string;
  readonly reason: string;
}

export interface UpdateAttitudeEffect {
  readonly kind: "update_attitude";
  readonly actorId: ActorId;
  readonly targetActorId: ActorId;
  readonly label: string;
  readonly reason: string;
}

/** 自定义状态通道的四种结构化操作；内核只保证结构一致，不解释业务语义。 */
export type CustomStateOp = "set" | "merge" | "append" | "remove";

export interface CustomStateEffect {
  readonly kind: "custom_state";
  readonly actorId: ActorId;
  /** 自定义业务命名空间，如 "reputation"、"faction"。 */
  readonly domain: string;
  /** 命名空间内的键。 */
  readonly key: string;
  readonly op: CustomStateOp;
  /** set/merge/append 必填；remove 省略。 */
  readonly value?: JsonValue | undefined;
  /** 事件依据：非空，引用本回合事件。 */
  readonly reason: string;
}

export type WorldEffect =
  | SetFactEffect
  | AddKnowledgeEffect
  | CreateCommitmentEffect
  | TransitionCommitmentEffect
  | MoveActorEffect
  | SatisfyAttractorEffect
  | CreateItemEffect
  | TransferItemEffect
  | ShowItemEffect
  | ConsumeItemEffect
  | UpdateGoalEffect
  | SetMotivationEffect
  | SetEmotionEffect
  | UpdateAttitudeEffect
  | CustomStateEffect;

export interface WorldProposal {
  readonly proposalId: ProposalId;
  readonly basedOnRevision: number;
  readonly actionId: string;
  readonly event: NarrativeEvent;
  readonly effects: readonly WorldEffect[];
}

export interface ProcessedProposal {
  readonly proposalId: ProposalId;
  readonly payloadHash: string;
  readonly committedRevision: number;
}

export interface WorldState {
  readonly schemaVersion: 1;
  readonly revision: number;
  /** 离散世界逻辑时钟（随玩家跨场景移动或回合演化推进，初始为 0）。 */
  readonly tick: number;
  readonly locations: readonly string[];
  readonly facts: Readonly<Record<string, JsonValue>>;
  readonly factVisibility: Readonly<Record<string, FactVisibility>>;
  readonly actors: readonly ActorState[];
  readonly attractors: readonly AttractorState[];
  readonly items: readonly ItemState[];
  /** 创作者自定义状态通道：domain → key → JSON 值，内核只做结构校验与安全存储。 */
  readonly customState: Readonly<Record<string, Readonly<Record<string, JsonValue>>>>;
  readonly eventLog: readonly NarrativeEvent[];
  /** 可切换的全部场景计划，每个 sceneId 对应一个地点。 */
  readonly scenes: readonly ScenePlan[];
  /** 玩家当前所在地点，决定 activeScene 与私下交谈的对象。 */
  readonly playerLocationId: string;
  readonly activeScene: ScenePlan | null;
  readonly processedProposals: readonly ProcessedProposal[];
  /** 已触发过的非重复叙事节拍（Storylet）ID 列表，随快照保存与回退。 */
  readonly triggeredStorylets: readonly string[];
}

export interface ActorContext {
  readonly revision: number;
  readonly actor: ActorState;
  readonly visibleEvents: readonly NarrativeEvent[];
  readonly publicFacts: Readonly<Record<string, JsonValue>>;
  readonly presentActorIds: readonly ActorId[];
  readonly allowedActions: readonly AllowedAction[];
}

export interface ApplyWorldProposalResult {
  readonly state: WorldState;
  readonly committed: boolean;
  /** 非致命诊断：弹性约束放行等情况，不影响原子提交。 */
  readonly warnings: readonly KernelWarning[];
}

/**
 * 内核警告：提案被接受，但某条弹性（elastic）约束在前置未满足时放行。
 * 与 contrast.findContradictions 的「已满足但前置未满足」检测对应，可事后复核。
 */
export interface KernelWarning {
  readonly code: "ATTRACTOR_RELAXED";
  readonly attractorId: string;
  readonly missingPrerequisiteId: string;
  readonly detail: string;
}
