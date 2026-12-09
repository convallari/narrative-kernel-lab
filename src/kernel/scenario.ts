import type {
  ActorId,
  EffectKind,
  ItemOwnerKind,
  ScenePlan,
} from "../core/types.ts";
import type { CreateWorldStateOptions } from "../core/state.ts";

/**
 * 标杆场景：《浮灯驿 · 心灯契》。
 * 玩家是特殊 id "player"，可作为事件受众与承诺对象，但不作为主 actor；
 * 世界变更由在场 NPC 作为 primary actor 提交，再由确定性内核裁决。
 *
 * 六个地点各对应一个同名场景；玩家在场景间移动，物品 / 承诺 / 知识为
 * WorldState 全局状态，跨场景携带。角色初始分散各处，玩家需私下走访。
 */

export const LOCATIONS = [
  "lantern_altar", // 灯台
  "bridge", // 安澜桥（断桥）
  "inn", // 沈记客栈
  "merchant_house", // 金家商号
  "lantern_shop", // 小萤灯铺
  "dock", // 水码头
] as const;

export const ACTORS = [
  { actorId: "ming", locationId: "lantern_altar" }, // 掌灯人 明婆婆
  { actorId: "shen", locationId: "inn" }, // 托管掌柜 沈砚
  { actorId: "alu", locationId: "dock" }, // 学徒 阿橹
  { actorId: "jin", locationId: "merchant_house" }, // 乡绅 金万贯
  { actorId: "ying", locationId: "lantern_shop" }, // 卖灯少女 小萤
] as const;

const ACTOR_IDS: ActorId[] = ACTORS.map((actor) => actor.actorId);

/** 调查推进节点：前置依赖构成证据链，缺环则无法直接跳到结案。 */
const ATTRACTORS = [
  { attractorId: "case_opened", strength: "hard", prerequisiteIds: [] },
  {
    attractorId: "chest_inspected",
    strength: "hard",
    prerequisiteIds: ["case_opened"],
  },
  {
    attractorId: "witness_alu",
    strength: "elastic",
    prerequisiteIds: ["chest_inspected"],
  },
  {
    attractorId: "evidence_fragment",
    strength: "elastic",
    prerequisiteIds: ["chest_inspected"],
  },
  {
    attractorId: "silver_assayed",
    strength: "hard",
    prerequisiteIds: ["evidence_fragment"],
  },
  {
    attractorId: "confrontation",
    strength: "hard",
    prerequisiteIds: ["witness_alu", "silver_assayed"],
  },
  {
    attractorId: "case_resolved",
    strength: "hard",
    prerequisiteIds: ["confrontation"],
  },
] as const;

const ATTRACTOR_IDS = ATTRACTORS.map((attractor) => attractor.attractorId);

/** 角色响应动作允许的效果：演示流程使用的七类；
 *  create_item / move_actor / consume_item 不开放，越权使用会被内核 EFFECT_NOT_ALLOWED 驳回。 */
const RESPOND_EFFECT_KINDS: EffectKind[] = [
  "set_fact",
  "add_knowledge",
  "create_commitment",
  "transition_commitment",
  "satisfy_attractor",
  "transfer_item",
  "show_item",
];

function item(
  itemId: string,
  itemType: string,
  name: string,
  ownerKind: ItemOwnerKind,
  ownerId: string,
) {
  return { itemId, itemType, name, ownerKind, ownerId };
}

/** 初始物品及归属（真相见 docs/GAME_FLOATING_LANTERN.md）。
 *  真银与假银初始在出资人 jin 手中，立契时封入灯台，案发后被 shen 转移保管。 */
const ITEMS = [
  item("silver_chest", "container", "银匣", "location", "lantern_altar"),
  item("seal", "document", "封条", "location", "lantern_altar"),
  item("altar_key", "document", "第二把钥匙", "actor", "shen"),
  item("real_silver", "money", "真灯银", "actor", "jin"),
  item("plated_silver", "evidence", "镀银假银", "actor", "jin"),
  item("silver_fragment", "evidence", "碎银", "actor", "ying"),
  item("seal_fragment", "evidence", "封条残片", "actor", "ying"),
  item("iou", "document", "私人借据", "actor", "shen"),
  item("blessing_lantern", "quest", "祈福灯", "actor", "alu"),
] as const;

function respondAction(actorId: ActorId) {
  return {
    actionId: `${actorId}_respond`,
    actorId,
    allowedEffectKinds: RESPOND_EFFECT_KINDS,
    allowedTargetActorIds: ACTOR_IDS.filter((id) => id !== actorId),
    allowedAttractorIds: ATTRACTOR_IDS,
  };
}

const ALL_PRESENT: ActorId[] = ["ming", "shen", "alu", "jin", "ying"];

/** 场景：六个地点（单人私语 / 空断桥）+ 一个多人对质场景 council（灯台集合）。 */
function buildScenes(): ScenePlan[] {
  const single: Array<[string, ActorId[]]> = [
    ["lantern_altar", ["ming"]],
    ["inn", ["shen"]],
    ["dock", ["alu"]],
    ["merchant_house", ["jin"]],
    ["lantern_shop", ["ying"]],
    ["bridge", []],
  ];
  const sceneFrom = (sceneId: string, present: ActorId[]): ScenePlan => ({
    sceneId,
    presentActorIds: present,
    allowedActions: present.map(respondAction),
  });
  return [
    ...single.map(([sceneId, present]) => sceneFrom(sceneId, present)),
    sceneFrom("council", ALL_PRESENT),
  ];
}

const scenes = buildScenes();

export const kernelScenario: CreateWorldStateOptions = {
  locations: [...LOCATIONS],
  actors: ACTORS.map(({ actorId, locationId }) => ({ actorId, locationId })),
  facts: {
    floodImminent: true,
    chestSealed: true,
    chestEmpty: false,
    silverAssayed: false,
    truthRevealed: false,
  },
  attractors: ATTRACTORS.map(({ attractorId, strength, prerequisiteIds }) => ({
    attractorId,
    strength,
    prerequisiteIds: [...prerequisiteIds],
  })),
  items: ITEMS.map(({ itemId, itemType, name, ownerKind, ownerId }) => ({
    itemId,
    itemType,
    name,
    ownerKind,
    ownerId,
  })),
  scenes,
  playerLocationId: "council",
  activeScene: scenes.find((scene) => scene.sceneId === "council")!,
};

/** 每个 primary actor 对应的合法 actionId。 */
export const actionForActor: Readonly<Record<string, string>> =
  Object.fromEntries(ACTOR_IDS.map((actorId) => [actorId, `${actorId}_respond`]));
