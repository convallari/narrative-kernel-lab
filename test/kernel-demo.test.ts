import assert from "node:assert/strict";
import test from "node:test";

import {
  createWorldState,
  kernelScenario,
  movePlayerToScene,
  runKernelTurn,
  type IntentDraft,
} from "../src/index.ts";

const ids = { proposalId: "proposal.test", eventId: "event.test" };

function freshState() {
  return createWorldState(kernelScenario);
}

test("kernel accepts a valid request and commits one revision", () => {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "The case is opened.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [{ type: "satisfy_attractor", attractor: "case_opened" }],
  };

  const result = runKernelTurn(freshState(), draft, ids);

  assert.equal(result.status, "accepted");
  if (result.status === "accepted") {
    assert.equal(result.revision, 1);
    assert.equal(result.state.eventLog.length, 1);
  }
});

test("kernel rejects skipping an attractor prerequisite", () => {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Attempt to close the case without evidence.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [{ type: "satisfy_attractor", attractor: "case_resolved" }],
  };

  const result = runKernelTurn(freshState(), draft, ids);

  assert.equal(result.status, "rejected");
  if (result.status === "rejected") {
    assert.equal(result.errorCode, "ATTRACTOR_PREREQUISITE_MISSING");
    assert.equal(result.revision, 0);
  }
});

test("kernel rejects knowledge for an actor who did not observe the event", () => {
  // 切到单人 inn 场景（仅 shen 在场），让不在场的 ming 学习。
  const atInn = movePlayerToScene(freshState(), "inn");
  const draft: IntentDraft = {
    primaryActor: "shen",
    kind: "dialogue",
    summary: "A private word ming does not witness.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "add_knowledge",
        actor: "ming",
        statement: "A secret ming never witnessed.",
      },
    ],
  };

  const result = runKernelTurn(atInn, draft, ids);

  assert.equal(result.status, "rejected");
  if (result.status === "rejected") {
    assert.equal(result.errorCode, "KNOWLEDGE_WITHOUT_OBSERVATION");
  }
});

test("kernel creates an active commitment addressed to the player", () => {
  const draft: IntentDraft = {
    primaryActor: "ming",
    kind: "dialogue",
    summary: "Ming promises to notarise the escrow.",
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects: [
      {
        type: "create_commitment",
        issuer: "ming",
        recipient: "player",
        summary: "Notarise the lantern-silver escrow.",
      },
    ],
  };

  const result = runKernelTurn(freshState(), draft, ids);

  assert.equal(result.status, "accepted");
  if (result.status === "accepted") {
    const ming = result.state.actors.find(
      (actor) => actor.actorId === "ming",
    );
    assert.equal(ming?.commitments.length, 1);
    assert.equal(ming?.commitments[0]?.status, "active");
    assert.equal(ming?.commitments[0]?.madeToActorId, "player");
  }
});
