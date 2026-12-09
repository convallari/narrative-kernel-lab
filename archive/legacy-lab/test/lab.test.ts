import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const testRoot = await fs.mkdtemp(path.join(os.tmpdir(),'narrative-lab-test-'));
process.env.NARRATIVE_LAB_DATA = testRoot;
const { defaultDraft, checkDraft, readJson, runDir, atomicJson } = await import('../src/lab/store.ts');
const { LabRuntime } = await import('../src/lab/runtime.ts');
const { createLabServer } = await import('../src/lab/server.ts');
const { sha256 } = await import('../src/core/canonical-json.ts');

test('lab: edited modules, snapshots, memory/director combinations, branches and replay', {timeout:120000}, async () => {
  const draft = await defaultDraft();
  assert.deepEqual(await checkDraft(draft),{ok:true,diagnostics:[]});
  const invalid = structuredClone(draft);
  invalid.files['modules/retrieve.ts'] = 'export default function broken( {';
  assert.equal((await checkDraft(invalid)).ok,false);
  const runtime = new LabRuntime();
  const outcomes: Record<string,boolean> = {};
  for (const memory of ['window','typed'] as const) for (const director of ['off','graph'] as const) {
    const variant=structuredClone(draft); variant.config.memory=memory; variant.config.director=director;
    const run=await runtime.create(variant,{checked:true});
    await runtime.drive(run.id,'all');
    assert.equal(run.status,'completed',run.error??'');
    assert.equal(run.turn,5);
    outcomes[`${memory}-${director}`]=run.metrics.delivered;
    assert.equal((await runtime.replay(run.id)).matches,true);
    assert.equal(run.calls.length,0);
    assert.equal(run.trace.length,50);
    if(memory==='typed'&&director==='off') {
      assert.equal(run.metrics.recallHits,4);
      const branch=await runtime.branch(run.id,4);
      await runtime.drive(branch.id,'turn');
      assert.equal(branch.metrics.delivered,true);
      assert.equal((await runtime.replay(branch.id)).matches,true);
      const changed=structuredClone(variant); changed.config.memory='window';
      await assert.rejects(runtime.branch(run.id,4,changed),/记忆结构/);
    }
  }
  assert.deepEqual(outcomes,{'window-off':false,'window-graph':true,'typed-off':true,'typed-graph':true});

  const edited=structuredClone(draft);
  edited.files['modules/generate.ts']="export default function run() { return {kind:'speak',text:'来自已编辑代码'}; }";
  edited.scenario.turns=['测试'];
  edited.files['prompts/generator.txt']='实验提示词 v2';
  const run=await runtime.create(edited);
  edited.files['modules/generate.ts']='后来修改的草稿，不得进入旧运行';
  await runtime.drive(run.id,'all');
  assert.equal(run.state.eventLog[0]?.summary,'来自已编辑代码');
  assert.equal(run.trace.find(t=>t.stage==='context')?.output.messages[0].content,'实验提示词 v2');
  assert.ok(run.draft.files['modules/generate.ts']!.includes('来自已编辑代码'));
  const manifest=await readJson<any>(path.join(runDir(run.id),'manifest.json'));
  assert.equal(manifest.hash,run.hash);
});

test('lab: failed validation does not commit, repair attempts are traced, zero window is empty', {timeout:30000}, async()=>{
  const d=await defaultDraft(); d.scenario.turns=['没有承诺时尝试交付']; d.config.windowSize=0;
  d.files['modules/generate.ts']="export default function run() { return {kind:'deliver',text:'试图交付'}; }";
  const rt=new LabRuntime(), r=await rt.create(d,{checked:true}); const before=sha256(r.state);
  await rt.drive(r.id,'all');
  assert.equal(r.status,'completed',r.error??'');
  assert.equal(r.metrics.rejected,2);assert.equal(r.metrics.accepted,0);assert.equal(sha256(r.state),before);
  assert.deepEqual(r.trace.find(t=>t.stage==='retrieve')?.output.events,[]);
  assert.equal(r.trace.filter(t=>t.stage==='validate').length,2);
});

test('lab: model adapter preserves actual prompt, counts usage and excludes credentials', {timeout:30000}, async()=>{
  const requests:any[]=[];
  const provider=http.createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    requests.push({body:JSON.parse(body),authorization:req.headers.authorization});
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify({choices:[{message:{content:'{"kind":"speak","text":"接口响应"}'},finish_reason:'stop'}],usage:{prompt_tokens:123,completion_tokens:15}}));
  });
  await new Promise<void>(resolve=>provider.listen(0,'127.0.0.1',resolve));
  try {
    const d=await defaultDraft();d.config.mode='live';d.scenario.turns=['你好'];d.files['prompts/generator.txt']='自定义 JSON 提示词';
    const rt=new LabRuntime();rt.settings={endpoint:`http://127.0.0.1:${(provider.address() as any).port}/chat/completions`,model:'mock-provider',apiKey:'private-test-credential'};
    const r=await rt.create(d,{checked:true});await rt.drive(r.id,'all');
    assert.equal(r.status,'completed',r.error??'');assert.equal(r.calls.length,1);
    assert.equal(requests[0].body.messages[0].content,'自定义 JSON 提示词');
    assert.equal(requests[0].authorization,'Bearer private-test-credential');
    assert.equal(r.calls[0]?.inputTokens,123);assert.equal(r.calls[0]?.outputTokens,15);
    assert.equal(r.state.eventLog[0]?.summary,'接口响应');
    assert.ok(!JSON.stringify(r).includes('private-test-credential'));
    assert.ok(!(await fs.readFile(path.join(runDir(r.id),'run.json'),'utf8')).includes('private-test-credential'));
  }finally{await new Promise<void>(resolve=>provider.close(()=>resolve()));}
});

test('lab: timeout and stop retain the last complete checkpoint', {timeout:30000},async()=>{
  const d=await defaultDraft();d.config.timeoutMs=600;d.files['modules/observe.ts']='export default function run() { while(true) {} }';
  const rt=new LabRuntime(),r=await rt.create(d,{checked:true});
  await rt.drive(r.id,'stage');assert.equal(r.status,'failed');assert.match(r.error??'',/超时/);assert.equal(r.checkpoints.length,1);
  const e=await defaultDraft();e.files['modules/observe.ts']='export default async function run() { await new Promise(r=>setTimeout(r,10000)); return {}; }';
  const stopped=await rt.create(e,{checked:true});const pending=rt.drive(stopped.id,'all');
  await new Promise(r=>setTimeout(r,150));await rt.pause(stopped.id,true);await pending;
  assert.equal(stopped.status,'stopped');assert.equal(stopped.state.revision,0);assert.equal(stopped.checkpoints.length,1);
});

test('lab: local API requires session token, rejects foreign origin and preserves versions', {timeout:30000},async()=>{
  const {server}=await createLabServer();await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${(server.address() as any).port}`;
  try{
    const initial=await (await fetch(base+'/api/bootstrap')).json() as any;
    assert.equal((await fetch(base+'/api/runs')).status,403);
    assert.equal((await fetch(base+'/api/bootstrap',{headers:{Origin:'https://elsewhere.example'}})).status,403);
    const headers={'Content-Type':'application/json','X-Lab-Token':initial.token};
    const saved=await fetch(base+'/api/draft',{method:'POST',headers,body:JSON.stringify({draft:initial.draft})});assert.equal(saved.status,200);
    const versions=await (await fetch(base+'/api/versions',{headers})).json() as any[];assert.ok(versions.length>0);
    const settings=await fetch(base+'/api/settings',{method:'POST',headers,body:JSON.stringify({endpoint:'http://127.0.0.1:9999/chat/completions',model:'test',apiKey:'do-not-store'})});
    assert.equal(settings.status,200);assert.ok(!(await fs.readFile(path.join(testRoot,'settings.json'),'utf8')).includes('do-not-store'));
  }finally{await new Promise<void>(resolve=>server.close(()=>resolve()));}
});

test('lab: batch survives concurrent result reads and queued writes preserve order', {timeout:60000},async()=>{
  const file=path.join(testRoot,'ordered.json');
  await Promise.all(Array.from({length:15},(_,i)=>atomicJson(file,{i})));
  assert.equal((await readJson<any>(file)).i,14);
  const rt=new LabRuntime(),d=await defaultDraft();d.scenario.turns=d.scenario.turns.slice(0,1);
  const batch=await rt.batch(d,1,'matrix');
  let reading=true;
  const reader=(async()=>{while(reading){for(const runId of batch.ids)await readJson(path.join(runDir(runId),'run.json'));await new Promise(r=>setTimeout(r,5));}})();
  try { await Promise.all([...rt.tasks]); } finally {reading=false;await reader;}
  for(const runId of batch.ids){const r=await rt.get(runId);assert.equal(r.status,'completed',r.error??'');}
});

test.after(async()=>{
  if(!path.basename(testRoot).startsWith('narrative-lab-test-')||path.dirname(testRoot)!==os.tmpdir())throw new Error('Unexpected test directory');
  await fs.rm(testRoot,{recursive:true,force:true});
});
