import { WorldEngineError } from "./errors.ts";
import type { ActorContext, ActorId, NarrativeEvent, WorldState } from "./types.ts";

export function actorCanObserve(
  event: NarrativeEvent,
  actorId: ActorId,
): boolean {
  return (
    event.public ||
    event.primaryActorId === actorId ||
    event.audienceIds.includes(actorId) ||
    event.witnessIds.includes(actorId)
  );
}

export function projectActorContext(
  state: WorldState,
  actorId: ActorId,
): ActorContext {
  const actor = state.actors.find((candidate) => candidate.actorId === actorId);
  if (actor === undefined) {
    throw new WorldEngineError("UNKNOWN_ACTOR", `unknown actor ${actorId}`);
  }

  const memoryIds = new Set(actor.memoryEventIds);
  return {
    revision: state.revision,
    actor,
    visibleEvents: state.eventLog.filter(
      (event) => actorCanObserve(event, actorId) || memoryIds.has(event.eventId),
    ),
    publicFacts: state.facts,
    presentActorIds: state.activeScene?.presentActorIds ?? [],
    allowedActions:
      state.activeScene?.allowedActions.filter(
        (action) => action.actorId === actorId,
      ) ?? [],
  };
}
