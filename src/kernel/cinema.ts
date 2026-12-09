import { createWorldState } from "../core/state.ts";
import { worldStateDigest } from "../core/replay.ts";
import { movePlayerToScene } from "../core/scene-transition.ts";
import { actorCanObserve } from "../core/projection.ts";
import type { NarrativeEvent, WorldEffect, WorldState } from "../core/types.ts";
import { runKernelTurn } from "./turn.ts";
import { kernelScenario } from "./scenario.ts";
import type { IntentDraft } from "./intent.ts";
import { runScriptedRejection } from "./scripted-turn.ts";
import { explainTurn, type AdjudicationCheck } from "./explain.ts";

export interface CinemaEventInfo {
  eventId: string;
  revision: number;
  summary: string;
  primaryActorId: string;
  public: boolean;
  audienceIds: string[];
}

export interface CinemaEffectInfo {
  kind: string;
  text: string;
}

export interface CinemaCommitmentInfo {
  commitmentId: string;
  status: string;
  issuerId: string;
  madeToActorId: string;
  summary: string;
  sourceEventId: string;
  resolutionEventId: string | null;
}

export interface CinemaAttractorInfo {
  attractorId: string;
  status: string;
  satisfiedByEventId: string | null;
}

export interface CinemaItemInfo {
  itemId: string;
  name: string;
  itemType: string;
  ownerKind: string;
  ownerId: string;
}

export interface CinemaShot {
  id: string;
  index: number;
  revision: number;
  /** 拍摄时玩家所在场景标识（来自 state.playerLocationId，真实数据）。 */
  sceneId: string;
  /** 该场景在场角色（来自 activeScene.presentActorIds，真实数据）。 */
  presentActorIds: string[];
  event: CinemaEventInfo | null;
  effects: CinemaEffectInfo[];
  facts: Record<string, unknown>;
  commitments: CinemaCommitmentInfo[];
  attractors: CinemaAttractorInfo[];
  items: CinemaItemInfo[];
  /** 事件级视角隔离：每个在场 actor 对本镜头事件是否可见（actorCanObserve 真实计算）。 */
  visibility: Record<string, boolean>;
}

export interface CinemaReject {
  revision: number;
  errorCode: string;
  intentSummary: string;
  checks: AdjudicationCheck[];
}

export interface CinemaReport {
  shots: CinemaShot[];
  reject: CinemaReject;
  finalDigest: string;
}

/** 真实提案效果的可读文本（数据来自编译后的 WorldEffect，非手工叙述）。 */
function describeEffect(effect: WorldEffect): CinemaEffectInfo {
  switch (effect.kind) {
    case "set_fact":
      return { kind: effect.kind, text: `${effect.key} = ${JSON.stringify(effect.value)}` };
    case "add_knowledge":
      return { kind: effect.kind, text: `${effect.actorId} 习得：${effect.statement}` };
    case "create_commitment":
      return { kind: effect.kind, text: `${effect.actorId} 承诺 → ${effect.madeToActorId}：${effect.summary}` };
    case "transition_commitment":
      return { kind: effect.kind, text: `承诺 ${effect.commitmentId} 转态 → ${effect.status}` };
    case "move_actor":
      return { kind: effect.kind, text: `${effect.actorId} 移动 → ${effect.locationId}` };
    case "satisfy_attractor":
      return { kind: effect.kind, text: `推进节点 ${effect.attractorId}` };
    case "create_item":
      return { kind: effect.kind, text: `创建物品 ${effect.name}（${effect.itemType}）→ ${effect.ownerKind}:${effect.ownerId}` };
    case "transfer_item":
      return { kind: effect.kind, text: `物品 ${effect.itemId} 转移 → ${effect.toOwnerKind}:${effect.toOwnerId}` };
    case "show_item":
      return { kind: effect.kind, text: `出示物品 ${effect.itemId}（来源 ${effect.fromOwnerKind}:${effect.fromOwnerId}）` };
    case "consume_item":
      return { kind: effect.kind, text: `消耗物品 ${effect.itemId}` };
    case "update_goal":
      return {
        kind: effect.kind,
        text: effect.op === "add"
          ? `${effect.actorId} 新增目标：${effect.text ?? ""}`
          : `${effect.actorId} 目标 ${effect.goalId} → ${effect.op === "achieve" ? "达成" : "放弃"}`,
      };
    case "set_motivation":
      return { kind: effect.kind, text: `${effect.actorId} 动机：${effect.motivation}` };
    case "set_emotion":
      return { kind: effect.kind, text: `${effect.actorId} 情绪：${effect.emotion}` };
    case "update_attitude":
      return { kind: effect.kind, text: `${effect.actorId} 对 ${effect.targetActorId} 态度：${effect.label}` };
    case "custom_state":
      return effect.op === "remove"
        ? { kind: effect.kind, text: `自定义状态 ${effect.domain}.${effect.key} 删除` }
        : { kind: effect.kind, text: `自定义状态 ${effect.domain}.${effect.key} ${effect.op} → ${JSON.stringify(effect.value)}` };
  }
}

function snapshot(
  id: string,
  index: number,
  state: WorldState,
  event: CinemaShot["event"],
  effects: CinemaEffectInfo[],
  visibility: Record<string, boolean>,
): CinemaShot {
  return {
    id,
    index,
    revision: state.revision,
    sceneId: state.playerLocationId,
    presentActorIds: state.activeScene
      ? [...state.activeScene.presentActorIds]
      : [],
    event,
    effects,
    facts: { ...state.facts },
    commitments: state.actors.flatMap((actor) =>
      actor.commitments.map((c) => ({
        commitmentId: c.commitmentId,
        status: c.status,
        issuerId: c.issuerId,
        madeToActorId: c.madeToActorId,
        summary: c.summary,
        sourceEventId: c.sourceEventId,
        resolutionEventId: c.resolutionEventId,
      }))
    ),
    attractors: state.attractors.map((a) => ({
      attractorId: a.attractorId,
      status: a.status,
      satisfiedByEventId: a.satisfiedByEventId ?? null,
    })),
    items: itemInfos(state),
    visibility,
  };
}

/** 计算在场每个 actor 对某事件的可见性；无事件（r0）时全部标记为可见。 */
function visibilityFor(
  state: WorldState,
  rawEvent: NarrativeEvent | null,
): Record<string, boolean> {
  const result: Record<string, boolean> = {};
  for (const actor of state.actors) {
    result[actor.actorId] = rawEvent ? actorCanObserve(rawEvent, actor.actorId) : true;
  }
  return result;
}

function itemInfos(state: WorldState): CinemaItemInfo[] {
  return state.items.map((item) => ({
    itemId: item.itemId,
    name: item.name,
    itemType: item.itemType,
    ownerKind: item.ownerKind,
    ownerId: item.ownerId,
  }));
}

function d(
  primaryActor: string,
  summary: string,
  effects: IntentDraft["effects"],
): IntentDraft {
  return {
    primaryActor,
    kind: "dialogue",
    summary,
    isPublic: false,
    audience: ["player"],
    witnesses: [],
    effects,
  };
}

type SequenceStep =
  | { type: "move"; scene: string }
  | {
      type: "turn";
      key: string;
      n: number;
      draft: IntentDraft;
    };

/**
 * 完整可复现序列：玩家移动（确定性）与 12 个真实内核回合交替。
 * 对质引用的金万贯承诺，在第 2 回合创建，id 为 cm.event.cinema.2.0。
 */
function sequence(): SequenceStep[] {
  return [
    { type: "turn", key: "t1_case", n: 1, draft: d("ming", "明婆婆立案，承诺为灯银托管公证。", [
      { type: "satisfy_attractor", attractor: "case_opened" },
      { type: "create_commitment", issuer: "ming", recipient: "player", summary: "公证灯银托管，只对事实作证。" },
    ]) },
    { type: "turn", key: "t2_pledge", n: 2, draft: d("jin", "金万贯立出资契，银两当众封入银匣。", [
      { type: "create_commitment", issuer: "jin", recipient: "player", summary: "出资修桥，银两封入银匣。" },
      { type: "transfer_item", item: "real_silver", fromOwnerKind: "actor", fromOwnerId: "jin", toOwnerKind: "location", toOwnerId: "lantern_altar" },
      { type: "transfer_item", item: "plated_silver", fromOwnerKind: "actor", fromOwnerId: "jin", toOwnerKind: "location", toOwnerId: "lantern_altar" },
    ]) },
    { type: "turn", key: "t3_custody", n: 3, draft: d("shen", "沈砚立保管契，承诺动工前分毫不动。", [
      { type: "create_commitment", issuer: "shen", recipient: "player", summary: "妥善保管灯银，动工前分毫不动。" },
    ]) },
    { type: "turn", key: "t4_crime", n: 4, draft: d("shen", "动工前夜银匣空了，封条却完好。", [
      { type: "transfer_item", item: "real_silver", fromOwnerKind: "location", fromOwnerId: "lantern_altar", toOwnerKind: "actor", toOwnerId: "shen" },
      { type: "transfer_item", item: "plated_silver", fromOwnerKind: "location", fromOwnerId: "lantern_altar", toOwnerKind: "actor", toOwnerId: "shen" },
      { type: "set_fact", key: "chestEmpty", value: true },
      { type: "satisfy_attractor", attractor: "chest_inspected" },
    ]) },

    { type: "move", scene: "inn" },
    { type: "turn", key: "t5_inn", n: 5, draft: d("shen", "沈砚私下说明苦衷，出示钥匙与借据。", [
      { type: "add_knowledge", actor: "shen", statement: "我发现假银，怕牵连修桥，先把银子收存想自己补齐。" },
      { type: "show_item", item: "altar_key", fromOwnerKind: "actor", fromOwnerId: "shen" },
      { type: "show_item", item: "iou", fromOwnerKind: "actor", fromOwnerId: "shen" },
    ]) },

    { type: "move", scene: "dock" },
    { type: "turn", key: "t6_dock", n: 6, draft: d("alu", "阿橹说出那夜撞见的事。", [
      { type: "add_knowledge", actor: "alu", statement: "那夜我去送祈福灯，撞见金家的人调换银锭，被威胁不许说。" },
      { type: "satisfy_attractor", attractor: "witness_alu" },
      { type: "show_item", item: "blessing_lantern", fromOwnerKind: "actor", fromOwnerId: "alu" },
    ]) },

    { type: "move", scene: "lantern_shop" },
    { type: "turn", key: "t7_shop", n: 7, draft: d("ying", "小萤交出捡到的碎片。", [
      { type: "add_knowledge", actor: "ying", statement: "这是我在灯台后捡到的，调换时落下的。" },
      { type: "show_item", item: "silver_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
      { type: "show_item", item: "seal_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
      { type: "satisfy_attractor", attractor: "evidence_fragment" },
    ]) },

    { type: "move", scene: "lantern_altar" },
    { type: "turn", key: "t8_altar", n: 8, draft: d("ming", "明婆婆点灯核对，验明银两成色。", [
      { type: "add_knowledge", actor: "ming", statement: "心灯只记承诺、不验成色；金万贯承诺显示已履行，银两却不足色。" },
      { type: "set_fact", key: "silverAssayed", value: true },
      { type: "satisfy_attractor", attractor: "silver_assayed" },
    ]) },

    { type: "move", scene: "council" },
    { type: "turn", key: "t9_silver", n: 9, draft: d("shen", "沈砚当众出示镀银假银。", [
      { type: "show_item", item: "plated_silver", fromOwnerKind: "actor", fromOwnerId: "shen" },
    ]) },
    { type: "turn", key: "t10_fragment", n: 10, draft: d("ying", "小萤出示封条残片。", [
      { type: "show_item", item: "seal_fragment", fromOwnerKind: "actor", fromOwnerId: "ying" },
    ]) },
    { type: "turn", key: "t11_confront", n: 11, draft: d("jin", "证据确凿，金万贯的出资承诺违约。", [
      { type: "transition_commitment", actor: "jin", commitment: "cm.event.cinema.2.0", status: "broken" },
      { type: "satisfy_attractor", attractor: "confrontation" },
    ]) },
    { type: "turn", key: "t12_resolve", n: 12, draft: d("ming", "明婆婆宣布结案，真相大白。", [
      { type: "set_fact", key: "truthRevealed", value: true },
      { type: "satisfy_attractor", attractor: "case_resolved" },
    ]) },
  ];
}

/**
 * 用真实内核构建电影化镜头数据：
 * 一个 r0 建立镜头 + 12 个真实合法回合（移动在回合间确定性执行），
 * 含事件、效果、承诺、节点、物品与视角隔离的历史快照；另在全新 r0 世界上跑一次
 * 确定性越权驳回（真实错误码 + 同一顺序的检查清单）。前端只渲染这些真实快照，
 * 不手工描述任何状态。
 */
export function buildCinema(): CinemaReport {
  let state = createWorldState(kernelScenario);
  const shots: CinemaShot[] = [
    snapshot("establish", 0, state, null, [], visibilityFor(state, null)),
  ];
  let index = 0;

  for (const step of sequence()) {
    if (step.type === "move") {
      state = movePlayerToScene(state, step.scene, {
        eventId: `event.cinema.move.${step.scene}`,
      });
      continue;
    }

    const result = runKernelTurn(state, step.draft, {
      proposalId: `proposal.cinema.${step.n}`,
      eventId: `event.cinema.${step.n}`,
    });
    if (result.status !== "accepted") {
      throw new Error(`cinema step ${step.key} unexpectedly rejected: ${result.errorCode}`);
    }
    state = result.state;
    index += 1;
    const raw = state.eventLog.find((e) => e.eventId === `event.cinema.${step.n}`) ?? null;
    const event = raw
      ? {
          eventId: raw.eventId,
          revision: raw.revision,
          summary: raw.summary,
          primaryActorId: raw.primaryActorId,
          public: raw.public,
          audienceIds: [...raw.audienceIds],
        }
      : null;
    shots.push(
      snapshot(
        step.key,
        index,
        state,
        event,
        result.proposal.effects.map(describeEffect),
        visibilityFor(state, raw),
      ),
    );
  }

  const fresh = createWorldState(kernelScenario);
  const rejected = runScriptedRejection(fresh);
  if (rejected.status !== "rejected") {
    throw new Error("cinema rejection unexpectedly accepted");
  }
  const checks = explainTurn(fresh, rejected.proposal, {
    status: "rejected",
    errorCode: rejected.errorCode,
  });

  return {
    shots,
    reject: {
      revision: rejected.revision,
      errorCode: rejected.errorCode,
      intentSummary: rejected.intent.summary,
      checks,
    },
    finalDigest: worldStateDigest(state),
  };
}
