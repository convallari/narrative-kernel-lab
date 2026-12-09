import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

test('NPC rename preserves memory across saves; replacement NPC and system stay isolated',async()=>{
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'canvas-npc-'));
 process.env.NARRATIVE_LAB_DATA=dir;
 const {defaultGraph,createCanvasRun,advanceCanvas,getCanvasRun,orderGraph}=await import('../src/lab/canvas.ts');
 const graph=defaultGraph();
 const memory=graph.nodes.find(n=>n.type==='memory')!;
 memory.config.memories=[{id:'alias',content:'玩家自称海燕'}];
 graph.nodes=[memory,{...structuredClone(memory),id:crypto.randomUUID(),npc:'',scope:'system',config:{memories:[{id:'world',content:'公共事件'}]}}];graph.edges=[];
 const settings={endpoint:'http://unused.invalid',model:'unused',apiKey:''};
 const original=await advanceCanvas((await createCanvasRun(graph)).id,'all',settings);
 assert.equal(original.status,'completed');
 // Simulate the pre-upgrade on-disk state, keyed solely by the display name.
 const filename=path.join(dir,'canvas','memories',graph.id+'.json');
 const state=JSON.parse(await fs.readFile(filename,'utf8'));delete state.npcMemories;
 await fs.writeFile(filename,JSON.stringify(state));
 const oldName=memory.npc;
 graph.npcKeys={'林守卫':oldName};memory.npc='林守卫';
 let run=await createCanvasRun(graph);
 assert.equal(run.memories['林守卫'][0].content,'玩家自称海燕');
 assert.equal(run.memories[oldName],undefined);
 assert.equal(run.systemMemories[0].content,'公共事件');
 run=await advanceCanvas(run.id,'all',settings);assert.equal(run.status,'completed');
 graph.npcKeys={'林队长':oldName};memory.npc='林队长';
 assert.equal((await createCanvasRun(graph)).memories['林队长'].length,1);
 assert.equal((await createCanvasRun(graph,true)).memories['林队长'].length,1);
 const retained=structuredClone(graph);
 graph.nodes=graph.nodes.filter(n=>n.scope==='system');delete graph.npcKeys;
 await advanceCanvas((await createCanvasRun(graph)).id,'all',settings);
 // A newly added NPC with the same display name gets a new identity, not stale memories.
 graph.nodes.push({...structuredClone(memory),id:crypto.randomUUID(),config:{memories:[]}});
 graph.npcKeys={'林队长':crypto.randomUUID()};
 run=await createCanvasRun(graph);assert.deepEqual(run.memories['林队长'],[]);
 await advanceCanvas(run.id,'all',settings);
 assert.equal((await createCanvasRun(retained)).memories['林队长'].length,1,'restoring the deleted NPC restores its memory identity');
 assert.equal((await getCanvasRun(original.id)).graph.nodes[0].npc,oldName,'history is immutable');
 // Duplicated NPCs share initial configuration values, never mutable memory identity.
 const cloneGraph=structuredClone(retained),originalNode=cloneGraph.nodes.find(n=>n.scope!=='system')!;
 const copyNode=structuredClone(originalNode);copyNode.id=crypto.randomUUID();copyNode.npc='林队长 · 副本';
 cloneGraph.nodes.push(copyNode);cloneGraph.npcKeys![copyNode.npc]=crypto.randomUUID();
 const persisted=JSON.parse(await fs.readFile(filename,'utf8'));persisted.npcMemories[oldName].push({id:'learned',content:'原角色运行中学到的秘密'});await fs.writeFile(filename,JSON.stringify(persisted));
 const cloneRun=await createCanvasRun(cloneGraph);
 assert.equal(cloneRun.memories['林队长'].length,2);
 assert.equal(cloneRun.memories[copyNode.npc].length,1,'copy starts with initial memory only');
 cloneRun.memories[copyNode.npc][0].content='副本独有修改';assert.equal(cloneRun.memories['林队长'][0].content,'玩家自称海燕');
 assert.equal(copyNode.config.memories![0].content,'玩家自称海燕','editing runtime memory cannot mutate initial config');
 await advanceCanvas(cloneRun.id,'all',settings);
 const reopened=await createCanvasRun(cloneGraph);assert.equal(reopened.memories['林队长'].length,2);assert.equal(reopened.memories[copyNode.npc].length,1);
 const invalid=structuredClone(graph);invalid.npcKeys={'林队长':'__proto__'};assert.throws(()=>orderGraph(invalid),/标识/);
 invalid.npcKeys={'林队长':'another'};invalid.nodes.push({...structuredClone(memory),id:crypto.randomUUID(),npc:'another'});assert.throws(()=>orderGraph(invalid),/共用/);
});
