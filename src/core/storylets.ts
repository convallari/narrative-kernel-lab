import { invokeHook } from "../extensions/extension-sandbox.ts";
import { createControlledEnvironment } from "../extensions/run-extensions.ts";
import type { StoryletSpec } from "./scenario-spec.ts";
import { syncScenesAfterActorMoves } from "./state.ts";
import type {
  ActorId,
  ActorState,
  AttractorState,
  FactVisibility,
  JsonValue,
  NarrativeEvent,
  NarrativeEventOrigin,
  WorldState,
} from "./types.ts";

export interface TriggeredStoryletRecord {
  readonly storyletId: string;
  readonly name: string;
  readonly revision: number;
  readonly eventId: string;
  readonly summary: string;
  readonly relocatedActors: ReadonlyArray<{
    readonly actorId: string;
    readonly fromLocationId: string;
    readonly toLocationId: string;
  }>;
}

export interface EvaluateStoryletsResult {
  readonly state: WorldState;
  readonly triggered: readonly TriggeredStoryletRecord[];
}

/**
 * 判断单个 Storylet 当前是否满足触发条件（100% 确定性：支持声明式组合条件 + V8 隔离沙盒 JS 条件）。
 */
export function isStoryletConditionMet(
  state: WorldState,
  storylet: StoryletSpec,
): boolean {
  if (!storylet.enabled) return false;
  if (!storylet.repeatable && state.triggeredStorylets.includes(storylet.id)) {
    return false;
  }

  const when = storylet.when ?? {};
  const tick = state.tick ?? 0;

  if (when.minTick !== undefined && tick < when.minTick) {
    return false;
  }

  if (when.requiredPlayerLocationId && state.playerLocationId !== when.requiredPlayerLocationId) {
    return false;
  }

  if (when.requiredAttractors && when.requiredAttractors.length > 0) {
    for (const attId of when.requiredAttractors) {
      const att = state.attractors.find((a) => a.attractorId === attId);
      if (!att || att.status !== "satisfied") return false;
    }
  }

  if (when.requiredFacts) {
    for (const [key, expected] of Object.entries(when.requiredFacts)) {
      if (JSON.stringify(state.facts[key]) !== JSON.stringify(expected)) {
        return false;
      }
    }
  }

  if (when.requiredItems && when.requiredItems.length > 0) {
    for (const req of when.requiredItems) {
      const it = state.items.find((x) => x.itemId === req.itemId);
      if (!it) return false;
      if (req.ownerKind && it.ownerKind !== req.ownerKind) return false;
      if (it.ownerId !== req.ownerId) return false;
    }
  }

  if (when.requiredCoLocatedActorIds && when.requiredCoLocatedActorIds.length >= 2) {
    const locs = new Set<string>();
    for (const aid of when.requiredCoLocatedActorIds) {
      const actor = state.actors.find((a) => a.actorId === aid);
      if (!actor) return false;
      locs.add(actor.locationId);
    }
    if (locs.size !== 1) return false;
  }

  if (when.conditionCode && when.conditionCode.trim().length > 0) {
    try {
      const env = createControlledEnvironment(state.revision, state.revision + 53);
      const ok = invokeHook<Record<string, unknown>, unknown>(when.conditionCode, {
        state,
        tick,
        facts: state.facts,
        actors: state.actors,
        items: state.items,
        attractors: state.attractors,
        playerLocationId: state.playerLocationId,
        env,
      });
      if (!ok) return false;
    } catch {
      return false;
    }
  }

  return true;
}

/**
 * 按顺序评估并原子应用所有满足条件的 Storylets：
 * 每次触发都会作为一条真实的 `environment` 事件（`origin: "storylet"`）写入权威 `eventLog`，
 * 同步更新人物物理位置、场景在场名单、人物目标/情绪与公共事实，支持完整的确定性时光回退。
 */
export function evaluateAndApplyStorylets(
  initialState: WorldState,
  storylets: readonly StoryletSpec[],
  maxTriggersPerPulse = 3,
  originOverride: NarrativeEventOrigin = "storylet",
  recordTriggeredId = true,
): EvaluateStoryletsResult {
  if (!storylets || storylets.length === 0) {
    return { state: initialState, triggered: [] };
  }

  let current = initialState;
  const triggered: TriggeredStoryletRecord[] = [];

  for (const st of storylets) {
    if (triggered.length >= maxTriggersPerPulse) break;
    if (!isStoryletConditionMet(current, st)) continue;

    const nextRevision = current.revision + 1;
    const eventId = `event.storylet.${st.id}.r${nextRevision}`;
    const thenSpec = st.then;

    // 1. 执行角色空间调度（支持 "$home" 常驻锚点与 "$player" 玩家所在地）
    const relocated: Array<{ actorId: string; fromLocationId: string; toLocationId: string }> = [];
    const relocMap = new Map<string, string>();
    for (const rel of thenSpec.relocateActors ?? []) {
      const actor = current.actors.find((a) => a.actorId === rel.actorId);
      if (!actor) continue;
      const targetLoc =
        rel.toLocationId === "$home"
          ? (actor.homeLocationId ?? actor.locationId)
          : rel.toLocationId === "$player"
            ? current.playerLocationId
            : rel.toLocationId;
      if (current.locations.includes(targetLoc) && targetLoc !== actor.locationId) {
        relocMap.set(actor.actorId, targetLoc);
        relocated.push({
          actorId: actor.actorId,
          fromLocationId: actor.locationId,
          toLocationId: targetLoc,
        });
      }
    }

    // 2. 更新角色位置与动态心理目标
    const mindMap = new Map(
      (thenSpec.actorMindUpdates ?? []).map((m) => [m.actorId, m]),
    );

    let nextActors: ActorState[] = current.actors.map((actor) => {
      const nextLoc = relocMap.get(actor.actorId) ?? actor.locationId;
      const mu = mindMap.get(actor.actorId);
      let nextGoals = [...actor.mind.goals];
      let nextMotivation = actor.mind.motivation;
      let nextEmotion = actor.mind.emotion;

      if (mu) {
        if (mu.achieveGoalId) {
          nextGoals = nextGoals.map((g) =>
            g.goalId === mu.achieveGoalId && g.status === "active"
              ? { ...g, status: "achieved" as const }
              : g,
          );
        }
        if (mu.addGoal && mu.addGoal.text.trim()) {
          const gid = mu.addGoal.goalId || `goal.${st.id}.${actor.actorId}`;
          if (!nextGoals.some((g) => g.goalId === gid)) {
            nextGoals.push({
              goalId: gid,
              text: mu.addGoal.text.trim(),
              status: "active",
            });
          }
        }
        if (mu.motivation !== undefined && mu.motivation.trim()) {
          nextMotivation = mu.motivation.trim();
        }
        if (mu.emotion !== undefined && mu.emotion.trim()) {
          nextEmotion = mu.emotion.trim();
        }
      }

      return {
        ...actor,
        locationId: nextLoc,
        mind: {
          ...actor.mind,
          goals: nextGoals,
          motivation: nextMotivation,
          emotion: nextEmotion,
        },
      };
    });

    // 3. 更新事实与因果里程碑节点
    let nextFacts: Record<string, JsonValue> = { ...current.facts };
    let nextFactVis: Record<string, FactVisibility> = { ...current.factVisibility };
    if (thenSpec.setFacts) {
      for (const [k, v] of Object.entries(thenSpec.setFacts)) {
        nextFacts[k] = v;
        nextFactVis[k] = "public";
      }
    }

    let nextAttractors: AttractorState[] = current.attractors.map((att) => {
      if (thenSpec.satisfyAttractorId && att.attractorId === thenSpec.satisfyAttractorId && att.status === "pending") {
        return {
          ...att,
          status: "satisfied",
          satisfiedByEventId: eventId,
        };
      }
      return att;
    });

    // 4. 构造观察隔离边界明确的叙事事件
    const visLoc = thenSpec.visibilityLocationId ?? "public";
    const isPublic = visLoc === "public";
    const observersAtLoc: (ActorId | "player")[] = isPublic
      ? []
      : [
          ...nextActors.filter((a) => a.locationId === visLoc).map((a) => a.actorId),
          ...(current.playerLocationId === visLoc ? (["player"] as const) : []),
        ];

    const event: NarrativeEvent = {
      eventId,
      revision: nextRevision,
      kind: "environment",
      primaryActorId: "environment",
      audienceIds: observersAtLoc,
      witnessIds: [],
      public: isPublic,
      summary: thenSpec.summary,
      ...(isPublic ? {} : { locationId: visLoc }),
      origin: originOverride,
    };

    // 将观察到该 Storylet 事件的角色记入 memoryEventIds
    const observerActorSet = new Set<string>(
      isPublic
        ? nextActors.map((a) => a.actorId)
        : nextActors.filter((a) => a.locationId === visLoc).map((a) => a.actorId),
    );
    nextActors = nextActors.map((actor) =>
      observerActorSet.has(actor.actorId) && !actor.memoryEventIds.includes(eventId)
        ? { ...actor, memoryEventIds: [...actor.memoryEventIds, eventId] }
        : actor,
    );

    // 5. 同步所有物理地点场景的 presentActorIds 与随身动作权限
    const synced = syncScenesAfterActorMoves(
      current.locations,
      current.actors,
      nextActors,
      current.scenes,
      current.activeScene,
      nextAttractors,
    );

    const nextTriggered = !recordTriggeredId || current.triggeredStorylets.includes(st.id)
      ? current.triggeredStorylets
      : [...current.triggeredStorylets, st.id];

    current = {
      ...current,
      revision: nextRevision,
      facts: nextFacts,
      factVisibility: nextFactVis,
      actors: nextActors,
      attractors: nextAttractors,
      scenes: synced.scenes,
      activeScene: synced.activeScene,
      eventLog: [...current.eventLog, event],
      triggeredStorylets: nextTriggered,
    };

    triggered.push({
      storyletId: st.id,
      name: st.name,
      revision: nextRevision,
      eventId,
      summary: thenSpec.summary,
      relocatedActors: relocated,
    });
  }

  return { state: current, triggered };
}
