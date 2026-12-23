import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { sceneActions, type LanternChoice } from "../apps/lab-web/lantern-actions.js";
import { buildWorldFromSpec } from "../src/core/scenario-spec.ts";
import { createWorldState } from "../src/core/state.ts";
import { defaultArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import { movePlayerToScene } from "../src/core/scene-transition.ts";
import { floatingLanternSpec as spec } from "../src/kernel/floating-lantern-spec.ts";
import { executeOpenTurnDraft, runStandaloneWorldPulse } from "../src/kernel/open-runner.ts";
import type { WorldState } from "../src/core/types.ts";

const arch = defaultArchitectureBlueprint();
const fresh = () => createWorldState(buildWorldFromSpec(spec));
function verifyEnding(state: WorldState) {
  assert.ok(state.attractors.every(a => a.status === "satisfied"));
  assert.equal(state.facts.truthRevealed, true);
  assert.equal(state.facts.silverAssayed, true);
  assert.equal(state.facts.silverRecovered, true);
  assert.equal(state.items.find(i => i.itemId === "real_silver")?.ownerId, "lantern_altar");
  for (const id of ["altar_key", "silver_fragment", "seal_fragment"]) {
    assert.equal(state.items.find(i => i.itemId === id)?.ownerKind, "player");
  }
  assert.equal(state.actors.find(a => a.actorId === "ming")?.commitments[0]?.status, "fulfilled");
  assert.ok(state.triggeredStorylets.includes("storylet.bell_confrontation"));
  assert.deepEqual(sceneActions(spec,state), []);
}

test("无密钥从真实 HTTP 接口一路选择首项，七个节点均成立，散会后能找人并鸣钟对质", async () => {
  const folder = await mkdtemp(join(tmpdir(),"lantern-actions-"));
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
    const request = async (route:string, body?:unknown) => {
      const response = await fetch(origin + "/api/" + route, {
        headers:{"x-lab-token":token,"content-type":"application/json"},
        ...(body === undefined ? {} : { method:"POST", body:JSON.stringify(body) }),
      });
      const result = await response.json();
      assert.equal(response.status,200,result.error);
      return result;
    };
    const game = await request("kernel/spec");
    let state: WorldState = await request("kernel/state");
    const stops = [];
    for (let step=0;step<24;step++) {
      const menu = sceneActions(game,state);
      assert.ok(menu.length<=3);
      const choice = menu[0];
      if (!choice) break;
      if ("draft" in choice) {
        const result = await request("arch/simulate-open",{draft:choice.draft,commit:true,expectedRevision:state.revision});
        assert.equal(result.status,"accepted",result.message);
        assert.deepEqual(result.warnings,[]);
      } else if ("sceneId" in choice) {
        stops.push(choice.sceneId);
        await request("kernel/move",{sceneId:choice.sceneId});
      } else {
        await request("world/pulse",{allowLlm:false});
      }
      const next: WorldState = await request("kernel/state");
      assert.ok(next.revision>state.revision || next.tick>state.tick);
      state=next;
    }
    assert.deepEqual(stops,["dock","lantern_shop","lantern_altar"]);
    assert.equal(state.facts.caseEvidence,"碎银");
    verifyEnding(state);
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(folder,{recursive:true,force:true});
  }
});

async function choose(state: WorldState, choice: LanternChoice) {
  if ("draft" in choice) {
    assert.ok(state.activeScene?.presentActorIds.includes(choice.draft.primaryActor));
    const { turn } = executeOpenTurnDraft(state,arch,choice.draft);
    assert.equal(turn.status,"accepted");
    assert.deepEqual(turn.warnings,[]);
    return turn.state;
  }
  const moved = "sceneId" in choice ? movePlayerToScene(state,choice.sceneId) : state;
  const pulse = await runStandaloneWorldPulse({apiKey:"",endpoint:"",model:""},moved,arch,{
    allowLlm:false, alreadyAdvancedTick:"sceneId" in choice, storylets:spec.storylets ?? [],
  });
  return pulse.state;
}

test("先立银契再主动散会，按实际位置找钥匙，先核物证后采证词，金万贯违约", async () => {
  let state = fresh();
  const copy = structuredClone(state);
  const menu = sceneActions(spec,state);
  assert.deepEqual(state,copy);
  assert.deepEqual(sceneActions({...spec,id:"other-game"},state),[]);
  state = await choose(state,menu.find(x=>x.label.includes("银契"))!);
  state = await choose(state,{pulse:true,label:"推进一刻"});
  state = await choose(state,{pulse:true,label:"推进一刻"});
  assert.ok(state.triggeredStorylets.includes("storylet.council_disperse"));
  const visits = [];
  for (let step=0;step<24;step++) {
    const choices = sceneActions(spec,state);
    const choice = choices.find(c => c.label==="让阿橹当面指认" || c.label==="去找小萤") ?? choices[0];
    if (!choice) break;
    if ("sceneId" in choice) visits.push(choice.sceneId);
    state=await choose(state,choice);
  }
  assert.ok(visits.includes("inn"));
  assert.ok(visits.indexOf("lantern_shop")<visits.indexOf("dock"));
  assert.equal(state.actors.find(a=>a.actorId==="jin")?.commitments[0]?.status,"broken");
  assert.equal(state.facts.caseEvidence,"目击证词");
  verifyEnding(state);
});
