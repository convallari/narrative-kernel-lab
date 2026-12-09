import test from 'node:test';
import assert from 'node:assert/strict';
import { systemGraph, defaultGraph, type Graph } from '../src/lab/canvas.ts';
const { arrangeCanvas } = await import(new URL('../apps/lab-web/canvas-layout.js', import.meta.url).href);

function verify(graph: Graph) {
 const before=structuredClone(graph),positions:Map<string,{x:number,y:number}>=arrangeCanvas(graph);
 assert.deepEqual(graph,before,'layout must not mutate edges, prompts or memory settings');
 assert.deepEqual([...positions],[...arrangeCanvas(graph)],'layout must be deterministic');
 assert.equal(positions.size,graph.nodes.length);
 for(const [id,p] of positions){assert.ok(Number.isFinite(p.x)&&Number.isFinite(p.y)&&p.x>=0&&p.y>=0);for(const [other,q] of positions)if(id!==other)assert.ok(p.x+230<=q.x||q.x+230<=p.x||p.y+205<=q.y||q.y+205<=p.y,'modules must not overlap');}
 const groups=new Map<string,Array<{x:number,y:number}>>();
 for(const n of graph.nodes){const key=n.scope==='system'?'system':n.npc;if(!groups.has(key))groups.set(key,[]);groups.get(key)!.push(positions.get(n.id)!);}
 const boxes=[...groups.values()].map(ps=>{const x=Math.min(...ps.map(p=>p.x))-18,y=Math.min(...ps.map(p=>p.y))-48;return {x,y,right:Math.max(x+420,...ps.map(p=>p.x+248)),bottom:Math.max(...ps.map(p=>p.y+205))};});
 boxes.forEach((a,i)=>boxes.forEach((b,j)=>{if(i!==j)assert.ok(a.right<=b.x||b.right<=a.x||a.bottom<=b.y||b.bottom<=a.y,'NPC and system regions must not overlap');}));
 return positions;
}
test('canvas layout: nested NPC regions, dependency order, disconnected nodes and cycles',()=>{
 const graph=systemGraph();verify(graph);
 const simple=defaultGraph(),positions=verify(simple);
 for(const edge of simple.edges)assert.ok(positions.get(edge.from)!.x<positions.get(edge.to)!.x,'dependencies should flow left to right');
 simple.edges=[];verify(simple);
 simple.edges=simple.nodes.map((n,i)=>({id:String(i),from:n.id,to:simple.nodes[(i+1)%simple.nodes.length]!.id}));verify(simple);
 graph.nodes.forEach(n=>{n.x=50;n.y=80;});verify(graph);
 assert.equal(arrangeCanvas({...graph,nodes:[],edges:[]}).size,0);
});
