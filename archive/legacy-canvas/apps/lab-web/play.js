let token='';
let graph=null;
let activeRun=null;
let busy=false;
let resetNext=false;
let transcript=[];

const $=id=>document.getElementById(id);
async function api(route,data){
  const r=await fetch(route,{method:data?'POST':'GET',headers:{'Content-Type':'application/json','X-Lab-Token':token},...(data?{body:JSON.stringify(data)}:{})});
  const value=await r.json();
  if(!r.ok)throw new Error(value.error||'请求失败');
  return value;
}
function esc(value){return String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function cleanText(value){
  return String(value??'')
    .replace(/&#x([0-9a-f]+);/gi,(_,hex)=>String.fromCodePoint(parseInt(hex,16)))
    .replace(/&#(\d+);/g,(_,code)=>String.fromCodePoint(Number(code)))
    .replace(/^\s*\*{1,2}WORLD\s*\*{1,2}\s*/i,'')
    .trim();
}
function notice(text,error=false){$('notice').textContent=text;$('notice').classList.toggle('error',error);}
function inputNode(){return graph?.nodes.find(n=>n.type==='input'&&n.scope==='system')||graph?.nodes.find(n=>n.type==='input');}
function outputNode(){return graph?.nodes.find(n=>n.type==='output'&&n.scope==='system')||graph?.nodes.find(n=>n.type==='output');}
function worldNode(){return graph?.nodes.find(n=>n.type==='world');}
function actors(){return [...new Set((graph?.nodes||[]).filter(n=>n.scope!=='system'&&n.npc).map(n=>n.npc))];}
function graphLabel(g){return g?.name||'未命名系统';}
function readStored(){try{return JSON.parse(localStorage.getItem('play-state')||'null');}catch{return null;}}
function writeStored(){try{localStorage.setItem('play-state',JSON.stringify({graphId:graph?.id,transcript}));}catch{}}
function renderGraph(){
  const world=worldNode()?.config?.world||{};
  $('scene-title').textContent=graphLabel(graph);
  $('scene-summary').textContent=world.地点?`${world.地点} · ${world.时间||'当前时刻'}`:'系统示例已加载，可以开始行动。';
  $('actors').innerHTML=actors().map(name=>`<div class="actor"><span class="actor-dot"></span><div>${esc(name)}<small>NPC 私有记忆</small></div></div>`).join('')||'<p class="muted">画布中还没有 NPC。</p>';
  const director=graph?.nodes.find(n=>n.type==='director');
  $('director-note').textContent=director?.config?.prompt||'当前系统没有剧情导演节点。';
  $('scene-actors').innerHTML=actors().map((name,index)=>`<div class="stage-actor actor-${index%4}" data-actor="${esc(name)}"><div class="avatar"><span class="avatar-head"></span><span class="avatar-body"></span></div><span class="actor-name">${esc(name)}</span></div>`).join('');
}
function renderScene(){
  const latest=[...transcript].reverse().find(item=>item.role==='world'&&item.speaker);
  const bubble=$('scene-bubble');
  if(!latest){bubble.hidden=true;return;}
  bubble.hidden=false;bubble.textContent=cleanText(latest.text);bubble.dataset.speaker=latest.speaker;bubble.setAttribute('aria-label',`${latest.speaker}：${cleanText(latest.text)}`);
  const active=document.querySelector(`.stage-actor[data-actor="${CSS.escape(latest.speaker.split('、')[0])}"]`);
  if(active){bubble.style.left=`${active.offsetLeft+active.offsetWidth/2}px`;}
  document.querySelectorAll('.stage-actor').forEach(actor=>actor.classList.toggle('speaking',latest.speaker.split('、').includes(actor.dataset.actor)));
}
function renderTranscript(){
  const log=$('story-log');
  if(!transcript.length){log.innerHTML='<div class="empty-story">输入一句话，开始测试这个叙事系统。</div>';renderScene();return;}
  log.innerHTML=transcript.map((item,index)=>`<article class="message ${item.role}"><span class="message-label">${esc(item.role==='player'?'玩家':item.speaker||'NPC')}</span><p>${esc(cleanText(item.text))}</p>${item.role==='player'?`<button class="edit-turn" data-edit-index="${index}" type="button">编辑并重演</button>`:''}</article>`).join('');
  log.scrollTop=log.scrollHeight;
  $('turn-count').textContent=`第 ${transcript.filter(item=>item.role==='player').length} 回合`;
  renderScene();
}
async function runTurn(text,fresh){
  const node=inputNode();
  if(!node)throw new Error('当前画布没有输入节点');
  node.config.text=text;
  const run=await api('/api/canvas/run',{graph,fresh});
  const refresh=async()=>{
    try{
      const live=await api('/api/canvas/runs/'+encodeURIComponent(run.id));
      activeRun=live;renderTrace(live);
      const last=live.trace?.[live.trace.length-1];
      if(last&&live.status==='running'){
        const node=graph?.nodes.find(n=>n.id===last.node);
        notice(`正在执行：${node?.name||last.type}${last.npc?` · ${last.npc}`:''}`);
      }
    }catch{}
  };
  await refresh();
  const controller=new AbortController();
  let fallbackTimer;
  const streamRun=async()=>{
    const response=await fetch('/api/canvas/runs/'+encodeURIComponent(run.id)+'/events',{headers:{'X-Lab-Token':token},signal:controller.signal});
    if(!response.ok||!response.body)throw new Error('运行事件流不可用');
    const reader=response.body.getReader();const decoder=new TextDecoder();let buffer='';
    while(true){
      const part=await reader.read();
      if(part.done)break;
      buffer+=decoder.decode(part.value,{stream:true});
      const chunks=buffer.split('\n\n');buffer=chunks.pop()||'';
      for(const chunk of chunks){const line=chunk.split('\n').find(item=>item.startsWith('data: '));if(line){const live=JSON.parse(line.slice(6));activeRun=live;renderTrace(live);const last=live.trace?.[live.trace.length-1];if(last&&live.status==='running'){const node=graph?.nodes.find(n=>n.id===last.node);notice(`正在执行：${node?.name||last.type}${last.npc?` · ${last.npc}`:''}`);}}}
    }
  };
  const streamPromise=streamRun().catch(()=>{fallbackTimer=setInterval(refresh,500);});
  let completed;
  try{completed=await api('/api/canvas/advance',{runId:run.id,mode:'all',profile:'play'});}
  finally{controller.abort();if(fallbackTimer)clearInterval(fallbackTimer);await streamPromise;}
  activeRun=completed;
  if(completed.status==='failed')throw new Error(completed.error||'运行失败');
  return {run:completed,...outputResult(completed)};
}
function renderTrace(run){
  if(!run){$('world-state').textContent='尚未运行';$('memory-state').textContent='尚未运行';$('world-reasoning').textContent='尚未运行';$('npc-reasoning').textContent='尚未运行';$('director-reasoning').textContent='尚未运行';$('trace-list').innerHTML='<p class="muted">运行后显示节点执行、跳过和失败原因。</p>';return;}
  $('world-state').textContent=JSON.stringify(run.world||{},null,2);
  $('memory-state').textContent=JSON.stringify(run.memories||{},null,2);
  const find=type=>(run.trace||[]).find(entry=>entry.type===type&&!entry.error&&!entry.skipped);
  const director=find('director'),router=find('router');
  $('director-reasoning').textContent=director?.output?.plan?`目标：${director.output.plan.goal}\n建议：${director.output.plan.guidance}\n依据：${director.output.plan.reason}`:'本回合没有剧情导演结果';
  $('npc-reasoning').textContent=router?.output?.reason?`回应者：${router.output.responders?.join('、')||'无'}\n依据：${router.output.reason}`:'本回合没有 NPC 选择结果';
  $('world-reasoning').textContent=run.world?`已确认状态\n${JSON.stringify(run.world,null,2)}`:'本回合没有世界状态';
  $('run-state').textContent=run.status==='completed'?'已提交':run.status==='failed'?'执行失败':run.status;
  $('trace-list').innerHTML=(run.trace||[]).map(entry=>{
    const state=entry.error?'failed':entry.skipped?'skipped':'';
    const detail=entry.error||entry.skipped?.reason||entry.output?.text||entry.output?.plan?.guidance||entry.output?.reason||'';
    const node=graph?.nodes.find(n=>n.id===entry.node);
    return `<div class="trace-item ${state}"><strong>${esc(node?.name||entry.type)}${entry.npc?` · ${esc(entry.npc)}`:''}</strong><p>${esc(detail||'已完成')}</p></div>`;
  }).join('')||'<p class="muted">本回合没有节点记录。</p>';
}
function outputResult(run){
  const node=outputNode();
  const value=node&&run?.outputs?.[node.id];
  const trace=(run?.trace||[]).find(entry=>entry.node===node?.id);
  const speakers=[...new Set((trace?.inputs||[]).filter(input=>input.scope!=='system'&&input.npc&&input.value?.text&&!input.value?.skipped).map(input=>input.npc))];
  return {text:cleanText(value?.text||value?.plan?.guidance||value?.reason||'系统完成了这一回合，但没有面向玩家的文本输出。'),speaker:speakers.join('、')||'系统'};
}
async function loadGraphs(){
  const defaults=await api('/api/canvas/defaults');
  const saved=await api('/api/canvas/graphs');
  const stored=readStored();
  const requested=new URLSearchParams(location.search).get('graphId');
  const selected=saved.find(g=>g.id===requested)||saved.find(g=>g.id===stored?.graphId)||saved[0]||defaults.systemGraph;
  graph=structuredClone(selected);
  const options=[...(saved.length?saved:[]),...(!saved.length?[defaults.systemGraph]:[])];
  $('graph-picker').innerHTML=options.map(g=>`<option value="${esc(g.id)}">${esc(graphLabel(g))}</option>`).join('');
  $('graph-picker').value=graph.id;
  transcript=stored?.graphId===graph.id&&Array.isArray(stored.transcript)?stored.transcript:[];
  renderGraph();renderTranscript();renderTrace(null);
  await loadHistory();
}
async function loadHistory(){
  const rows=await api('/api/canvas/runs');
  $('run-picker').innerHTML='<option value="">运行记录</option>'+rows.map(row=>`<option value="${esc(row.id)}">${esc(row.name)} · ${esc(row.status)} · ${row.createdAt?new Date(row.createdAt).toLocaleString():''}</option>`).join('');
}
async function loadRun(id){
  if(!id)return;
  const run=await api('/api/canvas/runs/'+encodeURIComponent(id));
  graph=structuredClone(run.graph);activeRun=run;resetNext=false;
  const input=run.graph.nodes.find(n=>n.type==='input'&&n.scope==='system')||run.graph.nodes.find(n=>n.type==='input');
  const output=outputNode();
  const result=outputResult(run);
  transcript=input?.config?.text?[{role:'player',text:input.config.text},...(result.text?[{role:'world',speaker:result.speaker,text:result.text}]:[])]:[];
  renderGraph();renderTranscript();renderTrace(run);notice('已载入历史运行。编辑玩家回合后可以从这个回合重新演算。');
}
async function selectGraph(){
  const graphs=await api('/api/canvas/graphs');
  const next=graphs.find(g=>g.id===$('graph-picker').value);
  if(!next)return;
  graph=structuredClone(next);transcript=[];activeRun=null;resetNext=false;writeStored();renderGraph();renderTranscript();renderTrace(null);notice('已载入画布。现在进入 Play 运行同一套系统。');
}
async function sendTurn(event){
  event.preventDefault();
  if(busy)return;
  const field=$('player-input'),text=field.value.trim();
  if(!text){notice('先输入一个行动或问题。',true);field.focus();return;}
  if(!graph){notice('画布尚未载入。',true);return;}
  busy=true;$('send').disabled=true;$('reset-world').disabled=true;$('run-state').textContent='运行中';notice('正在让当前叙事系统处理这一回合…');
  try{
    const result=await runTurn(text,resetNext);
    transcript.push({role:'player',text},{role:'world',speaker:result.speaker,text:result.text});
    resetNext=false;field.value='';writeStored();renderTranscript();renderTrace(activeRun);notice('回合已提交。世界状态和角色记忆已写入当前画布。');
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    transcript.push({role:'player',text},{role:'world',text:`本回合未提交：${message}`});
    writeStored();renderTranscript();renderTrace(activeRun);notice(message,true);$('run-state').textContent='执行失败';
  }
  finally{busy=false;$('send').disabled=false;$('reset-world').disabled=false;}
}
async function editTurn(index){
  if(busy)return;
  const item=transcript[index];
  if(!item||item.role!=='player')return;
  const replacement=window.prompt('修改这一回合的玩家输入，然后从这里重新演算。',item.text)?.trim();
  if(!replacement||replacement===item.text)return;
  const playerInputs=transcript.filter(v=>v.role==='player').map(v=>v.text);
  const target=playerInputs.findIndex((_,i)=>transcript.filter(v=>v.role==='player')[i]===item);
  if(target<0)return;
  playerInputs[target]=replacement;
  busy=true;$('send').disabled=true;$('reset-world').disabled=true;$('run-state').textContent='重演中';notice(`正在从第 ${target+1} 回合重新演算…`);
  transcript=[];activeRun=null;renderTranscript();renderTrace(null);
  try{
    for(const [i,input] of playerInputs.entries()){
      const result=await runTurn(input,i===0);
      transcript.push({role:'player',text:input},{role:'world',speaker:result.speaker,text:result.text});
      renderTranscript();renderTrace(result.run);notice(`已重演 ${i+1}/${playerInputs.length} 回合…`);
    }
    resetNext=false;writeStored();notice('历史回合已修改，并从初始世界完成重演。');
  }catch(error){
    const message=error instanceof Error?error.message:String(error);
    transcript.push({role:'world',text:`重演在第 ${transcript.filter(v=>v.role==='player').length+1} 回合停止：${message}`});
    writeStored();renderTranscript();notice(message,true);$('run-state').textContent='重演失败';
  }finally{busy=false;$('send').disabled=false;$('reset-world').disabled=false;}
}
function resetWorld(){
  if(busy)return;
  resetNext=true;transcript=[];activeRun=null;writeStored();renderTranscript();renderTrace(null);$('run-state').textContent='待开始';notice('下一次发送将从画布初始世界和初始记忆开始。');
}
async function boot(){
  try{const init=await api('/api/bootstrap');token=init.token;await loadGraphs();notice('已连接。Build 修改画布后，回到 Play 重新载入系统。');}
  catch(error){notice(error.message,true);}
}
$('composer').addEventListener('submit',sendTurn);
$('story-log').addEventListener('click',event=>{const button=event.target.closest('[data-edit-index]');if(button)editTurn(Number(button.dataset.editIndex));});
$('reset-world').addEventListener('click',resetWorld);
$('graph-picker').addEventListener('change',()=>selectGraph().catch(error=>notice(error.message,true)));
$('run-picker').addEventListener('change',()=>loadRun($('run-picker').value).catch(error=>notice(error.message,true)));
boot();
