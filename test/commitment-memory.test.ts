import assert from "node:assert/strict";
import test from "node:test";

import {
  CommitmentMemoryError,
  applyCommitmentTransaction,
  createCommitmentMemoryState,
  type CommitmentMemoryState,
  type CommitmentTransaction,
} from "../src/memory/commitment-memory.ts";

function createTransaction(
  overrides: Partial<CommitmentTransaction> = {},
): CommitmentTransaction {
  return {
    transactionId: "tx.1",
    basedOnRevision: 0,
    event: {
      eventId: "event.1",
      revision: 1,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei"],
      audienceIds: ["player"],
      summary: "刘备向玩家作出护送约定",
    },
    effects: [
      {
        kind: "create_commitment",
        actorId: "liu-bei",
        commitmentId: "commitment.liu-bei.1",
        madeToActorId: "player",
        summary: "在天黑前安排护送",
      },
    ],
    ...overrides,
  };
}

function initialState(): CommitmentMemoryState {
  return createCommitmentMemoryState(["liu-bei", "xu-shu"]);
}

function expectCode(
  code: CommitmentMemoryError["code"],
  operation: () => unknown,
): void {
  assert.throws(operation, (error: unknown) => {
    assert.ok(error instanceof CommitmentMemoryError);
    assert.equal(error.code, code);
    return true;
  });
}

test("creates a commitment with event provenance", () => {
  const result = applyCommitmentTransaction(initialState(), createTransaction());

  assert.equal(result.committed, true);
  assert.equal(result.state.revision, 1);
  assert.equal(result.state.eventLog.length, 1);
  assert.deepEqual(result.state.actors[0]?.commitments, [
    {
      commitmentId: "commitment.liu-bei.1",
      issuerId: "liu-bei",
      madeToActorId: "player",
      summary: "在天黑前安排护送",
      status: "active",
      sourceEventId: "event.1",
      resolutionEventId: null,
    },
  ]);
});

test("requires the recipient to be addressed by the source event", () => {
  const transaction = createTransaction({
    event: {
      ...createTransaction().event,
      audienceIds: ["xu-shu"],
    },
  });

  expectCode("UNADDRESSED_RECIPIENT", () =>
    applyCommitmentTransaction(initialState(), transaction),
  );
});

test("rejects effects for an actor not authorized by the event", () => {
  const transaction = createTransaction({
    event: {
      ...createTransaction().event,
      effectActorIds: ["xu-shu"],
    },
  });

  expectCode("UNAUTHORIZED_ACTOR_EFFECT", () =>
    applyCommitmentTransaction(initialState(), transaction),
  );
});

test("transitions an active commitment and records the resolution event", () => {
  const created = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;
  const result = applyCommitmentTransaction(created, {
    transactionId: "tx.2",
    basedOnRevision: 1,
    event: {
      eventId: "event.2",
      revision: 2,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei"],
      audienceIds: ["player"],
      summary: "护送已经安排完成",
    },
    effects: [
      {
        kind: "transition_commitment",
        actorId: "liu-bei",
        targetCommitmentId: "commitment.liu-bei.1",
        status: "fulfilled",
      },
    ],
  });

  const commitment = result.state.actors[0]?.commitments[0];
  assert.equal(commitment?.status, "fulfilled");
  assert.equal(commitment?.resolutionEventId, "event.2");
});

test("terminal commitments cannot be reopened or resolved twice", () => {
  const created = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;
  const fulfilled = applyCommitmentTransaction(created, {
    transactionId: "tx.2",
    basedOnRevision: 1,
    event: {
      eventId: "event.2",
      revision: 2,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei"],
      audienceIds: ["player"],
      summary: "护送已经安排完成",
    },
    effects: [
      {
        kind: "transition_commitment",
        actorId: "liu-bei",
        targetCommitmentId: "commitment.liu-bei.1",
        status: "fulfilled",
      },
    ],
  }).state;

  expectCode("ILLEGAL_COMMITMENT_TRANSITION", () =>
    applyCommitmentTransaction(fulfilled, {
      transactionId: "tx.3",
      basedOnRevision: 2,
      event: {
        eventId: "event.3",
        revision: 3,
        primaryActorId: "liu-bei",
        effectActorIds: ["liu-bei"],
        audienceIds: ["player"],
        summary: "试图再次改变已经完成的承诺",
      },
      effects: [
        {
          kind: "transition_commitment",
          actorId: "liu-bei",
          targetCommitmentId: "commitment.liu-bei.1",
          status: "broken",
        },
      ],
    }),
  );
});

test("rejects a stale transaction", () => {
  const state = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;
  const stale = createTransaction({
    transactionId: "tx.stale",
    event: { ...createTransaction().event, eventId: "event.stale" },
  });

  expectCode("STALE_REVISION", () =>
    applyCommitmentTransaction(state, stale),
  );
});

test("replaying the same transaction is idempotent", () => {
  const transaction = createTransaction();
  const first = applyCommitmentTransaction(initialState(), transaction);
  const replay = applyCommitmentTransaction(first.state, transaction);

  assert.equal(replay.committed, false);
  assert.equal(replay.state, first.state);
});

test("reusing a transaction id with another payload is rejected", () => {
  const first = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;
  const collision = createTransaction({
    effects: [
      {
        kind: "create_commitment",
        actorId: "liu-bei",
        commitmentId: "commitment.liu-bei.changed",
        madeToActorId: "player",
        summary: "另一项承诺",
      },
    ],
  });

  expectCode("DUPLICATE_TRANSACTION_MISMATCH", () =>
    applyCommitmentTransaction(first, collision),
  );
});

test("a batch with one invalid effect commits nothing", () => {
  const state = initialState();
  const transaction = createTransaction({
    effects: [
      ...createTransaction().effects,
      {
        kind: "create_commitment",
        actorId: "xu-shu",
        commitmentId: "commitment.xu-shu.1",
        madeToActorId: "player",
        summary: "未经当前事件授权的承诺",
      },
    ],
  });

  expectCode("UNAUTHORIZED_ACTOR_EFFECT", () =>
    applyCommitmentTransaction(state, transaction),
  );
  assert.equal(state.revision, 0);
  assert.equal(state.eventLog.length, 0);
  assert.equal(state.actors[0]?.commitments.length, 0);
  assert.equal(state.actors[1]?.commitments.length, 0);
});

test("a transaction cannot create and resolve the same commitment", () => {
  const transaction = createTransaction({
    effects: [
      ...createTransaction().effects,
      {
        kind: "transition_commitment",
        actorId: "liu-bei",
        targetCommitmentId: "commitment.liu-bei.1",
        status: "fulfilled",
      },
    ],
  });

  expectCode("MULTIPLE_EFFECTS_ON_COMMITMENT", () =>
    applyCommitmentTransaction(initialState(), transaction),
  );
});

test("commits commitments from multiple authorized actors atomically", () => {
  const result = applyCommitmentTransaction(initialState(), {
    transactionId: "tx.multi",
    basedOnRevision: 0,
    event: {
      eventId: "event.multi",
      revision: 1,
      primaryActorId: "liu-bei",
      effectActorIds: ["liu-bei", "xu-shu"],
      audienceIds: ["player", "liu-bei", "xu-shu"],
      summary: "两名人物在同一场景中分别作出承诺",
    },
    effects: [
      {
        kind: "create_commitment",
        actorId: "liu-bei",
        commitmentId: "commitment.liu-bei.multi",
        madeToActorId: "player",
        summary: "为玩家安排护送",
      },
      {
        kind: "create_commitment",
        actorId: "xu-shu",
        commitmentId: "commitment.xu-shu.multi",
        madeToActorId: "liu-bei",
        summary: "向刘备提交查验结果",
      },
    ],
  });

  assert.equal(result.state.actors[0]?.commitments.length, 1);
  assert.equal(result.state.actors[1]?.commitments.length, 1);
  assert.equal(result.state.eventLog.length, 1);
  assert.equal(result.state.revision, 1);
});

test("rejects a commitment to an actor outside the memory state", () => {
  const transaction = createTransaction({
    event: {
      ...createTransaction().event,
      audienceIds: ["unknown-actor"],
    },
    effects: [
      {
        kind: "create_commitment",
        actorId: "liu-bei",
        commitmentId: "commitment.liu-bei.unknown",
        madeToActorId: "unknown-actor",
        summary: "向不存在的人物作出承诺",
      },
    ],
  });

  expectCode("UNKNOWN_RECIPIENT", () =>
    applyCommitmentTransaction(initialState(), transaction),
  );
});

test("only the issuer can resolve a commitment", () => {
  const created = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;

  expectCode("COMMITMENT_OWNERSHIP_MISMATCH", () =>
    applyCommitmentTransaction(created, {
      transactionId: "tx.wrong-owner",
      basedOnRevision: 1,
      event: {
        eventId: "event.wrong-owner",
        revision: 2,
        primaryActorId: "xu-shu",
        effectActorIds: ["xu-shu"],
        audienceIds: ["player"],
        summary: "另一人物试图代替承诺发出者解决承诺",
      },
      effects: [
        {
          kind: "transition_commitment",
          actorId: "xu-shu",
          targetCommitmentId: "commitment.liu-bei.1",
          status: "fulfilled",
        },
      ],
    }),
  );
});

test("rejects a new transaction that reuses an event id", () => {
  const created = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;

  expectCode("DUPLICATE_EVENT_ID", () =>
    applyCommitmentTransaction(created, {
      transactionId: "tx.new",
      basedOnRevision: 1,
      event: {
        eventId: "event.1",
        revision: 2,
        primaryActorId: "liu-bei",
        effectActorIds: ["liu-bei"],
        audienceIds: ["player"],
        summary: "不同事务试图重复使用规范事件",
      },
      effects: [],
    }),
  );
});

test("commitment identifiers are unique across actors", () => {
  const created = applyCommitmentTransaction(
    initialState(),
    createTransaction(),
  ).state;

  expectCode("DUPLICATE_COMMITMENT_ID", () =>
    applyCommitmentTransaction(created, {
      transactionId: "tx.duplicate-commitment",
      basedOnRevision: 1,
      event: {
        eventId: "event.duplicate-commitment",
        revision: 2,
        primaryActorId: "xu-shu",
        effectActorIds: ["xu-shu"],
        audienceIds: ["player"],
        summary: "另一人物试图复用已有承诺标识",
      },
      effects: [
        {
          kind: "create_commitment",
          actorId: "xu-shu",
          commitmentId: "commitment.liu-bei.1",
          madeToActorId: "player",
          summary: "复用已有标识的承诺",
        },
      ],
    }),
  );
});
