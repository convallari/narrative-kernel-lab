import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

test('system canvas: routing, world/plan separation, private memories and skipped AI steps',async()=>{
 process.env.NARRATIVE_LAB_DATA=await fs.mkdtemp(path.join(os.tmpdir(),'system-canvas-'));
 const {systemGraph,createCanvasRun,advanceCanvas,orderGraph}=await import('../src/lab/canvas.ts');
 const graph=systemGraph();
 const world=graph.nodes.find(n=>n.type==='world')!;world.config.world!['secret_world_marker']='导演可见，未接线给 NPC';
 const input=graph.nodes.find(n=>n.scope==='system'&&n.type==='input')!;
 graph.nodes.push({id:'system-memory',type:'memory',scope:'system',npc:'',name:'系统记忆',x:500,y:300,config:{memories:[{id:'sys-secret',content:'system_memory_secret'}]}},
 {id:'system-remember',type:'remember',scope:'system',npc:'',name:'记录系统事件',x:800,y:300,config:{prompt:'记录用户明确说过的内容'}});
 graph.edges.push({id:'sys-mem',from:'system-memory',to:'system-remember'},{id:'sys-input',from:input.id,to:'system-remember'});
 assert.equal(orderGraph(graph).length,19);
 const bad=structuredClone(graph);bad.nodes.find(n=>n.type==='router')!.scope='npc';bad.nodes.find(n=>n.type==='router')!.npc='NPC';assert.throws(()=>orderGraph(bad),/系统层/);
 const requests:any[]=[];let responders=['守门人'],failReply=false;
 const provider=http.createServer(async(req,res)=>{
  let body='';for await(const chunk of req)body+=chunk;const request=JSON.parse(body),payload=JSON.parse(request.messages[1].content);requests.push(payload);
  let content:any;
  if(payload.task==='director')content={goal:'确认进城条件',guidance:'先询问来意，再说明需要通行证。',reason:'城门尚未开放，计划不等于事实'};
  else if(payload.task==='router')content={responders,reason:'根据角色职责选择'};
  else if(payload.task==='remember')content={operations:[{op:'add',id:'',content:'发言者请求询问手续',quote:input.config.text}]};
  else {if(failReply){res.writeHead(503);res.end('failure');return;}content='进城需要通行证。';}
  res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:typeof content==='string'?content:JSON.stringify(content)},finish_reason:'stop'}],usage:{prompt_tokens:100,completion_tokens:30}}));
 });await new Promise<void>(resolve=>provider.listen(0,'127.0.0.1',resolve));
 const settings={endpoint:`http://127.0.0.1:${(provider.address() as any).port}/chat/completions`,model:'mock',apiKey:'never-export-key'};
 try{
  const initial=await createCanvasRun(graph,true);let run=await advanceCanvas(initial.id,'step',settings);
  assert.equal(requests.length,1);assert.equal(run.status,'paused');
  while(run.status==='paused') {const before:number=requests.length;run=await advanceCanvas(run.id,'step',settings);assert.ok(requests.length-before<=1);}
  assert.equal(run.status,'completed',run.error);assert.equal(requests.length,5);
  assert.equal(requests.filter(p=>p.scope==='npc'&&p.npc==='商人').length,0);
  assert.equal(run.trace.filter((t:any)=>t.npc==='商人'&&['ai','remember'].includes(t.type)&&t.skipped).length,2);
  const npcRequests=requests.filter(p=>p.scope==='npc');assert.ok(!JSON.stringify(npcRequests).includes('secret_world_marker'));assert.ok(!JSON.stringify(npcRequests).includes('system_memory_secret'));
  assert.equal(run.systemMemories.length,2);assert.equal(run.memories['守门人'].length,1);assert.equal(run.memories['商人'].length,0);
  assert.equal(run.world['城门状态'],'关闭');assert.deepEqual(run.world,run.initialWorld);
  const output=graph.nodes.find(n=>n.scope==='system'&&n.type==='output')!;assert.equal(run.outputs[output.id].text,'进城需要通行证。');
  const persisted=await createCanvasRun(graph);assert.equal(persisted.systemMemories.length,2);assert.equal(persisted.world['城门状态'],'关闭');
  responders=['不存在的角色'];let before:number=requests.length;const invalid=await advanceCanvas((await createCanvasRun(graph)).id,'all',settings);assert.equal(invalid.status,'failed');assert.match(invalid.error,/分流结果/);assert.equal(requests.slice(before).filter(p=>p.scope==='npc').length,0);
  assert.equal((await createCanvasRun(graph)).systemMemories.length,2,'failed run does not commit system memory');
  responders=['商人'];world.config.world!['城门状态']='打开';failReply=true;
  const failed=await advanceCanvas((await createCanvasRun(graph,true)).id,'all',settings);assert.equal(failed.status,'failed');
  assert.equal((await createCanvasRun(graph)).world['城门状态'],'关闭','failed run does not replace world state');failReply=false;
  responders=[];before=requests.length;const silent=await advanceCanvas((await createCanvasRun(graph,true)).id,'all',settings);assert.equal(silent.status,'completed');assert.equal(requests.slice(before).filter(p=>p.scope==='npc').length,0);assert.equal(silent.outputs[output.id].skipped,true);
  responders=['商人','守门人'];before=requests.length;const multiple=await advanceCanvas((await createCanvasRun(graph,true)).id,'all',settings);assert.equal(multiple.status,'completed');assert.equal(requests.slice(before).filter(p=>p.scope==='npc'&&p.task==='ai').length,2);
 }finally{await new Promise<void>(resolve=>provider.close(()=>resolve()));}
});
