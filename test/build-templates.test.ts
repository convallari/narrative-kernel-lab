import assert from "node:assert/strict";
import test from "node:test";

import {
  ALL_KIND_IDS,
  BEHAVIOR_TEMPLATES,
  EFFECT_KINDS,
  MIND_EFFECTS,
  activeTemplateId,
  applyTemplateEffects,
  defaultActionFor,
  withMindEffects,
} from "../apps/lab-web/build-templates.js";

test("常量：15 类 effect 与 4 类心理 effect 分组完整", () => {
  assert.equal(EFFECT_KINDS.length, 15);
  assert.equal(ALL_KIND_IDS.length, 15);
  assert.deepEqual(ALL_KIND_IDS, EFFECT_KINDS.map(([k]) => k));
  assert.ok(EFFECT_KINDS.every(([k, cn]) => typeof k === "string" && typeof cn === "string"));

  assert.equal(MIND_EFFECTS.length, 4);
  assert.deepEqual(MIND_EFFECTS.map(([k]) => k),
    ["update_goal", "set_motivation", "set_emotion", "update_attitude"]);
});

test("常量：6 个行为模板结构正确，custom 不下写", () => {
  assert.equal(BEHAVIOR_TEMPLATES.length, 6);
  for (const t of BEHAVIOR_TEMPLATES) {
    assert.ok(typeof t.id === "string" && typeof t.cn === "string" && typeof t.note === "string");
    if (t.id === "custom") assert.equal(t.effects, null);
    else assert.ok(Array.isArray(t.effects));
  }
});

test("activeTemplateId：识别外在行为，心理 effect 不影响判定", () => {
  assert.equal(activeTemplateId([]), "talker");
  assert.equal(activeTemplateId(["add_knowledge"]), "witness");
  assert.equal(activeTemplateId(["create_commitment", "transition_commitment"]), "promiser");
  assert.equal(activeTemplateId(["create_item", "transfer_item", "show_item"]), "trader");
  assert.equal(activeTemplateId(["move_actor"]), "mover");
  // 带心理 effect 时仍按外在行为归类
  assert.equal(activeTemplateId(["add_knowledge", "set_emotion"]), "witness");
  // 非预设组合归为自定义
  assert.equal(activeTemplateId(["set_fact"]), "custom");
});

test("applyTemplateEffects：替换外在行为并保留已授权心理", () => {
  const r1 = applyTemplateEffects(["set_emotion"], ["add_knowledge"]);
  assert.deepEqual(r1.sort(), ["add_knowledge", "set_emotion"]);

  // 切到对话者：外在清空，心理保留
  const r2 = applyTemplateEffects(["add_knowledge", "set_emotion"], []);
  assert.deepEqual(r2, ["set_emotion"]);

  // 去重
  const r3 = applyTemplateEffects(["add_knowledge"], ["add_knowledge"]);
  assert.deepEqual(r3, ["add_knowledge"]);
});

test("withMindEffects：保留外在行为，仅替换心理且过滤非心理项", () => {
  const r1 = withMindEffects(["add_knowledge"], ["set_emotion"]);
  assert.deepEqual(r1.sort(), ["add_knowledge", "set_emotion"]);

  // 混入的外在 kind 被过滤，不会写入
  const r2 = withMindEffects(["add_knowledge"], ["set_fact", "set_motivation"]);
  assert.deepEqual(r2.sort(), ["add_knowledge", "set_motivation"]);

  // 清空心理
  const r3 = withMindEffects(["add_knowledge", "set_emotion"], []);
  assert.deepEqual(r3, ["add_knowledge"]);
});

test("defaultActionFor：全 effect、排除自身的目标角色、全部节点", () => {
  const actors = [{ id: "a" }, { id: "b" }, { id: "c" }];
  const attractors = [{ id: "n1" }, { id: "n2" }];
  const action = defaultActionFor("a", actors, attractors);
  assert.equal(action.actionId, "a_respond");
  assert.equal(action.actorId, "a");
  assert.equal(action.allowedEffectKinds.length, 15);
  assert.deepEqual(action.allowedTargetActorIds, ["b", "c"]);
  assert.deepEqual(action.allowedAttractorIds, ["n1", "n2"]);
});
