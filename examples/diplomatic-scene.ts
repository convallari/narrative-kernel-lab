import {
  createWorldState,
  projectActorContext,
  simulateWorldTurn,
  type ModelPort,
} from "../src/index.ts";

const initialState = createWorldState({
  locations: ["gate", "road"],
  actors: [
    { actorId: "captain", locationId: "gate" },
    { actorId: "merchant", locationId: "gate" },
    { actorId: "observer", locationId: "gate" },
  ],
  attractors: [
    {
      attractorId: "safe-departure",
      strength: "elastic",
      prerequisiteIds: [],
    },
  ],
  activeScene: {
    sceneId: "gate-negotiation",
    presentActorIds: ["captain", "merchant", "observer"],
    allowedActions: [
      {
        actionId: "captain-answer-request",
        actorId: "captain",
        allowedEffectKinds: ["create_commitment", "add_knowledge"],
        allowedTargetActorIds: ["captain"],
        allowedAttractorIds: [],
      },
    ],
  },
});

const deterministicModel: ModelPort = {
  async propose(request) {
    return {
      proposalId: request.requestId,
      basedOnRevision: request.context.revision,
      actionId: "captain-answer-request",
      event: {
        eventId: "event.escort-promise",
        revision: request.context.revision + 1,
        kind: "dialogue",
        primaryActorId: "captain",
        audienceIds: ["player"],
        witnessIds: ["merchant"],
        public: false,
        summary: "The captain promises the player a safe escort before dusk.",
      },
      effects: [
        {
          kind: "create_commitment",
          actorId: "captain",
          commitmentId: "commitment.safe-escort",
          madeToActorId: "player",
          summary: "Provide a safe escort before dusk.",
        },
      ],
    };
  },
};

const result = await simulateWorldTurn(initialState, deterministicModel, {
  requestId: "proposal.escort-promise",
  actorId: "captain",
  playerInput: "Can you arrange a safe escort?",
});

const captain = projectActorContext(result.state, "captain");
const observer = projectActorContext(result.state, "observer");

console.log(
  JSON.stringify(
    {
      revision: result.state.revision,
      captainCommitments: captain.actor.commitments,
      captainVisibleEvents: captain.visibleEvents.map((event) => event.eventId),
      observerVisibleEvents: observer.visibleEvents.map((event) => event.eventId),
    },
    null,
    2,
  ),
);
