import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { buildWorldFromSpec, type ScenarioSpec } from "../src/core/scenario-spec.ts";
import { defaultArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import { createWorldState } from "../src/core/state.ts";
import { floatingLanternSpec as spec } from "../src/kernel/floating-lantern-spec.ts";
import { rehearse, rehearsalOptions } from "../src/lab/rehearsal.ts";

const arch = defaultArchitectureBlueprint();

test("同一存档下分别审查归属、整笔回滚、剧情前置及承诺，不写入原对局", () => {
  const state = createWorldState(buildWorldFromSpec(spec));
  const before = structuredClone(state);
  const { examples } = rehearsalOptions(state, spec, arch);
  assert.equal(examples.length, 4);
  const outcomes = examples.map(({ a, b }) => rehearse(state, spec, arch, a, b));
  for (const { a, b } of outcomes) {
    assert.equal(a.status, "accepted");
    assert.equal(a.revisionBefore, 0);
    assert.equal(a.revisionAfter, 1);
    assert.equal(b.status, "rejected");
    assert.equal(b.revisionBefore, 0);
    assert.equal(b.revisionAfter, 0);
    assert.deepEqual(b.diff, []);
    assert.ok(b.items.every(i => i.before === i.after));
    assert.ok(b.memories.every(m => m.before === m.after));
    assert.ok(b.checks.some(c => c.status === "fail" && c.code === b.errorCode));
  }
  assert.deepEqual(outcomes.map(o => o.b.errorCode), ["ITEM_NOT_HELD", "ITEM_NOT_HELD",
    "ATTRACTOR_PREREQUISITE_MISSING", "UNADDRESSED_COMMITMENT_RECIPIENT"]);
  assert.deepEqual(outcomes[0]!.a.items, [{id:"altar_key", name:"第二把钥匙", before:"沈砚", after:"玩家"}]);
  assert.deepEqual(outcomes[0]!.a.memories.filter(m => m.after > m.before), [{id:"shen", name:"沈砚", before:0, after:1}]);
  assert.deepEqual(outcomes[1]!.b.items.map(i => i.after), ["沈砚","金万贯"]);
  assert.match(outcomes[2]!.b.message, /当众对质/);
  const { a } = examples[0]!;
  const invalid = rehearse(state, spec, arch, { ...a, effects:[{}] }, a);
  assert.equal(invalid.a.status, "invalid");
  assert.equal(invalid.b.status, "accepted");
  const identical = rehearse(state, spec, arch, a, a);
  assert.equal(identical.a.status, "accepted");
  assert.equal(identical.b.status, "accepted");
  assert.deepEqual(identical.a.items, identical.b.items);
  assert.deepEqual(state, before);
});

test("从独立剧本的角色、场景和物品生成试演，空场景不编造角色", () => {
  const custom: ScenarioSpec = {
    schemaVersion:1, id:"train", meta:{title:"列车",subtitle:"验票"},
    actors:[{id:"conductor",name:"列车员",locationId:"car",portrait:"person.png"}],
    locations:[{id:"car",name:"车厢"}], start:{playerSceneId:"car"},
    scenes:[{id:"car",name:"车厢",background:"car.png",intro:"检票",presentActorIds:["conductor"],
      actions:[{actionId:"inspect",actorId:"conductor",allowedEffectKinds:["transfer_item"],allowedAttractorIds:[],allowedTargetActorIds:[]}]}],
    attractors:[], facts:{}, items:[{id:"ticket",itemType:"paper",name:"车票",ownerKind:"player",ownerId:"player"}],
  };
  const state = createWorldState(buildWorldFromSpec(custom));
  const { examples, scene } = rehearsalOptions(state, custom, arch);
  assert.equal(scene, "车厢");
  const example = examples[0]!;
  assert.match(example.title, /车票/);
  const { a, b } = rehearse(state, custom, arch, example.a, example.b);
  assert.equal(a.status, "accepted");
  assert.deepEqual(a.items,[{id:"ticket",name:"车票",before:"玩家",after:"列车员"}]);
  assert.equal(b.errorCode, "ITEM_NOT_HELD");
  const empty = { ...state, activeScene:{sceneId:"car",presentActorIds:[],allowedActions:[]} };
  assert.deepEqual(rehearsalOptions(empty, custom, arch).examples, []);
});

test("API 试演不写进度，明确提交只应用选中分支，旧存档和同号重开均被拦截", async () => {
  const folder = await mkdtemp(join(tmpdir(),"kernel-rehearsal-"));
  process.env.NARRATIVE_LAB_DATA = folder;
  delete process.env.NARRATIVE_MODEL_KEY;
  const { createLabServer } = await import("../src/lab/server.ts");
  const { server } = await createLabServer();
  try {
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const origin = "http://127.0.0.1:" + addr.port;
    const { token, settings } = await (await fetch(origin + "/api/bootstrap")).json();
    assert.equal(settings.hasKey, false);
    const api = async (path: string, input?: unknown, status = 200) => {
      const res = await fetch(origin + "/api/" + path, {
        headers:{"x-lab-token":token,"content-type":"application/json"},
        ...(input === undefined ? {} : { method:"POST",body:JSON.stringify(input) }),
      });
      const data = await res.json();
      assert.equal(res.status, status, data.error);
      return data;
    };
    const readState = () => api("kernel/state");
    const start = await readState();
    const history = await api("kernel/history");
    const { revision, specId, baseId, examples } = await api("kernel/rehearsal");
    const { a, b } = examples[0];
    const request = { revision,specId,baseId,a,b };
    const result = await api("kernel/rehearsal", { ...request, commit:true });
    assert.equal(result.a.status, "accepted");
    assert.equal(result.b.errorCode, "ITEM_NOT_HELD");
    assert.deepEqual(await readState(), start);
    assert.deepEqual(await api("kernel/history"), history);
    assert.deepEqual(await api("kernel/last-turn"), { lastTurn:null });
    const commit = { draft:a, commit:true, expectedRevision:revision, expectedSpecId:specId, expectedBaseId:baseId };
    const route = "arch/simulate-open";
    await api(route,{...commit,expectedSpecId:"other"},409);
    await api(route,{...commit,expectedRevision:1},409);
    await api(route,{...commit,expectedBaseId:"outdated"},409);
    await api("kernel/rehearsal", { ...request,baseId:"outdated" },409);
    await api("kernel/rehearsal", { a,b },400);
    assert.deepEqual(await readState(), start);
    assert.equal((await api(route,{...commit,draft:b})).status,"rejected");
    assert.deepEqual(await readState(), start);
    const applied = await api(route,commit);
    assert.equal(applied.status,"accepted");
    assert.deepEqual(applied.diff, result.a.diff);
    const changed = await readState();
    assert.equal(changed.revision,1);
    assert.equal(changed.eventLog.length,1);
    assert.equal((await api("kernel/rehearsal")).items.find((i:{id:string})=>i.id==="altar_key").owner,"玩家");
    await api(route,commit,409);
    await api("kernel/rehearsal",request,409);
    assert.deepEqual(await readState(),changed);
    const next = await api("kernel/rehearsal");
    await api("kernel/checkout",{revision:0});
    await api(route,{draft:examples[2].a,commit:true});
    assert.equal((await readState()).revision,next.revision);
    await api(route,{draft:next.examples[0].a,commit:true,expectedRevision:next.revision,expectedSpecId:specId,
      expectedBaseId:next.baseId},409);
    assert.equal((await readState()).revision,1);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(folder,{recursive:true,force:true});
  }
});
