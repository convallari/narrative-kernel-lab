import { createHash } from "node:crypto";

export type ActorId = string;
export type EventId = string;
export type CommitmentStatus =
  | "active"
  | "fulfilled"
  | "released"
  | "broken";

export interface NarrativeEvent {
  readonly eventId: EventId;
  readonly revision: number;
  readonly primaryActorId: ActorId | "player" | "environment";
  /** Actors whose private memory may be changed by this accepted event. */
  readonly effectActorIds: readonly ActorId[];
  readonly audienceIds: readonly (ActorId | "player")[];
  readonly summary: string;
}

export interface CommitmentMemory {
  readonly commitmentId: string;
  readonly issuerId: ActorId;
  readonly madeToActorId: ActorId | "player";
  readonly summary: string;
  readonly status: CommitmentStatus;
  readonly sourceEventId: EventId;
  readonly resolutionEventId: EventId | null;
}

export interface ActorCommitmentMemory {
  readonly actorId: ActorId;
  readonly commitments: readonly CommitmentMemory[];
}

export interface ProcessedTransaction {
  readonly transactionId: string;
  readonly payloadHash: string;
  readonly committedRevision: number;
}

export interface CommitmentMemoryState {
  readonly revision: number;
  readonly actors: readonly ActorCommitmentMemory[];
  readonly eventLog: readonly NarrativeEvent[];
  readonly processedTransactions: readonly ProcessedTransaction[];
}

export interface CreateCommitmentEffect {
  readonly kind: "create_commitment";
  readonly actorId: ActorId;
  readonly commitmentId: string;
  readonly madeToActorId: ActorId | "player";
  readonly summary: string;
}

export interface TransitionCommitmentEffect {
  readonly kind: "transition_commitment";
  readonly actorId: ActorId;
  readonly targetCommitmentId: string;
  readonly status: Exclude<CommitmentStatus, "active">;
}

export type CommitmentEffect =
  | CreateCommitmentEffect
  | TransitionCommitmentEffect;

export interface CommitmentTransaction {
  readonly transactionId: string;
  readonly basedOnRevision: number;
  readonly event: NarrativeEvent;
  readonly effects: readonly CommitmentEffect[];
}

export type CommitmentMemoryErrorCode =
  | "DUPLICATE_TRANSACTION_MISMATCH"
  | "STALE_REVISION"
  | "INVALID_EVENT_REVISION"
  | "DUPLICATE_EVENT_ID"
  | "UNKNOWN_ACTOR"
  | "UNAUTHORIZED_ACTOR_EFFECT"
  | "UNKNOWN_RECIPIENT"
  | "UNADDRESSED_RECIPIENT"
  | "DUPLICATE_COMMITMENT_ID"
  | "UNKNOWN_COMMITMENT"
  | "COMMITMENT_OWNERSHIP_MISMATCH"
  | "ILLEGAL_COMMITMENT_TRANSITION"
  | "MULTIPLE_EFFECTS_ON_COMMITMENT"
  | "INVALID_TEXT";

export class CommitmentMemoryError extends Error {
  readonly code: CommitmentMemoryErrorCode;

  constructor(code: CommitmentMemoryErrorCode, message: string) {
    super(message);
    this.name = "CommitmentMemoryError";
    this.code = code;
  }
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  const object = value as Record<string, unknown>;
  return `{${Object.keys(object)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${stableJson(object[key])}`)
    .join(",")}}`;
}

function transactionHash(transaction: CommitmentTransaction): string {
  return createHash("sha256").update(stableJson(transaction)).digest("hex");
}

function requireText(value: string, label: string, maxLength: number): void {
  if (value.trim().length === 0 || value.length > maxLength) {
    throw new CommitmentMemoryError(
      "INVALID_TEXT",
      `${label} must contain 1 to ${maxLength} characters`,
    );
  }
}

function findActor(
  state: CommitmentMemoryState,
  actorId: ActorId,
): ActorCommitmentMemory | undefined {
  return state.actors.find((actor) => actor.actorId === actorId);
}

function findCommitment(
  state: CommitmentMemoryState,
  commitmentId: string,
): CommitmentMemory | undefined {
  return state.actors
    .flatMap((actor) => actor.commitments)
    .find((commitment) => commitment.commitmentId === commitmentId);
}

function validateTransaction(
  state: CommitmentMemoryState,
  transaction: CommitmentTransaction,
): void {
  requireText(transaction.transactionId, "transactionId", 160);
  requireText(transaction.event.eventId, "eventId", 160);
  requireText(transaction.event.summary, "event summary", 500);

  if (transaction.basedOnRevision !== state.revision) {
    throw new CommitmentMemoryError(
      "STALE_REVISION",
      `transaction is based on revision ${transaction.basedOnRevision}, expected ${state.revision}`,
    );
  }
  if (transaction.event.revision !== state.revision + 1) {
    throw new CommitmentMemoryError(
      "INVALID_EVENT_REVISION",
      `event revision must be ${state.revision + 1}`,
    );
  }
  if (
    state.eventLog.some(
      (event) => event.eventId === transaction.event.eventId,
    )
  ) {
    throw new CommitmentMemoryError(
      "DUPLICATE_EVENT_ID",
      `event ${transaction.event.eventId} already exists`,
    );
  }

  const touchedCommitmentIds = new Set<string>();
  const newCommitmentIds = new Set<string>();

  for (const effect of transaction.effects) {
    const actor = findActor(state, effect.actorId);
    if (actor === undefined) {
      throw new CommitmentMemoryError(
        "UNKNOWN_ACTOR",
        `actor ${effect.actorId} does not exist`,
      );
    }
    if (!transaction.event.effectActorIds.includes(effect.actorId)) {
      throw new CommitmentMemoryError(
        "UNAUTHORIZED_ACTOR_EFFECT",
        `event does not authorize memory effects for ${effect.actorId}`,
      );
    }

    const targetId =
      effect.kind === "create_commitment"
        ? effect.commitmentId
        : effect.targetCommitmentId;
    if (touchedCommitmentIds.has(targetId)) {
      throw new CommitmentMemoryError(
        "MULTIPLE_EFFECTS_ON_COMMITMENT",
        `transaction contains multiple effects on ${targetId}`,
      );
    }
    touchedCommitmentIds.add(targetId);

    if (effect.kind === "create_commitment") {
      requireText(effect.commitmentId, "commitmentId", 160);
      requireText(effect.summary, "commitment summary", 500);
      const recipientExists =
        effect.madeToActorId === "player" ||
        findActor(state, effect.madeToActorId) !== undefined;
      if (!recipientExists) {
        throw new CommitmentMemoryError(
          "UNKNOWN_RECIPIENT",
          `recipient ${effect.madeToActorId} does not exist`,
        );
      }
      if (!transaction.event.audienceIds.includes(effect.madeToActorId)) {
        throw new CommitmentMemoryError(
          "UNADDRESSED_RECIPIENT",
          `recipient ${effect.madeToActorId} was not addressed by the event`,
        );
      }
      if (
        findCommitment(state, effect.commitmentId) !== undefined ||
        newCommitmentIds.has(effect.commitmentId)
      ) {
        throw new CommitmentMemoryError(
          "DUPLICATE_COMMITMENT_ID",
          `commitment ${effect.commitmentId} already exists`,
        );
      }
      newCommitmentIds.add(effect.commitmentId);
      continue;
    }

    const commitment = findCommitment(state, effect.targetCommitmentId);
    if (commitment === undefined) {
      throw new CommitmentMemoryError(
        "UNKNOWN_COMMITMENT",
        `commitment ${effect.targetCommitmentId} does not exist`,
      );
    }
    if (commitment.issuerId !== effect.actorId) {
      throw new CommitmentMemoryError(
        "COMMITMENT_OWNERSHIP_MISMATCH",
        `actor ${effect.actorId} does not own ${effect.targetCommitmentId}`,
      );
    }
    if (commitment.status !== "active") {
      throw new CommitmentMemoryError(
        "ILLEGAL_COMMITMENT_TRANSITION",
        `terminal commitment ${effect.targetCommitmentId} cannot transition again`,
      );
    }
  }
}

function applyEffects(
  state: CommitmentMemoryState,
  transaction: CommitmentTransaction,
): readonly ActorCommitmentMemory[] {
  return state.actors.map((actor) => {
    const actorEffects = transaction.effects.filter(
      (effect) => effect.actorId === actor.actorId,
    );
    if (actorEffects.length === 0) return actor;

    let commitments = [...actor.commitments];
    for (const effect of actorEffects) {
      if (effect.kind === "create_commitment") {
        commitments.push({
          commitmentId: effect.commitmentId,
          issuerId: effect.actorId,
          madeToActorId: effect.madeToActorId,
          summary: effect.summary,
          status: "active",
          sourceEventId: transaction.event.eventId,
          resolutionEventId: null,
        });
        continue;
      }
      commitments = commitments.map((commitment) =>
        commitment.commitmentId === effect.targetCommitmentId
          ? {
              ...commitment,
              status: effect.status,
              resolutionEventId: transaction.event.eventId,
            }
          : commitment,
      );
    }
    return { ...actor, commitments };
  });
}

export function createCommitmentMemoryState(
  actorIds: readonly ActorId[],
): CommitmentMemoryState {
  if (new Set(actorIds).size !== actorIds.length) {
    throw new CommitmentMemoryError(
      "UNKNOWN_ACTOR",
      "actor identifiers must be unique",
    );
  }
  actorIds.forEach((actorId) => requireText(actorId, "actorId", 160));
  return {
    revision: 0,
    actors: actorIds.map((actorId) => ({ actorId, commitments: [] })),
    eventLog: [],
    processedTransactions: [],
  };
}

export interface ApplyCommitmentTransactionResult {
  readonly state: CommitmentMemoryState;
  readonly committed: boolean;
}

export function applyCommitmentTransaction(
  state: CommitmentMemoryState,
  transaction: CommitmentTransaction,
): ApplyCommitmentTransactionResult {
  const payloadHash = transactionHash(transaction);
  const processed = state.processedTransactions.find(
    (item) => item.transactionId === transaction.transactionId,
  );
  if (processed !== undefined) {
    if (processed.payloadHash !== payloadHash) {
      throw new CommitmentMemoryError(
        "DUPLICATE_TRANSACTION_MISMATCH",
        `transaction ${transaction.transactionId} was reused with a different payload`,
      );
    }
    return { state, committed: false };
  }

  validateTransaction(state, transaction);
  const nextState: CommitmentMemoryState = {
    revision: state.revision + 1,
    actors: applyEffects(state, transaction),
    eventLog: [...state.eventLog, transaction.event],
    processedTransactions: [
      ...state.processedTransactions,
      {
        transactionId: transaction.transactionId,
        payloadHash,
        committedRevision: state.revision + 1,
      },
    ],
  };
  return { state: nextState, committed: true };
}
