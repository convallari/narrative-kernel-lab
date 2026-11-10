import { sha256 } from "./canonical-json.ts";
import { WorldEngineError } from "./errors.ts";
import { actorCanObserve } from "./projection.ts";
import type {
  ActorId,
  ActorState,
  AllowedAction,
  ApplyWorldProposalResult,
  AttractorState,
  CommitmentMemory,
  WorldEffect,
  WorldProposal,
  WorldState,
} from "./types.ts";

function requireText(value: string, label: string, maxLength = 500): void {
  if (value.trim().length === 0 || value.length > maxLength) {
    throw new WorldEngineError(
      "INVALID_TEXT",
      `${label} must contain 1 to ${maxLength} characters`,
    );
  }
}

function findActor(state: WorldState, actorId: ActorId): ActorState | undefined {
  return state.actors.find((actor) => actor.actorId === actorId);
}

function findCommitment(
  state: WorldState,
  commitmentId: string,
): CommitmentMemory | undefined {
  return state.actors
    .flatMap((actor) => actor.commitments)
    .find((commitment) => commitment.commitmentId === commitmentId);
}

function findAttractor(
  state: WorldState,
  attractorId: string,
): AttractorState | undefined {
  return state.attractors.find(
    (attractor) => attractor.attractorId === attractorId,
  );
}

function effectActorId(effect: WorldEffect): ActorId | null {
  switch (effect.kind) {
    case "add_knowledge":
    case "create_commitment":
    case "transition_commitment":
    case "move_actor":
      return effect.actorId;
    case "set_fact":
    case "satisfy_attractor":
      return null;
  }
}

function validateAudience(state: WorldState, proposal: WorldProposal): void {
  for (const actorId of [
    ...proposal.event.audienceIds,
    ...proposal.event.witnessIds,
  ]) {
    if (actorId !== "player" && findActor(state, actorId) === undefined) {
      throw new WorldEngineError(
        "UNKNOWN_AUDIENCE",
        `event references unknown audience or witness ${actorId}`,
      );
    }
  }
}

function validateEffectPermission(
  action: AllowedAction,
  effect: WorldEffect,
): void {
  if (!action.allowedEffectKinds.includes(effect.kind)) {
    throw new WorldEngineError(
      "EFFECT_NOT_ALLOWED",
      `action ${action.actionId} does not allow ${effect.kind}`,
    );
  }
  const actorId = effectActorId(effect);
  if (
    actorId !== null &&
    actorId !== action.actorId &&
    !action.allowedTargetActorIds.includes(actorId)
  ) {
    throw new WorldEngineError(
      "TARGET_NOT_ALLOWED",
      `action ${action.actionId} does not allow effects on ${actorId}`,
    );
  }
}

function validateMemoryEffects(
  state: WorldState,
  proposal: WorldProposal,
): void {
  const touchedIds = new Set<string>();
  const existingKnowledgeIds = new Set(
    state.actors.flatMap((actor) =>
      actor.knowledge.map((knowledge) => knowledge.knowledgeId),
    ),
  );
  const existingCommitmentIds = new Set(
    state.actors.flatMap((actor) =>
      actor.commitments.map((commitment) => commitment.commitmentId),
    ),
  );

  for (const effect of proposal.effects) {
    if (effect.kind === "add_knowledge") {
      requireText(effect.knowledgeId, "knowledgeId", 160);
      requireText(effect.statement, "knowledge statement");
      if (touchedIds.has(effect.knowledgeId)) {
        throw new WorldEngineError(
          "MULTIPLE_EFFECTS_ON_MEMORY",
          `proposal touches ${effect.knowledgeId} more than once`,
        );
      }
      touchedIds.add(effect.knowledgeId);
      if (existingKnowledgeIds.has(effect.knowledgeId)) {
        throw new WorldEngineError(
          "DUPLICATE_MEMORY_ID",
          `knowledge ${effect.knowledgeId} already exists`,
        );
      }
      const actor = findActor(state, effect.actorId);
      if (actor === undefined) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `unknown knowledge owner ${effect.actorId}`,
        );
      }
      if (!actorCanObserve(proposal.event, effect.actorId)) {
        throw new WorldEngineError(
          "KNOWLEDGE_WITHOUT_OBSERVATION",
          `${effect.actorId} cannot learn from an event they did not observe`,
        );
      }
      continue;
    }

    if (effect.kind === "create_commitment") {
      requireText(effect.commitmentId, "commitmentId", 160);
      requireText(effect.summary, "commitment summary");
      if (touchedIds.has(effect.commitmentId)) {
        throw new WorldEngineError(
          "MULTIPLE_EFFECTS_ON_MEMORY",
          `proposal touches ${effect.commitmentId} more than once`,
        );
      }
      touchedIds.add(effect.commitmentId);
      if (existingCommitmentIds.has(effect.commitmentId)) {
        throw new WorldEngineError(
          "DUPLICATE_MEMORY_ID",
          `commitment ${effect.commitmentId} already exists`,
        );
      }
      if (findActor(state, effect.actorId) === undefined) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `unknown commitment issuer ${effect.actorId}`,
        );
      }
      if (
        effect.madeToActorId !== "player" &&
        findActor(state, effect.madeToActorId) === undefined
      ) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `unknown commitment recipient ${effect.madeToActorId}`,
        );
      }
      if (!proposal.event.audienceIds.includes(effect.madeToActorId)) {
        throw new WorldEngineError(
          "UNADDRESSED_COMMITMENT_RECIPIENT",
          `commitment recipient ${effect.madeToActorId} was not addressed`,
        );
      }
      continue;
    }

    if (effect.kind === "transition_commitment") {
      if (touchedIds.has(effect.commitmentId)) {
        throw new WorldEngineError(
          "MULTIPLE_EFFECTS_ON_MEMORY",
          `proposal touches ${effect.commitmentId} more than once`,
        );
      }
      touchedIds.add(effect.commitmentId);
      const commitment = findCommitment(state, effect.commitmentId);
      if (commitment === undefined) {
        throw new WorldEngineError(
          "UNKNOWN_COMMITMENT",
          `unknown commitment ${effect.commitmentId}`,
        );
      }
      if (commitment.issuerId !== effect.actorId) {
        throw new WorldEngineError(
          "COMMITMENT_OWNERSHIP_MISMATCH",
          `${effect.actorId} does not own ${effect.commitmentId}`,
        );
      }
      if (commitment.status !== "active") {
        throw new WorldEngineError(
          "ILLEGAL_COMMITMENT_TRANSITION",
          `terminal commitment ${effect.commitmentId} cannot transition again`,
        );
      }
    }
  }
}

function validateAttractorEffects(
  state: WorldState,
  proposal: WorldProposal,
  action: AllowedAction,
): void {
  for (const effect of proposal.effects) {
    if (effect.kind !== "satisfy_attractor") continue;
    if (!action.allowedAttractorIds.includes(effect.attractorId)) {
      throw new WorldEngineError(
        "ATTRACTOR_NOT_ALLOWED",
        `action ${action.actionId} cannot satisfy ${effect.attractorId}`,
      );
    }
    const attractor = findAttractor(state, effect.attractorId);
    if (attractor === undefined) {
      throw new WorldEngineError(
        "UNKNOWN_ATTRACTOR",
        `unknown attractor ${effect.attractorId}`,
      );
    }
    if (attractor.status === "satisfied") {
      throw new WorldEngineError(
        "ATTRACTOR_ALREADY_SATISFIED",
        `attractor ${effect.attractorId} is already satisfied`,
      );
    }
    const missing = attractor.prerequisiteIds.find(
      (prerequisiteId) =>
        findAttractor(state, prerequisiteId)?.status !== "satisfied",
    );
    if (missing !== undefined) {
      throw new WorldEngineError(
        "ATTRACTOR_PREREQUISITE_MISSING",
        `attractor ${effect.attractorId} requires ${missing}`,
      );
    }
  }
}

export function validateWorldProposal(
  state: WorldState,
  proposal: WorldProposal,
): void {
  requireText(proposal.proposalId, "proposalId", 160);
  requireText(proposal.actionId, "actionId", 160);
  requireText(proposal.event.eventId, "eventId", 160);
  requireText(proposal.event.summary, "event summary");

  if (proposal.basedOnRevision !== state.revision) {
    throw new WorldEngineError(
      "STALE_REVISION",
      `proposal is based on ${proposal.basedOnRevision}, expected ${state.revision}`,
    );
  }
  if (proposal.event.revision !== state.revision + 1) {
    throw new WorldEngineError(
      "INVALID_EVENT_REVISION",
      `event revision must be ${state.revision + 1}`,
    );
  }
  if (state.eventLog.some((event) => event.eventId === proposal.event.eventId)) {
    throw new WorldEngineError(
      "DUPLICATE_EVENT_ID",
      `event ${proposal.event.eventId} already exists`,
    );
  }
  if (state.activeScene === null) {
    throw new WorldEngineError("NO_ACTIVE_SCENE", "world has no active scene");
  }
  const action = state.activeScene.allowedActions.find(
    (candidate) => candidate.actionId === proposal.actionId,
  );
  if (action === undefined) {
    throw new WorldEngineError(
      "UNKNOWN_ACTION",
      `action ${proposal.actionId} is not allowed in the active scene`,
    );
  }
  if (proposal.event.primaryActorId !== action.actorId) {
    throw new WorldEngineError(
      "ACTION_ACTOR_MISMATCH",
      `event actor must be ${action.actorId}`,
    );
  }
  if (!state.activeScene.presentActorIds.includes(action.actorId)) {
    throw new WorldEngineError(
      "ACTOR_NOT_PRESENT",
      `actor ${action.actorId} is not present`,
    );
  }

  validateAudience(state, proposal);
  for (const effect of proposal.effects) {
    validateEffectPermission(action, effect);
    if (effect.kind === "move_actor" && !state.locations.includes(effect.locationId)) {
      throw new WorldEngineError(
        "UNKNOWN_LOCATION",
        `unknown destination ${effect.locationId}`,
      );
    }
    if (effect.kind === "set_fact") requireText(effect.key, "fact key", 160);
  }
  validateMemoryEffects(state, proposal);
  validateAttractorEffects(state, proposal, action);
}

function applyEffects(
  state: WorldState,
  proposal: WorldProposal,
): Pick<WorldState, "facts" | "actors" | "attractors"> {
  let facts = { ...state.facts };
  let actors = state.actors.map((actor) => ({
    ...actor,
    knowledge: [...actor.knowledge],
    commitments: [...actor.commitments],
    memoryEventIds: [...actor.memoryEventIds],
  }));
  let attractors = state.attractors.map((attractor) => ({ ...attractor }));

  for (const effect of proposal.effects) {
    if (effect.kind === "set_fact") {
      facts = { ...facts, [effect.key]: effect.value };
    } else if (effect.kind === "add_knowledge") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? {
              ...actor,
              knowledge: [
                ...actor.knowledge,
                {
                  knowledgeId: effect.knowledgeId,
                  statement: effect.statement,
                  sourceEventId: proposal.event.eventId,
                },
              ],
            }
          : actor,
      );
    } else if (effect.kind === "create_commitment") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? {
              ...actor,
              commitments: [
                ...actor.commitments,
                {
                  commitmentId: effect.commitmentId,
                  issuerId: effect.actorId,
                  madeToActorId: effect.madeToActorId,
                  summary: effect.summary,
                  status: "active",
                  sourceEventId: proposal.event.eventId,
                  resolutionEventId: null,
                },
              ],
            }
          : actor,
      );
    } else if (effect.kind === "transition_commitment") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? {
              ...actor,
              commitments: actor.commitments.map((commitment) =>
                commitment.commitmentId === effect.commitmentId
                  ? {
                      ...commitment,
                      status: effect.status,
                      resolutionEventId: proposal.event.eventId,
                    }
                  : commitment,
              ),
            }
          : actor,
      );
    } else if (effect.kind === "move_actor") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? { ...actor, locationId: effect.locationId }
          : actor,
      );
    } else {
      attractors = attractors.map((attractor) =>
        attractor.attractorId === effect.attractorId
          ? {
              ...attractor,
              status: "satisfied",
              satisfiedByEventId: proposal.event.eventId,
            }
          : attractor,
      );
    }
  }

  const participants = new Set<ActorId>([
    ...(proposal.event.primaryActorId === "player" ||
    proposal.event.primaryActorId === "environment"
      ? []
      : [proposal.event.primaryActorId]),
    ...proposal.event.audienceIds.filter(
      (actorId): actorId is ActorId => actorId !== "player",
    ),
    ...proposal.event.witnessIds,
  ]);
  actors = actors.map((actor) =>
    participants.has(actor.actorId) &&
    !actor.memoryEventIds.includes(proposal.event.eventId)
      ? {
          ...actor,
          memoryEventIds: [...actor.memoryEventIds, proposal.event.eventId],
        }
      : actor,
  );

  return { facts, actors, attractors };
}

export function applyWorldProposal(
  state: WorldState,
  proposal: WorldProposal,
): ApplyWorldProposalResult {
  const payloadHash = sha256(proposal);
  const processed = state.processedProposals.find(
    (item) => item.proposalId === proposal.proposalId,
  );
  if (processed !== undefined) {
    if (processed.payloadHash !== payloadHash) {
      throw new WorldEngineError(
        "DUPLICATE_PROPOSAL_MISMATCH",
        `proposal ${proposal.proposalId} was reused with another payload`,
      );
    }
    return { state, committed: false };
  }

  validateWorldProposal(state, proposal);
  const applied = applyEffects(state, proposal);
  return {
    committed: true,
    state: {
      ...state,
      ...applied,
      revision: state.revision + 1,
      eventLog: [...state.eventLog, proposal.event],
      processedProposals: [
        ...state.processedProposals,
        {
          proposalId: proposal.proposalId,
          payloadHash,
          committedRevision: state.revision + 1,
        },
      ],
    },
  };
}
