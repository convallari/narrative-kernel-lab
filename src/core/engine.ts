import { sha256 } from "./canonical-json.ts";
import { WorldEngineError } from "./errors.ts";
import { actorCanObserve } from "./projection.ts";
import { resolvePortableActorActions, syncScenesAfterActorMoves } from "./state.ts";
import type {
  ActorId,
  ActorState,
  AllowedAction,
  ApplyWorldProposalResult,
  AttractorState,
  CommitmentMemory,
  ItemOwnerKind,
  ItemState,
  JsonValue,
  KernelWarning,
  ScenePlan,
  WorldEffect,
  WorldProposal,
  WorldState,
} from "./types.ts";
import type { ValidateNodeConfig } from "./kernel-config.ts";

/** 诊断收集器：贯穿一次校验，收集非致命警告。 */
interface DiagnosticSink {
  warnings: KernelWarning[];
}

/** 全开规则：缺省行为与历史写死内核完全等价。 */
export const ALL_RULES: ValidateNodeConfig = {
  checkRevision: true,
  checkAction: true,
  checkEffectPermission: true,
  checkTargetPermission: true,
  checkObservation: true,
  checkAttractorPrerequisite: true,
  checkCommitmentLifecycle: true,
  checkItemOwnership: true,
};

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
    case "update_goal":
    case "set_motivation":
    case "set_emotion":
    case "update_attitude":
    case "custom_state":
      return effect.actorId;
    case "set_fact":
    case "satisfy_attractor":
    case "create_item":
    case "transfer_item":
    case "show_item":
    case "consume_item":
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

function validateEffectKind(action: AllowedAction, effect: WorldEffect): void {
  if (!action.allowedEffectKinds.includes(effect.kind)) {
    throw new WorldEngineError(
      "EFFECT_NOT_ALLOWED",
      `action ${action.actionId} does not allow ${effect.kind}`,
    );
  }
}

function validateEffectTarget(action: AllowedAction, effect: WorldEffect): void {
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
  rules: ValidateNodeConfig,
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
      if (
        rules.checkObservation &&
        !actorCanObserve(proposal.event, effect.actorId)
      ) {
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
      if (
        rules.checkCommitmentLifecycle &&
        commitment.status !== "active"
      ) {
        throw new WorldEngineError(
          "ILLEGAL_COMMITMENT_TRANSITION",
          `terminal commitment ${effect.commitmentId} cannot transition again`,
        );
      }
    }
  }
}

function validateFactEffects(
  state: WorldState,
  proposal: WorldProposal,
): void {
  for (const effect of proposal.effects) {
    if (effect.kind !== "set_fact") continue;
    const audienceIds = effect.audienceIds ?? [];
    if (audienceIds.length === 0) continue;
    const seen = new Set<ActorId>();
    for (const actorId of audienceIds) {
      if (seen.has(actorId)) continue;
      seen.add(actorId);
      if (findActor(state, actorId) === undefined) {
        throw new WorldEngineError("UNKNOWN_ACTOR", `unknown fact audience ${actorId}`);
      }
      if (!actorCanObserve(proposal.event, actorId)) {
        throw new WorldEngineError(
          "FACT_AUDIENCE_NOT_OBSERVING",
          `${actorId} cannot receive a restricted fact from an event they did not observe`,
        );
      }
    }
  }
}

function validateAttractorEffects(
  state: WorldState,
  proposal: WorldProposal,
  action: AllowedAction,
  rules: ValidateNodeConfig,
  sink: DiagnosticSink,
): void {
  for (const effect of proposal.effects) {
    if (effect.kind !== "satisfy_attractor") continue;
    if (
      rules.checkEffectPermission &&
      !action.allowedAttractorIds.includes(effect.attractorId)
    ) {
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
    // 全局前置检查关闭，或前置已全部满足：无需分档
    if (!rules.checkAttractorPrerequisite || missing === undefined) continue;
    // 全局前置检查开启且确有未满足前置：按节点自身严格度分档
    switch (attractor.strength) {
      case "hard":
        throw new WorldEngineError(
          "ATTRACTOR_PREREQUISITE_MISSING",
          `attractor ${effect.attractorId} requires ${missing}`,
        );
      case "elastic":
        sink.warnings.push({
          code: "ATTRACTOR_RELAXED",
          attractorId: attractor.attractorId,
          missingPrerequisiteId: missing,
          detail: `弹性节点 ${effect.attractorId} 在前置 ${missing} 未满足时放行`,
        });
        continue;
      case "free":
        // 自由节点不参与因果约束：放行且不记录警告
        continue;
    }
  }
}

function findItem(state: WorldState, itemId: string): ItemState | undefined {
  return state.items.find((item) => item.itemId === itemId);
}

function sameOwner(kind: ItemOwnerKind, id: string, item: ItemState): boolean {
  return item.ownerKind === kind && item.ownerId === id;
}

/** 校验物品目标归属合法；转给角色时该角色必须在场。 */
function validateItemTarget(
  state: WorldState,
  kind: ItemOwnerKind,
  id: string,
  itemId: string,
): void {
  if (kind === "player") {
    if (id !== "player") {
      throw new WorldEngineError(
        "ITEM_TARGET_INVALID",
        `item ${itemId} player target id must be "player"`,
      );
    }
    return;
  }
  if (kind === "location") {
    if (!state.locations.includes(id)) {
      throw new WorldEngineError(
        "ITEM_TARGET_INVALID",
        `item ${itemId} target unknown location ${id}`,
      );
    }
    return;
  }
  if (!state.actors.some((actor) => actor.actorId === id)) {
    throw new WorldEngineError(
      "ITEM_TARGET_INVALID",
      `item ${itemId} target unknown actor ${id}`,
    );
  }
  if (!(state.activeScene?.presentActorIds.includes(id) ?? false)) {
    throw new WorldEngineError(
      "ITEM_TARGET_NOT_PRESENT",
      `item ${itemId} target actor ${id} is not present`,
    );
  }
}

function validateItemEffects(
  state: WorldState,
  proposal: WorldProposal,
  rules: ValidateNodeConfig,
): void {
  if (!rules.checkItemOwnership) return;
  const createdIds = new Set<string>();
  for (const effect of proposal.effects) {
    if (effect.kind === "create_item") {
      requireText(effect.itemId, "itemId", 160);
      requireText(effect.itemType, "item type");
      requireText(effect.name, "item name");
      if (
        createdIds.has(effect.itemId) ||
        state.items.some((item) => item.itemId === effect.itemId)
      ) {
        throw new WorldEngineError(
          "DUPLICATE_ITEM_ID",
          `item ${effect.itemId} already exists`,
        );
      }
      createdIds.add(effect.itemId);
      validateItemTarget(state, effect.ownerKind, effect.ownerId, effect.itemId);
      continue;
    }

    if (
      effect.kind === "show_item" ||
      effect.kind === "transfer_item" ||
      effect.kind === "consume_item"
    ) {
      const item = findItem(state, effect.itemId);
      if (item === undefined) {
        throw new WorldEngineError("UNKNOWN_ITEM", `unknown item ${effect.itemId}`);
      }
      if (!sameOwner(effect.fromOwnerKind, effect.fromOwnerId, item)) {
        throw new WorldEngineError(
          "ITEM_NOT_HELD",
          `source ${effect.fromOwnerKind}:${effect.fromOwnerId} does not hold item ${effect.itemId}`,
        );
      }
      if (effect.kind === "transfer_item") {
        validateItemTarget(
          state,
          effect.toOwnerKind,
          effect.toOwnerId,
          effect.itemId,
        );
      }
    }
  }
}

/** 校验心理 effect：硬 ownership、reason 依据、目标生命周期、态度目标存在。 */
function validateMindEffects(
  state: WorldState,
  proposal: WorldProposal,
): void {
  const primaryActorId = proposal.event.primaryActorId;
  const actor = findActor(state, primaryActorId);
  if (actor === undefined) {
    throw new WorldEngineError(
      "UNKNOWN_ACTOR",
      `mind effect actor ${primaryActorId} not found`,
    );
  }
  const goalIds = new Set(actor.mind.goals.map((goal) => goal.goalId));
  const touchedGoals = new Set<string>();

  for (const effect of proposal.effects) {
    if (
      effect.kind !== "update_goal" &&
      effect.kind !== "set_motivation" &&
      effect.kind !== "set_emotion" &&
      effect.kind !== "update_attitude"
    ) {
      continue;
    }

    // 硬 ownership：只能改行动者本人的内心，不能改别人。
    if (effect.actorId !== primaryActorId) {
      throw new WorldEngineError(
        "MIND_OWNERSHIP_MISMATCH",
        `actor ${effect.actorId} cannot modify the mind of ${primaryActorId}`,
      );
    }
    requireText(effect.reason, "mind effect reason");

    if (effect.kind === "update_goal") {
      if (effect.op === "add") {
        requireText(effect.text ?? "", "goal text");
        if (touchedGoals.has(effect.goalId) || goalIds.has(effect.goalId)) {
          throw new WorldEngineError(
            "DUPLICATE_GOAL_ID",
            `goal ${effect.goalId} already exists`,
          );
        }
        touchedGoals.add(effect.goalId);
      } else {
        // achieve / abandon：必须引用已有且仍 active 的目标。
        if (!goalIds.has(effect.goalId)) {
          throw new WorldEngineError("UNKNOWN_GOAL", `unknown goal ${effect.goalId}`);
        }
        if (touchedGoals.has(effect.goalId)) {
          throw new WorldEngineError(
            "MULTIPLE_EFFECTS_ON_GOAL",
            `goal ${effect.goalId} touched more than once`,
          );
        }
        const existing = actor.mind.goals.find(
          (goal) => goal.goalId === effect.goalId,
        )!;
        if (existing.status !== "active") {
          throw new WorldEngineError(
            "ILLEGAL_GOAL_TRANSITION",
            `terminal goal ${effect.goalId} cannot transition again`,
          );
        }
        touchedGoals.add(effect.goalId);
      }
    }

    if (effect.kind === "set_motivation") {
      requireText(effect.motivation, "motivation");
    }
    if (effect.kind === "set_emotion") {
      requireText(effect.emotion, "emotion");
    }
    if (effect.kind === "update_attitude") {
      requireText(effect.label, "attitude label");
      if (findActor(state, effect.targetActorId) === undefined) {
        throw new WorldEngineError(
          "UNKNOWN_ACTOR",
          `attitude target unknown ${effect.targetActorId}`,
        );
      }
    }
  }
}

/** 普通 JSON 对象（非 null、非数组）。 */
function isPlainJsonObject(
  value: JsonValue,
): value is { readonly [key: string]: JsonValue } {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** 校验自定义状态 effect：硬 ownership、op/value 匹配、merge/append 类型一致。 */
function validateCustomStateEffects(
  state: WorldState,
  proposal: WorldProposal,
): void {
  const primaryActorId = proposal.event.primaryActorId;
  for (const effect of proposal.effects) {
    if (effect.kind !== "custom_state") continue;

    // 硬 ownership：谁行动，谁才能写自定义状态。
    if (effect.actorId !== primaryActorId) {
      throw new WorldEngineError(
        "CUSTOM_STATE_OWNERSHIP_MISMATCH",
        `actor ${effect.actorId} cannot write custom state for ${primaryActorId}`,
      );
    }
    requireText(effect.domain, "custom state domain", 120);
    requireText(effect.key, "custom state key", 120);
    requireText(effect.reason, "custom state reason");

    const hasValue = Object.prototype.hasOwnProperty.call(effect, "value");
    if (effect.op === "remove") {
      if (hasValue) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          "remove op must not carry a value",
        );
      }
      continue;
    }
    if (!hasValue) {
      throw new WorldEngineError(
        "INVALID_CUSTOM_STATE",
        `${effect.op} op requires a value`,
      );
    }
    const incoming = effect.value as JsonValue;

    const existing = state.customState[effect.domain]?.[effect.key];
    if (effect.op === "merge") {
      if (!isPlainJsonObject(incoming)) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          "merge value must be a JSON object",
        );
      }
      if (existing !== undefined && !isPlainJsonObject(existing)) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `cannot merge into non-object value at ${effect.domain}.${effect.key}`,
        );
      }
    } else if (effect.op === "append") {
      if (existing !== undefined && !Array.isArray(existing)) {
        throw new WorldEngineError(
          "INVALID_CUSTOM_STATE",
          `cannot append to non-array value at ${effect.domain}.${effect.key}`,
        );
      }
    }
  }
}

export function validateWorldProposal(
  state: WorldState,
  proposal: WorldProposal,
  rules: ValidateNodeConfig = ALL_RULES,
  sink?: DiagnosticSink,
): void {
  const diag: DiagnosticSink = sink ?? { warnings: [] };
  // 基础结构校验（固定底座，不开放关闭）
  requireText(proposal.proposalId, "proposalId", 160);
  requireText(proposal.actionId, "actionId", 160);
  requireText(proposal.event.eventId, "eventId", 160);
  requireText(proposal.event.summary, "event summary");

  // 修订防护：过期修订 / 事件修订号 / 事件重放
  if (rules.checkRevision) {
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
  }

  if (state.activeScene === null) {
    throw new WorldEngineError("NO_ACTIVE_SCENE", "world has no active scene");
  }
  const action = state.activeScene.allowedActions.find(
    (candidate) => candidate.actionId === proposal.actionId,
  );
  // 动作 / 执行者 / 在场校验
  if (rules.checkAction) {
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
  }

  validateAudience(state, proposal);
  for (const effect of proposal.effects) {
    if (action !== undefined) {
      if (rules.checkEffectPermission) validateEffectKind(action, effect);
      if (rules.checkTargetPermission) validateEffectTarget(action, effect);
    }
    if (effect.kind === "move_actor" && !state.locations.includes(effect.locationId)) {
      throw new WorldEngineError(
        "UNKNOWN_LOCATION",
        `unknown destination ${effect.locationId}`,
      );
    }
    if (effect.kind === "set_fact") requireText(effect.key, "fact key", 160);
  }
  validateMemoryEffects(state, proposal, rules);
  validateFactEffects(state, proposal);
  if (action !== undefined) {
    validateAttractorEffects(state, proposal, action, rules, diag);
  }
  validateItemEffects(state, proposal, rules);
  validateMindEffects(state, proposal);
  validateCustomStateEffects(state, proposal);
}

export function applyEffects(
  state: WorldState,
  proposal: WorldProposal,
): Pick<
  WorldState,
  "facts" | "factVisibility" | "actors" | "attractors" | "items" | "customState"
> {
  let facts = { ...state.facts };
  let factVisibility = { ...state.factVisibility };
  let actors = state.actors.map((actor) => ({
    ...actor,
    knowledge: [...actor.knowledge],
    commitments: [...actor.commitments],
    memoryEventIds: [...actor.memoryEventIds],
    mind: {
      goals: [...actor.mind.goals],
      motivation: actor.mind.motivation,
      emotion: actor.mind.emotion,
      attitudes: [...actor.mind.attitudes],
    },
  }));
  let attractors = state.attractors.map((attractor) => ({ ...attractor }));
  let items = state.items.map((item) => ({ ...item }));
  let customState: Record<string, Record<string, JsonValue>> = Object.fromEntries(
    Object.entries(state.customState).map(([domain, kv]) => [domain, { ...kv }]),
  );

  for (const effect of proposal.effects) {
    if (effect.kind === "set_fact") {
      facts = { ...facts, [effect.key]: effect.value };
      const audienceIds = effect.audienceIds ?? [];
      factVisibility = {
        ...factVisibility,
        [effect.key]: audienceIds.length === 0 ? "public" : [...audienceIds],
      };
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
    } else if (effect.kind === "satisfy_attractor") {
      attractors = attractors.map((attractor) =>
        attractor.attractorId === effect.attractorId
          ? {
              ...attractor,
              status: "satisfied",
              satisfiedByEventId: proposal.event.eventId,
            }
          : attractor,
      );
    } else if (effect.kind === "create_item") {
      items = [
        ...items,
        {
          itemId: effect.itemId,
          itemType: effect.itemType,
          name: effect.name,
          ownerKind: effect.ownerKind,
          ownerId: effect.ownerId,
        },
      ];
    } else if (effect.kind === "transfer_item") {
      items = items.map((item) =>
        item.itemId === effect.itemId
          ? {
              ...item,
              ownerKind: effect.toOwnerKind,
              ownerId: effect.toOwnerId,
            }
          : item,
      );
    } else if (effect.kind === "consume_item") {
      items = items.filter((item) => item.itemId !== effect.itemId);
    } else if (effect.kind === "update_goal") {
      actors = actors.map((actor) => {
        if (actor.actorId !== effect.actorId) return actor;
        if (effect.op === "add") {
          return {
            ...actor,
            mind: {
              ...actor.mind,
              goals: [
                ...actor.mind.goals,
                { goalId: effect.goalId, text: effect.text ?? "", status: "active" as const },
              ],
            },
          };
        }
        const nextStatus = effect.op === "achieve" ? "achieved" : "abandoned";
        return {
          ...actor,
          mind: {
            ...actor.mind,
            goals: actor.mind.goals.map((goal) =>
              goal.goalId === effect.goalId
                ? { ...goal, status: nextStatus as "achieved" | "abandoned" }
                : goal,
            ),
          },
        };
      });
    } else if (effect.kind === "set_motivation") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? { ...actor, mind: { ...actor.mind, motivation: effect.motivation } }
          : actor,
      );
    } else if (effect.kind === "set_emotion") {
      actors = actors.map((actor) =>
        actor.actorId === effect.actorId
          ? { ...actor, mind: { ...actor.mind, emotion: effect.emotion } }
          : actor,
      );
    } else if (effect.kind === "update_attitude") {
      actors = actors.map((actor) => {
        if (actor.actorId !== effect.actorId) return actor;
        // 同一目标的态度以最新为准：先移除旧的再追加。
        const others = actor.mind.attitudes.filter(
          (attitude) => attitude.targetActorId !== effect.targetActorId,
        );
        return {
          ...actor,
          mind: {
            ...actor.mind,
            attitudes: [
              ...others,
              { targetActorId: effect.targetActorId, label: effect.label },
            ],
          },
        };
      });
    }
    // show_item 不改变归属：物品仍在持有者手中，仅本事件让在场者观察到。
    if (effect.kind === "custom_state") {
      const domainMap: Record<string, JsonValue> = {
        ...(customState[effect.domain] ?? {}),
      };
      if (effect.op === "remove") {
        delete domainMap[effect.key];
      } else {
        const value = effect.value as JsonValue;
        if (effect.op === "set") {
          domainMap[effect.key] = value;
        } else if (effect.op === "merge") {
          const current = domainMap[effect.key];
          domainMap[effect.key] = {
            ...(current !== undefined && isPlainJsonObject(current) ? current : {}),
            ...(value as { readonly [key: string]: JsonValue }),
          };
        } else {
          // append：现有值须为数组（校验已保证），把 value 作为单个元素追加。
          const current = domainMap[effect.key];
          const arr = Array.isArray(current) ? [...current] : [];
          arr.push(value);
          domainMap[effect.key] = arr;
        }
      }
      customState = { ...customState, [effect.domain]: domainMap };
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

  return { facts, factVisibility, actors, attractors, items, customState };
}

/** 额外校验回调：固定内核校验通过后、apply 前调用；抛错即整笔回滚，用于挂载扩展校验。 */
export type ExtraValidate = (state: WorldState, proposal: WorldProposal) => void;

/** 额外应用回调：内置 applyEffects 之后、封装新修订之前调用，用于挂载确定性 apply 扩展。 */
export type ExtraApply = (
  state: WorldState,
  proposal: WorldProposal,
  applied: ReturnType<typeof applyEffects>,
) => ReturnType<typeof applyEffects>;

export function applyWorldProposal(
  state: WorldState,
  proposal: WorldProposal,
  rules: ValidateNodeConfig = ALL_RULES,
  extraValidate?: ExtraValidate,
  extraApply?: ExtraApply,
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
    return { state, committed: false, warnings: [] };
  }

  const sink: DiagnosticSink = { warnings: [] };
  validateWorldProposal(state, proposal, rules, sink);
  // 扩展校验：固定底座之外的附加规则，抛错则在 apply 前中断、整笔回滚
  extraValidate?.(state, proposal);
  const baseApplied = applyEffects(state, proposal);
  const applied = extraApply ? extraApply(state, proposal, baseApplied) : baseApplied;
  const syncedScenes = syncScenesAfterActorMoves(
    state.locations,
    state.actors,
    applied.actors,
    state.scenes,
    state.activeScene,
    applied.attractors,
  );
  return {
    committed: true,
    warnings: sink.warnings,
    state: {
      ...state,
      ...applied,
      scenes: syncedScenes.scenes,
      activeScene: syncedScenes.activeScene,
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

/**
 * 将世界状态临时聚焦到某个场外物理地点（不改变 playerLocationId），
 * 使场外 NPC 的自主行动提案也能100%复用同一套在场校验、实物移交校验与原子提交流水线。
 */
export function scopeStateToPhysicalLocation(
  state: WorldState,
  locationId: string,
): WorldState {
  const existing = state.scenes.find((s) => s.sceneId === locationId);
  const physicallyHere = state.actors
    .filter((a) => a.locationId === locationId)
    .map((a) => a.actorId);

  if (existing) {
    const hereSet = new Set(physicallyHere);
    const mergedPresent = [
      ...existing.presentActorIds.filter((id) => hereSet.has(id)),
      ...physicallyHere.filter((id) => !existing.presentActorIds.includes(id)),
    ];
    const actions: AllowedAction[] = [...existing.allowedActions.filter((a) => hereSet.has(a.actorId))];
    for (const aid of mergedPresent) {
      if (!actions.some((a) => a.actorId === aid)) {
        actions.push(
          ...resolvePortableActorActions(aid, state.scenes, state.activeScene, state.actors, state.attractors),
        );
      }
    }
    const scopedScene: ScenePlan = {
      ...existing,
      presentActorIds: mergedPresent,
      allowedActions: actions,
    };
    return {
      ...state,
      scenes: state.scenes.map((s) => (s.sceneId === locationId ? scopedScene : s)),
      activeScene: scopedScene,
    };
  }

  const synthActions = physicallyHere.flatMap((aid) =>
    resolvePortableActorActions(aid, state.scenes, state.activeScene, state.actors, state.attractors),
  );
  const synthScene: ScenePlan = {
    sceneId: locationId,
    presentActorIds: physicallyHere,
    allowedActions: synthActions,
  };
  return {
    ...state,
    activeScene: synthScene,
  };
}

/** 场外提案原子提交完毕后，把 activeScene 恢复回玩家当前所在地点对应的最新同步场景。 */
export function restorePlayerActiveScene(
  state: WorldState,
  fallbackActiveScene: ScenePlan | null,
): WorldState {
  const playerScene = state.scenes.find((s) => s.sceneId === state.playerLocationId);
  return {
    ...state,
    activeScene: playerScene ?? fallbackActiveScene,
  };
}
