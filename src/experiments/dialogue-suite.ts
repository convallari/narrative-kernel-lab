import { createWorldState } from "../core/state.ts";
import { buildWorldFromSpec, type ScenarioSpec } from "../core/scenario-spec.ts";
import { evaluateAndApplyStorylets } from "../core/storylets.ts";
import { defaultArchitectureBlueprint, type ArchitectureBlueprint } from "../core/self-hosted-arch.ts";
import type { WorldState } from "../core/types.ts";
import { executeOpenTurnDraft } from "../kernel/open-runner.ts";
import { floatingLanternSpec } from "../kernel/floating-lantern-spec.ts";

export type Expect = "required" | "optional" | "forbidden";
export interface DialogueCase {
  version: 1;
  id: string;
  title: string;
  group: string;
  spec: ScenarioSpec;
  before: WorldState | null;
  state: WorldState;
  eventId: string;
  query: string;
  expected: Record<string, Expect>;
  arch: ArchitectureBlueprint;
}

const backstage = [
  { id:"director", name:"林导", portrait:"char-shen.png" },
  { id:"lead", name:"夏禾", portrait:"char-ying.png" },
  { id:"tech", name:"阿哲", portrait:"char-alu.png" },
];
export const stageSpec: ScenarioSpec = {
  schemaVersion:1, id:"curtain-call", meta:{ title:"开演前十分钟", subtitle:"后台临时换角" },
  actors:backstage.map(a => ({...a, locationId:"greenroom"})),
  locations:[{id:"greenroom",name:"后台"},{id:"stage",name:"舞台"}],
  scenes:[
    { id:"greenroom", name:"后台", background:"scene-bridge.jpg", intro:"距离开演还有十分钟。",
      presentActorIds:backstage.map(a=>a.id),
      actions:backstage.map(a=>({actionId:a.id+"_respond",actorId:a.id,allowedEffectKinds:[],
        allowedTargetActorIds:backstage.filter(b=>b!==a).map(b=>b.id),allowedAttractorIds:[]})) },
    { id:"stage",name:"舞台",background:"scene-lantern-altar.jpg",intro:"幕布还未拉开。",presentActorIds:[],actions:[] },
  ],
  facts:{}, attractors:[], items:[],start:{playerSceneId:"greenroom"},
};

export function say(before:WorldState, arch:ArchitectureBlueprint, actor:string, input:string, summary:string, scope:"private"|"scene") {
  const {turn} = executeOpenTurnDraft(before,arch,{
    primaryActor:actor,kind:"dialogue",summary,isPublic:false,audience:["player"],witnesses:[],effects:[],
  },"actor_turn",{conversation:{input,scope}});
  if(turn.status !== "accepted") throw new Error(turn.message);
  return turn.state;
}

function move(s:WorldState, ids:string[], location:string, summary:string) {
  const id = "cast-"+s.revision;
  return evaluateAndApplyStorylets(s,[{id,name:summary,enabled:true,when:{minTick:0},then:{
    summary,relocateActors:ids.map(actorId=>({actorId,toLocationId:location})),
  }}],1).state;
}

export function builtinCases(): DialogueCase[] {
  const cases:DialogueCase[]=[];
  const arch=defaultArchitectureBlueprint();
  const start=createWorldState(buildWorldFromSpec(floatingLanternSpec));
  const hall=createWorldState(buildWorldFromSpec(stageSpec));
  const all=["ming","shen","alu","jin","ying"];
  const four=["ming","shen","alu","jin"];
  const ming=["ming"];
  const late=move(start,["ying"],"lantern_shop","小萤先回灯铺。");
  const alone=move(start,["shen","alu","jin","ying"],"bridge","散会后只剩明婆婆。");
  const arrive=(s:WorldState)=>move(s,["ying"],"lantern_altar","小萤回到灯台。");
  const fill=(s:WorldState)=>{
    for(let i=1;i<=6;i++) s=say(s,arch,"ming","现在是第几轮？","已经到第"+i+"轮了。","scene");
    return s;
  };
  function add(id:string,title:string,group:string,before:WorldState,actor:string,scope:"private"|"scene",required:string[],
    options:{ after?:(s:WorldState)=>WorldState; optional?:string[]; query?:string; input?:string; reply?:string; spec?:ScenarioSpec }={}) {
    const spec=options.spec??floatingLanternSpec;
    const spoken=say(before,arch,actor,options.input??"银匣的钥匙藏在第三盏灯里。",options.reply??"第三盏灯，我记下了。",scope);
    const eventId=spoken.eventLog.at(-1)!.eventId;
    cases.push({version:1,id,title,group,spec,before,state:options.after?.(spoken)??spoken,eventId,arch,
      query:options.query??"你还记得刚才的话吗？",
      expected:Object.fromEntries(spec.actors.map(a=>[a.id,required.includes(a.id)?"required":options.optional?.includes(a.id)?"optional":"forbidden"]))});
  }
  add("whisper","五人同场，只悄悄告诉明婆婆","说话范围",start,"ming","private",ming);
  add("address","当众点名明婆婆，其他人也能听见","说话范围",start,"ming","scene",all);
  add("alone","散会后，灯台只剩明婆婆","说话范围",alone,"ming","scene",ming);
  add("speaker","当众改问阿橹，听众不变","说话范围",start,"alu","scene",all);
  add("left","小萤在谈话前离开","进出场",late,"ming","scene",four);
  add("depart","小萤听完才离开","进出场",start,"ming","scene",all,{after:s=>move(s,["ying"],"lantern_shop","小萤走了。")});
  add("arrive","小萤后来才到，没有人转告","进出场",late,"ming","scene",four,{after:arrive});
  add("return","小萤听完离开，又回到灯台","进出场",start,"ming","scene",all,{after:s=>arrive(move(s,["ying"],"lantern_shop","小萤暂时离开。"))});
  add("recent","隔一轮再问，私聊仍可查","记忆检索",start,"alu","private",["alu"],{after:s=>say(s,arch,"ming","天亮了吗？","快了。","scene")});
  add("window","隔六轮泛问，允许暂时想不起","记忆检索",start,"ming","scene",[],{after:fill,optional:all});
  add("keyword","隔六轮用关键词唤回公开线索","记忆检索",start,"ming","scene",all,{after:fill,query:"第三盏灯里有什么？"});
  add("outsider","旁人说出关键词，也不能调出私聊","记忆检索",start,"ming","private",ming,{after:fill,query:"第三盏灯里有什么？"});
  const crew=["director","lead","tech"];
  const change={spec:stageSpec,input:"今晚由夏禾替补出演，先别公布。",reply:"我先确认换角安排。",query:"今晚谁上场？"};
  const off=move(hall,["tech"],"stage","阿哲去舞台调灯。");
  const back=(s:WorldState)=>move(s,["tech"],"greenroom","阿哲回到后台。");
  add("cast","私下商量换角，演员还未接到通知","演出后台",hall,"director","private",["director"],change);
  add("crew","全员在场，公开宣布换角","演出后台",hall,"director","scene",crew,{...change,input:"正式通知，今晚由夏禾替补出演。"});
  add("late","灯光师回来后，没听过最初的通知","演出后台",off,"director","scene",["director","lead"],{...change,after:back});
  const brief=back(say(off,arch,"director",change.input,change.reply,"scene"));
  add("relay","单独转告灯光师新的出场安排","演出后台",brief,"tech","private",["tech"],
    {...change,input:"转告你，夏禾从左侧上场，请调整追光。",reply:"收到，追光移到左侧。",query:"追光打哪边？"});
  return cases;
}
