import { labApi, subscribeLabSync, openSettingsModal } from './shared-nav.js';
import { localProposal } from './local-turn.js';
import { sceneActions } from './lantern-actions.js';

const $=id=>document.getElementById(id);
const el=(tag,text,cls)=>{const n=document.createElement(tag);if(text!=null)n.textContent=text;if(cls)n.className=cls;return n;};
const existing=(tag,children,cls)=>{const n=el(tag,null,cls);n.append(...children);return n;};
const btn=(text,fn,cls)=>{const b=el('button',text,cls);b.type='button';b.onclick=fn;return b;};
const aLink=(text,href)=>{const a=el('a',text);a.href=href;return a;};
const imgSrc=file=>'/assets/'+encodeURIComponent(file);
const head=(s,h='')=>existing('div',[el('b',s),el('span',h)],'head');
const row=(s,h='',cls='')=>existing('div',[el('b',s),el('span',h,cls)],'row');
const box=(...parts)=>existing('div',parts,'block');
const json=v=>el('pre',typeof v==='string'?v:JSON.stringify(v,null,2));
function details(label,...rest){return existing('details',[el('summary',label),...rest]);}
const notice=(s,kind='')=>{$('status').textContent=s;$('status').className=kind;};
let world, spec, arch, historyData=[], last, actor='', tab='world', selectedNode, hasKey=false, busy=true;
let messages=[],cursor=0;
let counter=0, seq=0, deferred=false, temporary=null;
const name=id=>id==='player'?'玩家':id==='environment'?'环境':spec.actors.find(a=>a.id===id)?.name||spec.scenes.find(s=>s.id===id)?.name||id;
const ids=()=>world.activeScene?.presentActorIds||[];
const goals=()=>world.attractors??[];
const allNodes=()=>[...arch.memoryModules,...arch.pipelineNodes];
const visible=e=>e.kind!=='player_input'&&(e.public||[...e.witnessIds,...e.audienceIds].includes('player'));
const labels={actor_turn:'角色演绎',context_assembler:'组装上下文',router:'选角',director:'群像导演',validator:'因果校验',committer:'原子提交',reflector:'回合反思',world_pulse:'世界时钟',world_director:'世界导演',offscreen_agent:'场外行动'};
const factNames={floodImminent:'急汛逼近',chestSealed:'银匣封存',chestEmpty:'银匣已空',silverAssayed:'灯银已验',truthRevealed:'真相揭晓',councilSummoned:'鸣钟召集',floodUrgency:'汛情'};
const titleGoal=id=>spec.attractors?.find(a=>a.id===id)?.name||id;
const checks=list=>(list??[]).map(c=>details(c.label+' · '+({pass:'通过',fail:'驳回',skip:'跳过',warn:'警告'}[c.status]||c.status),el('p',c.detail||c.code)));
const eventLine=e=>e.summary.replace(/^玩家来到「([^」]+)」/u,(_,id)=>'玩家来到「'+name(id)+'」');
const describe=s=>String(s).replace(/(?:actor|player|location):([\w.-]+)/g,(_,id)=>name(id));
const changes=list=>(list??[]).map(d=>el('p',describe(d.summary||String(d))));
function highlight(){
  document.querySelectorAll('.person').forEach(b=>b.classList.toggle('chosen',b.dataset.id===actor&&tab==='actor'));
  document.querySelectorAll('#network button').forEach(b=>b.classList.toggle('on',tab==='node'&&b.dataset.id===selectedNode));
}
function view(next,scroll=false){
  tab=next;
  for(const b of $('drawer-tabs').children){b.classList.toggle('on',b.dataset.tab===tab);b.setAttribute('aria-pressed',b.dataset.tab===tab);}
  highlight();inspect();
  if(scroll&&innerWidth<=850)document.querySelector('.inspector').scrollIntoView({block:'start'});
}
function pickActor(id){
  actor=id;view('actor',true);
}
function portraits(){
  const list=el('div');list.id='actor-list';
  for(const x of spec.actors){
    const avatar=el('span',null,'avatar');avatar.style.backgroundImage=`url("${imgSrc(x.portrait)}")`;
    const b=btn('',()=>pickActor(x.id),x.id===actor&&tab==='actor'?'on':'');
    const st=world.actors.find(a=>a.actorId===x.id);
    b.append(avatar,el('b',x.name));if(ids().length!==spec.actors.length)b.append(el('small',ids().includes(x.id)?'在场':name(st?.locationId),ids().includes(x.id)?'good':''));b.title=x.name+' · '+name(st?.locationId);b.dataset.actor=x.id;
    list.append(b);
  }
  return list;
}
function showMessage(entry){
  $('who').textContent=entry?.who||'';
  $('line').textContent=entry?.line||'';
  $('line').title=$('line').textContent;
  $('next-beat').hidden=messages.length<2;
  $('next-beat').textContent=(cursor+1)+' / '+messages.length+' ›';
}
$('next-beat').onclick=()=>{if(messages.length){cursor=(cursor+1)%messages.length;temporary=messages[cursor];showMessage(temporary);}};
function drawScene(){
  const scene=spec.scenes.find(s=>s.id===world.playerLocationId)??spec.scenes[0];
  $('project').textContent=spec.meta.title;$('revision').textContent='r'+world.revision;
  $('place').textContent=scene.name;$('clock').textContent='第 '+world.tick+' 刻';
  const img=$('backdrop');if(img.getAttribute('src')!==imgSrc(scene.background))img.src=imgSrc(scene.background);img.alt=scene.name;
  const actors=ids().map(id=>spec.actors.find(a=>a.id===id)).filter(Boolean);
  const layer=$('characters');
  const signature=JSON.stringify(actors.map(x=>[x.id,x.portrait,x.name]));
  if(layer.dataset.cast!==signature){
    layer.dataset.cast=signature;
    layer.replaceChildren(...actors.map((x,i)=>{
      const b=btn('',()=>pickActor(x.id),'person');b.dataset.id=x.id;
      const portrait=el('img');portrait.src=imgSrc(x.portrait);portrait.alt='';
      b.title='查看'+x.name+'的状态';b.append(el('span',x.name),portrait);
      b.style.animationDelay=i*45+'ms';return b;
    }));
  }
  const ev=world.eventLog.findLast(e=>visible(e)&&(!e.locationId||e.locationId===scene.id||e.public));
  const speak=temporary|| (ev&&ev.locationId===scene.id?{who:name(ev.primaryActorId),line:eventLine(ev)}:null);
  showMessage(speak||{line:scene.intro||scene.name});
  const nav=$('places');
  nav.replaceChildren(...spec.scenes.map(s=>{
    const b=btn(s.name,()=>travel(s.id));b.dataset.place=s.id;
    const n=world.actors.filter(a=>a.locationId===s.id).length;
    if(n)b.append(el('small',n));
    b.title=`${s.name} · ${n} 人`;b.disabled=s.id===scene.id;if(b.disabled)b.className='here';return b;
  }));
  const active=nav.querySelector('.here');
  if(active)nav.scrollLeft=Math.max(0,active.offsetLeft-nav.offsetLeft-nav.clientWidth/2+active.offsetWidth/2);
  const old=$('scope').value;
  $('scope').replaceChildren(new Option('在场所有人',''),...ids().map(id=>new Option('私聊 · '+name(id),id)));
  if(old&&ids().includes(old))$('scope').value=old;
  else if(old&&$('input').value){$('scope').add(new Option('原对象已离场',old));$('scope').value=old;}
  choices();
}
function choices(){
  const ai=$('mode').value==='ai', actions=[], id=$('scope').value||(ids().includes('alu')?'alu':ids()[0]);
  const suggest=(text,label)=>actions.push(btn(label,()=>{$('input').value=text;$('input').focus();notice('已填入，可以修改后执行。');}));
  if(!ai)for(const act of sceneActions(spec,world)){
    const b=btn(act.label,()=>act.sceneId?travel(act.sceneId):act.pulse?pulse():sendDraft(act.draft,'',''),'next');
    b.title='直接执行本地剧情动作，私聊设置仅用于下方输入';b.dataset.action='scene';actions.push(b);
  }
  if(id&&spec.id==='floating-lantern'){
    suggest(name(id)+'，昨夜你看见了什么？','问'+name(id)+'线索');
    suggest(name(id)+'，你愿意作证吗？','请人作证');
    if(!goals().some(g=>g.attractorId==='case_resolved'&&g.status==='satisfied'))suggest('直接结案吧','直接结案');
  }else if(id)suggest(name(id)+'，你是谁？','询问身份');
  else suggest('这里是哪里？','查看四周');
  $('choices').replaceChildren(...actions);
  $('input').placeholder=ai?'说出你的行动或对白…':'输入“你好”或选择预设对白，按 Enter 执行';
}
function graph(){
  const host=$('network'),nodes=allNodes();
  const groups=[],pos=new Map();
  const pipeline=arch.pipelineNodes, tickRoles=['world_pulse','offscreen_agent','world_director'];
  groups.push(...[0,2].map(start=>arch.memoryModules.slice(start,start+2)).filter(g=>g.length));
  for(let i=4;i<arch.memoryModules.length;i+=2)groups.push(arch.memoryModules.slice(i,i+2));
  const ungrouped=pipeline.filter(n=>!tickRoles.includes(n.role));
  for(let i=0;i<ungrouped.length;i++){
    const x=ungrouped[i],y=ungrouped[i+1];
    if(x.role==='director'&&y?.role==='actor_turn'&&!arch.edges.some(e=>e.from===x.id&&e.to===y.id||e.from===y.id&&e.to===x.id)) {groups.push([x,y]);i++;}
    else groups.push([x]);
  }
  const extra=pipeline.filter(n=>tickRoles.includes(n.role));
  for(let i=0;i<extra.length;i+=2)groups.push(extra.slice(i,i+2));
  // The graph follows actual saved connections, including disconnected nodes.
  const width=Math.max(host.parentElement.clientWidth,groups.length*123+12);
  const slot=(width-12)/groups.length,w=slot-31,h=host.clientHeight;
  host.style.width=width+'px';
  groups.forEach((g,i)=>g.forEach((n,j)=>pos.set(n.id,{x:6+slot*(i+.5),y:h/2+(g.length===1?0:(j?20:-20))})));
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');host.replaceChildren(svg);
  for(const e of arch.edges){
    const a=pos.get(e.from),b=pos.get(e.to);if(!a||!b)continue;
    const path=document.createElementNS(svg.namespaceURI,'path'),l=a.x+w/2,r=b.x-w/2;
    const route=b.x>a.x&&r-l<slot?`M${l} ${a.y} C${l+18} ${a.y},${r-18} ${b.y},${r} ${b.y}`:
       `M${l} ${a.y} Q${l+11} ${a.y} ${l+11} ${a.y-7} V12 Q${l+11} 5 ${l} 5 H${r} Q${r-11} 5 ${r-11} 12 V${b.y-7} Q${r-11} ${b.y} ${r} ${b.y}`;
    path.setAttribute('d',route);svg.append(path);
  }
  const ran=last?.openNodeTrace||[];
  const hits=[];
  for(const n of nodes){
    const p=pos.get(n.id),b=btn('',()=>{selectedNode=n.id;view('node',true);});
    const hit=ran.find(t=>t.nodeId===n.id||t.role===n.role&&t.nodeId?.startsWith('sim.'));
    if(hit)hits.push(n.id);
    const fail=last?.status==='rejected'&&n.role==='validator';
    const tint=!n.role?'#be9eea':tickRoles.includes(n.role)?'#91b9d8':['validator','committer'].includes(n.role)?'#79d4b3':'#eec07b';
    b.style.cssText=`left:${p.x}px;top:${p.y}px;width:${w}px;--hue:${tint}`;
    b.dataset.id=n.id;b.title=n.name+' · '+(n.enabled?'已启用':'已停用')+' · 查看节点';
    const short={episodic_events:'亲历事件',semantic_knowledge:'语义认知',commitments_mind:'承诺与动机',social_ledger:'社交账本'};
    b.append(el('span',labels[n.role]||short[n.id]||n.name));
    b.className=!n.enabled?'off':fail?'stop':hit?'hot':'';
    host.append(b);
  }
  $('graph-status').textContent=`${nodes.filter(n=>n.enabled).length} 个启用 · ${arch.edges.length} 条连接`+
    (last?.status==='rejected'?'　裁决未通过':hits.length?'　高亮本轮执行记录':'　点选节点查看代码与连接');
  $('arch-name').textContent=arch.name;
  highlight();
}

function inspect(){
  const body=$('drawer'),id=++seq;
  body.replaceChildren();body.scrollTop=0;
  if(tab==='world'){
    const done=goals().filter(g=>g.status==='satisfied');
    const items=world.items||[];
    body.append(head('角色位置',`${ids().length} 人在场`),portraits());
    if(goals().length){
      const pending=goals().filter(g=>g.status!=='satisfied');
      const ready=pending.filter(g=>g.prerequisiteIds.every(k=>done.some(t=>t.attractorId===k)));
      const progress=el('div',null,'progress');
      for(const g of goals()){
        const bit=el('div',null,g.status==='satisfied'?'full':ready.includes(g)?'current':'');
        bit.title=titleGoal(g.attractorId);progress.append(bit);
      }
      body.append(head('剧情进度',done.length+' / '+goals().length),progress,
        details(pending.length?'可推进　'+(ready.map(g=>titleGoal(g.attractorId)).join('、')||'等待前置条件'):'全部节点已达成',
          ...goals().map(g=>row(titleGoal(g.attractorId),g.status==='satisfied'?'已完成':ready.includes(g)?'就绪':'需要 '+g.prerequisiteIds.filter(k=>!done.some(t=>t.attractorId===k)).map(titleGoal).join('、'),g.status==='satisfied'?'good':''))));
    }
    const carried=items.filter(k=>k.ownerKind==='player');
    body.append(head('物品归属',items.length+' 件'));
    const ordered=[...carried,...items.filter(k=>k.ownerKind==='actor'),...items.filter(k=>k.ownerKind==='location')];
    const inventory=ordered.map(k=>row(k.name,name(k.ownerId),k.ownerKind==='player'?'good':''));
    body.append(...inventory.slice(0,3));
    if(inventory.length>3)body.append(details('其余 '+(inventory.length-3)+' 件物品',...inventory.slice(3)));
    const facts=Object.entries(world.facts);
    if(facts.length)body.append(details('世界事实　'+facts.length,...facts.map(([k,v])=>row(factNames[k]||k,typeof v==='boolean'?v?'是':'否':JSON.stringify(v)))));
    const promises=world.actors.flatMap(a=>a.commitments);
    if(promises.length)body.append(head('承诺',promises.length+' 条'),...promises.map(c=>row(name(c.issuerId)+' · '+c.summary,({active:'待履行',fulfilled:'已履行',broken:'违约'})[c.status]||c.status)));
    body.append(details('原始状态',json(world)));
  }
  if(tab==='actor'){
    const st=world.actors.find(a=>a.actorId===actor)||world.actors[0];
    if(!st)return body.append(el('p','当前世界还没有角色。'));
    actor=st.actorId;
    const mind=st.mind;
    body.append(portraits(),head(name(actor)+'　'+(st.identity?.role||''),name(st.locationId)));
    if(ids().includes(actor))body.append(btn('私聊'+name(actor),()=>{$('scope').value=actor;choices();$('input').focus();notice('只有'+name(actor)+'会收到下方输入的对白。');}));
    body.append(row('情绪',mind.emotion||'未设定'),el('p',mind.motivation||st.identity?.background),head('亲历事件',st.memoryEventIds.length+' 条'));
    if(!st.memoryEventIds.length)body.append(el('p','当前角色还没有亲历事件。'));
    for(const e of world.eventLog.filter(e=>st.memoryEventIds.includes(e.eventId)).reverse()){
      body.append(box(el('small','r'+e.revision+'　'+name(e.primaryActorId)),el('p',eventLine(e)),...(e.conversation?[aLink('检查该轮的知情范围 ↗','/?current&event='+encodeURIComponent(e.eventId))]:[])));
    }
    const inventory=world.items.filter(i=>i.ownerId===actor).map(i=>i.name);
    body.append(row('持有物',inventory.join('、')||'无'),details('承诺与认知',json({承诺:st.commitments,认知:st.knowledge,内心:mind})));
    const preview=details('查看此角色的上下文预览',el('p','读取中…'));
    preview.ontoggle=async()=>{
      if(!preview.open||preview.dataset.loaded)return;
      preview.dataset.loaded='yes';
      try{const data=await labApi('/api/arch/dry-run?actorId='+encodeURIComponent(st.actorId));if(seq===id)preview.lastElementChild.replaceWith(json(data.assembledWorld??data.modules));}
      catch(e){preview.lastElementChild.textContent=e.message;}
    };body.append(preview);
  }
  if(tab==='trace'){
    if(!last){
      body.append(head('等待行动','r'+world.revision),el('p','执行一句对白或推进剧情后，这里会列出提案、校验结果和状态变化。'));
      const recent=historyData.at(-1);if(recent?.diff?.length)body.append(head('最近一次状态变化'),...changes(recent.diff));
      return;
    }
    const ok=last.status==='accepted',next=last.revisionAfter??world.revision;
    const said=last.proposal?.event?.summary||last.openBeats?.at(-1)?.summary||'';
    const verdict=ok?'已提交':next===last.revisionBefore?'未通过 · 对局未改写':'末次提案未通过';
    body.append(head(verdict,`r${last.revisionBefore} → r${next}`),
      box(el('small',last.source||'回合记录'),...(last.playerInput&&last.playerInput!==said?[el('p',last.playerInput)]:[]),el('b',ok?said:last.explanation||last.message,ok?'good':'bad')));
    if(messages.length>1)body.append(details('玩家收到的消息 · '+messages.length,...messages.map(m=>box(el('small',m.who),el('p',m.line)))));
    const diff=last.diff||[];
    if(diff.length)body.append(head('状态变化',diff.length+' 项'),...changes(diff));
    if(last.checks?.length)body.append(head('规则校验'),...checks(last.checks));
    if(last.openNodeTrace?.length)body.append(head('节点记录'),...last.openNodeTrace.map(t=>row(t.name,t.status+' · '+(t.durationMs??0)+' ms')));
    body.append(details('查看提案与执行记录',json(last)));
  }
  if(tab==='history'){
    body.append(head('对局快照',historyData.length+' 个'),el('p','回退将移除所选时刻之后的进度。只比较两种行动时，可以使用分支试演。'));
    for(const h of [...historyData].reverse()){
      const card=box(head('r'+h.revision+'　'+name(h.playerLocationId),h.isCurrent?'当前':''),
       el('p',h.event?eventLine(h.event):'游戏开始'));
      if(h.diff?.length)card.append(details('查看 '+h.diff.length+' 项变化',...changes(h.diff)));
      if(!h.isCurrent)card.append(btn('回到 r'+h.revision,async()=>{
        if(confirm('回到 r'+h.revision+'，并删除之后的进度？'))await command('/api/kernel/checkout',{revision:h.revision},'已回退到 r'+h.revision,'history');
      }));body.append(card);
    }
  }
  if(tab==='node'){
    const nodes=allNodes(),n=nodes.find(x=>x.id===selectedNode)||nodes.find(x=>x.role==='validator')||nodes[0];if(!n)return;
    selectedNode=n.id;highlight();
    const incoming=arch.edges.filter(e=>e.to===n.id),outgoing=arch.edges.filter(e=>e.from===n.id);
    body.append(head(n.name,n.enabled?'已启用':'停用'),el('p',n.description||n.id),aLink('在画布中编辑这个节点 ↗','/kernel-lab?node='+encodeURIComponent(n.id)));
    const hit=last?.openNodeTrace?.find(t=>t.nodeId===n.id||t.role===n.role&&t.nodeId?.startsWith('sim.'));
    if(hit)body.append(head('最近执行',hit.durationMs+' ms'),el('p',hit.summary));
    if(n.role==='validator'&&last?.checks?.length)body.append(details('本轮校验',...checks(last.checks)));
    const links=(label,arr,key)=>{
      body.append(head(label,String(arr.length)));
      const list=el('div',null,'connections');
      for(const e of arr){
        const other=nodes.find(x=>x.id===e[key]);if(other)list.append(btn(other.name,()=>{selectedNode=other.id;view('node');}));
      }
      body.append(list);
    };
    links('上游输入',incoming,'from');links('下游输出',outgoing,'to');
    const code=n.scriptCode||n.retrieveCode||n.promptTemplate;
    if(code)body.append(head('当前实现'),json(code));
    body.append(details('查看完整节点配置',json(n)));
  }
}
function controls(flag){
  busy=flag;
  for(const key of ['step','send','mode','scope','fork'])$(key).disabled=flag;
  $('send').textContent=flag?'运行中…':'执行 ↵';
}
async function sync(reset=false){
  const i=++counter;
  const [state,game,model,hist,record]=await Promise.all([labApi('/api/kernel/state'),labApi('/api/kernel/spec'),labApi('/api/arch'),labApi('/api/kernel/history'),labApi('/api/kernel/last-turn')]);
  if(i!==counter)return;
  spec=game;arch=model.arch;world=state;historyData=hist.history;
  if(reset){
    temporary=null;messages=[];cursor=0;
    last=record.lastTurn?.revisionAfter===state.revision?record.lastTurn:null;
  }
  drawScene();graph();view(tab);
}
async function command(route,payload,label,focus='world',draft=null){
  if(busy)return;
  controls(true);notice('正在执行…');
  const before=world.revision;
  let received=false;
  try{
    const result=await labApi(route,payload);received=true;
    const isTurn=['accepted','rejected'].includes(result.status)||route==='/api/world/pulse';
    const ok=result.status!=='rejected';
    const explanation=({ATTRACTOR_PREREQUISITE_MISSING:'证据不齐，尚未完成前置剧情。',ITEM_NOT_HELD:'交付人并不持有这件物品。'})[result.errorCode]||result.message||'提案未通过当前规则。';
    messages=[];cursor=0;temporary=ok?null:{who:'行动未成立',line:explanation};
    tab=isTurn&&!ok?'trace':focus;
    await sync();
    const record=await labApi('/api/kernel/last-turn');
    const logged=(ok||route==='/api/kernel/turn')&&isTurn&&record.lastTurn?.revisionAfter===world.revision?record.lastTurn:null;
    const delta=historyData.filter(x=>x.revision>before).flatMap(x=>x.diff??[]);
    last=isTurn?{...logged,status:result.status||'accepted',playerInput:payload.input||payload.playerLine||draft?.summary||label,revisionBefore:before,revisionAfter:world.revision,source:route==='/api/kernel/turn'?'AI 提案':route==='/api/world/pulse'?'世界时钟':'本地提案',proposal:result.proposal,explanation:ok?'':explanation,checks:result.checks??logged?.checks??[],diff:result.totalDiff??result.diff??logged?.diff??delta,openNodeTrace:logged?.openNodeTrace??result.openNodeTrace??[],errorCode:result.errorCode}:null;
    if(isTurn&&ok){
      messages=world.eventLog.filter(e=>e.revision>before&&visible(e)).map(e=>({who:name(e.primaryActorId),line:eventLine(e)}));
      temporary=messages[0]?messages[0]:route==='/api/kernel/turn'?{who:'',line:'这一轮没有对玩家公开的新消息。'}:null;
    }
    if(isTurn&&ok&&$('input').value.trim()===(payload.playerLine||payload.input))$('input').value='';
    drawScene();graph();view(tab);
    const triggered=(result.triggeredStorylets||[]).map(r=>r.name).join('、');
    notice(ok?label+'　r'+before+' → r'+world.revision+(triggered?'　'+triggered:''):explanation+(before===world.revision?'　仍在 r':'　当前 r')+world.revision,ok?'good':'bad');
    return result;
  }catch(e){
    notice(received?'内核已返回结果，请刷新核对存档。'+e.message:e.message,'bad');
    if(received)await sync(true).catch(()=>{});
    return null;
  }finally{
    controls(false);
    if(deferred){deferred=false;await sync().catch(e=>notice(e.message,'bad'));}
  }
}
function sendDraft(draft,text='',privateTo='',guard={}){
  return command('/api/arch/simulate-open',{draft,commit:true,playerLine:text,privateTo,...guard},'行动已提交','trace',draft);
}
const travel=id=>command('/api/kernel/move',{sceneId:id},'已前往'+name(id));
const pulse=()=>command('/api/world/pulse',{allowLlm:false},'已推进世界时钟');
$('command').onsubmit=async e=>{
  e.preventDefault();if(!world||busy)return;
  const text=$('input').value.trim(),to=$('scope').value;
  if(!text)return notice('请先输入行动或选择一句对白。');
  if(to&&!ids().includes(to))return notice('原私聊对象已经离场。请重新选择受众。','bad');
  if($('mode').value==='ai'){
    if(!hasKey)return openSettingsModal();
    return command('/api/kernel/turn',{input:text,mode:'arch',privateTo:to},'AI 回合已提交','trace');
  }
  const action=localProposal(spec,world,text,to);
  if(action.hint)return notice(action.hint);
  if(action.unsupported)return notice('本地预设不支持这句话。请点选对白，或配置模型并切换至 AI 自由输入。','bad');
  await sendDraft(action.draft,text,to);
};
$('step').onclick=pulse;
$('drawer-tabs').onclick=e=>{if(world&&e.target.dataset.tab)view(e.target.dataset.tab);};
$('scope').onchange=()=>{choices();notice($('scope').value?'私聊只对下方输入生效，剧情动作按自身规则执行。':'公开对话由在场角色接收。');};
$('mode').onchange=()=>{
  if($('mode').value==='ai'&&!hasKey){$('mode').value='local';openSettingsModal();notice('配置模型后可选择 AI 自由输入。');}
  else notice($('mode').value==='ai'?'发送时会调用你配置的模型。':'本地预设不会调用模型。');
  choices();
};
$('expand').onclick=()=>{document.body.classList.toggle('focus');if(!document.body.classList.contains('focus'))graph();};

let base,pairPending=false;
const modal=$('modal'),run=$('run-pair'),pairSelect=$('example');
const reportPair=(s,cls='')=>{$('branch-status').textContent=s;$('branch-status').className=cls;};

function composer(editor,side,original){
  const panel=details('改写行动');
  const selects=(label,items,value)=>{
    const field=el('select');
    field.setAttribute('aria-label','分支 '+side.toUpperCase()+' '+label);
    for(const [id,name] of items)field.add(new Option(name,id));
    if(items.some(([id])=>id===value))field.value=value;
    panel.append(existing('label',[el('span',label),field],'form-row'));
    return field;
  };
  const people=base.actors.filter(a=>a.present).map(a=>[a.id,a.name]);
  const actor=selects('执行者',people,original.primaryActor);
  const actions=[['dialogue','说一句话'],['create_commitment','向玩家承诺'],['set_emotion','改变心情']];
  if(base.items.length)actions.unshift(['transfer_item','交给玩家']);
  if(goals().length)actions.push(['satisfy_attractor','推进剧情']);
  const kind=selects('行动',actions,original.effects?.[0]?.type||'dialogue');
  const item=selects('物品',base.items.map(i=>[i.id,i.name+' · '+i.owner]),original.effects?.[0]?.item);
  const goal=selects('目标',goals().map(t=>[t.attractorId,titleGoal(t.attractorId)]),original.effects?.[0]?.attractor);
  const line=el('input');line.placeholder='自定义台词、承诺或心情';line.maxLength=500;
  const lineLabel=el('span','内容');panel.append(existing('label',[lineLabel,line],'form-row'));
  const view=selects('受众',[['player','仅玩家'],['public','在场所有人']],original.isPublic?'public':'player');
  const switchFields=()=>{
    item.parentElement.hidden=kind.value!=='transfer_item';
    goal.parentElement.hidden=kind.value!=='satisfy_attractor';
    line.parentElement.hidden=['transfer_item','satisfy_attractor'].includes(kind.value);
    lineLabel.textContent=({dialogue:'台词',create_commitment:'承诺',set_emotion:'心情'})[kind.value];
    line.placeholder=({dialogue:'输入对白',create_commitment:'例如，明日来这里见你',set_emotion:'例如，犹豫'})[kind.value]||'';
    line.value='';
  };
  kind.onchange=switchFields;switchFields();
  const err=el('small','','bad');
  panel.append(btn('替换这条提案',()=>{
    const primaryActor=actor.value,type=kind.value,who=name(actor.value);
    const value=line.value.trim();let summary,effect;
    if(!line.parentElement.hidden&&!value){err.textContent='请先填写'+lineLabel.textContent;return;}
    if(type==='transfer_item'){
      summary=who+'把「'+base.items.find(i=>i.id===item.value).name+'」交给玩家。';
      effect={type,item:item.value,fromOwnerKind:'actor',fromOwnerId:primaryActor,toOwnerKind:'player',toOwnerId:'player'};
    }else if(type==='create_commitment'){
      summary=who+'向玩家承诺，'+value;
      effect={type,issuer:primaryActor,recipient:'player',summary:value};
    }else if(type==='satisfy_attractor'){
      summary=who+'尝试推进「'+titleGoal(goal.value)+'」。';
      effect={type,attractor:goal.value};
    }else if(type==='set_emotion'){
      summary=who+'感到'+value+'。';effect={type,actor:primaryActor,emotion:value,reason:summary};
    }else summary=value;
    const isPublic=view.value==='public';
    editor.value=JSON.stringify({primaryActor,summary,kind:effect?'action':'dialogue',isPublic,audience:['player'],witnesses:isPublic?people.map(x=>x[0]).filter(x=>x!==primaryActor):[],effects:effect?[effect]:[]},null,2);
    editor.dispatchEvent(new Event('input'));panel.open=false;err.textContent='';
  },'rewrite'),err);
  return panel;
}

function showPair(pair,outcome=null){
  $('description').textContent=pair.description;
  $('branches').replaceChildren();
  for(const side of ['a','b']){
    const draft=pair[side]??{},trial=outcome?.[side];
    const editor=el('textarea');
    editor.value=JSON.stringify(draft,null,2);editor.spellcheck=false;
    editor.id='input-'+side;
    editor.oninput=()=>{
      try{const d=JSON.parse(editor.value);card.querySelector('h3').textContent=d.summary||'自定义提案';card.querySelector('.head span').textContent=name(d.primaryActor||'');}catch{}
      $('branches').querySelectorAll('.outcome').forEach(o=>o.remove());
      reportPair('提案已修改。再次试演后可以提交。');
    };
    const card=existing('article',[head('分支 '+side.toUpperCase(),trial?.actor||name(draft.primaryActor||draft.actorId||'')),el('h3',trial?.summary||draft.summary||'自定义提案'),composer(editor,side,draft),details('编辑提案 JSON',editor)]);
    $('branches').append(card);
    if(!trial)continue;
    const pass=trial.status==='accepted';
    const result=existing('div',[el('div',(pass?'通过':trial.status==='invalid'?'格式错误':'驳回')+`　r${trial.revisionBefore} → r${trial.revisionAfter}`,'verdict '+(pass?'good':'bad'))],'outcome');
    card.append(result);
    if(!pass)result.append(el('p',trial.message||trial.errorCode),el('code',trial.errorCode,'bad'));
    for(const item of trial.items??[])result.append(row(item.name,item.before+' → '+item.after));
    const more=[...changes(trial.diff),...(trial.memories??[]).map(m=>row(m.name+' · 记忆',m.before+' → '+m.after))];
    if(more.length)result.append(details('状态与记忆变化',...more));
    if(trial.checks?.length)result.append(details('逐项查看裁决',...checks(trial.checks)));
    if(pass){
      const guard={expectedRevision:base.revision,expectedSpecId:base.specId,expectedBaseId:base.baseId};
      const apply=btn('提交分支 '+side.toUpperCase(),async()=>{
        if(busy||pairPending)return;
        modal.close();await sendDraft(draft,'','',guard);
      },'accent');
      apply.id='apply-'+side;result.append(apply);
    }
  }
}
pairSelect.onchange=()=>{showPair(base.examples[pairSelect.value]);reportPair('试演不写入正式存档。');};
$('close').onclick=()=>modal.close();
$('fork').onclick=async()=>{
  if(busy||pairPending)return;
  try{
    pairPending=true;
    base=await labApi('/api/kernel/rehearsal');
    if(!base.examples.length)return notice('当前没有可行动的角色，前往有人在场的地点后再试。');
    $('modal-desc').textContent=`${base.title}　·　${base.scene}　·　两条分支从同一份 r${base.revision} 存档出发`;
    pairSelect.replaceChildren(...base.examples.map((p,i)=>new Option(p.title,i)));
    pairSelect.onchange();modal.showModal();
  }catch(e){notice(e.message,'bad');}finally{pairPending=false;}
};
run.onclick=async()=>{
  if(pairPending)return;
  const pair={...base.examples[pairSelect.value]};
  try{
    for(const side of ['a','b'])pair[side]=JSON.parse($('input-'+side).value);
    pairPending=run.disabled=pairSelect.disabled=true;
    $('branches').inert=true;
    reportPair('正在用同一份存档分别验证…');
    const {revision,baseId,specId}=base;
    const result=await labApi('/api/kernel/rehearsal',{revision,baseId,specId,a:pair.a,b:pair.b});
    showPair(pair,result);reportPair('正式存档仍为 r'+revision+'。提交其中一条通过的分支后，游戏将从该分支继续。');
  }catch(e){reportPair(e.message,'bad');}finally{pairPending=run.disabled=pairSelect.disabled=$('branches').inert=false;}
};
window.addEventListener('resize',()=>{if(world&&!document.body.classList.contains('focus'))graph();});
async function boot(){
  controls(true);
  try{
    const init=await subscribeLabSync(async ev=>{
      if(ev.type==='settings_updated'){hasKey=!!ev.hasKey;if(!hasKey){$('mode').value='local';if(world)choices();}return;}
      if(busy){deferred=true;return;}
      try{await sync(true);}catch(e){notice(e.message,'bad');}
    });
    hasKey=!!init.settings?.hasKey;
    await sync(true);
    controls(false);
    notice('本地预设 · 点选行动即可推进游戏。切换至 AI 自由输入可使用已配置的模型。');
  }catch(e){notice('连接失败，请刷新重试。'+e.message,'bad');console.error(e);}
}
boot();
