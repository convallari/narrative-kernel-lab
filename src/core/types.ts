export type ActorId = string;
export type EventId = string;
export type ProposalId = string;

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

export type CommitmentStatus =
  | "active"
  | "fulfilled"
  | "released"
  | "broken";

export interface KnowledgeMemory {
  readonly knowledgeId: string;
  readonly statement: string;
  readonly sourceEventId: EventId;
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

export interface ActorState {
  readonly actorId: ActorId;
  readonly locationId: string;
  readonly knowledge: readonly KnowledgeMemory[];
  readonly commitments: readonly CommitmentMemory[];
  readonly memoryEventIds: readonly EventId[];
}

export interface NarrativeEvent {
  readonly eventId: EventId;
  readonly revision: number;
  readonly kind: "dialogue" | "action" | "environment" | "player_input";
  readonly primaryActorId: ActorId | "player" | "environment";
  readonly audienceIds: readonly (ActorId | "player")[];
  readonly witnessIds: readonly ActorId[];
  readonly public: boolean;
  readonly summary: string;
}

export interface AttractorState {
  readonly attractorId: string;
  readonly strength: "hard" | "elastic" | "free";
  readonly prerequisiteIds: readonly string[];
  readonly status: "pending" | "satisfied";
  readonly satisfiedByEventId: EventId | null;
}

export type EffectKind =
  | "set_fact"
  | "add_knowledge"
  | "create_commitment"
  | "transition_commitment"
  | "move_actor"
  | "satisfy_attractor";

export interface AllowedAction {
  readonly actionId: string;
  readonly actorId: ActorId;
  readonly allowedEffectKinds: readonly EffectKind[];
  readonly allowedTargetActorIds: readonly ActorId[];
  readonly allowedAttractorIds: readonly string[];
}

export interface ScenePlan {
  readonly sceneId: string;
  readonly presentActorIds: readonly ActorId[];
  readonly allowedActions: readonly AllowedAction[];
}

export interface SetFactEffect {
  readonly kind: "set_fact";
  readonly key: string;
  readonly value: JsonValue;
}

export interface AddKnowledgeEffect {
  readonly kind: "add_knowledge";
  readonly actorId: ActorId;
  readonly knowledgeId: string;
  readonly statement: string;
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
  readonly commitmentId: string;
  readonly status: Exclude<CommitmentStatus, "active">;
}

export interface MoveActorEffect {
  readonly kind: "move_actor";
  readonly actorId: ActorId;
  readonly locationId: string;
}

export interface SatisfyAttractorEffect {
  readonly kind: "satisfy_attractor";
  readonly attractorId: string;
}

export type WorldEffect =
  | SetFactEffect
  | AddKnowledgeEffect
  | CreateCommitmentEffect
  | TransitionCommitmentEffect
  | MoveActorEffect
  | SatisfyAttractorEffect;

export interface WorldProposal {
  readonly proposalId: ProposalId;
  readonly basedOnRevision: number;
  readonly actionId: string;
  readonly event: NarrativeEvent;
  readonly effects: readonly WorldEffect[];
}

export interface ProcessedProposal {
  readonly proposalId: ProposalId;
  readonly payloadHash: string;
  readonly committedRevision: number;
}

export interface WorldState {
  readonly schemaVersion: 1;
  readonly revision: number;
  readonly locations: readonly string[];
  readonly facts: Readonly<Record<string, JsonValue>>;
  readonly actors: readonly ActorState[];
  readonly attractors: readonly AttractorState[];
  readonly eventLog: readonly NarrativeEvent[];
  readonly activeScene: ScenePlan | null;
  readonly processedProposals: readonly ProcessedProposal[];
}

export interface ActorContext {
  readonly revision: number;
  readonly actor: ActorState;
  readonly visibleEvents: readonly NarrativeEvent[];
  readonly publicFacts: Readonly<Record<string, JsonValue>>;
  readonly presentActorIds: readonly ActorId[];
  readonly allowedActions: readonly AllowedAction[];
}

export interface ApplyWorldProposalResult {
  readonly state: WorldState;
  readonly committed: boolean;
}
