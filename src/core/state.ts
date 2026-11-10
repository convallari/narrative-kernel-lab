import { WorldEngineError } from "./errors.ts";
import type {
  ActorState,
  AttractorState,
  JsonValue,
  ScenePlan,
  WorldState,
} from "./types.ts";

export interface InitialActor {
  readonly actorId: string;
  readonly locationId: string;
}

export interface CreateWorldStateOptions {
  readonly locations: readonly string[];
  readonly actors: readonly InitialActor[];
  readonly facts?: Readonly<Record<string, JsonValue>>;
  readonly attractors?: readonly Omit<AttractorState, "status" | "satisfiedByEventId">[];
  readonly activeScene?: ScenePlan | null;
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
    return {
      actorId: actor.actorId,
      locationId: actor.locationId,
      knowledge: [],
      commitments: [],
      memoryEventIds: [],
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

  const activeScene = options.activeScene ?? null;
  if (activeScene !== null) {
    requireUnique(activeScene.presentActorIds, "present actor identifiers");
    requireUnique(
      activeScene.allowedActions.map((action) => action.actionId),
      "action identifiers",
    );
    for (const actorId of activeScene.presentActorIds) {
      if (!actorIds.has(actorId)) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `scene contains unknown actor ${actorId}`,
        );
      }
    }
    for (const action of activeScene.allowedActions) {
      if (!activeScene.presentActorIds.includes(action.actorId)) {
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

  return {
    schemaVersion: 1,
    revision: 0,
    locations: [...options.locations],
    facts: { ...(options.facts ?? {}) },
    actors,
    attractors,
    eventLog: [],
    activeScene,
    processedProposals: [],
  };
}
