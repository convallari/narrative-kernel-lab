import assert from "node:assert/strict";
import test from "node:test";
import { buildHearingDemo } from "../src/kernel/hearing-demo.ts";
import { defaultArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import { createWorldState } from "../src/core/state.ts";
import { buildWorldFromSpec } from "../src/core/scenario-spec.ts";
import { floatingLanternSpec as spec } from "../src/kernel/floating-lantern-spec.ts";
import { executeOpenTurnDraft } from "../src/kernel/open-runner.ts";
import { scanDialogue } from "../src/kernel/memory-check.ts";

test("同一条秘密的两种组装策略：私聊、同场、散会后", () => {
  const demo = buildHearingDemo();
  for (const [id,rows] of Object.entries(demo.cases)) {
    assert.equal(rows.length, 5);
    assert.ok(rows.every(r => r.shared?.playerInput === demo.input));
    assert.equal(rows.filter(r => r.filtered).length, id === "scene" ? 5 : 1);
    assert.ok(rows.every(r => r.allowed === !!r.filtered));
    assert.equal(rows.find(r => r.id === "ying")?.source,
      id === "private" ? "在场未听见" : id === "scene" ? "同场听见" : "当时不在场");
  }
});

test("本局检查从当时的在场名单推导权限，能区分遗忘、错误写入、字段缺失和误收", () => {
  const arch = defaultArchitectureBlueprint();
  let state = createWorldState(buildWorldFromSpec(spec));
  for (let i=0; i<8; i++) {
    const { turn } = executeOpenTurnDraft(state,arch,{
      primaryActor:"ming", kind:"dialogue", summary:"回复第"+i+"条", isPublic:true,
      audience:[], witnesses:[], effects:[],
    }, "actor_turn", {conversation:{ input:"玩家第"+i+"句", scope:"private" }});
    assert.equal(turn.status,"accepted");
    state = turn.state;
  }
  const query = "还记得吗";
  const original = structuredClone(state);
  const report = scanDialogue(state,spec,arch,query);
  assert.equal(report.checks.length,8);
  assert.deepEqual(report.checks[0]?.missed,["明婆婆"]);
  assert.deepEqual(report.checks.at(-1)?.included,["明婆婆"]);
  const broken = { ...state, actors:state.actors.map(a => a.actorId !== "ying" ? a :
    { ...a, memoryEventIds:[state.eventLog.at(-1)!.eventId] }) };
  const invalid = scanDialogue(broken,spec,arch,query).checks.at(-1)!;
  assert.deepEqual(invalid.leaks,["小萤"]);
  assert.deepEqual(invalid.writes,["小萤"]);
  assert.deepEqual(invalid.expected,["明婆婆"]);
  const disabled = { ...arch, memoryModules:arch.memoryModules.map(m=>({...m,enabled:false})) };
  assert.equal(scanDialogue(state,spec,disabled,query).checks[0]?.unknown.length,5);
  assert.deepEqual(state,original);
});
