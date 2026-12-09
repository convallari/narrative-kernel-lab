import { WorldEngineError } from "../core/errors.ts";
import { actorCanObserve } from "../core/projection.ts";
import type {
  ActorId,
  AllowedAction,
  WorldEffect,
  WorldProposal,
  WorldState,
} from "../core/types.ts";

export interface AdjudicationCheck {
  code: string;
  label: string;
  status: "pass" | "fail" | "skip";
  detail: string;
}

export interface TurnOutcome {
  status: "accepted" | "rejected";
  errorCode?: WorldEngineError["code"];
  message?: string;
}

export interface StateDiffEntry {
  readonly category:
    | "fact"
    | "knowledge"
    | "commitment"
    | "mind"
    | "item"
    | "attractor"
    | "actor_location"
    | "custom_state"
    | "world_tick"
    | "storylet";
  readonly summary: string;
  readonly actorId?: string | undefined;
  readonly before?: unknown;
  readonly after?: unknown;
}

/**
 * 对比两个世界状态（如提交前后 rN → rM），提取全部真实发生的记忆与状态变更，
 * 让每一次原子提交产生的结果 100% 摆在明面上。
 */
export function computeStateDiff(
  before: WorldState,
  after: WorldState,
): StateDiffEntry[] {
  const diffs: StateDiffEntry[] = [];

  // 0. World Tick & Storylets
  const prevTick = before.tick ?? 0;
  const nextTick = after.tick ?? 0;
  if (prevTick !== nextTick) {
    diffs.push({
      category: "world_tick",
      summary: `世界时钟推进：第 ${prevTick} 刻 → 第 ${nextTick} 刻`,
      before: prevTick,
      after: nextTick,
    });
  }

  const prevStorylets = new Set(before.triggeredStorylets ?? []);
  for (const sid of after.triggeredStorylets ?? []) {
    if (!prevStorylets.has(sid)) {
      diffs.push({
        category: "storylet",
        summary: `触发叙事节拍 Storylet：${sid}`,
        after: sid,
      });
    }
  }

  // 1. Facts
  const factKeys = new Set([
    ...Object.keys(before.facts),
    ...Object.keys(after.facts),
  ]);
  for (const key of factKeys) {
    const prev = before.facts[key];
    const next = after.facts[key];
    const prevVis = before.factVisibility[key] ?? "public";
    const nextVis = after.factVisibility[key] ?? "public";
    if (JSON.stringify(prev) !== JSON.stringify(next) || JSON.stringify(prevVis) !== JSON.stringify(nextVis)) {
      const scope = nextVis === "public" ? "公共" : `受限[${nextVis.join(",")}]`;
      diffs.push({
        category: "fact",
        summary: `事实 ${key}: ${prev === undefined ? "（未设）" : JSON.stringify(prev)} → ${JSON.stringify(next)}（${scope}）`,
        before: prev,
        after: next,
      });
    }
  }

  // 2. Actors (location, knowledge, commitments, mind)
  for (const nextActor of after.actors) {
    const prevActor = before.actors.find((a) => a.actorId === nextActor.actorId);
    if (!prevActor) continue;
    const aid = nextActor.actorId;

    if (prevActor.locationId !== nextActor.locationId) {
      diffs.push({
        category: "actor_location",
        actorId: aid,
        summary: `${aid} 移动：${prevActor.locationId} → ${nextActor.locationId}`,
        before: prevActor.locationId,
        after: nextActor.locationId,
      });
    }

    const prevKnIds = new Set(prevActor.knowledge.map((k) => k.knowledgeId));
    for (const kn of nextActor.knowledge) {
      if (!prevKnIds.has(kn.knowledgeId)) {
        diffs.push({
          category: "knowledge",
          actorId: aid,
          summary: `${aid} 新增知识：${kn.statement}（源自 ${kn.sourceEventId}）`,
          after: kn,
        });
      }
    }

    for (const cm of nextActor.commitments) {
      const prevCm = prevActor.commitments.find((c) => c.commitmentId === cm.commitmentId);
      if (!prevCm) {
        diffs.push({
          category: "commitment",
          actorId: aid,
          summary: `${aid} 向 ${cm.madeToActorId} 立下承诺 [${cm.status}]：${cm.summary}`,
          after: cm,
        });
      } else if (prevCm.status !== cm.status) {
        diffs.push({
          category: "commitment",
          actorId: aid,
          summary: `${aid} 的承诺「${cm.summary}」转态：${prevCm.status} → ${cm.status}`,
          before: prevCm.status,
          after: cm.status,
        });
      }
    }

    // Mind: goals, motivation, emotion, attitudes
    for (const g of nextActor.mind.goals) {
      const pg = prevActor.mind.goals.find((x) => x.goalId === g.goalId);
      if (!pg) {
        diffs.push({
          category: "mind",
          actorId: aid,
          summary: `${aid} 新增目标：${g.text}`,
          after: g,
        });
      } else if (pg.status !== g.status) {
        diffs.push({
          category: "mind",
          actorId: aid,
          summary: `${aid} 目标「${g.text}」状态：${pg.status} → ${g.status}`,
          before: pg.status,
          after: g.status,
        });
      }
    }
    if (prevActor.mind.motivation !== nextActor.mind.motivation) {
      diffs.push({
        category: "mind",
        actorId: aid,
        summary: `${aid} 动机变化：${prevActor.mind.motivation || "（空）"} → ${nextActor.mind.motivation}`,
        before: prevActor.mind.motivation,
        after: nextActor.mind.motivation,
      });
    }
    if (prevActor.mind.emotion !== nextActor.mind.emotion) {
      diffs.push({
        category: "mind",
        actorId: aid,
        summary: `${aid} 情绪变化：${prevActor.mind.emotion || "（空）"} → ${nextActor.mind.emotion}`,
        before: prevActor.mind.emotion,
        after: nextActor.mind.emotion,
      });
    }
    for (const att of nextActor.mind.attitudes) {
      const prevAtt = prevActor.mind.attitudes.find((x) => x.targetActorId === att.targetActorId);
      if (!prevAtt || prevAtt.label !== att.label) {
        diffs.push({
          category: "mind",
          actorId: aid,
          summary: `${aid} 对 ${att.targetActorId} 的态度：${prevAtt?.label ?? "（未设）"} → ${att.label}`,
          before: prevAtt?.label ?? null,
          after: att.label,
        });
      }
    }
  }

  // 3. Items
  const prevItemMap = new Map(before.items.map((it) => [it.itemId, it]));
  const nextItemMap = new Map(after.items.map((it) => [it.itemId, it]));
  for (const [id, nextIt] of nextItemMap) {
    const prevIt = prevItemMap.get(id);
    if (!prevIt) {
      diffs.push({
        category: "item",
        summary: `新增物品「${nextIt.name}」(${id}) → ${nextIt.ownerKind}:${nextIt.ownerId}`,
        after: nextIt,
      });
    } else if (prevIt.ownerKind !== nextIt.ownerKind || prevIt.ownerId !== nextIt.ownerId) {
      diffs.push({
        category: "item",
        summary: `物品「${nextIt.name}」转移：${prevIt.ownerKind}:${prevIt.ownerId} → ${nextIt.ownerKind}:${nextIt.ownerId}`,
        before: `${prevIt.ownerKind}:${prevIt.ownerId}`,
        after: `${nextIt.ownerKind}:${nextIt.ownerId}`,
      });
    }
  }
  for (const [id, prevIt] of prevItemMap) {
    if (!nextItemMap.has(id)) {
      diffs.push({
        category: "item",
        summary: `物品「${prevIt.name}」(${id}) 已消耗移除`,
        before: prevIt,
      });
    }
  }

  // 4. Attractors
  for (const att of after.attractors) {
    const prevAtt = before.attractors.find((a) => a.attractorId === att.attractorId);
    if (prevAtt && prevAtt.status !== att.status) {
      diffs.push({
        category: "attractor",
        summary: `因果节点 ${att.attractorId} (${att.strength})：${prevAtt.status} → ${att.status}`,
        before: prevAtt.status,
        after: att.status,
      });
    }
  }

  // 5. Custom State
  const domains = new Set([
    ...Object.keys(before.customState),
    ...Object.keys(after.customState),
  ]);
  for (const domain of domains) {
    const prevDom = before.customState[domain] ?? {};
    const nextDom = after.customState[domain] ?? {};
    const keys = new Set([...Object.keys(prevDom), ...Object.keys(nextDom)]);
    for (const k of keys) {
      if (JSON.stringify(prevDom[k]) !== JSON.stringify(nextDom[k])) {
        diffs.push({
          category: "custom_state",
          summary: `自定义状态 ${domain}.${k}: ${prevDom[k] === undefined ? "（未设）" : JSON.stringify(prevDom[k])} → ${nextDom[k] === undefined ? "（已删）" : JSON.stringify(nextDom[k])}`,
          before: prevDom[k],
          after: nextDom[k],
        });
      }
    }
  }

  return diffs;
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

/**
 * 依据真实世界状态与提案，按 engine.validateWorldProposal 的同一顺序
 * 生成可解释检查清单。rejected 时恰有一个 fail，其 code 等于真实错误码，
 * 之后的检查一律标记 skip（整笔回滚，未执行）；accepted 时全部 pass。
 */
export function explainTurn(
  state: WorldState,
  proposal: WorldProposal,
  outcome: TurnOutcome,
): AdjudicationCheck[] {
  const checks: AdjudicationCheck[] = [];
  let stopped = false;

  function push(
    code: string,
    label: string,
    ok: boolean,
    detail: string,
  ): void {
    if (stopped) {
      checks.push({ code, label, status: "skip", detail: "整笔已回滚，未执行" });
      return;
    }
    if (ok) {
      checks.push({ code, label, status: "pass", detail });
      return;
    }
    checks.push({ code, label, status: "fail", detail });
    stopped = true;
  }

  push(
    "STALE_REVISION",
    "修订号校验",
    proposal.basedOnRevision === state.revision,
    `基于 r${proposal.basedOnRevision}，当前 r${state.revision}`,
  );
  push(
    "INVALID_EVENT_REVISION",
    "事件修订号",
    proposal.event.revision === state.revision + 1,
    `事件目标 r${proposal.event.revision}`,
  );
  push(
    "DUPLICATE_EVENT_ID",
    "事件唯一性",
    !state.eventLog.some((event) => event.eventId === proposal.event.eventId),
    `事件 ${proposal.event.eventId}`,
  );

  const action: AllowedAction | undefined = state.activeScene?.allowedActions.find(
    (candidate) => candidate.actionId === proposal.actionId,
  );
  push(
    "UNKNOWN_ACTION",
    "动作合法性",
    action !== undefined,
    `动作 ${proposal.actionId}`,
  );
  push(
    "ACTION_ACTOR_MISMATCH",
    "执行者匹配",
    action?.actorId === proposal.event.primaryActorId,
    `执行者 ${proposal.event.primaryActorId}`,
  );
  push(
    "ACTOR_NOT_PRESENT",
    "在场校验",
    !!action &&
      (state.activeScene?.presentActorIds.includes(action.actorId) ?? false),
    `角色 ${action?.actorId ?? "?"} 需在现场`,
  );

  const audienceOk = [...proposal.event.audienceIds, ...proposal.event.witnessIds]
    .every((actorId) => actorId === "player" ||
      state.actors.some((actor) => actor.actorId === actorId));
  push("UNKNOWN_AUDIENCE", "受众合法性", audienceOk, "受众与见证者均存在");

  if (action) {
    for (const effect of proposal.effects) {
      const kindAllowed = action.allowedEffectKinds.includes(effect.kind);
      push(
        "EFFECT_NOT_ALLOWED",
        `效果权限 · ${effect.kind}`,
        kindAllowed,
        kindAllowed
          ? `${action.actionId} 允许 ${effect.kind}`
          : `${action.actionId} 不允许 ${effect.kind}`,
      );
      const target = effectActorId(effect);
      if (target !== null) {
        const targetOk = target === action.actorId ||
          action.allowedTargetActorIds.includes(target);
        push(
          "TARGET_NOT_ALLOWED",
          `目标权限 · ${target}`,
          targetOk,
          targetOk
            ? `可作用于 ${target}`
            : `${action.actionId} 不能作用于 ${target}`,
        );
      }
    }

    for (const effect of proposal.effects) {
      if (effect.kind === "add_knowledge") {
        const observed = actorCanObserve(proposal.event, effect.actorId);
        push(
          "KNOWLEDGE_WITHOUT_OBSERVATION",
          `知识观察 · ${effect.actorId}`,
          observed,
          observed ? "该角色观察到了来源事件" : "该角色未观察到来源事件",
        );
      }
      if (effect.kind === "set_fact" && effect.audienceIds) {
        const visible = effect.audienceIds.every((actorId) =>
          actorCanObserve(proposal.event, actorId),
        );
        push(
          "FACT_AUDIENCE_NOT_OBSERVING",
          `受限事实受众`,
          visible,
          visible ? "受众均能观察来源事件" : "存在未观察来源事件的受众",
        );
      }
      if (effect.kind === "satisfy_attractor") {
        const attractor = state.attractors.find(
          (item) => item.attractorId === effect.attractorId,
        );
        const allowed = action.allowedAttractorIds.includes(effect.attractorId);
        push(
          "ATTRACTOR_NOT_ALLOWED",
          `目标节点权限 · ${effect.attractorId}`,
          allowed,
          allowed ? "动作可推进该节点" : "动作不能推进该节点",
        );
        const missing = attractor?.prerequisiteIds.find(
          (pre) =>
            state.attractors.find((item) => item.attractorId === pre)?.status !==
              "satisfied",
        );
        push(
          "ATTRACTOR_PREREQUISITE_MISSING",
          `节点前置 · ${effect.attractorId}`,
          missing === undefined,
          missing === undefined
            ? "所有前置节点已满足"
            : `缺少前置 ${missing}`,
        );
      }
      if (effect.kind === "transition_commitment") {
        const commitment = state.actors
          .flatMap((actor) => actor.commitments)
          .find((item) => item.commitmentId === effect.commitmentId);
        push(
          "UNKNOWN_COMMITMENT",
          "承诺存在性",
          commitment !== undefined,
          `承诺 ${effect.commitmentId}`,
        );
        const owner = commitment?.issuerId === effect.actorId;
        push(
          "COMMITMENT_OWNERSHIP_MISMATCH",
          "承诺归属",
          owner,
          owner ? "转态者为承诺发起者" : "非发起者不能转态",
        );
        const active = commitment?.status === "active";
        push(
          "ILLEGAL_COMMITMENT_TRANSITION",
          "承诺状态机",
          active,
          active ? "承诺处于待履行，可转态" : "承诺已终态，不可再转",
        );
      }
      if (effect.kind === "create_item") {
        const dup = state.items.some((it) => it.itemId === effect.itemId);
        push(
          "DUPLICATE_ITEM_ID",
          "物品唯一性",
          !dup,
          dup ? `物品 ${effect.itemId} 已存在` : `物品 ${effect.itemId} 可创建`,
        );
        const ownerOk =
          (effect.ownerKind === "player" && effect.ownerId === "player") ||
          (effect.ownerKind === "location" &&
            state.locations.includes(effect.ownerId)) ||
          (effect.ownerKind === "actor" &&
            state.actors.some((a) => a.actorId === effect.ownerId) &&
            (state.activeScene?.presentActorIds.includes(effect.ownerId) ?? false));
        push(
          "ITEM_TARGET_INVALID",
          "物品初始归属",
          ownerOk,
          ownerOk ? "初始归属合法" : "初始归属无效或角色不在场",
        );
      }
      if (
        effect.kind === "show_item" ||
        effect.kind === "transfer_item" ||
        effect.kind === "consume_item"
      ) {
        const item = state.items.find((it) => it.itemId === effect.itemId);
        push(
          "UNKNOWN_ITEM",
          "物品存在性",
          item !== undefined,
          item ? `物品 ${effect.itemId}` : `未知物品 ${effect.itemId}`,
        );
        const held =
          item !== undefined &&
          item.ownerKind === effect.fromOwnerKind &&
          item.ownerId === effect.fromOwnerId;
        push(
          "ITEM_NOT_HELD",
          "持有校验",
          held,
          held ? "来源确实持有该物品" : "来源并不持有该物品",
        );
        if (effect.kind === "transfer_item") {
          const toOk =
            (effect.toOwnerKind === "player" &&
              effect.toOwnerId === "player") ||
            (effect.toOwnerKind === "location" &&
              state.locations.includes(effect.toOwnerId)) ||
            (effect.toOwnerKind === "actor" &&
              state.actors.some((a) => a.actorId === effect.toOwnerId) &&
              (state.activeScene?.presentActorIds.includes(effect.toOwnerId) ??
                false));
          push(
            "ITEM_TARGET_NOT_PRESENT",
            "转移目标",
            toOk,
            toOk ? "目标合法且在场" : "目标无效或不在场",
          );
        }
      }
    }
  }

  if (outcome.status === "accepted") {
    checks.push({
      code: "ATOMIC_COMMIT",
      label: "原子提交",
      status: "pass",
      detail: `全部通过，提交 r${state.revision + 1}`,
    });
  } else if (!stopped) {
    checks.push({
      code: outcome.errorCode ?? "REJECTED",
      label: "扩展/深层护栏拦截",
      status: "fail",
      detail: outcome.message ?? `被 ${outcome.errorCode ?? "内核规则"} 拦截并整笔回滚`,
    });
  }

  return checks;
}
