import { arrangeCanvas } from './canvas-layout.js';
const $ = id => document.getElementById(id), uid = () => crypto.randomUUID(), esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const labels = { input: '用户输入', system: '系统设定', ai: 'AI 调用', remember: 'AI 记忆', memory: '记忆数据', forget: 'AI 遗忘', output: '输出', world:'世界状态', router:'AI 分流', director:'剧情导演' };
let token = '', graph = null, selected = null, pending = null, run = null, busy = false, scale = 1, engine = '';
let canvasOriginX=0,canvasOriginY=0,canvasPanning=false;
let chosenNodes=new Set(),chosenNpcs=new Set(),suppressSelectionClick=false;
const draftErrors = new Map();
const isSystem=n=>n.scope==='system';
const owner=n=>isSystem(n)?'系统层':(n.npc==='系统层'?'NPC：系统层':n.npc);
const groupKey=n=>isSystem(n)?'system':'npc:'+n.npc;
function parseWorld(text){const value=JSON.parse(text);if(!value||typeof value!=='object'||Array.isArray(value)||text.length>30000)throw new Error('世界状态需要不超过 30000 字符的 JSON 对象');return value;}
function nodeMemories(n){return isSystem(n)?run?.systemMemories:run?.memories[n.npc];}

let rawMemories = new Map(), selectedEdge = null, panel = 'edit';
let undoStack = [], redoStack = [], baseline = null, editGroup = null, lastGroup = null, restoring = false;
function snapshot() { return structuredClone({graph, selected, selectedEdge, chosenNodes:[...chosenNodes],chosenNpcs:[...chosenNpcs], raw:[...rawMemories], errors:[...draftErrors]}); }
function updateActions() {
 $('auto-layout').disabled=busy||!graph?.nodes.length;
 $('manage-npc').disabled=busy||!graph?.nodes.some(n=>!isSystem(n));$('npc-picker').disabled=busy||!graph?.nodes.some(n=>!isSystem(n));
 $('undo').disabled=busy||!undoStack.length; $('redo').disabled=busy||!redoStack.length;
 $('duplicate').disabled=busy||(!selectionIds().size&&(panel==='npc'||!graph?.nodes.some(n=>n.id===selected)));$('duplicate').textContent=selectionIds().size?'复制所选':'复制模块';
 $('delete-selected').textContent=panel==='npc'&&selected?'删除 NPC':'删除所选';
 $('delete-selected').disabled=busy||(!selectionIds().size&&!selected&&!selectedEdge);if(selectionIds().size)$('delete-selected').textContent='删除所选';
 document.querySelectorAll('aside button,aside input,aside textarea,aside select,.node-delete').forEach(el=>el.disabled=busy);
}
function recordEdit() {
 if(!restoring && baseline && baseline.graph.id===graph.id && JSON.stringify(baseline)!==JSON.stringify(snapshot())) {
  if(!editGroup||editGroup!==lastGroup) {undoStack.push(baseline);if(undoStack.length>100)undoStack.shift();}
  redoStack=[];lastGroup=editGroup;
 }
 baseline=snapshot();updateActions();
}
function resetEditing() {chosenNodes.clear();chosenNpcs.clear();undoStack=[];redoStack=[];rawMemories.clear();draftErrors.clear();selectedEdge=null;pending=null;editGroup=null;lastGroup=null;baseline=null;panel='edit';}
function restoreEdit(redo=false) {
 if(busy)return;const from=redo?redoStack:undoStack,to=redo?undoStack:redoStack;if(!from.length)return;
 to.push(snapshot());const state=from.pop();restoring=true;graph=state.graph;selected=state.selected;selectedEdge=state.selectedEdge;chosenNodes=new Set(state.chosenNodes??[]);chosenNpcs=new Set(state.chosenNpcs??[]);
 rawMemories=new Map(state.raw);draftErrors.clear();for(const [id,error] of state.errors)draftErrors.set(id,error);
 pending=null;editGroup=null;lastGroup=null;dirty();render();restoring=false;notice(redo?'已重做。':'已撤销，可点击重做恢复。');
}
function parseMemories(text) {
 const value=JSON.parse(text);
 if(!Array.isArray(value)||value.length>100||value.some(m=>!m||typeof m.id!=='string'||!m.id.trim()||typeof m.content!=='string'||!m.content.trim()||m.content.length>2000)||new Set(value.map(m=>m.id)).size!==value.length)throw new Error('需要 JSON 数组，每项含唯一 id 和非空 content，最多 100 条。');
 return value;
}
function manageNpc(name) {
 clearMulti();
 if(busy)return;const n=graph.nodes.find(n=>!isSystem(n)&&n.npc===name);if(!n)return;
 selected=n.id;selectedEdge=null;pending=null;panel='npc';editGroup=null;render();$('inspector').scrollTop=0;
}
function renameNpc(){
 const n=graph.nodes.find(n=>n.id===selected);if(!n||isSystem(n))return;
 const old=n.npc,name=$('npc-name').value.trim(),error=$('npc-error');
 if(!name||name.length>100||['__proto__','constructor','prototype'].includes(name)){error.textContent='姓名需要 1–100 个字符，且不能使用保留名称。';return;}
 if(name===old){error.textContent='姓名没有变化。';return;}
 if(graph.nodes.some(v=>!isSystem(v)&&v.npc===name)){error.textContent='已有同名 NPC，请使用不同姓名；改名不会合并角色。';return;}
 const sync=$('npc-sync').checked;
 if(graph.collapsedNpcs)graph.collapsedNpcs=graph.collapsedNpcs.map(v=>v===old?name:v);
 graph.npcKeys??={};graph.npcKeys[name]=Object.hasOwn(graph.npcKeys,old)?graph.npcKeys[old]:old;delete graph.npcKeys[old];
 for(const v of graph.nodes.filter(v=>!isSystem(v)&&v.npc===old)){
  v.npc=name;
  if(sync){if(v.type==='system'&&v.config.text)v.config.text=v.config.text.split(old).join(name);if(v.config.prompt)v.config.prompt=v.config.prompt.split(old).join(name);}
 }
 editGroup=null;lastGroup=null;dirty();render();notice(`已将“${old}”改名为“${name}”，记忆身份和连线保留。Ctrl+Z 可撤销。`);
}
function deleteNpc(){
 const n=graph.nodes.find(n=>n.id===selected);if(!n||isSystem(n))return;const name=n.npc;
 const ids=new Set(graph.nodes.filter(v=>!isSystem(v)&&v.npc===name).map(v=>v.id));
 const count=graph.edges.filter(e=>ids.has(e.from)||ids.has(e.to)).length;
 graph.nodes=graph.nodes.filter(v=>!ids.has(v.id));graph.edges=graph.edges.filter(e=>!ids.has(e.from)&&!ids.has(e.to));
 if(graph.collapsedNpcs)graph.collapsedNpcs=graph.collapsedNpcs.filter(v=>v!==name);
 if(graph.npcKeys)delete graph.npcKeys[name];for(const id of ids){rawMemories.delete(id);draftErrors.delete(id);}
 selected=null;selectedEdge=null;pending=null;panel='edit';editGroup=null;lastGroup=null;dirty();render();
 notice(`已删除 NPC“${name}”：${ids.size} 个模块、${count} 条连线。Ctrl+Z 可恢复；历史记录保留。`);
}
function deleteSelection(id=selected) {
 clearMulti();
 if(busy)return;editGroup=null;
 if(selectedEdge&&!id){graph.edges=graph.edges.filter(e=>e.id!==selectedEdge);selectedEdge=null;dirty();render();notice('已删除连线，Ctrl+Z 可撤销。');return;}
 const n=graph.nodes.find(n=>n.id===id);if(!n)return;
 const count=graph.edges.filter(e=>e.from===id||e.to===id).length;
 graph.nodes=graph.nodes.filter(n=>n.id!==id);graph.edges=graph.edges.filter(e=>e.from!==id&&e.to!==id);
 rawMemories.delete(id);draftErrors.delete(id);if(pending===id)pending=null;selected=null;selectedEdge=null;
 dirty();render();notice(`已删除“${n.name}”及 ${count} 条连线。Ctrl+Z 可撤销。`);
}
function duplicateNpc(name){
 clearMulti();
 if(busy)return;const originals=graph.nodes.filter(n=>!isSystem(n)&&n.npc===name);if(!originals.length)return;
 const ids=new Set(originals.map(n=>n.id)),edges=graph.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));
 if(graph.nodes.length+originals.length>80||graph.edges.length+edges.length>300)return notice('复制后将超过 80 个模块或 300 条连线，请先减少模块。',true);
 if(originals.some(n=>draftErrors.has(n.id)))return notice('请先修正此 NPC 内的 JSON 配置，再复制整组。',true);
 const names=new Set(graph.nodes.filter(n=>!isSystem(n)).map(n=>n.npc));let index=1,copyName;
 do{const suffix=index===1?' · 副本':` · 副本 ${index}`;copyName=name.slice(0,100-suffix.length)+suffix;index++;}while(names.has(copyName));
 const mapping=new Map(originals.map(n=>[n.id,uid()])),bottom=Math.max(...graph.nodes.map(n=>n.y+205)),dy=bottom+100-Math.min(...originals.map(n=>n.y));
 const copies=originals.map(n=>{const copy=structuredClone(n);copy.id=mapping.get(n.id);copy.npc=copyName;copy.scope='npc';copy.y+=dy;
 if(copy.type==='system'&&copy.config.text)copy.config.text=copy.config.text.split(name).join(copyName);
 if(copy.config.prompt)copy.config.prompt=copy.config.prompt.split(name).join(copyName);
 return copy;});
 graph.npcKeys??={};graph.npcKeys[copyName]=uid();graph.nodes.push(...copies);graph.edges.push(...edges.map(e=>({id:uid(),from:mapping.get(e.from),to:mapping.get(e.to)})));
 if(collapsed(name))graph.collapsedNpcs=[...(graph.collapsedNpcs??[]),copyName];
 selected=copies[0].id;selectedEdge=null;pending=null;panel='npc';editGroup=null;lastGroup=null;dirty();render();
 const box=bounds(copies);$('viewport').scrollLeft=Math.max(0,canvasOriginX+box.x*scale-20);$('viewport').scrollTop=Math.max(0,canvasOriginY+box.y*scale-20);
 notice(`已复制为“${copyName}”：${copies.length} 个模块、${edges.length} 条内部连线。记忆独立，从复制的初始记忆开始；对外连线需重新连接。Ctrl+Z 可撤销。`);
}
function duplicateNode(){
 clearMulti();
 const n=graph.nodes.find(n=>n.id===selected);if(!n||busy)return;if(graph.nodes.length>=80)return notice('最多 80 个模块。',true);
 editGroup=null;const copy=structuredClone(n);copy.id=uid();copy.name+=' · 副本';copy.x+=50;copy.y+=190;
 graph.nodes.push(copy);if(rawMemories.has(n.id))rawMemories.set(copy.id,rawMemories.get(n.id));if(draftErrors.has(n.id))draftErrors.set(copy.id,draftErrors.get(n.id));
 selected=copy.id;selectedEdge=null;panel='edit';dirty();render();locateSelected();notice('已复制模块和配置；连线需要单独连接。Ctrl+Z 可撤销。');
}
function locateSelected(){const n=graph.nodes.find(n=>n.id===selected);if(!n)return;$('viewport').scrollLeft=Math.max(0,canvasOriginX+(n.x+115)*scale-$('viewport').clientWidth/2);$('viewport').scrollTop=Math.max(0,canvasOriginY+(n.y+80)*scale-$('viewport').clientHeight/2);}

function validateEdits() { if (draftErrors.size)
    throw new Error('请先修正模块配置：' + [...draftErrors.values()].join('；')); }
const stateLabels = { ready: '待运行', running: '运行中', paused: '已暂停', completed: '已完成', failed: '失败', interrupted: '已中断' };
async function api(route, data) { const response = await fetch(route, { method: data ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', 'X-Lab-Token': token }, ...(data ? { body: JSON.stringify(data) } : {}) }); const result = await response.json(); if (!response.ok)
    throw new Error(result.error); return result; }
function notice(text, error = false) { $('notice').textContent = text; $('notice').classList.toggle('error', error); }
function dirty() {
 run=null;recordEdit();localStorage.setItem('canvas-draft',JSON.stringify(graph));
 localStorage.setItem('canvas-memory-edits',JSON.stringify({id:graph.id,raw:[...rawMemories]}));
 document.querySelectorAll('.node.done,.node.failed,.node.skipped').forEach(el=>{el.classList.remove('done','failed','skipped');const n=graph.nodes.find(n=>n.id===el.dataset.node);if(n)el.querySelector('.node-head span').textContent=labels[n.type];});
 $('run-status').textContent='已存本机草稿 · Ctrl+S 保存画布';
}
function dimensions() { return { width: Math.max(1300, ...graph.nodes.map(n => n.x + 300)), height: Math.max(700, ...graph.nodes.map(n => n.y + 250)) }; }
const collapsed=name=>(graph.collapsedNpcs??[]).includes(name);
function bounds(ns){const x=Math.min(...ns.map(n=>n.x))-18,y=Math.min(...ns.map(n=>n.y))-48;return {x,y,w:Math.max(420,Math.max(...ns.map(n=>n.x+248))-x),h:Math.max(...ns.map(n=>n.y+205))-y};}
function layoutDirty(){editGroup=null;lastGroup=null;recordEdit();localStorage.setItem('canvas-draft',JSON.stringify(graph));}
function wires() {
 const groups=[...new Set(graph.nodes.map(groupKey))].map(key=>{const ns=graph.nodes.filter(n=>groupKey(n)===key);return {key,ns,...bounds(ns)};});
 let layer=$('groups');if(!layer){layer=document.createElement('div');layer.id='groups';$('stage').append(layer);}
 layer.innerHTML=groups.filter(g=>g.key!=='system').map(g=>{const name=g.ns[0].npc,closed=collapsed(name);return `<section class="npc-shell ${chosenNpcs.has(name)?'multi-selected':''} ${closed?'collapsed':''}" data-npc-group="${esc(name)}"><div class="npc-dragbar" title="拖动标题栏移动整个 NPC"><button class="npc-title" data-rename-npc="${esc(name)}" title="点击重命名">${esc(name)}</button><button data-select-npc="${esc(name)}" aria-pressed="${chosenNpcs.has(name)}" aria-label="选择 NPC：${esc(name)}">${chosenNpcs.has(name)?'已选':'选择'}</button><span class="drag-label">拖动整组</span><button data-toggle-npc="${esc(name)}" aria-expanded="${!closed}">${closed?'展开':'折叠'}</button><button data-copy-npc="${esc(name)}" aria-label="复制 NPC：${esc(name)}">复制 NPC</button><button data-manage-npc="${esc(name)}">管理 NPC</button></div>${closed?`<div class="npc-fold-summary">${g.ns.length} 个模块 · 内部连线已隐藏<br>对外连线保持连接，展开可编辑模块</div>`:''}</section>`;}).join('');
 for(const shell of layer.children){const g=groups.find(g=>g.ns[0].npc===shell.dataset.npcGroup&&g.key!=='system');shell.style.left=g.x+'px';shell.style.top=g.y+'px';shell.style.width=(collapsed(g.ns[0].npc)?420:g.w)+'px';}
 const groupSvg=groups.map(g=>`<rect class="npc-group ${g.key==='system'?'system-group':''}" x="${g.x}" y="${g.y}" width="${g.key!=='system'&&collapsed(g.ns[0].npc)?420:g.w}" height="${g.key!=='system'&&collapsed(g.ns[0].npc)?108:g.h}" rx="12"/>${g.key==='system'?`<text class="group-name" x="${g.x+14}" y="${g.y+25}">系统层</text>`:''}`).join('');
 const visible=graph.edges.filter(e=>{const a=graph.nodes.find(n=>n.id===e.from),b=graph.nodes.find(n=>n.id===e.to);return a&&b&&!(groupKey(a)===groupKey(b)&&!isSystem(a)&&collapsed(a.npc));});
 function port(n,out){if(!isSystem(n)&&collapsed(n.npc)){const g=groups.find(g=>g.key===groupKey(n));return {x:g.x+(out?420:0),y:g.y+78};}const el=$('nodes').querySelector(`[data-node="${n.id}"] .ports`);return {x:n.x+(out?230:0),y:n.y+el.offsetTop+el.offsetHeight/2};}
 $('wires').innerHTML='<defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>'+groupSvg+visible.map(e=>{const a=graph.nodes.find(n=>n.id===e.from),b=graph.nodes.find(n=>n.id===e.to),p=port(a,true),q=port(b,false);return `<path data-wire-id="${e.id}" class="wire ${e.id===selectedEdge||e.from===selected||e.to===selected?'active':''}" marker-end="url(#arrow)" d="M${p.x} ${p.y} C${p.x+75} ${p.y},${q.x-75} ${q.y},${q.x} ${q.y}"/>`;}).join('');
 for(const path of $('wires').querySelectorAll('.wire')){const e=graph.edges.find(e=>e.id===path.dataset.wireId),hit=path.cloneNode();hit.setAttribute('class','wire-hit');hit.removeAttribute('marker-end');hit.dataset.edge=e.id;hit.setAttribute('tabindex','0');hit.setAttribute('role','button');const a=graph.nodes.find(n=>n.id===e.from),b=graph.nodes.find(n=>n.id===e.to);hit.setAttribute('aria-label',`连线：${owner(a)} / ${a.name} → ${owner(b)} / ${b.name}`);$('wires').append(hit);}
 const size=dimensions();$('wires').setAttribute('width',size.width);$('wires').setAttribute('height',size.height);$('stage').style.width=size.width+'px';$('stage').style.height=size.height+'px';zoom(0);
}

function render() {chosenNodes=new Set([...chosenNodes].filter(id=>graph.nodes.some(n=>n.id===id)));chosenNpcs=new Set([...chosenNpcs].filter(name=>graph.nodes.some(n=>!isSystem(n)&&n.npc===name))); const names=[...new Set(graph.nodes.filter(n=>!isSystem(n)).map(n=>n.npc))],current=graph.nodes.find(n=>n.id===selected&&!isSystem(n))?.npc||$('npc-picker').value;$('npc-picker').innerHTML=names.length?names.map(name=>`<option value="${esc(name)}">${esc(name)}</option>`).join(''):'<option value="">暂无 NPC</option>';if(names.includes(current))$('npc-picker').value=current; if(baseline&&JSON.stringify(baseline.graph)===JSON.stringify(graph))baseline=snapshot();$('name').value = graph.name; $('nodes').innerHTML = graph.nodes.map(n => { const t = run?.trace.find(t => t.node === n.id); return `<article class="node ${selected === n.id || selectionIds().has(n.id) ? 'selected' : ''} ${t?.skipped ? 'skipped' : t?.error ? 'failed' : t?.output ? 'done' : ''}" data-node="${n.id}" tabindex="0" aria-label="${esc(owner(n) + ' ' + n.name)}"><div class="node-head"><strong role="button" tabindex="0" data-rename-node="${n.id}" title="点击重命名">${esc(n.name)}</strong><span>${t ? (t.skipped ? '未触发' : t.error ? '失败' : '已执行') : esc(labels[n.type])}</span><button class="node-delete" data-delete-node="${n.id}" aria-label="删除 ${esc(owner(n)+' / '+n.name)}">删除</button></div><div class="node-body"><div class="npc-tag">${esc(owner(n))}</div><span class="preview">${esc((n.config.text || n.config.prompt || (n.type === 'memory' ? (isSystem(n)?'读取系统层记忆':'读取本 NPC 的独立记忆') : n.type==='world'?'已确认世界状态；与剧情计划分开':'接收连接的输出')).slice(0, 62))}</span></div><div class="ports"><button data-port="in" aria-label="连接到 ${esc(n.name)}">输入</button><button data-port="out" aria-label="从 ${esc(n.name)} 连线">输出</button></div></article>`; }).join(''); for (const n of graph.nodes) {
    const el = $('nodes').querySelector(`[data-node="${n.id}"]`);
    el.hidden=!isSystem(n)&&collapsed(n.npc);el.style.left = n.x + 'px';
    el.style.top = n.y + 'px';
} $('empty-canvas').hidden=!!graph.nodes.length;$('extent').hidden=!graph.nodes.length;wires();inspect();updateActions(); $('run-status').textContent = run ? `${stateLabels[run.status] || run.status} · ${run.cursor}/${run.order.length} 模块` : '尚未运行'; }
function connections(n,direction){
 return graph.edges.filter(e=>direction==='in'?e.to===n.id:e.from===n.id).map(e=>{const other=graph.nodes.find(x=>x.id===(direction==='in'?e.from:e.to));return `<div class="edge-row"><span>${esc(owner(other)+' / '+other.name)}</span><button data-remove="${e.id}" aria-label="断开 ${esc(owner(other)+' / '+other.name)}">断开</button></div>`;}).join('')||'<p>尚无连接</p>';
}
function inspect() {
 if(selectionIds().size){$('inspector').innerHTML=`<div class="inspector-head"><h2>已选 ${chosenNpcs.size} 个 NPC、${[...chosenNodes].filter(id=>!chosenNpcs.has(graph.nodes.find(n=>n.id===id)?.npc)).length} 个独立模块</h2></div><div class="inspector-content"><p>合计 ${selectionIds().size} 个模块。拖动任一所选模块标题或 NPC 顶栏一起移动。</p><button data-action="copy-selection">复制所选</button><button data-action="delete-selection">删除所选</button><button data-action="clear-selection">取消选择</button><p>Ctrl 点击增减选择，左键拖空白处框选，Shift 追加框选，中键拖动画布。Ctrl+D 复制，Delete 删除，Ctrl+Z 撤销。</p></div>`;return;}

 const n=graph.nodes.find(n=>n.id===selected),edge=graph.edges.find(e=>e.id===selectedEdge);
 if(edge){const a=graph.nodes.find(n=>n.id===edge.from),b=graph.nodes.find(n=>n.id===edge.to);$('inspector').innerHTML=`<div class="inspector-head"><h2>连线详情</h2><button class="danger" data-action="delete">删除连线</button></div><div class="inspector-content"><p>${esc(owner(a)+' / '+a.name)} → ${esc(owner(b)+' / '+b.name)}</p><p>删除这条连线后可用 Ctrl+Z 撤销。</p></div>`;return;}
 if(!n){$('inspector').innerHTML='<div class="inspector-head"><h2>模块详情</h2></div><div class="inspector-content"><p>选择模块编辑，选择连线可直接删除。</p><p>Delete 删除所选 · Ctrl+Z 撤销 · Ctrl+D 复制模块。</p><p>未连接完整的画布也能保存，运行时再检查。</p></div>';return;}
 if(panel==='npc'&&isSystem(n))panel='edit';
 if(panel==='npc'&&!isSystem(n)){
 const ns=graph.nodes.filter(v=>!isSystem(v)&&v.npc===n.npc),ids=new Set(ns.map(v=>v.id)),edges=graph.edges.filter(e=>ids.has(e.from)||ids.has(e.to));
 $('inspector').innerHTML=`<div class="inspector-head"><h2>管理 NPC · ${esc(n.npc)}</h2><button data-action="back-module">返回模块</button></div><div class="inspector-content"><p>整组共 ${ns.length} 个模块、${edges.length} 条相关连线。</p><label>NPC 姓名<input id="npc-name" maxlength="100" value="${esc(n.npc)}" aria-describedby="npc-error"></label><label class="npc-sync"><input id="npc-sync" type="checkbox" checked>同步本 NPC 设定和提示词中的旧名</label><p>保留已有记忆和连线。其他角色的提示词、用户输入及历史原文不会替换，请按需要检查。</p><p id="npc-error" role="status" class="error-text"></p><button data-action="rename-npc">应用姓名</button><button data-action="copy-npc">复制整个 NPC</button><section class="npc-delete-section"><h3>删除整个 NPC</h3><p>移除这 ${ns.length} 个模块及相关连线。保留系统层、其他 NPC 和实验历史；删除后可撤销。</p><button class="danger" data-action="delete-npc">删除整个 NPC</button></section></div>`;return;
 }
 const t=run?.trace.find(t=>t.node===n.id);let content='';
 if(panel==='edit')content=`<div class="field-pair"><label>模块名称<input data-field="name" maxlength="120" value="${esc(n.name)}"></label><label>归属层级<select data-field="scope"><option value="system" ${isSystem(n)?'selected':''}>系统层</option>${!['world','router','director'].includes(n.type)?`<option value="npc" ${!isSystem(n)?'selected':''}>NPC 内</option>`:''}</select></label>${!isSystem(n)?`<label>模块归属 NPC<select data-field="npc">${[...new Set(graph.nodes.filter(v=>!isSystem(v)).map(v=>v.npc))].map(name=>`<option value="${esc(name)}" ${name===n.npc?'selected':''}>${esc(name)}</option>`).join('')}</select></label>`:''}</div><datalist id="npc-names">${[...new Set(graph.nodes.filter(n=>!isSystem(n)).map(n=>n.npc))].map(npc=>`<option value="${esc(npc)}">`).join('')}</datalist>${['input','system'].includes(n.type)?`<label>${n.type==='input'?'输入内容':'系统设定'}<textarea data-config="text" maxlength="30000" rows="10" spellcheck="false">${esc(n.config.text||'')}</textarea></label>`:''}${['ai','remember','forget','router','director'].includes(n.type)?`<label>AI 提示词<textarea data-config="prompt" maxlength="30000" rows="12" spellcheck="false">${esc(n.config.prompt||'')}</textarea></label><p>${n.type==='router'?'只选择已连接的 NPC，未选中的分支不会调用 AI。':n.type==='director'?'输出下一步计划，不自动改写世界事实。':'这里编辑任务指令。'}完整请求及上游输入在“运行记录”中查看。</p>`:''}${n.type==='memory'?`<label>初始记忆（JSON）<textarea data-config="memories" rows="12" spellcheck="false" aria-describedby="field-error" aria-invalid="${draftErrors.has(n.id)}">${esc(rawMemories.get(n.id)??JSON.stringify(n.config.memories??[],null,2))}</textarea></label><p id="field-error" class="error-text" role="status">${esc(draftErrors.get(n.id)||'')}</p><button data-action="format-memory">格式化 JSON</button><p>每项含唯一 id 和 content。例：[{"id":"name","content":"玩家自称海燕"}]。勾选“从初始状态运行”时生效。</p>`:''}${n.type==='world'?`<label>初始世界状态（JSON）<textarea data-config="world" rows="12" spellcheck="false" aria-describedby="field-error" aria-invalid="${draftErrors.has(n.id)}">${esc(rawMemories.get(n.id)??JSON.stringify(n.config.world??{},null,2))}</textarea></label><p id="field-error" class="error-text" role="status">${esc(draftErrors.get(n.id)||'')}</p><button data-action="format-memory">格式化 JSON</button><p>保存已确认事实：时间、地点、物品、事件或目标进度。AI 的计划不会自动写入；修改初始值后，勾选“从初始状态运行”生效。</p>`:''}<p class="edit-note">输入即存本机草稿 · Ctrl+S 保存画布</p><h3>输入连接</h3>${connections(n,'in')}<h3>输出连接</h3>${connections(n,'out')}`;
 else if(panel==='result')content=run?`${nodeMemories(n)?`<details><summary>当前记忆 · ${esc(owner(n))} · ${nodeMemories(n).length} 条</summary><pre>${esc(JSON.stringify(nodeMemories(n),null,2))}</pre></details>`:''}<h3>执行结果</h3>${t?`<pre>${esc(JSON.stringify(t.output??{error:t.error},null,2))}</pre><details><summary>实际输入</summary><pre>${esc(JSON.stringify(t.inputs,null,2))}</pre></details>${t.call?`<details open><summary>AI 完整请求、回复与用量</summary><pre>${esc(JSON.stringify(t.call,null,2))}</pre></details>`:''}${t.proposal?`<details><summary>${n.type==='router'?'角色选择依据':n.type==='director'?'剧情计划':'记忆 / 遗忘候选'}</summary><pre>${esc(JSON.stringify(t.proposal,null,2))}</pre></details>`:''}`:'<p>此模块尚未执行。</p>'}`:'<h3>尚无当前运行记录</h3><p>运行后查看实际输入和回复，也可在底部加载历史。修改配置后需新建运行，已保存的历史仍可回看。</p>';
 else content=`<p>执行代码（只读）。修改 src/lab/canvas.ts 后重启服务。历史记录展示运行时的源码。</p><pre class="source-view">${esc(run?.engineSource||engine)}</pre>`;
 $('inspector').innerHTML=`<div class="inspector-head"><div class="inspector-title"><h2>${esc(n.name)}</h2><button data-action="expand">${document.body.classList.contains('editor-wide')?'收起编辑区':'展开编辑区'}</button></div><label class="module-picker">切换模块<select id="module-picker">${graph.nodes.map(v=>`<option value="${v.id}" ${v.id===n.id?'selected':''}>${esc(owner(v)+' / '+v.name)}</option>`).join('')}</select></label><div class="inspector-actions">${!isSystem(n)?'<button data-action="manage-npc">管理此 NPC</button>':''}<button data-action="locate">定位模块</button><button data-action="duplicate">复制模块</button><button class="danger" data-action="delete">删除模块</button></div><div class="inspector-tabs" aria-label="详情视图">${[['edit','编辑'],['result','运行记录'],['code','代码']].map(([value,label])=>`<button data-panel="${value}" aria-pressed="${panel===value}">${label}</button>`).join('')}</div></div><div class="inspector-content">${content}</div>`;
}
$('nodes').addEventListener('click', e => { if (busy)
    return; if(e.target.closest('[data-rename-node]'))return; const del=e.target.closest('[data-delete-node]');if(del)return deleteSelection(del.dataset.deleteNode);const node = e.target.closest('[data-node]'); if (!node)
    return; const id = node.dataset.node, port = e.target.dataset.port; if (port === 'out') {
    pending = id;
    notice('已选择输出端；点击目标模块的输入端');
    return;
} if (port === 'in' && pending) {
    if (pending === id || graph.edges.some(x => x.from === pending && x.to === id)) {
        notice('不能连接自身或重复连接', true);
        return;
    }
    graph.edges.push({ id: uid(), from: pending, to: id });
    pending = null;
    dirty();
    notice('连线已建立。执行前会检查是否存在循环。');
} selected = id; selectedEdge=null;editGroup=null;if(panel==='npc')panel='edit';render();$('inspector').scrollTop=0; });
$('nodes').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('article') && !busy) {
    selected = e.target.closest('[data-node]')?.dataset.node;
    selectedEdge=null;render();
} });
$('nodes').addEventListener('pointerdown', e => { if (busy || e.button!==0 || !e.target.closest('.node-head') || e.target.closest('button,[data-rename-node],input'))
    return; const el = e.target.closest('[data-node]'), n = graph.nodes.find(n => n.id === el.dataset.node); selected = n.id;selectedEdge=null; const sx = e.clientX, sy = e.clientY, x = n.x, y = n.y; el.setPointerCapture(e.pointerId); let moved = false; const move = ev => { if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4)return;moved = true; n.x = Math.max(10, x + (ev.clientX - sx) / scale); n.y = Math.max(10, y + (ev.clientY - sy) / scale); el.style.left = n.x + 'px'; el.style.top = n.y + 'px'; wires(); }; const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); if (moved) {
    editGroup=null;dirty();render();
} }; el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); });
$('inspector').addEventListener('input',e=>{
 if(busy||(!e.target.dataset.field&&!e.target.dataset.config))return;
 const n=graph.nodes.find(n=>n.id===selected);if(!n)return;
 editGroup=n.id+':'+(e.target.dataset.field||e.target.dataset.config);
 if(e.target.dataset.field==='scope'){const peer=graph.nodes.find(v=>v.id!==n.id&&!isSystem(v));n.scope=e.target.value;n.npc=isSystem(n)?'':peer?.npc||'NPC 1';if(!isSystem(n)&&!peer){graph.npcKeys??={};graph.npcKeys[n.npc]=uid();}dirty();render();return;}
 if(e.target.dataset.field==='npc'){n.npc=e.target.value;dirty();render();notice('已移动模块的归属。角色整组改名请点击管理此 NPC。');return;}
 if(e.target.dataset.field)n[e.target.dataset.field]=e.target.value;
 if(e.target.dataset.config){const key=e.target.dataset.config;
  if(key==='memories'||key==='world'){rawMemories.set(n.id,e.target.value);try{n.config[key]=key==='world'?parseWorld(e.target.value):parseMemories(e.target.value);draftErrors.delete(n.id);}catch(err){draftErrors.set(n.id,err.message);}$('field-error').textContent=draftErrors.get(n.id)||'';e.target.setAttribute('aria-invalid',String(draftErrors.has(n.id)));}
  else n.config[key]=e.target.value;
 }
 dirty();const el=$('nodes').querySelector(`[data-node="${n.id}"]`);el.setAttribute('aria-label',owner(n)+' '+n.name);el.querySelector('.node-head strong').textContent=n.name;el.querySelector('.node-delete').setAttribute('aria-label','删除 '+owner(n)+' / '+n.name);const title=$('inspector').querySelector('h2');if(title)title.textContent=n.name;
 el.querySelector('.node-body').innerHTML=`<div class="npc-tag">${esc(owner(n))}</div><span class="preview">${esc((n.config.text||n.config.prompt||'接收连接的输出').slice(0,100))}</span>`;wires();
 notice(draftErrors.has(n.id)?'JSON 尚未完成，文字已保留；修正后才能保存和运行。':'已自动保存本机草稿。Ctrl+S 保存画布。',draftErrors.has(n.id));
});
$('inspector').addEventListener('keydown',e=>{if(e.target.id==='npc-name'&&e.key==='Enter'&&!e.isComposing&&!busy){e.preventDefault();renameNpc();}});
$('inspector').addEventListener('focusout',()=>{editGroup=null;lastGroup=null;});
$('inspector').addEventListener('change',e=>{if(e.target.id==='module-picker'&&!busy){selected=e.target.value;selectedEdge=null;render();locateSelected();}});
$('inspector').addEventListener('click',e=>{
 if(busy)return;const button=e.target.closest('button');if(!button)return;editGroup=null;
 if(button.dataset.panel){panel=button.dataset.panel;inspect();updateActions();return;}
 if(button.dataset.remove){graph.edges=graph.edges.filter(e=>e.id!==button.dataset.remove);dirty();render();notice('连线已断开，Ctrl+Z 可撤销。');return;}
 const action=button.dataset.action;
 if(action==='copy-selection')return copySelection();if(action==='delete-selection')return removeSelection();if(action==='clear-selection'){clearMulti();render();return;}
 if(action==='manage-npc')return manageNpc(graph.nodes.find(n=>n.id===selected)?.npc);
 if(action==='back-module'){panel='edit';render();return;}
 if(action==='rename-npc')return renameNpc();
 if(action==='delete-npc')return deleteNpc();
 if(action==='copy-npc')return duplicateNpc(graph.nodes.find(n=>n.id===selected)?.npc);
 if(action==='delete')deleteSelection();if(action==='duplicate')duplicateNode();if(action==='locate')locateSelected();
 if(action==='expand'){document.body.classList.toggle('editor-wide');inspect();}
 if(action==='format-memory'){const n=graph.nodes.find(n=>n.id===selected);try{const key=n.type==='world'?'world':'memories';const text=rawMemories.get(n.id)??JSON.stringify(n.config[key]??(key==='world'?{}:[]));const value=key==='world'?parseWorld(text):parseMemories(text);n.config[key]=value;rawMemories.set(n.id,JSON.stringify(value,null,2));draftErrors.delete(n.id);dirty();render();}catch(err){notice(err.message,true);}}
});
function selectWire(e){if(busy)return;const group=e.target.closest('[data-manage-npc]');if(group){manageNpc(group.dataset.manageNpc);return;}const target=e.target.closest('[data-edge]');if(!target)return;clearMulti();selectedEdge=target.dataset.edge;selected=null;pending=null;editGroup=null;render();notice('已选中连线，Delete 删除，Ctrl+Z 撤销。');}
$('wires').addEventListener('click',selectWire);
$('wires').addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();selectWire(e);}});
$('undo').onclick=()=>restoreEdit();$('redo').onclick=()=>restoreEdit(true);$('duplicate').onclick=()=>selectionIds().size?copySelection():duplicateNode();$('delete-selected').onclick=()=>selectionIds().size?removeSelection():panel==='npc'&&selected?deleteNpc():deleteSelection();
$('manage-npc').onclick=()=>manageNpc($('npc-picker').value);
$('empty-npc').onclick=()=>$('npc').click();
$('name').addEventListener('input', () => { if(busy)return;editGroup='graph-name';graph.name = $('name').value; dirty(); });
$('name').addEventListener('blur',()=>{editGroup=null;lastGroup=null;});
$('add').onclick=()=>{
 if(busy)return;if(graph.nodes.length>=80)return notice('最多 80 个模块。',true);clearMulti();editGroup=null;
 const type=$('add-type').value,scope=['world','router','director'].includes(type)?'system':$('add-scope').value;
 const npc=scope==='system'?'':graph.nodes.find(n=>n.id===selected&&!isSystem(n))?.npc||graph.nodes.find(n=>!isSystem(n))?.npc||'NPC 1';
 const presets={forget:{prompt:'删除过时或与当前任务无关的记忆，保留仍有效的信息，并说明原因。'},remember:{prompt:'从实际消息提取值得保留的信息；保留发言者与来源，不把说法当作已确认事实。'},memory:{memories:[]},world:{world:{}},router:{prompt:'根据输入、场景和候选名单选择适合回应的 NPC。可以选择一位、多位或无人。'},director:{prompt:'读取世界状态和输入，提出下一步剧情建议；不要将计划当成已发生的事件。'},ai:{prompt:'根据连接的消息、记忆与剧情建议自然回应。'}};
 const n={id:uid(),type,name:labels[type],scope,npc,x:Math.max(20,Math.round(($('viewport').scrollLeft-canvasOriginX)/scale)+60),y:Math.max(55,Math.round(($('viewport').scrollTop-canvasOriginY)/scale)+60),config:presets[type]||{text:''}};
 while(graph.nodes.some(v=>Math.abs(v.x-n.x)<200&&Math.abs(v.y-n.y)<165)){n.x+=35;n.y+=190;}
 if(scope==='npc'&&!graph.nodes.some(v=>!isSystem(v)&&v.npc===npc)){graph.npcKeys??={};graph.npcKeys[npc]=uid();}
 graph.nodes.push(n);selected=n.id;selectedEdge=null;panel='edit';dirty();render();locateSelected();
};
$('add-type').addEventListener('change',()=>{const systemOnly=['world','router','director'].includes($('add-type').value);if(systemOnly)$('add-scope').value='system';$('add-scope').disabled=systemOnly;});
$('system-example').onclick=async()=>{
 if(busy)return;lock(true);try{validateEdits();await api('/api/canvas/graph',{graph});const d=await api('/api/canvas/defaults');await api('/api/canvas/graph',{graph:d.systemGraph});graph=d.systemGraph;run=null;resetEditing();selected=graph.nodes[0].id;baseline=snapshot();dirty();render();fit();await lists();notice('已创建系统层 + 两个 NPC 的示例；当前画布已另行保存。');}catch(e){notice(e.message,true);}finally{lock(false);}
};
$('npc').onclick = async () => { if (busy)
    return; try {
    const d = await api('/api/canvas/defaults');
    let index = 1;
    while (graph.nodes.some(n => n.npc === 'NPC ' + index))
        index++;
    const npc = 'NPC ' + index, mapping = new Map(d.graph.nodes.map(n => [n.id, uid()]));
    const y = Math.max(...graph.nodes.map(n => n.y), 0) + 240;
    for (const n of d.graph.nodes) {
        n.id = mapping.get(n.id);
        n.npc = npc;
        n.y += y;
        if (n.type === 'system')
            n.config.text = `你是${npc}，根据收到的消息自然回应。`;
        if (n.type === 'input')
            n.config.text = '';
    }
    if(graph.nodes.length+d.graph.nodes.length>80)throw new Error('最多 80 个模块。');clearMulti();editGroup=null;graph.npcKeys??={};graph.npcKeys[npc]=uid();graph.nodes.push(...d.graph.nodes);
    graph.edges.push(...d.graph.edges.map(e => ({ id: uid(), from: mapping.get(e.from), to: mapping.get(e.to) })));
    dirty();
    selected = d.graph.nodes[0].id;selectedEdge=null;panel='edit';
    render();
    $('viewport').scrollTop = canvasOriginY+y * scale;
    notice('新 NPC 已添加。将上一 NPC 的输出连接到它的用户输入，即可传递消息。');
}
catch (e) {
    notice(e.message, true);
} };
async function lists() { const [gs, rs] = await Promise.all([api('/api/canvas/graphs'), api('/api/canvas/runs')]); $('saved').innerHTML = '<option value="">加载画布</option>' + gs.map(g => `<option value="${g.id}">${esc(g.name)}</option>`).join(''); $('history').innerHTML = '<option value="">选择运行记录</option>' + rs.map(r => `<option value="${r.id}">${esc(r.name)} · ${stateLabels[r.status] || r.status} · ${r.cursor}/${r.total} · ${new Date(r.createdAt).toLocaleString()}</option>`).join(''); if (run)
    $('history').value = run.id; return gs; }
$('save').onclick = async () => { try {
    validateEdits();
    await api('/api/canvas/graph', { graph });
    await lists();
    notice('画布已保存。');
}
catch (e) {
    notice(e.message, true);
} };
$('saved').onchange = async () => { if (!$('saved').value)
    return; try {
    const gs = await api('/api/canvas/graphs');
    graph = gs.find(g => g.id === $('saved').value);
    resetEditing();
    run = null;
    selected = null;
    localStorage.setItem('canvas-draft', JSON.stringify(graph));
    baseline=snapshot();render();
}
catch (e) {
    notice(e.message, true);
} };
function lock(value) { busy = value;updateActions(); document.querySelectorAll('header button,header input,header select,nav button,nav select,nav input,.history button,.history select,aside input,aside textarea').forEach(e => e.disabled = value);$('add-scope').disabled=value||['world','router','director'].includes($('add-type').value); }
async function execute(mode, newOnly = false) { if(!busy)clearMulti(); if (busy)
    return; let monitor = null; lock(true); try {
    validateEdits();
    if (!run || !['ready', 'paused'].includes(run.status) || newOnly)
        run = await api('/api/canvas/run', { graph, fresh: $('fresh').checked });
    if (!newOnly) {
        notice(mode === 'step' ? '执行至下一次 AI 调用结束…' : '按连线执行所有模块…');
        const activeId = run.id;
        monitor = setInterval(async () => { try {
            const current = await api('/api/canvas/runs/' + activeId);
            if (busy && run?.id === activeId) {
                const next = graph.nodes.find(n => n.id === current.order[current.cursor]);
                $('run-status').textContent = `运行中 · ${current.cursor}/${current.order.length} 模块 · ${next?owner(next):''} ${next?.name || ''}`;
            }
        }
        catch { } }, 1200);
        run = await api('/api/canvas/advance', { runId: activeId, mode });
        clearInterval(monitor);
    }
    selected = run.trace.findLast(t => t.call)?.node ?? run.trace.at(-1)?.node ?? selected;selectedEdge=null;panel='result';
    render();
    await lists();
    notice(run.error || `${run.status === 'paused' ? '已暂停在下一次 AI 调用前' : run.status === 'completed' ? '全部执行完成，世界状态与各层记忆已保存' : '运行快照已创建'} · ${run.cursor}/${run.order.length} 模块`, !!run.error);
}
catch (e) {
    notice(e.message, true);
}
finally {
    if (monitor)
        clearInterval(monitor);
    lock(false);$('add-scope').disabled=['world','router','director'].includes($('add-type').value);
} }
$('step').onclick = () => execute('step');
$('all').onclick = () => execute('all');
$('start').onclick = () => execute('step', true);
$('load-run').onclick = async () => { if (!$('history').value || busy)
    return; try {
    run = await api('/api/canvas/runs/' + $('history').value);
    graph = structuredClone(run.graph);
    resetEditing();panel='result';
    selected = run.trace.findLast(t => t.call)?.node ?? run.trace.at(-1)?.node ?? null;
    baseline=snapshot();render();
    notice('已载入冻结运行快照。暂停的记录可以继续；修改配置将创建新运行。');
}
catch (e) {
    notice(e.message, true);
} };
$('export').onclick = () => { if (!run)
    return notice('请先运行或载入历史'); const url = URL.createObjectURL(new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = 'canvas-' + run.id + '.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); };
function paintCanvas(){
 const view=$('viewport'),size=dimensions();$('stage').style.transform=`translate(${canvasOriginX}px,${canvasOriginY}px) scale(${scale})`;
 $('extent').style.width=(size.width*scale+canvasOriginX+view.clientWidth)+'px';$('extent').style.height=(size.height*scale+canvasOriginY+view.clientHeight)+'px';$('zoom').textContent=Math.round(scale*100)+'%';
}
function setCanvasZoom(next,x,y){
 const view=$('viewport'),worldX=(view.scrollLeft+x-canvasOriginX)/scale,worldY=(view.scrollTop+y-canvasOriginY)/scale;
 scale=Math.max(.15,Math.min(2.5,next));let left=worldX*scale+canvasOriginX-x,top=worldY*scale+canvasOriginY-y;
 if(left<0){canvasOriginX-=left;left=0;}if(top<0){canvasOriginY-=top;top=0;}paintCanvas();view.scrollLeft=left;view.scrollTop=top;
}
function zoom(delta){if(!delta){paintCanvas();return;}const view=$('viewport');setCanvasZoom(scale+delta,view.clientWidth/2,view.clientHeight/2);}
$('minus').onclick=()=>zoom(-.1);$('plus').onclick=()=>zoom(.1);
function fit(){const view=$('viewport'),size=dimensions();canvasOriginX=0;canvasOriginY=0;scale=Math.min(1,Math.max(.15,(view.clientWidth-25)/size.width));paintCanvas();view.scrollLeft=0;view.scrollTop=0;}
$('viewport').addEventListener('wheel',e=>{
 if(!graph||e.target.closest('input,textarea,select,[contenteditable="true"]'))return;e.preventDefault();if(canvasPanning)return;
 const view=$('viewport'),rect=view.getBoundingClientRect(),delta=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?view.clientHeight:1);
 setCanvasZoom(scale*Math.exp(-Math.max(-300,Math.min(300,delta))*.0015),e.clientX-rect.left-view.clientLeft,e.clientY-rect.top-view.clientTop);
},{passive:false});
$('viewport').addEventListener('pointerdown',e=>{
 if(!graph||e.button!==1)return;
 e.stopPropagation();
 const view=$('viewport'),sx=e.clientX,sy=e.clientY,left=view.scrollLeft,top=view.scrollTop,ox=canvasOriginX,oy=canvasOriginY;
 canvasPanning=true;view.classList.add('panning');view.setPointerCapture(e.pointerId);e.preventDefault();
 const move=ev=>{let x=left-(ev.clientX-sx),y=top-(ev.clientY-sy);canvasOriginX=ox+Math.max(0,-x);canvasOriginY=oy+Math.max(0,-y);paintCanvas();view.scrollLeft=Math.max(0,x);view.scrollTop=Math.max(0,y);};
 const end=()=>{canvasPanning=false;view.classList.remove('panning');view.removeEventListener('pointermove',move);view.removeEventListener('pointerup',end);view.removeEventListener('pointercancel',end);view.removeEventListener('lostpointercapture',end);if(view.hasPointerCapture(e.pointerId))view.releasePointerCapture(e.pointerId);};
 view.addEventListener('pointermove',move);view.addEventListener('pointerup',end);view.addEventListener('pointercancel',end);view.addEventListener('lostpointercapture',end);
},true);
$('viewport').addEventListener('auxclick',e=>{if(e.button===1)e.preventDefault();});
$('fit').onclick = fit;
$('copy').onclick = async () => { if (busy)
    return; const copy = structuredClone(graph); copy.id = uid(); copy.name += ' · 副本'; try {
    validateEdits();
    await api('/api/canvas/graph', { graph: copy });
    graph = copy;resetEditing();
    dirty();
    render();
    await lists();
    notice('副本已保存，使用独立记忆空间。');
}
catch (e) {
    notice(e.message, true);
} };
document.addEventListener('keydown',e=>{
 if(!graph||busy||e.isComposing)return;
 const mod=e.ctrlKey||e.metaKey,typing=!!e.target.closest('input,textarea,select,[contenteditable="true"]');
 if(mod&&e.key.toLowerCase()==='s'){e.preventDefault();$('save').click();return;}
 if(e.key==='Escape'){clearMulti();render();pending=null;notice('已取消连线。');return;}if(typing)return;
 if((e.key==='Delete'||e.key==='Backspace')&&(selected||selectedEdge||selectionIds().size)){e.preventDefault();if(selectionIds().size)removeSelection();else if(panel==='npc')deleteNpc();else deleteSelection();}
 if(mod&&e.key.toLowerCase()==='z'){e.preventDefault();restoreEdit(e.shiftKey);}
 if(mod&&e.key.toLowerCase()==='y'){e.preventDefault();restoreEdit(true);}
 if(mod&&e.key.toLowerCase()==='d'){e.preventDefault();if(selectionIds().size)copySelection();else duplicateNode();}
});
try {
    const b = await api('/api/bootstrap');
    token = b.token;
    const d = await api('/api/canvas/defaults');
    engine = d.engineSource;
    graph = d.graph;
    try {
        const saved = JSON.parse(localStorage.getItem('canvas-draft') || 'null');
        if (saved)
            graph = saved;
    }
    catch { }
    try{const saved=JSON.parse(localStorage.getItem('canvas-memory-edits')||'null');if(saved?.id===graph.id)for(const [id,text] of saved.raw)if(graph.nodes.some(n=>n.id===id)){rawMemories.set(id,text);try{const n=graph.nodes.find(n=>n.id===id);if(n.type==='world')parseWorld(text);else parseMemories(text);}catch(e){draftErrors.set(id,e.message);}}}catch{}
    selected = graph.nodes[0]?.id;
    baseline=snapshot();render();
    fit();
    await lists();
    notice(`已连接 ${b.settings.model || '尚未配置模型'}。点选模块可删除、复制；Ctrl+Z 撤销。`);
}
catch (e) {
    notice(e.message, true);
}

function inlineRename(target,name,npc){
 clearMulti();
 if(busy||target.querySelector('input'))return;
 const input=document.createElement('input');input.className='inline-name';input.value=name;input.maxLength=npc?100:120;input.setAttribute('aria-label',npc?'重命名 NPC':'重命名模块');target.replaceChildren(input);const measure=document.createElement('canvas').getContext('2d');const resize=()=>{const style=getComputedStyle(input);measure.font=style.font;input.style.width=Math.ceil(Math.max(32,measure.measureText(input.value||' ').width+16))+'px';};input.addEventListener('input',resize);resize();input.focus();input.select();let ended=false;
 const finish=cancel=>{if(ended)return;const value=input.value.trim();if(!cancel&&!value){input.setCustomValidity('名称不能为空');input.reportValidity();input.focus();return;}ended=true;if(cancel||value===name){render();return;}
 if(npc){manageNpc(name);$('npc-name').value=value;renameNpc();}else{const n=graph.nodes.find(n=>n.id===target.dataset.renameNode);if(n){n.name=value;editGroup=null;dirty();render();}}};
 input.addEventListener('click',e=>e.stopPropagation());input.addEventListener('pointerdown',e=>e.stopPropagation());input.addEventListener('keydown',e=>{e.stopPropagation();if(e.isComposing)return;if(e.key==='Enter'){e.preventDefault();finish(false);}if(e.key==='Escape'){e.preventDefault();finish(true);}});input.addEventListener('blur',()=>finish(false));
}
$('stage').addEventListener('click',e=>{if(busy)return;const copier=e.target.closest('[data-copy-npc]');if(copier){duplicateNpc(copier.dataset.copyNpc);return;}const toggle=e.target.closest('[data-toggle-npc]');if(toggle){const name=toggle.dataset.toggleNpc;graph.collapsedNpcs=collapsed(name)?graph.collapsedNpcs.filter(v=>v!==name):[...(graph.collapsedNpcs??[]),name];pending=null;layoutDirty();render();return;}const manager=e.target.closest('#groups [data-manage-npc]');if(manager){manageNpc(manager.dataset.manageNpc);return;}const title=e.target.closest('[data-rename-node],[data-rename-npc]');if(title)inlineRename(title,title.dataset.renameNpc??graph.nodes.find(n=>n.id===title.dataset.renameNode).name,!!title.dataset.renameNpc);});
$('stage').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.target.matches('input')&&e.target.matches('[data-rename-node]')){e.preventDefault();e.target.click();}});
$('stage').addEventListener('pointerdown',e=>{
 const header=e.target.closest('.npc-dragbar');if(!header||busy||e.button!==0||e.target.closest('button,input'))return;
 const name=header.closest('[data-npc-group]').dataset.npcGroup,ns=graph.nodes.filter(n=>!isSystem(n)&&n.npc===name),initial=ns.map(n=>({n,x:n.x,y:n.y})),sx=e.clientX,sy=e.clientY;let moved=false;
 const move=ev=>{if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4)return;moved=true;const dx=Math.max(20-Math.min(...initial.map(v=>v.x)),(ev.clientX-sx)/scale),dy=Math.max(55-Math.min(...initial.map(v=>v.y)),(ev.clientY-sy)/scale);for(const v of initial){v.n.x=v.x+dx;v.n.y=v.y+dy;const el=$('nodes').querySelector(`[data-node="${v.n.id}"]`);el.style.left=v.n.x+'px';el.style.top=v.n.y+'px';}wires();};
 const end=ev=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);if(ev.type==='pointercancel')for(const v of initial){v.n.x=v.x;v.n.y=v.y;}else if(moved)layoutDirty();render();};document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);e.preventDefault();
});

function clearMulti(){chosenNodes.clear();chosenNpcs.clear();}
function selectionIds(){return new Set((graph?.nodes??[]).filter(n=>chosenNodes.has(n.id)||(!isSystem(n)&&chosenNpcs.has(n.npc))).map(n=>n.id));}
function selectionChanged(){selected=null;selectedEdge=null;pending=null;editGroup=null;panel='edit';render();baseline=snapshot();}
function removeSelection(){
 if(busy)return;const ids=selectionIds();if(!ids.size)return;editGroup=null;lastGroup=null;
 graph.nodes=graph.nodes.filter(n=>!ids.has(n.id));graph.edges=graph.edges.filter(e=>!ids.has(e.from)&&!ids.has(e.to));
 for(const name of Object.keys(graph.npcKeys??{}))if(!graph.nodes.some(n=>!isSystem(n)&&n.npc===name))delete graph.npcKeys[name];
 graph.collapsedNpcs=(graph.collapsedNpcs??[]).filter(name=>graph.nodes.some(n=>!isSystem(n)&&n.npc===name));for(const id of ids){rawMemories.delete(id);draftErrors.delete(id);}clearMulti();selected=null;selectedEdge=null;pending=null;dirty();render();notice(`已删除 ${ids.size} 个模块及相关连线，Ctrl+Z 可整体恢复。`);
}
function copySelection(){
 if(busy)return;const ids=selectionIds(),originals=graph.nodes.filter(n=>ids.has(n.id)),edges=graph.edges.filter(e=>ids.has(e.from)&&ids.has(e.to));if(!ids.size)return;
 if(graph.nodes.length+ids.size>80||graph.edges.length+edges.length>300)return notice('复制将超过 80 个模块或 300 条连线。',true);
 if(originals.some(n=>draftErrors.has(n.id)))return notice('请先修正所选模块的 JSON 配置。',true);
 const names=new Set(graph.nodes.filter(n=>!isSystem(n)).map(n=>n.npc)),renames=new Map(),mapping=new Map(originals.map(n=>[n.id,uid()]));
 for(const name of chosenNpcs){let i=1,next;do{const suffix=i===1?' · 副本':` · 副本 ${i}`;next=name.slice(0,100-suffix.length)+suffix;i++;}while(names.has(next));names.add(next);renames.set(name,next);}
 const dy=Math.max(...graph.nodes.map(n=>n.y+205))+100-Math.min(...originals.map(n=>n.y));
 const copies=originals.map(n=>{const v=structuredClone(n);v.id=mapping.get(n.id);v.y+=dy;if(!isSystem(n)&&renames.has(n.npc)){v.npc=renames.get(n.npc);for(const key of ['prompt',...(v.type==='system'?['text']:[])])if(v.config[key])v.config[key]=v.config[key].split(n.npc).join(v.npc);}else v.name+=' · 副本';return v;});
 graph.npcKeys??={};for(const [old,name] of renames){graph.npcKeys[name]=uid();if(collapsed(old))graph.collapsedNpcs=[...(graph.collapsedNpcs??[]),name];}
 graph.nodes.push(...copies);graph.edges.push(...edges.map(e=>({id:uid(),from:mapping.get(e.from),to:mapping.get(e.to)})));chosenNpcs=new Set(renames.values());chosenNodes=new Set(copies.filter(n=>!chosenNpcs.has(n.npc)||isSystem(n)).map(n=>n.id));selected=null;selectedEdge=null;editGroup=null;lastGroup=null;dirty();render();const box=bounds(copies);$('viewport').scrollTop=Math.max(0,canvasOriginY+box.y*scale-20);notice(`已复制 ${copies.length} 个模块及 ${edges.length} 条所选项之间的连线；NPC 副本记忆独立，Ctrl+Z 撤销。`);
}
function moveSelection(e,ids){
 const initial=graph.nodes.filter(n=>ids.has(n.id)).map(n=>({n,x:n.x,y:n.y})),sx=e.clientX,sy=e.clientY;let moved=false;e.preventDefault();e.stopImmediatePropagation();
 const move=ev=>{if(!moved&&Math.hypot(ev.clientX-sx,ev.clientY-sy)<4)return;moved=true;const dx=Math.max(20-Math.min(...initial.map(v=>v.x)),(ev.clientX-sx)/scale),dy=Math.max(55-Math.min(...initial.map(v=>v.y)),(ev.clientY-sy)/scale);for(const v of initial){v.n.x=v.x+dx;v.n.y=v.y+dy;const el=$('nodes').querySelector(`[data-node="${v.n.id}"]`);el.style.left=v.n.x+'px';el.style.top=v.n.y+'px';}wires();};
 const end=ev=>{document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',end);if(ev.type==='pointercancel')for(const v of initial){v.n.x=v.x;v.n.y=v.y;}else if(moved){layoutDirty();suppressSelectionClick=true;setTimeout(()=>suppressSelectionClick=false,0);}render();};document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',end);
}
$('viewport').addEventListener('click',e=>{
 if(busy)return;if(suppressSelectionClick){e.stopImmediatePropagation();return;}
 const groupButton=e.target.closest('[data-select-npc]'),shell=e.target.closest('[data-npc-group]'),node=e.target.closest('.node'),mod=e.ctrlKey||e.metaKey;
 if(groupButton||(mod&&(shell||node))){e.preventDefault();e.stopImmediatePropagation();if(shell){const name=shell.dataset.npcGroup;if(!mod&&!groupButton)clearMulti();chosenNpcs.has(name)?chosenNpcs.delete(name):chosenNpcs.add(name);}else{const id=node.dataset.node;chosenNodes.has(id)?chosenNodes.delete(id):chosenNodes.add(id);}selectionChanged();return;}
 if(node&&!e.target.closest('button,input,[data-rename-node]')){if(selectionIds().has(node.dataset.node)&&selectionIds().size>1){e.stopImmediatePropagation();return;}clearMulti();}
},true);
$('viewport').addEventListener('pointerdown',e=>{
 if(!graph||busy||e.button!==0)return;const node=e.target.closest('.node'),header=e.target.closest('.npc-dragbar'),mod=e.ctrlKey||e.metaKey;
 if(mod&&(node||header)){e.stopImmediatePropagation();return;}
 if((node||header)&&!e.target.closest('button,input,textarea,select,[data-rename-node]')){
  if(header){const name=header.closest('[data-npc-group]').dataset.npcGroup;if(!chosenNpcs.has(name)){clearMulti();chosenNpcs.add(name);selectionChanged();}moveSelection(e,selectionIds());return;}
  if(selectionIds().has(node.dataset.node)){moveSelection(e,selectionIds());return;}
 }
 if(e.target.closest('.node,.npc-shell,.wire-hit,button,input,textarea,select'))return;
 e.preventDefault();e.stopImmediatePropagation();const view=$('viewport'),r=view.getBoundingClientRect(),sx=e.clientX,sy=e.clientY,priorNodes=new Set(chosenNodes),priorNpcs=new Set(chosenNpcs),add=mod||e.shiftKey;
 const rect=document.createElement('div');rect.className='selection-marquee';view.append(rect);view.setPointerCapture(e.pointerId);
 const move=ev=>{const l=Math.min(sx,ev.clientX),t=Math.min(sy,ev.clientY),right=Math.max(sx,ev.clientX),bottom=Math.max(sy,ev.clientY);rect.style.left=(l-r.left+view.scrollLeft)+'px';rect.style.top=(t-r.top+view.scrollTop)+'px';rect.style.width=(right-l)+'px';rect.style.height=(bottom-t)+'px';chosenNodes=new Set(add?priorNodes:[]);chosenNpcs=new Set(add?priorNpcs:[]);
 const inside=b=>b.left>=l&&b.right<=right&&b.top>=t&&b.bottom<=bottom,hit=b=>b.right>l&&b.left<right&&b.bottom>t&&b.top<bottom;
 for(const shell of $('groups').children){const name=shell.dataset.npcGroup,b=shell.getBoundingClientRect();if(inside(b)||(collapsed(name)&&hit(b)))chosenNpcs.add(name);}
 for(const el of $('nodes').children)if(!el.hidden&&hit(el.getBoundingClientRect()))chosenNodes.add(el.dataset.node);
 for(const el of $('nodes').children)el.classList.toggle('multi-preview',selectionIds().has(el.dataset.node));
 };
 const end=ev=>{view.removeEventListener('pointermove',move);view.removeEventListener('pointerup',end);view.removeEventListener('pointercancel',end);if(ev.type==='pointercancel'){chosenNodes=priorNodes;chosenNpcs=priorNpcs;}rect.remove();if(view.hasPointerCapture(e.pointerId))view.releasePointerCapture(e.pointerId);selectionChanged();};view.addEventListener('pointermove',move);view.addEventListener('pointerup',end);view.addEventListener('pointercancel',end);
},true);
$('box-select').onclick=()=>{if(!busy){clearMulti();selectionChanged();}};

$('auto-layout').onclick=()=>{
 if(busy||!graph?.nodes.length)return;
 const positions=arrangeCanvas(graph);if(graph.nodes.every(n=>n.x===positions.get(n.id).x&&n.y===positions.get(n.id).y)){fit();notice('已是自动整理后的布局。');return;}
 for(const n of graph.nodes)Object.assign(n,positions.get(n.id));
 pending=null;layoutDirty();render();fit();notice('已按连接关系整理模块和 NPC，位置已存草稿；Ctrl+Z 可整体恢复。');
};
$('compile-play').onclick = async () => { try {
    validateEdits();
    await api('/api/canvas/graph', { graph });
    await api('/api/canvas/package?graphId=' + encodeURIComponent(graph.id));
    window.location.href = '/play?graphId=' + encodeURIComponent(graph.id);
}
catch (e) {
    notice(e.message, true);
} };
