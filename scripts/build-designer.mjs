// Build a standalone local rule simulator. No project files, settings, or saved tests
// are included. Keep the evaluator and validation in sync with the Node application.
import fs from 'node:fs/promises';
import {stripTypeScriptTypes} from 'node:module';
import {recall} from '../src/kernel/recall.js';
import {memoryIssues} from '../src/experiments/dialogue-regression.ts';

const read=relative=>fs.readFile(new URL('../'+relative,import.meta.url),'utf8');
const [html,nav,css,client,validators]=await Promise.all(['apps/lab-web/designer.html','apps/lab-web/nav.css',
  'apps/lab-web/designer.css','apps/lab-web/designer.js','src/experiments/memory-design.ts'].map(read));
const source=stripTypeScriptTypes(validators);
const fn=name=>{
  const from=source.indexOf('function '+name+'('), to=source.indexOf('\n}',from);
  if(from<0||to<0)throw Error('Missing function: '+name);
  return source.slice(from,to+2);
};
function simulateProbe(p,index,policy){
  validateProbe(p);
  const id='probe-'+index;
  const cast=p.names.map((name,i)=>({id:'person'+i,name:name.trim(),expect:p.expected[i],present:p.present[i],now:p.present[i]}));
  const presentActorIds=cast.filter(a=>a.present).map(a=>a.id);
  const eventLog=Array.from({length:p.gap+1},(_,i)=>({
    eventId:'e'+i,revision:i+1,kind:'dialogue',primaryActorId:cast[0].id,public:false,summary:i?'已更新。':'收到。',
    conversation:{presentActorIds,scope:i?'scene':p.scope,input:i?(p.messages?.[i-1]??'进度记录 '+i):p.line}
  }));
  const actors=cast.map(a=>({actorId:a.id,memoryEventIds:eventLog.filter(e=>a.present&&
    (a.id===e.primaryActorId||e.conversation.scope==='scene')).map(e=>e.eventId)}));
  const rows=actors.map(({actorId,memoryEventIds},i)=>{
    const {data,items}=recall({state:{eventLog,actors},actorId,playerInput:p.query},policy);
    const recorded=memoryEventIds.includes('e0');
    const entry=data.find(d=>d.revision===1&&d.playerInput===p.line)??null;
    const issues=memoryIssues(p.expected[i],recorded,recorded,!!entry);
    return {id:actorId,included:!!entry,recorded,written:recorded,issues,entry,entryCount:data.length,
      entries:data,audit:items,uncertain:false,reason:items[0].reason};
  });
  return {id,title:p.title,cast,query:p.query,scope:p.scope,speaker:cast[0].name,input:p.line,end:p.gap+1,
    result:{status:rows.some(r=>r.issues.length)?'fail':'pass',rows}};
}
async function labApi(route,{policy,tests}){
  if(route!=='/api/design/test')throw Error('离线版仅支持记忆规则测试。');
  if(!Array.isArray(tests)||!tests.length||tests.length>12)throw Error('每组需要 1 到 12 条测试。');
  const settings=normalizePolicy(policy);
  return {arch:{memoryModules:[{id:'episodic_events',retrieveCode:'const policy = '+JSON.stringify(settings,null,2)+';\n'+recall.toString()}]},
    cases:tests.map((p,index)=>simulateProbe(p,index,settings))};
}
const script=[fn('bounded'),fn('validateProbe'),fn('normalizePolicy'),recall,memoryIssues,simulateProbe,labApi,
  client.replace("import { labApi } from './shared-nav.js';","")].join('\n');
const built=html.replace('<html lang="zh-CN">','<html lang="zh-CN" data-theme="light" data-portable>')
  .replace(/<script src="\/theme.js"[\s\S]*?<\/head>/,()=>`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<style>${nav}\n${css}\n.k-header{display:flex!important;justify-content:space-between}.k-header .header-actions{font-size:13px;color:var(--dim)}</style></head>`)
  .replace(/<nav class="app-nav".*?<\/nav><div class="header-actions"><\/div>/,'<div class="header-actions">离线记忆设计台</div>')
  .replace(/<aside class="foot">[\s\S]*?<\/aside>/,'<aside class="foot">仅在本机模拟对话写入，运行与完整版相同的读取规则。可导出方案与测试，在完整版中复测。不会调用 AI。</aside>')
  .replace('<script type="module" src="/designer.js"></script>',()=>'<script type="module">\n'+script+'\n</script>');
if(/(?:href|src)="\//.test(built)||built.includes('浮灯驿'))throw Error('Unexpected dependency on lab assets');
const dir=new URL('../output/release/',import.meta.url);
await fs.mkdir(dir,{recursive:true});
await fs.writeFile(new URL('Kernel-Lab.html',dir),built);
console.log('Offline designer:',built.length,'characters');
