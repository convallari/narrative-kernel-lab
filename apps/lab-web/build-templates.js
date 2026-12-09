/* Build 创作者语言的纯数据与纯逻辑（无 DOM 依赖），供 build.js 与单测共用。 */

/* 内核全部 effect 种类（15 类，含 4 类心理 effect 与 1 类自定义状态），值为 [kind, 创作者语言标签]。 */
export const EFFECT_KINDS = [
  ['set_fact', '改变公共事实'],
  ['add_knowledge', '记住新信息'],
  ['create_commitment', '许下承诺'],
  ['transition_commitment', '改变承诺状态'],
  ['move_actor', '移动到别处'],
  ['satisfy_attractor', '推进因果节点'],
  ['create_item', '创建物品'],
  ['transfer_item', '转交物品'],
  ['show_item', '出示物品'],
  ['consume_item', '消耗物品'],
  ['update_goal', '改变自己的目标'],
  ['set_motivation', '改变当下动机'],
  ['set_emotion', '改变情绪心境'],
  ['update_attitude', '改变关系态度'],
  ['custom_state', '写入自定义状态'],
];

export const ALL_KIND_IDS = EFFECT_KINDS.map(([k]) => k);

/* 心理 effect 分组：强 ownership，角色只能改自己的内心。 */
export const MIND_EFFECTS = EFFECT_KINDS.filter(([k]) =>
  ['update_goal', 'set_motivation', 'set_emotion', 'update_attitude'].includes(k));

export const MIND_KIND_SET = new Set(MIND_EFFECTS.map(([k]) => k));

/* 行为模板：用「这个角色能做什么」的创作者语言一键写入 effect 授权。
   effects 为 null 表示不改动、下钻自定义矩阵。 */
export const BEHAVIOR_TEMPLATES = [
  { id: 'talker', cn: '对话者', effects: [], note: '只说话，不产生任何世界变化。' },
  { id: 'witness', cn: '证人', effects: ['add_knowledge'], note: '可以把观察到的事记进自己的记忆。' },
  { id: 'promiser', cn: '承诺方', effects: ['create_commitment', 'transition_commitment'], note: '可以许下承诺，并履行或解除。' },
  { id: 'trader', cn: '交易 NPC', effects: ['create_item', 'transfer_item', 'show_item'], note: '可以创建、出示、转交物品。' },
  { id: 'mover', cn: '可移动角色', effects: ['move_actor'], note: '可以在场景间移动。' },
  { id: 'custom', cn: '自定义', effects: null, note: '下钻完整权限矩阵，自行勾选。' },
];

/* 当前外在（非心理）授权匹配哪个行为模板；无匹配返回 'custom'。 */
export function activeTemplateId(allowedEffectKinds) {
  const external = allowedEffectKinds.filter((k) => !MIND_KIND_SET.has(k));
  for (const t of BEHAVIOR_TEMPLATES) {
    if (t.effects === null) continue;
    if (t.effects.length === external.length && t.effects.every((k) => external.includes(k))) {
      return t.id;
    }
  }
  return 'custom';
}

/* 套用行为模板：保留已授权的心理 effect，替换外在 effect。 */
export function applyTemplateEffects(currentKinds, templateEffects) {
  const keptMind = currentKinds.filter((k) => MIND_KIND_SET.has(k));
  return [...new Set([...templateEffects, ...keptMind])];
}

/* 更新内心授权：保留外在 effect，仅替换心理 effect。 */
export function withMindEffects(currentKinds, mindPicked) {
  const external = currentKinds.filter((k) => !MIND_KIND_SET.has(k));
  return [...new Set([...external, ...mindPicked.filter((k) => MIND_KIND_SET.has(k))])];
}

/* 为某角色生成默认动作授权（全部 effect、其他角色、全部节点）。 */
export function defaultActionFor(actorId, actors, attractors) {
  return {
    actionId: `${actorId}_respond`,
    actorId,
    allowedEffectKinds: [...ALL_KIND_IDS],
    allowedTargetActorIds: actors.map((a) => a.id).filter((x) => x !== actorId),
    allowedAttractorIds: attractors.map((a) => a.id),
  };
}
