import { defaultArchitectureBlueprint, type ArchitectureBlueprint } from "../core/self-hosted-arch.ts";
import { buildWorldFromSpec, type ScenarioSpec } from "../core/scenario-spec.ts";
import { createWorldState } from "../core/state.ts";
import { recall } from "../kernel/recall.js";
import { say, type DialogueCase, type Expect } from "./dialogue-suite.ts";
import { describeCase, evaluateCase } from "./dialogue-regression.ts";

export interface Policy {
  audience: "speaker"|"shared"|"scoped";
  window: number;
  recall: boolean;
  pins: string[];
  limit: number;
}
export interface Probe {
  title:string;
  names:string[];
  present:boolean[];
  scope:"scene"|"private";
  line:string;
  query:string;
  gap:number;
  // These public messages occupy the first slots in the gap. Extra turns are
  // neutral fillers so length-only stress tests never remove user evidence.
  messages?:string[];
  expected:Expect[];
}

function bounded(value:unknown,max:number) {
  return typeof value==="string" && value.trim().length>0 && value.length<=max;
}
export function normalizePolicy(value:unknown):Policy {
  const p=value as Policy;
  if(!p || !["speaker","scoped","shared"].includes(p.audience) ||
    ![p.window,p.limit].every(n=>Number.isInteger(n)&&n>=1&&n<=12) ||
    typeof p.recall!=="boolean" || !Array.isArray(p.pins) || p.pins.length>8 || !p.pins.every(v=>bounded(v,32)))
    throw new Error("规则无效。条数限 1 至 12，常驻词最多 8 个，每个最多 32 字。");
  return {audience:p.audience,window:p.window,recall:p.recall,pins:[...new Set(p.pins.map(s=>s.trim()))],limit:p.limit};
}

export function designArchitecture(input:unknown,name:unknown):ArchitectureBlueprint {
  const policy=normalizePolicy(input);
  const base=defaultArchitectureBlueprint();
  const retrieveCode='(ctx) => {\n  const policy = '+JSON.stringify(policy)+';\n  return ('+recall.toString()+')(ctx, policy);\n}';
  return {...base,name:bounded(name,48)?String(name).trim():"我的记忆系统",
    note:"memory-design-v1 "+JSON.stringify(policy),
    memoryModules:base.memoryModules.map(m=>m.id!=="episodic_events"?m:{...m,
      name:"对话与亲历事件", description:"先限制听众，再召回旧事，按优先级控制输入条数。",
      initCode:"(ctx) => ({})",retrieveCode})};
}

export function validateProbe(p:Probe) {
  if(!p || !bounded(p.title,48) || !bounded(p.line,300) || !bounded(p.query,160) ||
    !Number.isInteger(p.gap) || p.gap<0 || p.gap>12 || !["scene","private"].includes(p.scope))
    throw new Error("请填写标题、原话和追问，间隔为 0 到 12 轮。");
  if(p.messages!==undefined && (!Array.isArray(p.messages) || p.messages.length>p.gap ||
    !p.messages.every(s=>bounded(s,300)&&!/[\r\n]/.test(s))))
    throw new Error("中间对话每轮一行，限 300 字，行数不能超过间隔轮数。");
  if(!Array.isArray(p.names) || p.names.length<1 || p.names.length>8 ||
    !p.names.every(v=>bounded(v,20)) || new Set(p.names.map(v=>v.trim())).size!==p.names.length ||
    !Array.isArray(p.present) || p.present.length!==p.names.length || p.present[0]!==true ||
    !p.present.every(v=>typeof v==="boolean") || !Array.isArray(p.expected) || p.expected.length!==p.names.length ||
    !p.expected.every(v=>["required","optional","forbidden"].includes(v)))
    throw new Error("需要 1 到 8 位不同的角色，第一位答话人必须在场，并填写全部预期。");
}

// Use generated IDs throughout so that imported names and statements remain data.
export function makeProbe(p:Probe,index:number):DialogueCase {
  validateProbe(p);
  const actors=p.names.map((name,i)=>({name:name.trim(),id:"person"+i,locationId:p.present[i]?"room":"away",portrait:"char-ming.png"}));
  const spec:ScenarioSpec={schemaVersion:1,id:"probe-"+index,meta:{title:p.title,subtitle:"对话测试"},actors,
    locations:[{id:"room",name:"现场"},{id:"away",name:"场外"}],
    scenes:["room","away"].map(id=>{
      const presentActorIds=actors.filter(a=>a.locationId===id).map(a=>a.id);
      return {id,name:id,background:"scene-inn.jpg",intro:p.title,presentActorIds,
        actions:presentActorIds.map(actorId=>({actionId:actorId+"_reply",actorId,allowedEffectKinds:[],
          allowedTargetActorIds:[],allowedAttractorIds:[]}))};
    }),facts:{},attractors:[],items:[],start:{playerSceneId:"room"}};
  const before=createWorldState(buildWorldFromSpec(spec));
  const arch=defaultArchitectureBlueprint();
  let state=say(before,arch,"person0",p.line,"收到。",p.scope);
  const eventId=state.eventLog.at(-1)!.eventId;
  for(let i=0;i<p.gap;i++)state=say(state,arch,"person0",p.messages?.[i]??"进度记录 "+(i+1),"已更新。","scene");
  return {version:1,id:spec.id,title:p.title,group:"设计台",spec,before,state,eventId,arch,query:p.query,
    expected:Object.fromEntries(actors.map((a,i)=>[a.id,p.expected[i]!]))};
}

export function testDesign(tests:Probe[],policy:unknown,name:unknown) {
  if(!Array.isArray(tests)||!tests.length||tests.length>12)throw new Error("每批需要 1 至 12 条测试。");
  const arch=designArchitecture(policy,name);
  return {arch,cases:tests.map((test,index)=>{
    const c=makeProbe(test,index);
    return {...describeCase(c),result:evaluateCase(c,arch,true)};
  })};
}
