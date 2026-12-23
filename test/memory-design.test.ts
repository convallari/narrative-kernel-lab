import test from "node:test";
import assert from "node:assert/strict";
import { designArchitecture, testDesign, type Probe, type Policy } from "../src/experiments/memory-design.ts";
import { validateArchitectureBlueprint } from "../src/core/self-hosted-arch.ts";
import { builtinCases } from "../src/experiments/dialogue-suite.ts";
import { evaluateCase } from "../src/experiments/dialogue-regression.ts";

const policy:Policy={audience:"scoped",window:2,limit:3,recall:true,pins:[]};
const example:Probe={title:"确认时间",names:["助理","同事","经理"],present:[true,true,false],
  scope:"scene",line:"评审定在下周四",query:"评审是哪天？",gap:6,expected:["required","required","forbidden"]};
const check=(p:Policy,t:Probe=example)=>testDesign([t],p,"设计").cases[0]!.result;
test("design matches scope before applying keyword or pinned recall and enforces budget",()=>{
  const result=check(policy);
  assert.equal(result.status,"pass");
  assert.equal(result.rows[0]!.entryCount,3);
  assert.equal(result.rows[0]!.entries?.length,3);
  assert.equal(result.rows[0]!.audit?.length,7);
  assert.equal(result.rows[2]!.entryCount,0);
  assert.equal(check({...policy,recall:false}).status,"fail");
  const generic={...example,query:"还有别的事吗？"};
  assert.equal(check(policy,generic).status,"fail");
  assert.equal(check({...policy,limit:1,pins:["评审"]},generic).status,"pass");
  assert.equal(check({...policy,audience:"shared"}).rows[2]?.issues[0],"误收");
  assert.equal(check({...policy,audience:"speaker"}).rows[1]?.issues[0],"漏发");
  assert.equal(check({...policy,pins:["评审"]},{...example,scope:"private",expected:["required","forbidden","forbidden"]}).status,"pass");
  assert.equal(check(policy,{...example,expected:["required","forbidden","forbidden"]}).status,"fail");
});
test("invalid designs are rejected and custom terms remain literal across serialization",()=>{
  const name="新测试";
  const pins=['a"b','测试','x\\\\y'];
  const arch=designArchitecture({...policy,pins},name);
  validateArchitectureBlueprint(arch);
  assert.equal(check({...policy,pins}).status,"pass");
  assert.throws(()=>check({...policy,window:0}));
  assert.throws(()=>check({...policy,pins:["bad".repeat(30)]}));
  assert.throws(()=>check(policy,{...example,present:[false,true,true]}));
  assert.throws(()=>check(policy,{...example,names:["甲","甲","乙"]}));
  assert.throws(()=>check(policy,{...example,gap:13}));
  assert.throws(()=>testDesign(Array(13).fill(example),policy,name));
});
test("two recent events miss the return case and three preserve it across both stories",()=>{
  const tests=builtinCases();
  const failures=(window:number)=>tests.filter(c=>evaluateCase(c,designArchitecture({...policy,window},"测试")).status!=="pass").map(c=>c.id);
  assert.deepEqual(failures(2),["return"]);
  assert.deepEqual(failures(3),[]);
});

test("a later pinned message can displace the target but never bypass scope",()=>{
  const t:Probe={...example,gap:2,messages:["评审材料改为电子版。","和负责人核对。"]};
  const candidate={...policy,pins:["评审"],limit:1};
  const one=check(candidate,t);
  assert.equal(one.status,"fail");
  assert.equal(one.rows[0]?.entries?.[0]?.playerInput,t.messages![0]);
  assert.match(one.rows[0]!.reason,/超出输出上限/);
  assert.deepEqual(one.rows[2]?.issues,[]);
  assert.equal(check({...candidate,limit:2},t).status,"pass");
  assert.throws(()=>check(candidate,{...t,gap:1}));
  for(const line of ["","  ","字".repeat(301),"消息\n第二条"]){
    assert.throws(()=>check(candidate,{...t,messages:[line]}));
  }
});