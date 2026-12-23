import fs from "node:fs/promises";
import path from "node:path";
import { Worker } from "node:worker_threads";
import { atomicJson,dataRoot,id,readJson } from "./store.ts";
import type { ScenarioSpec } from "../core/scenario-spec.ts";
import type { ArchitectureBlueprint, SavedArchitectureSnapshot } from "../core/self-hosted-arch.ts";
import type { WorldState } from "../core/types.ts";
import { builtinCases, type DialogueCase, type Expect } from "../experiments/dialogue-suite.ts";
import { makeProbe, type Probe } from "../experiments/memory-design.ts";
import { strategies,preset,type runSuite } from "../experiments/dialogue-regression.ts";

const root=path.join(dataRoot,"dialogue-tests");
const getNames=async()=> {
  await fs.mkdir(root,{recursive:true});
  return (await fs.readdir(root)).filter(name=>name.endsWith(".json")).sort();
};
async function savedCases() {
  const items=await Promise.all((await getNames()).map(name=>readJson<DialogueCase>(path.join(root,name))));
  return items.sort((a,b)=>b.id.localeCompare(a.id));
}

export async function saveCheck(input:Record<string,unknown>,state:WorldState,spec:ScenarioSpec,
  arch:ArchitectureBlueprint,snapshots:Map<number,WorldState>) {
  const event=state.eventLog.find(e=>e.eventId===input.eventId);
  if (!event?.conversation || state.revision!==input.revision || input.specId!==spec.id)
    throw new Error("对局已变化，请重新检查后再存为测试。");
  const expected=input.expected as Record<string,Expect>;
  if(!expected || typeof expected!=="object" || Object.keys(expected).length!==spec.actors.length ||
    !spec.actors.every(a=>Object.hasOwn(expected,a.id)&&["required","optional","forbidden"].includes(expected[a.id]!)))
    throw new Error("请为每位角色选择预期。");
  const title=typeof input.title==="string"?input.title.trim().slice(0,60):"";
  const query=typeof input.query==="string"?input.query.trim().slice(0,240):"";
  if(!query||!title) throw new Error("请输入用例名称和追问。");
  const row:DialogueCase={version:1,id:Date.now()+"-"+id(),title,group:"我的测试",
    before:snapshots.get(event.revision-1)??null,state,spec,arch,query,expected,eventId:event.eventId};
  await atomicJson(path.join(root,row.id+".json"),row);
  return {id:row.id,complete:!!row.before&&!!event.conversation.input.trim()&&event.kind==="dialogue"};
}

function variants(arch:ArchitectureBlueprint,snapshots:SavedArchitectureSnapshot[]) {
  return [
    ...strategies.map(v=>({...v,arch:preset(v.id)})),
    {id:"current",label:"当前已保存架构",arch},
    {id:"frozen",label:"存为测试时的架构",arch:null},
    ...snapshots.map(s=>({id:"snap-"+s.snapshotId,label:s.label,arch:s.blueprint})),
  ];
}

export async function options(arch:ArchitectureBlueprint,snapshots:SavedArchitectureSnapshot[]) {
  const designs=snapshots.filter(s=>s.probes?.length).map(s=>({id:"design-"+s.snapshotId,label:s.label,count:s.probes!.length,plan:"snap-"+s.snapshotId}));
  return {count:(await getNames()).length,designs,plans:variants(arch,snapshots).map(({id,label})=>({id,label}))};
}

let running=false;
let fixtures:DialogueCase[]|undefined;
function designCases(suite:string,snapshots:SavedArchitectureSnapshot[]) {
  const snapshot=snapshots.find(s=>"design-"+s.snapshotId===suite);
  if(!snapshot?.probes?.length)throw new Error("该版本的测试已失效");
  return snapshot.probes.map((p,i)=>({...makeProbe(p as Probe,i),id:suite+"."+i,arch:snapshot.blueprint}));
}
export async function regressionCase(caseId:string,snapshots:SavedArchitectureSnapshot[]=[]) {
  const items=caseId.startsWith("design-")?designCases(caseId.split(".")[0]!,snapshots):/^\d+-/.test(caseId)?await savedCases():(fixtures??=builtinCases());
  const c=items.find(item=>item.id===caseId);
  if(!c) throw new Error("无法找到该测试，请从回归报告重新打开。");
  return c;
}
export async function regressionFocus(input:Record<string,unknown>,arch:ArchitectureBlueprint,snapshots:SavedArchitectureSnapshot[]){
  const c=await regressionCase(String(input.id),snapshots);
  const plans=variants(arch,snapshots);
  return {id:c.id,title:c.title,query:c.query,cast:c.spec.actors.map(({id,name})=>({id,name})),
    plans:[input.a,input.b].map(key=>{
      const plan=plans.find(v=>v.id===key);
      if(!plan)throw new Error("方案已变化，请重新选择。");
      return {label:plan.label,arch:plan.arch??c.arch};
    })};
}

export async function runChecks(input:Record<string,unknown>,arch:ArchitectureBlueprint,snapshots:SavedArchitectureSnapshot[]) {
  if(running) throw new Error("上一批测试仍在运行，请稍后重试。");
  const suite=String(input.suite);
  if(!suite.startsWith("design-")&&!["all","floating-lantern","curtain-call","saved"].includes(suite)) throw new Error("未知测试集");
  if(input.a===input.b) throw new Error("请选择两种不同的方案。");
  const list=variants(arch,snapshots);
  const selected=[input.a,input.b].map(key=>{
    const v=list.find(p=>p.id===key);
    if(!v || (!v.arch && suite!=="saved")) throw new Error("方案已变化，请刷新后重新选择。");
    return v;
  });
  running=true;
  try {
    const saved=suite.startsWith("design-")?designCases(suite,snapshots):suite==="saved"?await savedCases():[];
    return await new Promise<ReturnType<typeof runSuite>>((resolve,reject)=>{
      const worker=new Worker(new URL("./regression-worker.ts",import.meta.url),{workerData:{suite,saved,variants:selected}});
      const timer=setTimeout(()=>{reject(new Error("本批运行超过 90 秒，请缩小范围或检查模块。")); void worker.terminate();},90000);
      worker.once("message",resolve);
      worker.once("error",reject);
      worker.once("exit",code=>{clearTimeout(timer);if(code!==0)reject(new Error("测试进程异常结束"));});
    });
  } finally {running=false;}
}
