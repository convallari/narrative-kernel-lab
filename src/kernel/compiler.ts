import type { IntentDraft, IntentEffect } from "./intent.ts";
import type { NarrativeEvent, NarrativeEventOrigin, WorldEffect, WorldProposal, WorldState } from "../core/types.ts";

export interface CompileIds {
  proposalId: string;
  eventId: string;
}

export interface CompileEventMeta {
  readonly conversation?: Pick<NonNullable<NarrativeEvent["conversation"]>, "input" | "scope">;
  readonly origin?: NarrativeEventOrigin | undefined;
  readonly locationId?: string | undefined;
}

function mapEffect(eventId: string, index: number, effect: IntentEffect): WorldEffect {
  switch (effect.type) {
    case "set_fact":
      return effect.audience
        ? {
            kind: "set_fact",
            key: effect.key,
            value: effect.value,
            audienceIds: effect.audience,
          }
        : { kind: "set_fact", key: effect.key, value: effect.value };
    case "add_knowledge":
      return {
        kind: "add_knowledge",
        actorId: effect.actor,
        knowledgeId: `kn.${eventId}.${index}`,
        statement: effect.statement,
      };
    case "create_commitment":
      return {
        kind: "create_commitment",
        actorId: effect.issuer,
        commitmentId: `cm.${eventId}.${index}`,
        madeToActorId: effect.recipient,
        summary: effect.summary,
      };
    case "transition_commitment":
      return {
        kind: "transition_commitment",
        actorId: effect.actor,
        commitmentId: effect.commitment,
        status: effect.status,
      };
    case "move_actor":
      return {
        kind: "move_actor",
        actorId: effect.actor,
        locationId: effect.location,
      };
    case "satisfy_attractor":
      return { kind: "satisfy_attractor", attractorId: effect.attractor };
    case "create_item":
      return {
        kind: "create_item",
        itemId: effect.item,
        itemType: effect.itemType,
        name: effect.name,
        ownerKind: effect.ownerKind,
        ownerId: effect.ownerId,
      };
    case "transfer_item":
      return {
        kind: "transfer_item",
        itemId: effect.item,
        fromOwnerKind: effect.fromOwnerKind,
        fromOwnerId: effect.fromOwnerId,
        toOwnerKind: effect.toOwnerKind,
        toOwnerId: effect.toOwnerId,
      };
    case "show_item":
      return {
        kind: "show_item",
        itemId: effect.item,
        fromOwnerKind: effect.fromOwnerKind,
        fromOwnerId: effect.fromOwnerId,
      };
    case "consume_item":
      return {
        kind: "consume_item",
        itemId: effect.item,
        fromOwnerKind: effect.fromOwnerKind,
        fromOwnerId: effect.fromOwnerId,
      };
    case "update_goal":
      return {
        kind: "update_goal",
        actorId: effect.actor,
        op: effect.op,
        // add 时由编译器生成确定性 id；achieve/abandon 引用模型给的已有 id。
        goalId: effect.op === "add"
          ? `goal.${eventId}.${index}`
          : effect.goalId,
        text: effect.text,
        reason: effect.reason,
      };
    case "set_motivation":
      return {
        kind: "set_motivation",
        actorId: effect.actor,
        motivation: effect.motivation,
        reason: effect.reason,
      };
    case "set_emotion":
      return {
        kind: "set_emotion",
        actorId: effect.actor,
        emotion: effect.emotion,
        reason: effect.reason,
      };
    case "update_attitude":
      return {
        kind: "update_attitude",
        actorId: effect.actor,
        targetActorId: effect.targetActor,
        label: effect.label,
        reason: effect.reason,
      };
    case "custom_state":
      return effect.op === "remove"
        ? {
            kind: "custom_state",
            actorId: effect.actor,
            domain: effect.domain,
            key: effect.key,
            op: effect.op,
            reason: effect.reason,
          }
        : {
            kind: "custom_state",
            actorId: effect.actor,
            domain: effect.domain,
            key: effect.key,
            op: effect.op,
            value: effect.value,
            reason: effect.reason,
          };
  }
}

/**
 * 确定性编译：只负责填入修订号、合法 actionId 与结构 id，
 * 不做语义裁决；提案是否成立由 validateWorldProposal 决定。
 */
export function compileIntent(
  state: WorldState,
  draft: IntentDraft,
  ids: CompileIds,
  eventMeta?: CompileEventMeta,
): WorldProposal {
  const action = state.activeScene?.allowedActions.find(
    (candidate) => candidate.actorId === draft.primaryActor,
  );
  if (action === undefined) {
    throw new Error(
      `primary actor ${draft.primaryActor} has no action in the active scene`,
    );
  }
  return {
    proposalId: ids.proposalId,
    basedOnRevision: state.revision,
    actionId: action.actionId,
    event: {
      eventId: ids.eventId,
      revision: state.revision + 1,
      kind: draft.kind,
      primaryActorId: draft.primaryActor,
      audienceIds: draft.audience,
      witnessIds: draft.witnesses,
      public: draft.isPublic,
      summary: draft.summary,
      ...(eventMeta?.conversation ? { conversation: {
        ...eventMeta.conversation, presentActorIds: [...(state.activeScene?.presentActorIds ?? [])],
      } } : {}),
      ...(eventMeta?.locationId ? { locationId: eventMeta.locationId } : {}),
      ...(eventMeta?.origin ? { origin: eventMeta.origin } : {}),
    },
    effects: draft.effects.map((effect, index) =>
      mapEffect(ids.eventId, index, effect),
    ),
  };
}
