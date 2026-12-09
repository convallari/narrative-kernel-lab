import type { ActorId, ItemOwnerKind, JsonValue } from "../core/types.ts";

export type IntentKind = "dialogue" | "action";

export interface IntentSetFact {
  type: "set_fact";
  key: string;
  value: JsonValue;
  audience?: ActorId[];
}

export interface IntentAddKnowledge {
  type: "add_knowledge";
  actor: ActorId;
  statement: string;
}

export interface IntentCreateCommitment {
  type: "create_commitment";
  issuer: ActorId;
  recipient: ActorId | "player";
  summary: string;
}

export interface IntentTransitionCommitment {
  type: "transition_commitment";
  actor: ActorId;
  commitment: string;
  status: "fulfilled" | "released" | "broken";
}

export interface IntentMoveActor {
  type: "move_actor";
  actor: ActorId;
  location: string;
}

export interface IntentSatisfyAttractor {
  type: "satisfy_attractor";
  attractor: string;
}

export interface IntentCreateItem {
  type: "create_item";
  item: string;
  itemType: string;
  name: string;
  ownerKind: ItemOwnerKind;
  ownerId: string;
}

export interface IntentTransferItem {
  type: "transfer_item";
  item: string;
  fromOwnerKind: ItemOwnerKind;
  fromOwnerId: string;
  toOwnerKind: ItemOwnerKind;
  toOwnerId: string;
}

export interface IntentShowItem {
  type: "show_item";
  item: string;
  fromOwnerKind: ItemOwnerKind;
  fromOwnerId: string;
}

export interface IntentConsumeItem {
  type: "consume_item";
  item: string;
  fromOwnerKind: ItemOwnerKind;
  fromOwnerId: string;
}

export interface IntentUpdateGoal {
  type: "update_goal";
  actor: ActorId;
  op: "add" | "achieve" | "abandon";
  goalId: string;
  text?: string | undefined;
  reason: string;
}

export interface IntentSetMotivation {
  type: "set_motivation";
  actor: ActorId;
  motivation: string;
  reason: string;
}

export interface IntentSetEmotion {
  type: "set_emotion";
  actor: ActorId;
  emotion: string;
  reason: string;
}

export interface IntentUpdateAttitude {
  type: "update_attitude";
  actor: ActorId;
  targetActor: ActorId;
  label: string;
  reason: string;
}

export interface IntentCustomState {
  type: "custom_state";
  actor: ActorId;
  domain: string;
  key: string;
  op: "set" | "merge" | "append" | "remove";
  value?: JsonValue | undefined;
  reason: string;
}

export type IntentEffect =
  | IntentSetFact
  | IntentAddKnowledge
  | IntentCreateCommitment
  | IntentTransitionCommitment
  | IntentMoveActor
  | IntentSatisfyAttractor
  | IntentCreateItem
  | IntentTransferItem
  | IntentShowItem
  | IntentConsumeItem
  | IntentUpdateGoal
  | IntentSetMotivation
  | IntentSetEmotion
  | IntentUpdateAttitude
  | IntentCustomState;

/** 模型侧产出的宽松意图草案，只描述「想让世界发生什么」。 */
export interface IntentDraft {
  primaryActor: ActorId;
  kind: IntentKind;
  summary: string;
  isPublic: boolean;
  audience: ActorId[];
  witnesses: ActorId[];
  effects: IntentEffect[];
}
