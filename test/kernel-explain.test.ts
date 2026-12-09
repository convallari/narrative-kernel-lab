import assert from "node:assert/strict";
import test from "node:test";
import { WorldEngineError } from "../src/core/errors.ts";

import {
  applyWorldProposal,
  compileIntent,
  createWorldState,
  explainTurn,
  kernelScenario,
  movePlayerToScene,
  type IntentDraft,
  type WorldProposal,
} from "../src/index.ts";

const ids = { proposalId: "p", eventId: "e" };

function fresh() {
  return createWorldState(kernelScenario);
}

function runRaw(state: ReturnType<typeof fresh>, proposal: WorldProposal) {
  try {
    return { status: "accepted" as const, result: applyWorldProposal(state, proposal) };
  } catch (error) {
    if (error instanceof WorldEngineError) {
      return { status: "rejected" as const, code: error.code };
    }
    throw error;
  }
}

const baseDialogue: IntentDraft = {
  primaryActor: "ming",
  kind: "dialogue",
  summary: "Base dialogue.",
  isPublic: false,
  audience: ["player"],
  witnesses: [],
  effects: [],
};

test("explain: rejected proposal has exactly one fail matching the real error code", () => {
  const cases: Array<{
    name: string;
    expected: string;
    prepare: (s: ReturnType<typeof fresh>) => ReturnType<typeof fresh>;
    build: (s: ReturnType<typeof fresh>) => WorldProposal;
  }> = [
    {
      name: "stale",
      expected: "STALE_REVISION",
      prepare: (s) => s,
      build: (s) => ({
        ...compileIntent(s, baseDialogue, ids),
        basedOnRevision: s.revision - 1,
      }),
    },
    {
      name: "unknown action",
      expected: "UNKNOWN_ACTION",
      prepare: (s) => s,
      build: (s) => ({
        ...compileIntent(s, baseDialogue, ids),
        actionId: "rogue_action",
      }),
    },
    {
      name: "prerequisite",
      expected: "ATTRACTOR_PREREQUISITE_MISSING",
      prepare: (s) => s,
      build: (s) =>
        compileIntent(
          s,
          { ...baseDialogue, effects: [{ type: "satisfy_attractor", attractor: "case_resolved" }] },
          ids,
        ),
    },
    {
      name: "knowledge without observation",
      expected: "KNOWLEDGE_WITHOUT_OBSERVATION",
      prepare: (s) => movePlayerToScene(s, "inn"),
      build: (s) =>
        compileIntent(
          s,
          {
            primaryActor: "shen",
            kind: "dialogue",
            summary: "A private word.",
            isPublic: false,
            audience: ["player"],
            witnesses: [],
            effects: [
              { type: "add_knowledge", actor: "ming", statement: "unobserved" },
            ],
          },
          ids,
        ),
    },
  ];

  for (const c of cases) {
    const state = c.prepare(fresh());
    const proposal = c.build(state);
    const run = runRaw(state, proposal);
    assert.equal(run.status, "rejected", `${c.name} should reject`);
    if (run.status !== "rejected") continue;
    assert.equal(run.code, c.expected);

    const checks = explainTurn(state, proposal, {
      status: "rejected",
      errorCode: run.code,
    });
    const fails = checks.filter((item) => item.status === "fail");
    assert.equal(fails.length, 1, `${c.name} must have one fail`);
    assert.equal(fails[0]?.code, c.expected);

    const failIndex = checks.findIndex((item) => item.status === "fail");
    assert.ok(checks.slice(failIndex + 1).every((item) => item.status === "skip"));
  }
});

test("explain: accepted proposal is all pass and ends with atomic commit", () => {
  const state = fresh();
  const proposal = compileIntent(state, baseDialogue, ids);
  const run = runRaw(state, proposal);
  assert.equal(run.status, "accepted");

  const checks = explainTurn(state, proposal, { status: "accepted" });
  assert.ok(checks.every((item) => item.status === "pass"));
  assert.equal(checks.at(-1)?.code, "ATOMIC_COMMIT");
});
