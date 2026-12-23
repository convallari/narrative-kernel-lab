import assert from "node:assert/strict";
import test from "node:test";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { builtinCases } from "../src/experiments/dialogue-suite.ts";
import { evaluateCase, preset, strategies, runSuite } from "../src/experiments/dialogue-regression.ts";
import { defaultArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";

const cases=builtinCases();
test("16 cases cover both casts and distinguish repairs from new failures",()=>{
  assert.equal(cases.length,16);
  assert.equal(new Set(cases.map(c=>c.id)).size,16);
  assert.equal(cases.filter(c=>c.spec.id==="curtain-call").length,4);
  const crowd=(id:string)=>{
    const c=cases.find(c=>c.id===id)!;
    return [c.before,c.state].map(s=>s?.activeScene?.presentActorIds.length);
  };
  assert.deepEqual(crowd("alone"),[1,1]);
  assert.deepEqual(crowd("arrive"),[4,5]);
  assert.deepEqual(crowd("depart"),[5,4]);
  assert.deepEqual(crowd("late"),[2,3]);
  const original=JSON.stringify(cases);
  const plans=strategies.map(s=>({...s,arch:preset(s.id)}));
  const report=runSuite(cases,plans);
  const outcomes=report.cases.map(c=>c.results.map(r=>r.status).join("/"));
  assert.equal(outcomes.filter(s=>s==="pass/fail/pass").length,6);
  assert.equal(outcomes.filter(s=>s==="fail/pass/pass").length,6);
  assert.equal(outcomes.filter(s=>s==="fail/fail/pass").length,3);
  assert.equal(outcomes.filter(s=>s==="pass/pass/pass").length,1);
  assert.equal(report.cases[1]!.results[1]!.rows.find(r=>r.id==="ying")?.issues[0],"漏发");
  assert.equal(report.cases[0]!.results[0]!.rows.find(r=>r.id==="ying")?.issues[0],"误收");
  assert.equal(JSON.stringify(cases),original);
});

test("repeatable, independent assertions, unknown configurations and incomplete evidence",()=>{
  const c=cases[0]!;
  const arch=defaultArchitectureBlueprint();
  const baseline=evaluateCase(c,arch);
  for(let i=0;i<2;i++)assert.deepEqual(evaluateCase(c,arch),baseline);
  assert.equal(evaluateCase({...c,before:null},arch).status,"review");
  const incomplete={...c,state:{...c.state,eventLog:c.state.eventLog.map(e=>({...e,conversation:{...e.conversation!,input:""}}))}};
  assert.equal(evaluateCase(incomplete,arch).status,"review");
  const bad=evaluateCase({...c,expected:{...c.expected,ming:"forbidden"}},arch);
  assert.equal(bad.status,"fail");
  assert.ok(bad.rows[0]?.issues.includes("重放错误写入"));
  assert.equal(evaluateCase(c,{...arch,memoryModules:arch.memoryModules.map(m=>({...m,enabled:false}))}).status,"review");
});

test("a saved check retains snapshots and independent expectations across server restarts",async()=>{
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),"kernel-tests-"));
  process.env.NARRATIVE_LAB_DATA=dir;
  const {createLabServer}=await import("../src/lab/server.ts");
  const c=cases[1]!;
  async function launch(){
    const {server}=await createLabServer({persistSession:true});
    await new Promise<void>(resolve=>server.listen(0,"127.0.0.1",resolve));
    const addr=server.address();
    if(!addr||typeof addr==="string")throw new Error("missing address");
    const base="http://127.0.0.1:"+addr.port+"/api/";
    const {token}=await (await fetch(base+"bootstrap")).json() as {token:string};
    const call=async(route:string,input?:unknown)=>fetch(base+route,{
      headers:{"X-Lab-Token":token,"Content-Type":"application/json"},
      ...(input?{method:"POST",body:JSON.stringify(input)}:{}),
    });
    return {server,call};
  }
  const file=path.join(dir,"session-v1.json");
  try {
    await fs.writeFile(file,JSON.stringify({spec:c.spec,states:[c.before,c.state]}));
    const first=await launch();
    try {
      const input={specId:c.spec.id,eventId:c.eventId,revision:c.state.revision,title:"重开测试",query:c.query,expected:c.expected};
      assert.equal((await first.call("regression/save",{...input,revision:50})).ok,false);
      assert.equal((await first.call("regression/save",{...input,expected:{}})).ok,false);
      assert.equal((await first.call("regression/save",input)).status,200);
    } finally {first.server.close();}
    await fs.writeFile(file,JSON.stringify({spec:c.spec,states:[c.before]}));
    const next=await launch();
    try {
      const state=await (await next.call("kernel/state")).text();
      const result=await next.call("regression/run",{suite:"saved",a:"frozen",b:"named"});
      const report=await result.json() as ReturnType<typeof runSuite>;
      assert.equal(result.status,200);
      assert.equal(report.cases.length,1);
      assert.deepEqual(report.cases[0]!.results.map(r=>r.status),["pass","fail"]);
      assert.equal(await (await next.call("kernel/state")).text(),state);
    } finally {next.server.close();}
  } finally {await fs.rm(dir,{force:true,recursive:true});}
});
