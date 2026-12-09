import { WorldEngineError } from "./errors.ts";
import type {
  ActorIdentity,
  ActorMind,
  ActorState,
  AllowedAction,
  AttractorState,
  EffectKind,
  ItemOwnerKind,
  ItemState,
  JsonValue,
  PerceptionPolicy,
  ScenePlan,
  WorldState,
} from "./types.ts";

export interface InitialActor {
  readonly actorId: string;
  readonly locationId: string;
  readonly homeLocationId?: string | undefined;
  readonly identity?: ActorIdentity | undefined;
  readonly mind?: ActorMind;
  readonly perception?: PerceptionPolicy | undefined;
}

/** 空心理状态：新角色的默认 mind。 */
export function emptyMind(): ActorMind {
  return { goals: [], motivation: "", emotion: "", attitudes: [] };
}

/** 空感知策略：新角色默认只依赖内核硬可见性，不额外放宽。 */
export function emptyPerception(): PerceptionPolicy {
  return { extraFactKeys: [], observableActorIds: [], customStateDomains: [] };
}

export interface InitialItem {
  readonly itemId: string;
  readonly itemType: string;
  readonly name: string;
  readonly ownerKind: ItemOwnerKind;
  readonly ownerId: string;
}

export interface CreateWorldStateOptions {
  readonly locations: readonly string[];
  readonly actors: readonly InitialActor[];
  readonly facts?: Readonly<Record<string, JsonValue>>;
  readonly attractors?: readonly Omit<AttractorState, "status" | "satisfiedByEventId">[];
  readonly items?: readonly InitialItem[];
  /** 可切换的全部场景计划，每个 sceneId 必须是已知地点。 */
  readonly scenes?: readonly ScenePlan[];
  /** 玩家初始所在地点；省略时取初始场景或第一个场景。 */
  readonly playerLocationId?: string;
  readonly activeScene?: ScenePlan | null;
  /** 初始逻辑时钟（默认 0）。 */
  readonly tick?: number;
  /** 初始已触发 Storylet 列表（默认空）。 */
  readonly triggeredStorylets?: readonly string[];
}

function requireUnique(values: readonly string[], label: string): void {
  if (new Set(values).size !== values.length) {
    throw new WorldEngineError("INVALID_TEXT", `${label} must be unique`);
  }
}

function requireIdentifier(value: string, label: string): void {
  if (value.trim().length === 0 || value.length > 160) {
    throw new WorldEngineError(
      "INVALID_TEXT",
      `${label} must contain 1 to 160 characters`,
    );
  }
}

/** 校验单个场景计划：场景标识唯一，在场角色、动作、目标与节点均合法。
 *  sceneId 是场景标识，不强制与地点同名；具体场景可在数据层让二者同名以表达地点关联。 */
function validateScenePlan(
  scene: ScenePlan,
  actorIds: Set<string>,
  attractorIds: Set<string>,
): void {
  requireUnique(scene.presentActorIds, "present actor identifiers");
  requireUnique(
    scene.allowedActions.map((action) => action.actionId),
    "action identifiers",
  );
  for (const actorId of scene.presentActorIds) {
    if (!actorIds.has(actorId)) {
      throw new WorldEngineError(
        "UNKNOWN_ACTOR",
        `scene contains unknown actor ${actorId}`,
      );
    }
  }
  for (const action of scene.allowedActions) {
    if (!scene.presentActorIds.includes(action.actorId)) {
      throw new WorldEngineError(
        "ACTOR_NOT_PRESENT",
        `action ${action.actionId} belongs to actor outside the scene`,
      );
    }
    for (const targetId of action.allowedTargetActorIds) {
      if (!actorIds.has(targetId)) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `action ${action.actionId} allows unknown target ${targetId}`,
        );
      }
    }
    for (const attractorId of action.allowedAttractorIds) {
      if (!attractorIds.has(attractorId)) {
        throw new WorldEngineError(
          "UNKNOWN_ATTRACTOR",
          `action ${action.actionId} allows unknown attractor ${attractorId}`,
        );
      }
    }
  }
}

export function createWorldState(options: CreateWorldStateOptions): WorldState {
  requireUnique(options.locations, "location identifiers");
  requireUnique(options.actors.map((actor) => actor.actorId), "actor identifiers");
  requireUnique(
    (options.attractors ?? []).map((attractor) => attractor.attractorId),
    "attractor identifiers",
  );
  options.locations.forEach((locationId) =>
    requireIdentifier(locationId, "locationId"),
  );

  const locationIds = new Set(options.locations);
  const actorIds = new Set(options.actors.map((actor) => actor.actorId));
  const attractorIds = new Set(
    (options.attractors ?? []).map((attractor) => attractor.attractorId),
  );

  const actors: readonly ActorState[] = options.actors.map((actor) => {
    requireIdentifier(actor.actorId, "actorId");
    if (!locationIds.has(actor.locationId)) {
      throw new WorldEngineError(
        "UNKNOWN_LOCATION",
        `actor ${actor.actorId} starts at unknown location ${actor.locationId}`,
      );
    }
    const homeLocationId = actor.homeLocationId ?? actor.locationId;
    if (!locationIds.has(homeLocationId)) {
      throw new WorldEngineError(
        "UNKNOWN_LOCATION",
        `actor ${actor.actorId} has unknown home location ${homeLocationId}`,
      );
    }
    return {
      actorId: actor.actorId,
      locationId: actor.locationId,
      homeLocationId,
      knowledge: [],
      commitments: [],
      memoryEventIds: [],
      identity: actor.identity,
      mind: actor.mind ?? emptyMind(),
      perception: actor.perception ?? emptyPerception(),
    };
  });

  const attractors: readonly AttractorState[] = (options.attractors ?? []).map(
    (attractor) => {
      requireIdentifier(attractor.attractorId, "attractorId");
      for (const prerequisiteId of attractor.prerequisiteIds) {
        if (!attractorIds.has(prerequisiteId)) {
          throw new WorldEngineError(
            "UNKNOWN_ATTRACTOR",
            `attractor ${attractor.attractorId} has unknown prerequisite ${prerequisiteId}`,
          );
        }
        if (prerequisiteId === attractor.attractorId) {
          throw new WorldEngineError(
            "ATTRACTOR_PREREQUISITE_MISSING",
            `attractor ${attractor.attractorId} cannot require itself`,
          );
        }
      }
      return { ...attractor, status: "pending", satisfiedByEventId: null };
    },
  );

  const initialItems = options.items ?? [];
  requireUnique(initialItems.map((item) => item.itemId), "item identifiers");
  const items: readonly ItemState[] = initialItems.map((item) => {
    requireIdentifier(item.itemId, "itemId");
    requireIdentifier(item.itemType, "item type");
    requireIdentifier(item.name, "item name");
    if (item.ownerKind === "actor" && !actorIds.has(item.ownerId)) {
      throw new WorldEngineError(
        "ITEM_TARGET_INVALID",
        `item ${item.itemId} owned by unknown actor ${item.ownerId}`,
      );
    }
    if (item.ownerKind === "location" && !locationIds.has(item.ownerId)) {
      throw new WorldEngineError(
        "ITEM_TARGET_INVALID",
        `item ${item.itemId} at unknown location ${item.ownerId}`,
      );
    }
    if (item.ownerKind === "player" && item.ownerId !== "player") {
      throw new WorldEngineError(
        "ITEM_TARGET_INVALID",
        `item ${item.itemId} player owner id must be "player"`,
      );
    }
    return { ...item };
  });

  const scenes: readonly ScenePlan[] = options.scenes ?? [];
  requireUnique(scenes.map((scene) => scene.sceneId), "scene identifiers");
  scenes.forEach((scene) =>
    validateScenePlan(scene, actorIds, attractorIds),
  );

  const explicitScene = options.activeScene ?? null;
  // 显式场景若未包含在 scenes 中，单独校验，保证旧的单场景用法仍成立。
  if (
    explicitScene !== null &&
    !scenes.some((scene) => scene.sceneId === explicitScene.sceneId)
  ) {
    validateScenePlan(explicitScene, actorIds, attractorIds);
  }

  // 玩家初始位置：显式指定 > 初始场景所在地点 > 第一个场景 > 第一个地点。
  // 该标识可以是地点（同名场景），也可以是独立场景（如 council）。
  let playerLocationId = options.playerLocationId ?? "";
  if (playerLocationId !== "") {
    const knownScene =
      locationIds.has(playerLocationId) ||
      scenes.some((scene) => scene.sceneId === playerLocationId) ||
      explicitScene?.sceneId === playerLocationId;
    if (!knownScene) {
      throw new WorldEngineError(
        "UNKNOWN_LOCATION",
        `player starts at unknown location ${playerLocationId}`,
      );
    }
  }
  if (playerLocationId === "") {
    playerLocationId =
      explicitScene?.sceneId ?? scenes[0]?.sceneId ?? options.locations[0]!;
  }

  const activeScene: ScenePlan | null =
    explicitScene ??
    scenes.find((scene) => scene.sceneId === playerLocationId) ??
    null;

  return {
    schemaVersion: 1,
    revision: 0,
    tick: options.tick ?? 0,
    locations: [...options.locations],
    facts: { ...(options.facts ?? {}) },
    factVisibility: Object.fromEntries(
      Object.keys(options.facts ?? {}).map((key) => [key, "public" as const]),
    ),
    actors,
    attractors,
    items,
    customState: {},
    eventLog: [],
    scenes,
    playerLocationId,
    activeScene,
    processedProposals: [],
    triggeredStorylets: [...(options.triggeredStorylets ?? [])],
  };
}

const PORTABLE_DEFAULT_EFFECTS: readonly EffectKind[] = [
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

/**
 * 提取某角色的便携式动作权限模板（当角色通过 move_actor 或 Storylet 跨场景移动时，动作权限随身携带）。
 */
export function resolvePortableActorActions(
  actorId: string,
  scenes: readonly ScenePlan[],
  activeScene: ScenePlan | null,
  allActors: readonly ActorState[],
  allAttractors: readonly AttractorState[],
): AllowedAction[] {
  const found: AllowedAction[] = [];
  const seenIds = new Set<string>();
  const scan = (scene: ScenePlan | null | undefined) => {
    if (!scene) return;
    for (const act of scene.allowedActions) {
      if (act.actorId === actorId && !seenIds.has(act.actionId)) {
        seenIds.add(act.actionId);
        found.push(act);
      }
    }
  };
  scan(activeScene);
  for (const s of scenes) scan(s);
  if (found.length > 0) return found;

  return [
    {
      actionId: `${actorId}_respond`,
      actorId,
      allowedEffectKinds: [...PORTABLE_DEFAULT_EFFECTS],
      allowedTargetActorIds: allActors
        .map((a) => a.actorId)
        .filter((id) => id !== actorId),
      allowedAttractorIds: allAttractors.map((a) => a.attractorId),
    },
  ];
}

/**
 * 物理位置唯一真源同步器：
 * 当任意角色的 `actor.locationId` 发生变化时，自动同步所有物理地点场景（`sceneId ∈ state.locations`）
 * 的 `presentActorIds` 与随身 `allowedActions`，彻底消除人物位置与场景在场名单的割裂。
 */
export function syncScenesAfterActorMoves(
  locations: readonly string[],
  prevActors: readonly ActorState[],
  nextActors: readonly ActorState[],
  scenes: readonly ScenePlan[],
  activeScene: ScenePlan | null,
  attractors: readonly AttractorState[],
): { readonly scenes: readonly ScenePlan[]; readonly activeScene: ScenePlan | null } {
  const prevLocById = new Map(prevActors.map((a) => [a.actorId, a.locationId]));
  const movedActors = nextActors.filter(
    (a) => prevLocById.get(a.actorId) !== undefined && prevLocById.get(a.actorId) !== a.locationId,
  );
  if (movedActors.length === 0) {
    return { scenes, activeScene };
  }

  const locationSet = new Set(locations);
  const portableByActor = new Map<string, AllowedAction[]>();
  for (const a of movedActors) {
    portableByActor.set(
      a.actorId,
      resolvePortableActorActions(a.actorId, scenes, activeScene, nextActors, attractors),
    );
  }

  const updateOnePhysicalScene = (scene: ScenePlan): ScenePlan => {
    if (!locationSet.has(scene.sceneId)) return scene;

    // 谁当前真正在该物理地点
    const physicallyHere = nextActors
      .filter((a) => a.locationId === scene.sceneId)
      .map((a) => a.actorId);
    const hereSet = new Set(physicallyHere);

    // 保留原有顺序，追加新进入的角色
    const nextPresent = [
      ...scene.presentActorIds.filter((id) => hereSet.has(id)),
      ...physicallyHere.filter((id) => !scene.presentActorIds.includes(id)),
    ];

    // 保留仍在场角色的原有动作，并为新进入该场景的角色挂载其随身动作权限
    const keptActions = scene.allowedActions.filter((act) => hereSet.has(act.actorId));
    const existingActionIds = new Set(keptActions.map((act) => act.actionId));
    const addedActions: AllowedAction[] = [];

    for (const actorId of nextPresent) {
      const hasAction = keptActions.some((act) => act.actorId === actorId);
      if (!hasAction) {
        const templates =
          portableByActor.get(actorId) ??
          resolvePortableActorActions(actorId, scenes, activeScene, nextActors, attractors);
        for (const tpl of templates) {
          const actionId = existingActionIds.has(tpl.actionId)
            ? `${tpl.actionId}@${scene.sceneId}`
            : tpl.actionId;
          existingActionIds.add(actionId);
          addedActions.push({ ...tpl, actionId });
        }
      }
    }

    return {
      ...scene,
      presentActorIds: nextPresent,
      allowedActions: [...keptActions, ...addedActions],
    };
  };

  const nextScenes = scenes.map(updateOnePhysicalScene);
  let nextActive = activeScene;
  if (activeScene !== null) {
    const matched = nextScenes.find((s) => s.sceneId === activeScene.sceneId);
    if (matched) {
      nextActive = matched;
    } else if (locationSet.has(activeScene.sceneId)) {
      nextActive = updateOnePhysicalScene(activeScene);
    }
  }

  return { scenes: nextScenes, activeScene: nextActive };
}
