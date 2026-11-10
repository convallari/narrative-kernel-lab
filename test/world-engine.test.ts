import assert from "node:assert/strict";
import test from "node:test";

import {
  WorldEngineError,
  applyWorldProposal,
  createWorldState,
  projectActorContext,
  replayWorld,
  worldStateDigest,
  type WorldProposal,
} from "../src/index.ts";

function initialState() {
  return createWorldState({
    locations: ["hall", "road"],
    actors: [
      { actorId: "captain", locationId: "hall" },
      { actorId: "merchant", locationId: "hall" },
      { actorId: "observer", locationId: "hall" },
    ],
    attractors: [
      {
        attractorId: "promise-made",
        strength: "elastic",
        prerequisiteIds: [],
      },
      {
        attractorId: "escort-complete",
        strength: "hard",
        prerequisiteIds: ["promise-made"],
      },
    ],
    activeScene: {
      sceneId: "negotiation",
      presentActorIds: ["captain", "merchant", "observer"],
      allowedActions: [
        {
          actionId: "captain-respond",
          actorId: "captain",
          allowedEffectKinds: [
            "set_fact",
            "add_knowledge",
            "create_commitment",
            "transition_commitment",
            "move_actor",
            "satisfy_attractor",
          ],
          allowedTargetActorIds: ["captain", "merchant", "observer"],
          allowedAttractorIds: ["promise-made", "escort-complete"],
        },
      ],
    },
  });
}

function promiseProposal(): WorldProposal {
  return {
    proposalId: "proposal.promise",
    basedOnRevision: 0,
    actionId: "captain-respond",
    event: {
      eventId: "event.promise",
      revision: 1,
      kind: "dialogue",
      primaryActorId: "captain",
      audienceIds: ["player"],
      witnessIds: ["merchant"],
      public: false,
      summary: "The captain promises the player an escort.",
    },
    effects: [
      {
        kind: "create_commitment",
        actorId: "captain",
        commitmentId: "commitment.escort",
        madeToActorId: "player",
        summary: "Arrange an escort before dusk.",
      },
      {
        kind: "add_knowledge",
        actorId: "merchant",
        knowledgeId: "knowledge.promise-heard",
        statement: "The captain promised the player an escort.",
      },
      { kind: "satisfy_attractor", attractorId: "promise-made" },
    ],
  };
}

function expectCode(code: WorldEngineError["code"], operation: () => unknown) {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof WorldEngineError);
    assert.equal(error.code, code);
    return true;
  });
}

test("commits an event, memory effects, and attractor progress atomically", () => {
  const result = applyWorldProposal(initialState(), promiseProposal());

  assert.equal(result.committed, true);
  assert.equal(result.state.revision, 1);
  assert.equal(result.state.eventLog.length, 1);
  assert.equal(result.state.actors[0]?.commitments.length, 1);
  assert.equal(result.state.actors[1]?.knowledge.length, 1);
  assert.equal(result.state.attractors[0]?.status, "satisfied");
});

test("a rejected batch leaves the original world untouched", () => {
  const state = initialState();
  const invalid: WorldProposal = {
    ...promiseProposal(),
    effects: [
      ...promiseProposal().effects,
      {
        kind: "add_knowledge",
        actorId: "observer",
        knowledgeId: "knowledge.leak",
        statement: "Private information leaked to a non-observer.",
      },
    ],
  };

  expectCode("KNOWLEDGE_WITHOUT_OBSERVATION", () =>
    applyWorldProposal(state, invalid),
  );
  assert.equal(state.revision, 0);
  assert.equal(state.eventLog.length, 0);
  assert.equal(state.actors.every((actor) => actor.knowledge.length === 0), true);
  assert.equal(state.actors.every((actor) => actor.commitments.length === 0), true);
});

test("private events appear only in participant projections", () => {
  const state = applyWorldProposal(initialState(), promiseProposal()).state;

  assert.deepEqual(
    projectActorContext(state, "captain").visibleEvents.map((event) => event.eventId),
    ["event.promise"],
  );
  assert.deepEqual(
    projectActorContext(state, "merchant").visibleEvents.map((event) => event.eventId),
    ["event.promise"],
  );
  assert.deepEqual(projectActorContext(state, "observer").visibleEvents, []);
});

test("exact proposal replay is idempotent", () => {
  const first = applyWorldProposal(initialState(), promiseProposal());
  const replay = applyWorldProposal(first.state, promiseProposal());

  assert.equal(replay.committed, false);
  assert.equal(replay.state, first.state);
});

test("stale proposals and reused proposal ids are rejected", () => {
  const first = applyWorldProposal(initialState(), promiseProposal()).state;
  const stale = {
    ...promiseProposal(),
    proposalId: "proposal.stale",
    event: { ...promiseProposal().event, eventId: "event.stale", revision: 2 },
  };
  expectCode("STALE_REVISION", () => applyWorldProposal(first, stale));

  const collision = {
    ...promiseProposal(),
    event: { ...promiseProposal().event, summary: "Changed payload." },
  };
  expectCode("DUPLICATE_PROPOSAL_MISMATCH", () =>
    applyWorldProposal(first, collision),
  );
});

test("attractors cannot skip prerequisites", () => {
  const proposal: WorldProposal = {
    ...promiseProposal(),
    effects: [{ kind: "satisfy_attractor", attractorId: "escort-complete" }],
  };
  expectCode("ATTRACTOR_PREREQUISITE_MISSING", () =>
    applyWorldProposal(initialState(), proposal),
  );
});

test("replaying accepted proposals produces the same state digest", () => {
  const initial = initialState();
  const live = applyWorldProposal(initial, promiseProposal()).state;
  const replayed = replayWorld(initial, [promiseProposal()]);

  assert.equal(worldStateDigest(replayed), worldStateDigest(live));
});
