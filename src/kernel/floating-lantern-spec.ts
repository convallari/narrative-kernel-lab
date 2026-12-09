import type {
  ActionSpec,
  ActorSpec,
  AttractorSpec,
  ItemSpec,
  SceneSpec,
  ScenarioSpec,
  StoryletSpec,
} from "../core/scenario-spec.ts";
import type { EffectKind } from "../core/types.ts";

/**
 * 预置场景规格：《浮灯驿 · 心灯契》。
 * 这是 ScenarioSpec 格式的第一个实例，与内核逻辑解耦——
 * 内核不认识这些角色，只通过通用结构校验与转换消费本数据。
 */

const ACTOR_IDS = ["ming", "shen", "alu", "jin", "ying"] as const;
const ATTRACTOR_IDS = [
  "case_opened",
  "chest_inspected",
  "witness_alu",
  "evidence_fragment",
  "silver_assayed",
  "confrontation",
  "case_resolved",
] as const;

/* 角色响应动作允许的效果：含四类心理 effect 与自主跨场景移动 move_actor。
   角色可根据自身动机、承诺或对话决定在物理地点之间真实移动。 */
const RESPOND_EFFECTS: EffectKind[] = [
  "set_fact",
  "add_knowledge",
  "create_commitment",
  "transition_commitment",
  "move_actor",
  "satisfy_attractor",
  "transfer_item",
  "show_item",
  "update_goal",
  "set_motivation",
  "set_emotion",
  "update_attitude",
  "custom_state",
];

const actors: readonly ActorSpec[] = [
  {
    id: "ming",
    name: "明婆婆",
    locationId: "lantern_altar",
    homeLocationId: "lantern_altar",
    portrait: "char-ming.png",
    identity: {
      role: "灯台守",
      background: "守护祈福灯台多年，主持心灯契，见证五人托管修桥灯银。",
      personality: "沉稳庄重，重承诺，对灯银之事护得极紧。",
      speechStyle: "语速缓慢，长者口吻，常以灯与水为喻。",
      customPrompt: "",
    },
    initialMind: {
      goals: [
        { goalId: "goal.ming.protect_silver", text: "守护修桥灯银不被动手脚" },
        { goalId: "goal.ming.repair_bridge", text: "确保汛期前修好安澜桥" },
      ],
      motivation: "守护灯台与众人托付的信任",
      emotion: "庄重中带着隐忧",
      attitudes: [{ targetActorId: "jin", label: "对金万贯心存警惕" }],
    },
  },
  {
    id: "shen",
    name: "沈砚",
    locationId: "lantern_altar",
    homeLocationId: "inn",
    portrait: "char-shen.png",
    identity: {
      role: "客栈掌柜",
      background: "沈记客栈主人，心灯契托管人之一，持有银匣第二把钥匙。",
      personality: "谨慎精明，重信义，账目上滴水不漏。",
      speechStyle: "客气周全，商贾措辞，不轻易把话说死。",
      customPrompt: "",
    },
    initialMind: {
      goals: [
        { goalId: "goal.shen.keep_key", text: "保管好银匣第二把钥匙" },
        { goalId: "goal.shen.find_truth", text: "查明灯银是否被掉包" },
      ],
      motivation: "维护自己在镇上的信誉",
      emotion: "表面从容，实则警觉",
      attitudes: [{ targetActorId: "ming", label: "敬重明婆婆" }],
    },
  },
  {
    id: "alu",
    name: "阿橹",
    locationId: "lantern_altar",
    homeLocationId: "dock",
    portrait: "char-alu.png",
    identity: {
      role: "码头少年",
      background: "水码头跑腿少年，灯市当夜在码头撞见一个可疑人影。",
      personality: "直率机警，有点怕事，但心里有正义感。",
      speechStyle: "句子短促，口语化，藏不住情绪的少年语气。",
      customPrompt: "",
    },
    initialMind: {
      goals: [
        { goalId: "goal.alu.tell_truth", text: "把当夜看到的人影说出来" },
        { goalId: "goal.alu.avoid_revenge", text: "不要因此被人报复" },
      ],
      motivation: "想让大人觉得自己可靠",
      emotion: "紧张又有点兴奋",
      attitudes: [{ targetActorId: "ying", label: "信任小萤" }],
    },
  },
  {
    id: "jin",
    name: "金万贯",
    locationId: "lantern_altar",
    homeLocationId: "merchant_house",
    portrait: "char-jin.png",
    identity: {
      role: "金家商号东家",
      background: "经营金家商号，心灯契出资人，暗中背着一笔还不上的债务。",
      personality: "圆滑贪婪，惯于伪装，遇事先打哈哈。",
      speechStyle: "豪爽客套，声量大，擅长用场面话搪塞。",
      customPrompt: "",
    },
    initialMind: {
      goals: [
        { goalId: "goal.jin.cover_up", text: "掩盖灯银被掉包的真相" },
        { goalId: "goal.jin.avoid_duty", text: "逃避修桥出资的责任" },
      ],
      motivation: "填上自己商号的银钱窟窿",
      emotion: "表面镇定，内心发虚",
      attitudes: [{ targetActorId: "ming", label: "对明婆婆虚与委蛇" }],
    },
  },
  {
    id: "ying",
    name: "小萤",
    locationId: "lantern_altar",
    homeLocationId: "lantern_shop",
    portrait: "char-ying.png",
    identity: {
      role: "灯铺学徒",
      background: "小萤灯铺的女孩，事发后在灯台边捡到碎银与封条残片。",
      personality: "细心胆小，却认死理，不愿冤枉好人。",
      speechStyle: "声音轻，时常犹豫，用词朴素。",
      customPrompt: "",
    },
    initialMind: {
      goals: [
        { goalId: "goal.ying.hand_evidence", text: "把捡到的物证交出来" },
        { goalId: "goal.ying.reveal_truth", text: "让灯银真相水落石出" },
      ],
      motivation: "不想让无辜的人背锅",
      emotion: "惴惴不安",
      attitudes: [{ targetActorId: "alu", label: "依赖阿橹" }],
    },
  },
];

const attractors: readonly AttractorSpec[] = [
  { id: "case_opened", name: "立案", strength: "hard", prerequisiteIds: [] },
  { id: "chest_inspected", name: "查验银匣", strength: "hard", prerequisiteIds: ["case_opened"] },
  { id: "witness_alu", name: "阿橹作证", strength: "elastic", prerequisiteIds: ["chest_inspected"] },
  { id: "evidence_fragment", name: "碎片物证", strength: "elastic", prerequisiteIds: ["chest_inspected"] },
  { id: "silver_assayed", name: "灯银验真", strength: "hard", prerequisiteIds: ["evidence_fragment"] },
  { id: "confrontation", name: "当众对质", strength: "hard", prerequisiteIds: ["witness_alu", "silver_assayed"] },
  { id: "case_resolved", name: "结案", strength: "hard", prerequisiteIds: ["confrontation"] },
];

const items: readonly ItemSpec[] = [
  { id: "silver_chest", name: "银匣", itemType: "container", ownerKind: "location", ownerId: "lantern_altar" },
  { id: "seal", name: "封条", itemType: "document", ownerKind: "location", ownerId: "lantern_altar" },
  { id: "altar_key", name: "第二把钥匙", itemType: "document", ownerKind: "actor", ownerId: "shen" },
  { id: "real_silver", name: "真灯银", itemType: "money", ownerKind: "actor", ownerId: "jin" },
  { id: "plated_silver", name: "镀银假银", itemType: "evidence", ownerKind: "actor", ownerId: "jin" },
  { id: "silver_fragment", name: "碎银", itemType: "evidence", ownerKind: "actor", ownerId: "ying" },
  { id: "seal_fragment", name: "封条残片", itemType: "evidence", ownerKind: "actor", ownerId: "ying" },
  { id: "iou", name: "私人借据", itemType: "document", ownerKind: "actor", ownerId: "shen" },
  { id: "blessing_lantern", name: "祈福灯", itemType: "quest", ownerKind: "actor", ownerId: "alu" },
];

function respondAction(actorId: string): ActionSpec {
  return {
    actionId: `${actorId}_respond`,
    actorId,
    allowedEffectKinds: RESPOND_EFFECTS,
    allowedTargetActorIds: ACTOR_IDS.filter((id) => id !== actorId),
    allowedAttractorIds: [...ATTRACTOR_IDS],
  };
}

function scene(
  id: string,
  name: string,
  background: string,
  presentActorIds: readonly string[],
  intro: string,
): SceneSpec {
  return {
    id,
    name,
    background,
    presentActorIds,
    intro,
    actions: presentActorIds.map(respondAction),
  };
}

const scenes: readonly SceneSpec[] = [
  scene("lantern_altar", "祈福灯台", "scene-lantern-altar.jpg", [...ACTOR_IDS],
    "祈福灯台，心灯与银匣在此。开场众人齐聚灯台立下心灯契；散会后唯有明婆婆常驻守台。"),
  scene("bridge", "安澜桥", "scene-bridge.jpg", [],
    "年久失修的安澜桥，河水渐涨，须在急汛到来前修固。"),
  scene("inn", "沈记客栈", "scene-inn.jpg", [],
    "沈记客栈，掌柜沈砚的常驻之地，保管账册与第二把钥匙。"),
  scene("merchant_house", "金家商号", "scene-merchant-house.jpg", [],
    "金家商号，东家金万贯的常驻之地，大门常掩，账目暗藏蹊跷。"),
  scene("lantern_shop", "小萤灯铺", "scene-lantern-shop.jpg", [],
    "小萤灯铺，学徒小萤的常驻之地，灯架下收着灯夜拾获的零碎物件。"),
  scene("dock", "水码头", "scene-dock.jpg", [],
    "水码头灯市，少年阿橹跑船当值的常驻之地。"),
];

const storylets: readonly StoryletSpec[] = [
  {
    id: "storylet.council_disperse",
    name: "心灯立契散会 · 各归常驻地",
    enabled: true,
    repeatable: false,
    when: {
      minTick: 1,
      conditionCode: `(ctx) => ctx.tick >= 2 || ctx.attractors.some((a) => a.attractorId === "case_opened" && a.status === "satisfied")`,
    },
    then: {
      summary:
        "灯台初议暂告段落，众人各自散去：沈砚回客栈看顾账柜，金万贯返商号料理银钱，小萤归灯铺守店，阿橹回水码头当值，唯明婆婆仍守祈福灯台。",
      visibilityLocationId: "public",
      relocateActors: [
        { actorId: "shen", toLocationId: "$home" },
        { actorId: "jin", toLocationId: "$home" },
        { actorId: "ying", toLocationId: "$home" },
        { actorId: "alu", toLocationId: "$home" },
      ],
    },
  },
  {
    id: "storylet.jin_coverup_urge",
    name: "银匣异动传开 · 金万贯急欲私下串供",
    enabled: true,
    repeatable: false,
    when: {
      conditionCode: `(ctx) => ctx.facts.chestEmpty === true || ctx.attractors.some((a) => (a.attractorId === "chest_inspected" || a.attractorId === "evidence_fragment") && a.status === "satisfied")`,
    },
    then: {
      summary: "银匣有异的风声在驿站暗暗传开，金家商号内灯影晃动，似有人坐立难安。",
      visibilityLocationId: "public",
      actorMindUpdates: [
        {
          actorId: "jin",
          addGoal: {
            goalId: "goal.jin.rush_inn_conspire",
            text: "趁公断人不在场，悄悄前往沈记客栈找沈砚探口风并施压稳住账目",
          },
          emotion: "焦躁心虚，急欲串供掩饰",
          motivation: "抢在验银铁证落定前堵住沈砚与阿橹的嘴",
        },
      ],
    },
  },
  {
    id: "storylet.flood_warning",
    name: "上游急汛逼近 · 安澜桥老桩崩裂",
    enabled: true,
    repeatable: false,
    when: {
      minTick: 4,
    },
    then: {
      summary:
        "上游突发急汛，浑浊河水猛拍安澜桥墩，一根老木桩轰然崩裂！距离断桥封渡已不足数刻，全镇气氛骤然紧绷。",
      visibilityLocationId: "public",
      setFacts: { floodUrgency: "critical" },
      actorMindUpdates: [
        {
          actorId: "ming",
          emotion: "焦急凝重",
          motivation: "必须在断桥前追回修桥真银并查明责任",
        },
        {
          actorId: "alu",
          emotion: "惊慌急切，不忍断桥伤人",
        },
      ],
    },
  },
  {
    id: "storylet.bell_confrontation",
    name: "铁证齐备 · 灯台鸣钟召集全员对质",
    enabled: true,
    repeatable: false,
    when: {
      requiredAttractors: ["witness_alu", "silver_assayed"],
    },
    then: {
      summary:
        "祈福灯台铜钟连鸣三响！人证与验银铁证皆已齐备，明婆婆敲钟召齐沈砚、金万贯、小萤与阿橹齐聚祈福灯台，开启最终当众对质！",
      visibilityLocationId: "public",
      setFacts: { councilSummoned: true },
      relocateActors: [
        { actorId: "ming", toLocationId: "lantern_altar" },
        { actorId: "shen", toLocationId: "lantern_altar" },
        { actorId: "jin", toLocationId: "lantern_altar" },
        { actorId: "ying", toLocationId: "lantern_altar" },
        { actorId: "alu", toLocationId: "lantern_altar" },
      ],
      actorMindUpdates: [
        {
          actorId: "jin",
          emotion: "慌乱强撑，退无可退",
        },
      ],
    },
  },
];

export const floatingLanternSpec: ScenarioSpec = {
  schemaVersion: 1,
  id: "floating-lantern",
  meta: {
    title: "浮灯驿 · 心灯契",
    subtitle: "有状态世界运行时",
  },
  labels: {
    commitment: "心灯",
    inventory: "我的物品",
  },
  locations: [
    { id: "lantern_altar", name: "祈福灯台" },
    { id: "bridge", name: "安澜桥" },
    { id: "inn", name: "沈记客栈" },
    { id: "merchant_house", name: "金家商号" },
    { id: "lantern_shop", name: "小萤灯铺" },
    { id: "dock", name: "水码头" },
  ],
  actors,
  attractors,
  items,
  scenes,
  storylets,
  facts: {
    floodImminent: true,
    chestSealed: true,
    chestEmpty: false,
    silverAssayed: false,
    truthRevealed: false,
  },
  start: { playerSceneId: "lantern_altar" },
};
