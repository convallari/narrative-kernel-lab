import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { LabRuntime } from './runtime.ts';
import { atomicJson, checkDraft, dataRoot, defaultDraft, id, listRuns, projectRoot, readJson, safeId } from './store.ts';
import { stages, type Draft, type LabRun, type ModelSettings } from './types.ts';
import {canvasDefaults,saveGraph,listGraphs,createCanvasRun,advanceCanvas,getCanvasRun,listCanvasRuns,recoverCanvas} from './canvas.ts';
import { compileScenarioPackage } from '../runtime/compiler.ts';
import { createWorldState } from '../core/state.ts';
import { movePlayerToScene } from '../core/scene-transition.ts';
import { validateScenarioSpec, buildWorldFromSpec } from '../core/scenario-spec.ts';
import type { ScenarioSpec } from '../core/scenario-spec.ts';
import { defaultKernelConfig, validateKernelConfig } from '../core/kernel-config.ts';
import type { KernelConfig } from '../core/kernel-config.ts';
import type { ExtraValidate } from '../core/engine.ts';
import type { PerceptionPolicy } from '../core/types.ts';
import { floatingLanternSpec } from '../kernel/floating-lantern-spec.ts';
import { playKernelTurn } from '../kernel/play-turn.ts';
import { runGraphTurn } from '../kernel/graph-runner.ts';
import { runRedTeam } from '../kernel/red-team.ts';
import { explainTurn } from '../kernel/explain.ts';
import { buildDemoWorld } from '../kernel/demo-world.ts';
import { runScriptedRejection } from '../kernel/scripted-turn.ts';
import { buildContrast, buildReplayReport } from '../kernel/contrast.ts';
import { buildCinema } from '../kernel/cinema.ts';
import { ExtensionRegistry, createExtensionModule, REFERENCE_SOURCE } from '../extensions/extension-store.ts';
import { runValidateExtensions, createControlledEnvironment } from '../extensions/run-extensions.ts';
import { ALL_EXTENSION_POINTS } from '../extensions/extension-points.ts';
import type { ExtensionPoint } from '../extensions/extension-points.ts';

function brief(run: LabRun) {
  return { id:run.id, name:run.name, createdAt:run.createdAt, status:run.status, turn:run.turn,
    stage:stages[run.stage], hash:run.hash, evaluatorHash:run.evaluatorHash,
    config:run.draft.config, metrics:run.metrics, error:run.error, parent:run.parent,
    batchId:run.batchId, executionMs:run.executionMs, calls:run.calls.length,
    inputTokens:run.calls.reduce((n,c)=>n+(c.inputTokens??0),0), outputTokens:run.calls.reduce((n,c)=>n+(c.outputTokens??0),0),
    tokensKnown:run.calls.length > 0 && run.calls.every(c=>c.inputTokens!==null && c.outputTokens!==null),
    probe:run.name.endsWith('· 模块探针') };
}
async function body(req: http.IncomingMessage) {
  const chunks: Buffer[] = []; let length = 0;
  for await (const chunk of req) { length += chunk.length; if (length > 4_000_000) throw new Error('请求超过 4 MB'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString() || '{}');
}
export async function createLabServer() {
  const runtime = new LabRuntime(); await runtime.recover();
  await recoverCanvas();
  const settingsFile = path.join(dataRoot, 'settings.json');
  try { runtime.settings = await readJson<ModelSettings>(settingsFile); } catch { /* first launch */ }
  runtime.settings.apiKey = process.env.NARRATIVE_MODEL_KEY ?? '';
  // Reuse an explicitly linked local credential file without copying its key.
  if (!runtime.settings.apiKey) {
    try {
      const source = await readJson<{path:string}>(path.join(dataRoot,'provider-source.json'));
      const provider = await readJson<{baseUrl:string;model:string;apiKey:string}>(source.path);
      const endpoint = provider.baseUrl.replace(/\/+$/, '') + '/chat/completions';
      if (endpoint === runtime.settings.endpoint && provider.model === runtime.settings.model && typeof provider.apiKey === 'string') runtime.settings.apiKey = provider.apiKey.trim();
    } catch { /* missing or changed source: leave the key unset for manual configuration */ }
  }
  const session = randomBytes(24).toString('hex');
  const specsDir = path.join(dataRoot, 'specs');
  const assetsDir = path.join(projectRoot, 'apps/lab-web', 'assets');
  let currentSpec: ScenarioSpec = floatingLanternSpec;
  let kernelState = createWorldState(buildWorldFromSpec(currentSpec));
  let currentKernelConfig: KernelConfig = defaultKernelConfig();
  const extensionRegistry = new ExtensionRegistry();
  // 扩展校验回调：固定内核校验通过后运行启用的 validate 扩展。
  // 受控环境的时钟与随机种子都取自 revision（状态的一部分），因此同一 revision 回放得到相同 env。
  const extraValidate: ExtraValidate = (state, proposal) => {
    const env = createControlledEnvironment(state.revision, state.revision + 1);
    runValidateExtensions(extensionRegistry.list('validate'), state, proposal, env);
  };
  const applySpec = (spec: ScenarioSpec): void => {
    validateScenarioSpec(spec);
    currentSpec = spec;
    kernelState = createWorldState(buildWorldFromSpec(spec));
  };
  const server = http.createServer(async (req,res) => {
    const send = (value: unknown, status=200) => { res.writeHead(status, { 'Content-Type':'application/json; charset=utf-8', 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff' }); res.end(JSON.stringify(value)); };
    try {
      const port = (server.address() as {port:number}).port;
      const allowedHosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!allowedHosts.includes(req.headers.host ?? '')) return send({error:'仅允许本机访问'},403);
      if (req.headers.origin && !allowedHosts.some(host=>req.headers.origin===`http://${host}`)) return send({error:'跨来源请求被拒绝'},403);
      if (req.headers['sec-fetch-site']==='cross-site') return send({error:'跨站请求被拒绝'},403);
      const url = new URL(req.url ?? '/', `http://${req.headers.host}`);
      if (!url.pathname.startsWith('/api/')) {
        if (url.pathname === '/favicon.ico') { res.writeHead(204); res.end(); return; }
        if (url.pathname === '/kernel' || url.pathname === '/kernel.html') {
          res.writeHead(302, { Location: '/director' }); res.end(); return;
        }
        const assets: Record<string,[string,string]> = { '/play':['play.html','text/html'], '/play.html':['play.html','text/html'], '/play.js':['play.js','text/javascript'], '/play.css':['play.css','text/css'] };
        assets['/']=['build.html','text/html'];
        assets['/build']=['build.html','text/html'];
        assets['/build.html']=['build.html','text/html'];
        assets['/build.js']=['build.js','text/javascript'];
        assets['/build-templates.js']=['build-templates.js','text/javascript'];
        assets['/build.css']=['build.css','text/css'];
        // Kernel Lab：隔离沙盒机制实验台
        assets['/kernel-lab']=['kernel-lab.html','text/html'];
        assets['/kernel-lab.html']=['kernel-lab.html','text/html'];
        assets['/kernel-lab.js']=['kernel-lab.js','text/javascript'];
        assets['/kernel-lab.css']=['kernel-lab.css','text/css'];
        // 旧节点画布：已退出主导航，仅经 /orchestrate、/legacy-canvas 访问
        assets['/orchestrate']=['canvas.html','text/html'];
        assets['/legacy-canvas']=['canvas.html','text/html'];
        assets['/canvas']=['build.html','text/html'];
        assets['/canvas.html']=['canvas.html','text/html'];
        assets['/canvas.js']=['canvas.js','text/javascript'];
        assets['/canvas-layout.js']=['canvas-layout.js','text/javascript'];
        assets['/canvas.css']=['canvas.css','text/css'];
        assets['/nav.css']=['nav.css','text/css'];
        assets['/memory']=['memory.html','text/html'];
        assets['/memory.html']=['memory.html','text/html'];
        assets['/memory.js']=['memory.js','text/javascript'];
        assets['/memory.css']=['memory.css','text/css'];
        assets['/timeline']=['timeline.html','text/html'];
        assets['/timeline.html']=['timeline.html','text/html'];
        assets['/timeline.js']=['timeline.js','text/javascript'];
        assets['/timeline.css']=['timeline.css','text/css'];
        assets['/contrast']=['contrast.html','text/html'];
        assets['/contrast.html']=['contrast.html','text/html'];
        assets['/contrast.js']=['contrast.js','text/javascript'];
        assets['/contrast.css']=['contrast.css','text/css'];
        assets['/cinema']=['cinema.html','text/html'];
        assets['/cinema.html']=['cinema.html','text/html'];
        assets['/cinema.js']=['cinema.js','text/javascript'];
        assets['/cinema.css']=['cinema.css','text/css'];
        assets['/director']=['director.html','text/html'];
        assets['/director.html']=['director.html','text/html'];
        assets['/director.js']=['director.js','text/javascript'];
        assets['/director.css']=['director.css','text/css'];
        // 图片资产目录：/assets/<file>，白名单扩展名 + 不含路径分隔符，防目录穿越
        const assetFile = url.pathname.match(/^\/assets\/([\w.-]+\.(?:png|jpg|jpeg|webp|svg))$/);
        if (assetFile) {
          if (req.method !== 'GET') { res.writeHead(405); res.end(); return; }
          const fileName = assetFile[1]!;
          const imageMime = fileName.endsWith('.png') ? 'image/png'
            : fileName.endsWith('.webp') ? 'image/webp'
            : fileName.endsWith('.svg') ? 'image/svg+xml'
            : 'image/jpeg';
          res.writeHead(200, { 'Content-Type': imageMime, 'Cache-Control': 'no-cache',
            'Content-Security-Policy':"default-src 'self'; img-src 'self' data:; frame-ancestors 'none'", 'X-Content-Type-Options':'nosniff' });
          res.end(await fs.readFile(path.join(projectRoot, 'apps/lab-web', 'assets', fileName))); return;
        }
        const asset = assets[url.pathname];
        if (!asset || req.method !== 'GET') { res.writeHead(404); res.end(); return; }
        res.writeHead(200, { 'Content-Type':`${asset[1]}; charset=utf-8`, 'Cache-Control':'no-cache',
          'Content-Security-Policy':"default-src 'self'; script-src 'self'; worker-src blob:; style-src 'self'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'self'; base-uri 'none'", 'X-Content-Type-Options':'nosniff' });
        res.end(await fs.readFile(path.join(projectRoot, 'apps/lab-web', asset[0]))); return;
      }
      if (url.pathname === '/api/bootstrap' && req.method === 'GET') {
        let draft = await defaultDraft();
        try { draft = await readJson<Draft>(path.join(dataRoot,'draft.json')); } catch { /* default */ }
        send({ token:session, draft, stages, settings:{ endpoint:runtime.settings.endpoint, model:runtime.settings.model, hasKey:!!runtime.settings.apiKey } }); return;
      }
      const token = req.headers['x-lab-token'];
      if (typeof token !== 'string' || token.length !== session.length || !timingSafeEqual(Buffer.from(token), Buffer.from(session))) return send({error:'会话已失效，请刷新页面'},403);
      const route = url.pathname;
      if (req.method === 'GET') {
        if(route==='/api/kernel/state'){send(kernelState);return;}
        if(route==='/api/kernel/redteam'){send(runRedTeam());return;}
        if(route==='/api/kernel/contrast'){send(buildContrast());return;}
        if(route==='/api/kernel/replay'){send(buildReplayReport());return;}
        if(route==='/api/kernel/cinema'){send(buildCinema());return;}
        if(route==='/api/kernel/spec'){send(currentSpec);return;}
        if(route==='/api/kernel/config'){send(currentKernelConfig);return;}
        if(route==='/api/extensions'){
          send({ references: REFERENCE_SOURCE, modules: extensionRegistry.list() }); return;
        }
        if(route==='/api/kernel/specs'){
          const userNames = await fs.readdir(specsDir).catch(()=>[] as string[]);
          const userRows = [];
          for(const name of userNames.filter(n=>n.endsWith('.json'))){
            try{
              const sp = await readJson<ScenarioSpec>(path.join(specsDir,name));
              userRows.push({id:sp.id, title:sp.meta.title, builtin:false});
            }catch{ /* 忽略非法文件 */ }
          }
          const rows = [
            {id:floatingLanternSpec.id, title:floatingLanternSpec.meta.title, builtin:true},
            ...userRows.filter(u=>u.id!==floatingLanternSpec.id),
          ];
          send(rows); return;
        }
        if(route==='/api/assets'){
          const names = await fs.readdir(assetsDir).catch(()=>[] as string[]);
          send(names.filter((n)=>/\.(png|jpg|jpeg|webp|svg)$/i.test(n))); return;
        }
        if(route==='/api/canvas/defaults'){send(await canvasDefaults());return;}
        if(route==='/api/canvas/graphs'){send(await listGraphs());return;}
        if(route==='/api/canvas/package'){const graphId=url.searchParams.get('graphId');const graph=(await listGraphs()).find(item=>item.id===graphId);if(!graph)throw new Error('场景画布不存在');send(compileScenarioPackage(graph));return;}
        if(route==='/api/canvas/runs'){send(await listCanvasRuns());return;}
        const canvasEvents=route.match(/^\/api\/canvas\/runs\/([\w-]+)\/events$/);
        if(canvasEvents){
          res.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache','Connection':'keep-alive','X-Accel-Buffering':'no'});
          let closed=false; let last=''; let timer: NodeJS.Timeout|undefined;
          const cleanup=()=>{if(closed)return;closed=true;if(timer)clearInterval(timer);};
          req.on('close',cleanup);
          const emit=async()=>{
            if(closed)return;
            try{
              const current=await getCanvasRun(canvasEvents[1]!);
              const signature=`${current.status}:${current.cursor}:${current.trace?.length??0}:${current.error??''}`;
              if(signature!==last){last=signature;res.write(`event: run\ndata: ${JSON.stringify(current)}\n\n`);}
              if(['completed','failed','interrupted','stopped'].includes(current.status)){cleanup();res.end();}
            }catch{cleanup();res.end();}
          };
          timer=setInterval(emit,250); await emit(); return;
        }
        const canvasRun=route.match(/^\/api\/canvas\/runs\/([\w-]+)$/);
        if(canvasRun){send(await getCanvasRun(canvasRun[1]!));return;}
        if (route === '/api/runs') { send((await listRuns()).map(r=>brief(runtime.runs.get(r.id)??r))); return; }
        if (route === '/api/default') { send(await defaultDraft()); return; }
        if (route === '/api/versions') {
          const root = path.join(dataRoot,'versions'); const names = await fs.readdir(root).catch(()=>[] as string[]);
          const result = []; for (const name of names) { const item = await readJson<any>(path.join(root,name)); result.push({id:item.id,name:item.draft.name,createdAt:item.createdAt}); }
          send(result.reverse()); return;
        }
        const version = route.match(/^\/api\/versions\/([\w-]+)$/);
        if (version) { send(await readJson(path.join(dataRoot,'versions',safeId(version[1]!) + '.json'))); return; }
        const run = route.match(/^\/api\/runs\/([\w-]+)$/);
        if (run) { send(await runtime.get(run[1]!)); return; }
      }
      if (req.method === 'POST') {
        const input = await body(req);
        if(route==='/api/kernel/turn'){
          if(typeof input.input!=='string'||!input.input.trim()) throw new Error('请输入要做的事');
          if(input.mode==='graph'){
            const graph = await runGraphTurn({...runtime.settings}, kernelState, input.input, currentKernelConfig, AbortSignal.timeout(120000), undefined, extraValidate);
            const accepted = graph.turns.filter((t)=>t.status==='accepted');
            const last = accepted[accepted.length-1] ?? graph.turn;
            const checks = explainTurn(kernelState, last.proposal, last);
            if(last.status==='accepted') kernelState = last.state;
            const turns = graph.turns.map((t)=> t.status==='rejected'
              ? { status:t.status, revision:t.revision, proposal:t.proposal, errorCode:t.errorCode, message:t.message }
              : { status:t.status, revision:t.revision, proposal:t.proposal });
            send({...last, checks, turns, graphTrace: graph.trace}); return;
          }
          const live = await playKernelTurn({...runtime.settings}, kernelState, input.input, currentKernelConfig, AbortSignal.timeout(120000), extraValidate);
          const checks = explainTurn(kernelState, live.proposal, live);
          if(live.status==='accepted') kernelState = live.state;
          send({...live, checks}); return;
        }
        if(route==='/api/kernel/reset'){
          kernelState = createWorldState(buildWorldFromSpec(currentSpec));
          send({ok:true, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/perception'){
          const actorId = String(input.actorId ?? '');
          if(!actorId) throw new Error('缺少 actorId');
          if(!currentSpec.actors.some((a)=>a.id===actorId)) throw new Error('未知角色');
          const perception = input.perception as PerceptionPolicy;
          const spec: ScenarioSpec = {
            ...currentSpec,
            actors: currentSpec.actors.map((a)=>
              a.id===actorId ? {...a, perception} : a),
          };
          // applySpec 经 validateScenarioSpec 校验（含引用完整性），再重建世界、开启新局
          applySpec(spec);
          send({ok:true, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/load-demo'){
          kernelState = buildDemoWorld();
          send({ok:true, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/scripted-reject'){
          const live = runScriptedRejection(kernelState);
          const checks = explainTurn(kernelState, live.proposal, live);
          send({...live, checks}); return;
        }
        if(route==='/api/kernel/move'){
          if(typeof input.sceneId!=='string'||!input.sceneId.trim()) throw new Error('请选择要前往的地点');
          kernelState = movePlayerToScene(kernelState, input.sceneId);
          send({ok:true, revision:kernelState.revision, playerLocationId:kernelState.playerLocationId}); return;
        }
        if(route==='/api/kernel/load-spec'){
          if(input.spec && typeof input.spec==='object'){
            applySpec(input.spec as ScenarioSpec);
          } else if(typeof input.specId==='string'){
            let found: ScenarioSpec | null =
              input.specId===floatingLanternSpec.id ? floatingLanternSpec : null;
            if(!found){
              found = await readJson<ScenarioSpec>(
                path.join(specsDir, safeId(input.specId)+'.json')).catch(()=>null);
            }
            if(!found) throw new Error('未找到该场景：'+input.specId);
            applySpec(found);
          } else {
            throw new Error('请提供 spec 对象或 specId');
          }
          send({ok:true, specId:currentSpec.id, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/save-spec'){
          if(!input.spec || typeof input.spec!=='object') throw new Error('缺少要保存的 spec');
          const spec = input.spec as ScenarioSpec;
          validateScenarioSpec(spec);
          const specId = safeId(spec.id);
          await atomicJson(path.join(specsDir, specId+'.json'), spec);
          currentSpec = spec;
          kernelState = createWorldState(buildWorldFromSpec(spec));
          send({ok:true, specId:currentSpec.id, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/config'){
          if(!input.config || typeof input.config!=='object') throw new Error('缺少内核配置');
          const cfg = input.config as KernelConfig;
          validateKernelConfig(cfg);
          currentKernelConfig = cfg;
          // 配置在一局运行中固定；应用新配置即开启新局，重置到 r0
          kernelState = createWorldState(buildWorldFromSpec(currentSpec));
          send({ok:true, id:currentKernelConfig.id, revision:kernelState.revision}); return;
        }
        if(route==='/api/kernel/config-reset'){
          currentKernelConfig = defaultKernelConfig();
          kernelState = createWorldState(buildWorldFromSpec(currentSpec));
          send({ok:true, config:currentKernelConfig, revision:kernelState.revision}); return;
        }
        if(route==='/api/extensions'){
          if(typeof input.id!=='string'||!input.id.trim()) throw new Error('请提供扩展 id');
          if(typeof input.name!=='string'||!input.name.trim()) throw new Error('请提供扩展名称');
          if(typeof input.source!=='string'||!input.source.trim()) throw new Error('请提供扩展源码');
          if(!ALL_EXTENSION_POINTS.includes(input.point)) throw new Error('扩展点非法');
          const saved = extensionRegistry.upsert(createExtensionModule({
            id: input.id,
            name: input.name,
            point: input.point as ExtensionPoint,
            source: input.source,
            ...(typeof input.description==='string' ? { description: input.description } : {}),
          }));
          send({ok:true, module:saved}); return;
        }
        if(route==='/api/kernel/validate'){
          if(!input.spec || typeof input.spec!=='object') throw new Error('缺少要校验的 spec');
          try {
            validateScenarioSpec(input.spec as ScenarioSpec);
            send({ok:true}); return;
          } catch(e){
            send({ok:false, error: e instanceof Error ? e.message : String(e)}); return;
          }
        }
        if(route==='/api/assets'){
          if(typeof input.filename!=='string'||!/^[\w.-]+\.(png|jpg|jpeg|webp|svg)$/i.test(input.filename))
            throw new Error('文件名不合法：仅允许字母数字/下划线/连字符 + 图片扩展名');
          if(typeof input.data!=='string'||!input.data.trim()) throw new Error('缺少文件内容');
          const b64 = input.data.includes(',') ? input.data.split(',')[1] : input.data;
          const buf = Buffer.from(b64, 'base64');
          if(!buf.length) throw new Error('文件内容为空');
          await fs.writeFile(path.join(assetsDir, input.filename), buf);
          send({ok:true, filename:input.filename, bytes:buf.length}); return;
        }
        if(route==='/api/canvas/graph'){send(await saveGraph(input.graph));return;}
        if(route==='/api/canvas/run'){send(await createCanvasRun(input.graph,!!input.fresh));return;}
        if(route==='/api/canvas/advance'){send(await advanceCanvas(input.runId,input.mode,{...runtime.settings},input.profile==='play'?'play':'research'));return;}
        if (route === '/api/check') { send(await checkDraft(input.draft)); return; }
        if (route === '/api/draft') {
          const checked = await checkDraft(input.draft);
          if (!checked.ok) return send({error:checked.diagnostics.join('\n')},400);
          const version = {id:id(),createdAt:new Date().toISOString(),draft:input.draft};
          await atomicJson(path.join(dataRoot,'draft.json'),input.draft);
          await atomicJson(path.join(dataRoot,'versions',version.id+'.json'),version); send(version); return;
        }
        if (route === '/api/settings') {
          if (typeof input.endpoint !== 'string' || typeof input.model !== 'string') throw new Error('请填写模型地址和名称');
          if (input.endpoint) { const u = new URL(input.endpoint); if (!['https:','http:'].includes(u.protocol) || u.username || u.password || u.search) throw new Error('请输入无凭证的完整 HTTP(S) 接口地址'); }
          runtime.settings.endpoint = input.endpoint.trim(); runtime.settings.model = input.model.trim();
          if (input.clearKey) runtime.settings.apiKey = '';
          else if (typeof input.apiKey === 'string' && input.apiKey.trim()) runtime.settings.apiKey = input.apiKey.trim();
          await atomicJson(settingsFile, {endpoint:runtime.settings.endpoint,model:runtime.settings.model});
          send({endpoint:runtime.settings.endpoint,model:runtime.settings.model,hasKey:!!runtime.settings.apiKey}); return;
        }
        if (route === '/api/runs') { send(await runtime.create(input.draft)); return; }
        if (route === '/api/probe') {
          if (!stages.includes(input.stage)) throw new Error('未知阶段');
          send(await runtime.probe(input.draft,input.stage,input.sourceRunId)); return;
        }
        if (route === '/api/batch') { send(await runtime.batch(input.draft,input.repeats,input.ablation)); return; }
        if (route === '/api/batch/stop') {
          for (const run of await listRuns()) if (run.batchId === input.batchId) await runtime.pause(run.id,true);
          send({ok:true}); return;
        }
        const command = route.match(/^\/api\/runs\/([\w-]+)\/(advance|pause|stop|branch|replay)$/);
        if (command) {
          const runId = command[1]!; const action = command[2];
          if (action === 'advance') {
            if (!['stage','turn','all'].includes(input.mode)) throw new Error('未知执行方式');
            const run = await runtime.get(runId);
            if (['completed','failed','stopped','interrupted'].includes(run.status)) throw new Error('运行已结束，请新建或分叉');
            runtime.launch(runId,input.mode); send({ok:true}); return;
          }
          if (action === 'pause' || action === 'stop') { send(await runtime.pause(runId,action==='stop')); return; }
          if (action === 'branch') { send(await runtime.branch(runId,Number(input.turn),input.draft)); return; }
          if (action === 'replay') { send(await runtime.replay(runId)); return; }
        }
      }
      send({error:'接口不存在'},404);
    } catch (e) { if (!res.headersSent) send({error:(e as Error).message},400); else res.end(); }
  });
  return {server,runtime};
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.NARRATIVE_LAB_PORT ?? 4317);
  const {server,runtime} = await createLabServer();
  server.listen(port,'127.0.0.1',()=>console.log(`Narrative Kernel Lab: http://127.0.0.1:${port}\nData: ${dataRoot}`));
  for (const signal of ['SIGINT','SIGTERM'] as const) process.on(signal,()=>{
    for (const controller of runtime.controllers.values()) controller.abort();
    server.close(()=>process.exit(0));
  });
}
