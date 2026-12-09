import { WorldEngineError } from "./errors.ts";
import type {
  ActorState,
  NarrativeEvent,
  ScenePlan,
  WorldState,
} from "./types.ts";

export interface MovePlayerOptions {
  readonly eventId?: string;
  readonly summary?: string;
  /** 移动时是否推进 1 刻世界逻辑时钟（默认 true）。 */
  readonly advanceTick?: boolean;
}

/**
 * 确定性「玩家移动」：玩家进入目标场景，原子切换 activeScene。
 * 不经过 LLM 提案——这是玩家直接的确定性动作（与 reset / load-demo 同类）。
 *
 * - 目标按 sceneId 匹配；在浮灯驿数据中每个场景与同名地点对应，
 *   因此玩家"去某地点"即进入该场景。未注册目标以 UNKNOWN_LOCATION 驳回。
 * - 物品、承诺、知识都是 WorldState 全局状态，天然跨场景携带、不丢失。
 * - 记录一个 player_input 事件，让新场景的在场角色把该事件写入记忆，
 *   从而知道玩家到来；不在场角色不受影响（视角隔离）。
 * - 已在目标场景时幂等返回，不增加修订号。
 */
export function movePlayerToScene(
  state: WorldState,
  locationId: string,
  options: MovePlayerOptions = {},
): WorldState {
  const targetScene: ScenePlan | undefined = state.scenes.find(
    (scene) => scene.sceneId === locationId,
  );
  if (targetScene === undefined) {
    throw new WorldEngineError(
      "UNKNOWN_LOCATION",
      `cannot move to unknown location ${locationId}`,
    );
  }

  if (state.playerLocationId === locationId) {
    return state;
  }

  const revision = state.revision + 1;
  const eventId = options.eventId ?? `event.move.${locationId}.${revision}`;
  if (state.eventLog.some((event) => event.eventId === eventId)) {
    throw new WorldEngineError(
      "DUPLICATE_EVENT_ID",
      `event ${eventId} already exists`,
    );
  }

  const event: NarrativeEvent = {
    eventId,
    revision,
    kind: "player_input",
    primaryActorId: "player",
    audienceIds: [...targetScene.presentActorIds],
    witnessIds: [],
    public: false,
    summary: options.summary ?? `玩家来到「${locationId}」。`,
    locationId,
    origin: "move",
  };

  const presentSet = new Set(targetScene.presentActorIds);
  const actors: readonly ActorState[] = state.actors.map((actor) =>
    presentSet.has(actor.actorId) &&
    !actor.memoryEventIds.includes(eventId)
      ? {
          ...actor,
          memoryEventIds: [...actor.memoryEventIds, eventId],
        }
      : actor,
  );

  return {
    ...state,
    revision,
    tick: options.advanceTick === false ? (state.tick ?? 0) : (state.tick ?? 0) + 1,
    actors,
    eventLog: [...state.eventLog, event],
    playerLocationId: locationId,
    activeScene: targetScene,
  };
}
