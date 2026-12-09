import { WorldEngineError } from "./errors.ts";
import type { CreateWorldStateOptions } from "./state.ts";
import type {
  ActorIdentity,
  ActorMind,
  EffectKind,
  ItemOwnerKind,
  JsonValue,
  PerceptionPolicy,
} from "./types.ts";

/**
 * ScenarioSpec：题材无关的「场景规格」。
 *
 * 它是一份完全自包含、可 JSON 序列化的纯数据，既描述内核世界
 * （地点 / 角色 / 场景 / 目标节点 / 物品 / 事实），也携带平台展示层
 * 信息（显示名、立绘、背景、场景引导文案）。内核本身不读取展示字段，
 * 由 buildWorldFromSpec 转换为 CreateWorldStateOptions。
 *
 * 设计原则：
 * - 纯数据、无函数，便于就地编辑、序列化与版本管理；
 * - 所有引用都通过 id 显式声明，由 validateScenarioSpec 做结构校验；
 * - 不包含任何具体游戏的硬编码，浮灯驿只是该格式的一个实例。
 */

export interface ScenarioMeta {
  readonly title: string;
  readonly subtitle: string;
}

export interface LocationSpec {
  readonly id: string;
  readonly name: string;
}

/** 初始心理状态的宽松输入：字段可部分给出，转换时补默认值。 */
export interface InitialMindSpec {
  readonly goals?: ReadonlyArray<{
    readonly goalId?: string;
    readonly text: string;
    readonly status?: "active" | "achieved" | "abandoned";
  }>;
  readonly motivation?: string;
  readonly emotion?: string;
  readonly attitudes?: ReadonlyArray<{
    readonly targetActorId: string;
    readonly label: string;
  }>;
}

export interface ActorSpec {
  readonly id: string;
  readonly name: string;
  /** 初始物理所在地点（物理位置唯一真源）。 */
  readonly locationId: string;
  /** 角色日常常驻锚点地点（缺省等于初始 locationId，用于集会散场或日常归位）。 */
  readonly homeLocationId?: string | undefined;
  readonly portrait: string;
  /** 静态身份卡（可选）。 */
  readonly identity?: ActorIdentity;
  /** 初始心理状态（可选）；缺省为空 mind。 */
  readonly initialMind?: InitialMindSpec;
  /** 角色感知策略（可选）；缺省为空策略，只依赖硬可见性。 */
  readonly perception?: PerceptionPolicy;
}

export interface AttractorSpec {
  readonly id: string;
  readonly name: string;
  readonly strength: "hard" | "elastic" | "free";
  readonly prerequisiteIds: readonly string[];
}

export interface ItemSpec {
  readonly id: string;
  readonly name: string;
  readonly itemType: string;
  readonly ownerKind: ItemOwnerKind;
  readonly ownerId: string;
}

export interface ActionSpec {
  readonly actionId: string;
  readonly actorId: string;
  readonly allowedEffectKinds: readonly EffectKind[];
  readonly allowedTargetActorIds: readonly string[];
  readonly allowedAttractorIds: readonly string[];
}

export interface SceneSpec {
  readonly id: string;
  readonly name: string;
  readonly background: string;
  readonly presentActorIds: readonly string[];
  readonly intro: string;
  readonly actions: readonly ActionSpec[];
}

export interface ScenarioStart {
  readonly playerSceneId: string;
}

/** 平台框架级标签的展示词汇；缺省由前端使用中性默认文案。 */
export interface ScenarioLabels {
  readonly commitment?: string;
  readonly inventory?: string;
}

/** 条件触发式叙事节拍（Storylet）的触发条件：声明式字段与自举 JS 条件可组合使用（AND 关系）。 */
export interface StoryletTriggerSpec {
  readonly minTick?: number | undefined;
  readonly requiredAttractors?: readonly string[] | undefined;
  readonly requiredFacts?: Readonly<Record<string, JsonValue>> | undefined;
  readonly requiredItems?: ReadonlyArray<{
    readonly itemId: string;
    readonly ownerKind?: ItemOwnerKind | undefined;
    readonly ownerId: string;
  }> | undefined;
  readonly requiredPlayerLocationId?: string | undefined;
  readonly requiredCoLocatedActorIds?: readonly string[] | undefined;
  /** 自举确定性 JS 条件源码：`(ctx) => boolean`，ctx = { state, tick, facts, actors, items, attractors }。 */
  readonly conditionCode?: string | undefined;
}

/** Storylet 触发后自动执行的世界编排动作。 */
export interface StoryletOutcomeSpec {
  readonly summary: string;
  /** "public" 全世界公开感知；或填具体 locationId（仅当时处于该物理地点的角色与玩家感知）。默认 "public"。 */
  readonly visibilityLocationId?: "public" | string | undefined;
  readonly setFacts?: Readonly<Record<string, JsonValue>> | undefined;
  readonly satisfyAttractorId?: string | undefined;
  /** 空间调度：将角色移至具体地点 ID、"$home"（各自常驻地）或 "$player"（玩家当前地点）。 */
  readonly relocateActors?: ReadonlyArray<{
    readonly actorId: string;
    readonly toLocationId: string;
  }> | undefined;
  /** 角色目标与心理推进：在关键转折点为角色注入新目标或调整情绪/动机。 */
  readonly actorMindUpdates?: ReadonlyArray<{
    readonly actorId: string;
    readonly addGoal?: { readonly goalId: string; readonly text: string } | undefined;
    readonly achieveGoalId?: string | undefined;
    readonly motivation?: string | undefined;
    readonly emotion?: string | undefined;
  }> | undefined;
}

export interface StoryletSpec {
  readonly id: string;
  readonly name: string;
  readonly enabled: boolean;
  /** 是否允许重复触发；默认 false（全局只触发一次）。 */
  readonly repeatable?: boolean | undefined;
  readonly when: StoryletTriggerSpec;
  readonly then: StoryletOutcomeSpec;
}

export interface ScenarioSpec {
  readonly schemaVersion: 1;
  readonly id: string;
  readonly meta: ScenarioMeta;
  readonly labels?: ScenarioLabels;
  readonly locations: readonly LocationSpec[];
  readonly actors: readonly ActorSpec[];
  readonly attractors: readonly AttractorSpec[];
  readonly items: readonly ItemSpec[];
  readonly scenes: readonly SceneSpec[];
  /** 条件触发式叙事节拍列表（可选，缺省为空数组）。 */
  readonly storylets?: readonly StoryletSpec[];
  readonly facts: Readonly<Record<string, JsonValue>>;
  readonly start: ScenarioStart;
}

/* ---------------- 校验 ---------------- */

function fail(message: string): never {
  throw new WorldEngineError("INVALID_TEXT", message);
}

function requireNonEmpty(value: unknown, path: string): asserts value is string {
  if (typeof value !== "string" || value.trim() === "") {
    fail(`${path} 必须是非空字符串`);
  }
}

function requireUniqueIds(
  entries: ReadonlyArray<{ readonly id: string }>,
  label: string,
): void {
  const seen = new Set<string>();
  for (const entry of entries) {
    requireNonEmpty(entry.id, label + ".id");
    if (seen.has(entry.id)) fail(`${label} 标识重复：${entry.id}`);
    seen.add(entry.id);
  }
}

const STRENGTHS = new Set(["hard", "elastic", "free"]);
const EFFECT_KINDS = new Set<EffectKind>([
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
const OWNER_KINDS = new Set<ItemOwnerKind>(["player", "actor", "location"]);

/** 纯结构校验：标识唯一、引用完整、枚举合法。不依赖内核运行时状态。 */
export function validateScenarioSpec(spec: ScenarioSpec): void {
  if (spec === null || typeof spec !== "object") fail("spec 必须是对象");
  if (spec.schemaVersion !== 1) fail("spec.schemaVersion 必须为 1");
  requireNonEmpty(spec.id, "spec.id");
  requireNonEmpty(spec.meta?.title, "meta.title");
  requireNonEmpty(spec.meta?.subtitle, "meta.subtitle");

  if (spec.labels !== undefined) {
    if (spec.labels === null || typeof spec.labels !== "object") fail("labels 必须是对象");
    if (spec.labels.commitment !== undefined) {
      requireNonEmpty(spec.labels.commitment, "labels.commitment");
    }
    if (spec.labels.inventory !== undefined) {
      requireNonEmpty(spec.labels.inventory, "labels.inventory");
    }
  }

  requireUniqueIds(spec.locations, "locations");
  requireUniqueIds(spec.actors, "actors");
  requireUniqueIds(spec.attractors, "attractors");
  requireUniqueIds(spec.items, "items");
  requireUniqueIds(spec.scenes, "scenes");

  const locationIds = new Set(spec.locations.map((l) => l.id));
  const actorIds = new Set(spec.actors.map((a) => a.id));
  const attractorIds = new Set(spec.attractors.map((a) => a.id));
  const sceneIds = new Set(spec.scenes.map((s) => s.id));

  // 地点显示名
  for (const location of spec.locations) {
    requireNonEmpty(location.name, `locations[${location.id}].name`);
  }

  // 角色：显示名、立绘、初始位置引用
  for (const actor of spec.actors) {
    requireNonEmpty(actor.name, `actors[${actor.id}].name`);
    requireNonEmpty(actor.portrait, `actors[${actor.id}].portrait`);
    if (!locationIds.has(actor.locationId)) {
      fail(`角色 ${actor.id} 的初始位置未知：${actor.locationId}`);
    }
    if (actor.homeLocationId !== undefined && !locationIds.has(actor.homeLocationId)) {
      fail(`角色 ${actor.id} 的常驻地位置未知：${actor.homeLocationId}`);
    }

    if (actor.identity !== undefined) {
      const idFields = ["role", "background", "personality", "speechStyle", "customPrompt"] as const;
      for (const key of idFields) {
        if (typeof actor.identity[key] !== "string") {
          fail(`角色 ${actor.id}.identity.${key} 必须是字符串`);
        }
      }
    }

    if (actor.initialMind !== undefined) {
      const mind = actor.initialMind;
      if (mind.goals !== undefined) {
        for (const goal of mind.goals) {
          requireNonEmpty(goal.text, `角色 ${actor.id} 初始目标 text`);
          if (goal.goalId !== undefined) requireNonEmpty(goal.goalId, `角色 ${actor.id} 目标 goalId`);
          if (goal.status !== undefined &&
            !["active", "achieved", "abandoned"].includes(goal.status)) {
            fail(`角色 ${actor.id} 目标 status 非法：${goal.status}`);
          }
        }
      }
      if (mind.motivation !== undefined && typeof mind.motivation !== "string") {
        fail(`角色 ${actor.id} 初始 motivation 必须是字符串`);
      }
      if (mind.emotion !== undefined && typeof mind.emotion !== "string") {
        fail(`角色 ${actor.id} 初始 emotion 必须是字符串`);
      }
      if (mind.attitudes !== undefined) {
        for (const attitude of mind.attitudes) {
          if (!actorIds.has(attitude.targetActorId)) {
            fail(`角色 ${actor.id} 态度目标未知：${attitude.targetActorId}`);
          }
          requireNonEmpty(attitude.label, `角色 ${actor.id} 态度 label`);
        }
      }
    }

    if (actor.perception !== undefined) {
      const policy = actor.perception;
      const requireTextList = (
        entries: readonly string[],
        path: string,
      ): void => {
        if (!Array.isArray(entries)) fail(`${path} 必须是数组`);
        for (const entry of entries) requireNonEmpty(entry, path + "[]");
      };
      requireTextList(policy.extraFactKeys, `角色 ${actor.id}.perception.extraFactKeys`);
      requireTextList(policy.customStateDomains, `角色 ${actor.id}.perception.customStateDomains`);
      if (!Array.isArray(policy.observableActorIds)) {
        fail(`角色 ${actor.id}.perception.observableActorIds 必须是数组`);
      }
      for (const target of policy.observableActorIds) {
        requireNonEmpty(target, `角色 ${actor.id}.perception.observableActorIds[]`);
        if (!actorIds.has(target)) {
          fail(`角色 ${actor.id} 感知策略引用了未知角色：${target}`);
        }
      }
    }
  }

  // 目标节点：强度枚举、前置引用、不可自引用
  for (const attractor of spec.attractors) {
    requireNonEmpty(attractor.name, `attractors[${attractor.id}].name`);
    if (!STRENGTHS.has(attractor.strength)) {
      fail(`节点 ${attractor.id} 的 strength 非法：${attractor.strength}`);
    }
    for (const prerequisiteId of attractor.prerequisiteIds) {
      if (prerequisiteId === attractor.id) {
        fail(`节点 ${attractor.id} 不能把自身作为前置`);
      }
      if (!attractorIds.has(prerequisiteId)) {
        fail(`节点 ${attractor.id} 的前置未知：${prerequisiteId}`);
      }
    }
  }

  // 物品：类型、显示名、归属合法
  for (const item of spec.items) {
    requireNonEmpty(item.itemType, `items[${item.id}].itemType`);
    requireNonEmpty(item.name, `items[${item.id}].name`);
    if (!OWNER_KINDS.has(item.ownerKind)) {
      fail(`物品 ${item.id} 的 ownerKind 非法：${item.ownerKind}`);
    }
    if (item.ownerKind === "player") {
      if (item.ownerId !== "player") {
        fail(`玩家物品 ${item.id} 的 ownerId 必须是 "player"`);
      }
    } else if (item.ownerKind === "actor") {
      if (!actorIds.has(item.ownerId)) {
        fail(`物品 ${item.id} 的归属角色未知：${item.ownerId}`);
      }
    } else if (!locationIds.has(item.ownerId)) {
      fail(`物品 ${item.id} 的归属地点未知：${item.ownerId}`);
    }
  }

  // 场景：显示名、背景、引导文案、在场角色与动作权限
  for (const scene of spec.scenes) {
    requireNonEmpty(scene.name, `scenes[${scene.id}].name`);
    requireNonEmpty(scene.background, `scenes[${scene.id}].background`);
    requireNonEmpty(scene.intro, `scenes[${scene.id}].intro`);

    const present = new Set<string>();
    for (const actorId of scene.presentActorIds) {
      if (!actorIds.has(actorId)) {
        fail(`场景 ${scene.id} 的在场角色未知：${actorId}`);
      }
      if (present.has(actorId)) {
        fail(`场景 ${scene.id} 的在场角色重复：${actorId}`);
      }
      present.add(actorId);
    }

    const isPhysicalScene = locationIds.has(scene.id);
    const actionIds = new Set<string>();
    for (const action of scene.actions) {
      requireNonEmpty(action.actionId, `scenes[${scene.id}].actionId`);
      if (actionIds.has(action.actionId)) {
        fail(`场景 ${scene.id} 的动作标识重复：${action.actionId}`);
      }
      actionIds.add(action.actionId);
      if (!actorIds.has(action.actorId)) {
        fail(`动作 ${action.actionId} 引用了未知角色：${action.actorId}`);
      }
      if (!isPhysicalScene && !present.has(action.actorId)) {
        fail(
          `动作 ${action.actionId} 的角色 ${action.actorId} 不在场景 ${scene.id} 在场列表中`,
        );
      }
      for (const effectKind of action.allowedEffectKinds) {
        if (!EFFECT_KINDS.has(effectKind)) {
          fail(`动作 ${action.actionId} 含非法 effect：${effectKind}`);
        }
      }
      for (const targetId of action.allowedTargetActorIds) {
        if (!actorIds.has(targetId)) {
          fail(`动作 ${action.actionId} 的目标角色未知：${targetId}`);
        }
      }
      for (const attractorId of action.allowedAttractorIds) {
        if (!attractorIds.has(attractorId)) {
          fail(`动作 ${action.actionId} 的目标节点未知：${attractorId}`);
        }
      }
    }
  }

  // Storylets 校验
  if (spec.storylets !== undefined) {
    if (!Array.isArray(spec.storylets)) fail("storylets 必须是数组");
    requireUniqueIds(spec.storylets, "storylets");
    for (const st of spec.storylets) {
      requireNonEmpty(st.name, `storylets[${st.id}].name`);
      if (!st.then || typeof st.then !== "object") {
        fail(`storylets[${st.id}].then 必须是对象`);
      }
      requireNonEmpty(st.then.summary, `storylets[${st.id}].then.summary`);
      if (
        st.then.visibilityLocationId !== undefined &&
        st.then.visibilityLocationId !== "public" &&
        !locationIds.has(st.then.visibilityLocationId)
      ) {
        fail(`storylets[${st.id}] 的可见地点未知：${st.then.visibilityLocationId}`);
      }
      if (
        st.then.satisfyAttractorId !== undefined &&
        st.then.satisfyAttractorId !== "" &&
        !attractorIds.has(st.then.satisfyAttractorId)
      ) {
        fail(`storylets[${st.id}] 的推进节点未知：${st.then.satisfyAttractorId}`);
      }
      for (const rel of st.then.relocateActors ?? []) {
        if (!actorIds.has(rel.actorId)) {
          fail(`storylets[${st.id}] 调度了未知角色：${rel.actorId}`);
        }
        if (
          rel.toLocationId !== "$home" &&
          rel.toLocationId !== "$player" &&
          !locationIds.has(rel.toLocationId)
        ) {
          fail(`storylets[${st.id}] 调度目标地点未知：${rel.toLocationId}`);
        }
      }
      for (const mu of st.then.actorMindUpdates ?? []) {
        if (!actorIds.has(mu.actorId)) {
          fail(`storylets[${st.id}] 心理更新引用了未知角色：${mu.actorId}`);
        }
      }
      for (const reqAtt of st.when?.requiredAttractors ?? []) {
        if (!attractorIds.has(reqAtt)) {
          fail(`storylets[${st.id}] 触发条件引用了未知因果节点：${reqAtt}`);
        }
      }
    }
  }

  // 玩家初始场景
  if (!sceneIds.has(spec.start?.playerSceneId)) {
    fail(`玩家初始场景未知：${spec.start?.playerSceneId}`);
  }
}

/* ---------------- 转换 ---------------- */

/** 把宽松的初始心理输入规范化为完整 ActorMind，补全 id 与默认值。 */
function normalizeMind(actor: ActorSpec, index: number): ActorMind {
  const seed = actor.initialMind;
  return {
    goals: (seed?.goals ?? []).map((goal, i) => ({
      goalId: goal.goalId ?? `goal.${actor.id}.${index}.${i}`,
      text: goal.text,
      status: goal.status ?? "active",
    })),
    motivation: seed?.motivation ?? "",
    emotion: seed?.emotion ?? "",
    attitudes: (seed?.attitudes ?? []).map((attitude) => ({
      targetActorId: attitude.targetActorId,
      label: attitude.label,
    })),
  };
}

const DEFAULT_SPEC_ACTOR_EFFECTS: readonly EffectKind[] = [
  "set_fact",
  "add_knowledge",
  "create_commitment",
  "transition_commitment",
  "move_actor",
  "satisfy_attractor",
  "transfer_item",
  "show_item",
  "update_goal",
  "set_motivation",
  "set_emotion",
  "update_attitude",
  "custom_state",
];

/** 把 ScenarioSpec 转换为内核 createWorldState 的输入选项。
 *  物理地点同名场景（scene.id ∈ locations）严格以 actor.locationId 作为唯一物理在场真源，并自动挂载角色的随身动作权限。 */
export function buildWorldFromSpec(
  spec: ScenarioSpec,
): CreateWorldStateOptions {
  const locationIds = new Set(spec.locations.map((l) => l.id));
  const allActorIds = spec.actors.map((a) => a.id);
  const allAttractorIds = spec.attractors.map((a) => a.id);

  // 收集每个角色在 spec 中声明过的动作模板；若未单独声明则赋予标准随身动作模板
  const portableActionByActor = new Map<string, ActionSpec>();
  for (const sc of spec.scenes) {
    for (const act of sc.actions) {
      if (!portableActionByActor.has(act.actorId)) {
        portableActionByActor.set(act.actorId, act);
      }
    }
  }

  const getActorAction = (actorId: string): ActionSpec => {
    const existing = portableActionByActor.get(actorId);
    if (existing) return existing;
    return {
      actionId: `${actorId}_respond`,
      actorId,
      allowedEffectKinds: [...DEFAULT_SPEC_ACTOR_EFFECTS],
      allowedTargetActorIds: allActorIds.filter((id) => id !== actorId),
      allowedAttractorIds: [...allAttractorIds],
    };
  };

  return {
    locations: spec.locations.map((location) => location.id),
    actors: spec.actors.map((actor, index) => ({
      actorId: actor.id,
      locationId: actor.locationId,
      homeLocationId: actor.homeLocationId ?? actor.locationId,
      identity: actor.identity,
      mind: normalizeMind(actor, index),
      perception: actor.perception,
    })),
    facts: spec.facts,
    attractors: spec.attractors.map((attractor) => ({
      attractorId: attractor.id,
      strength: attractor.strength,
      prerequisiteIds: [...attractor.prerequisiteIds],
    })),
    items: spec.items.map((item) => ({
      itemId: item.id,
      itemType: item.itemType,
      name: item.name,
      ownerKind: item.ownerKind,
      ownerId: item.ownerId,
    })),
    scenes: spec.scenes.map((scene) => {
      const isPhysical = locationIds.has(scene.id);
      const presentActorIds = isPhysical
        ? spec.actors.filter((a) => a.locationId === scene.id).map((a) => a.id)
        : [...scene.presentActorIds];

      const rawActions = isPhysical
        ? presentActorIds.map((aid) => {
            const local = scene.actions.find((a) => a.actorId === aid);
            return local ?? getActorAction(aid);
          })
        : scene.actions;

      const usedIds = new Set<string>();
      const allowedActions = rawActions.map((action) => {
        const actionId = usedIds.has(action.actionId)
          ? `${action.actionId}@${scene.id}`
          : action.actionId;
        usedIds.add(actionId);
        return {
          actionId,
          actorId: action.actorId,
          allowedEffectKinds: [...action.allowedEffectKinds],
          allowedTargetActorIds: [...action.allowedTargetActorIds],
          allowedAttractorIds: [...action.allowedAttractorIds],
        };
      });

      return {
        sceneId: scene.id,
        presentActorIds,
        allowedActions,
      };
    }),
    playerLocationId: spec.start.playerSceneId,
  };
}
