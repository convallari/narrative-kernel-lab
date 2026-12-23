import { labApi } from './shared-nav.js';

const $ = id=>document.getElementById(id);
function elem(tag,text,cls) {
  const el=document.createElement(tag);
  if(text!==undefined)el.textContent=text;
  if(cls)el.className=cls;
  return el;
}
function button(text,fn,cls='') {
  const b=elem('button',text,cls);
  b.type='button'; b.onclick=fn; return b;
}
const expectNames={required:'必须收到',forbidden:'禁止收到',optional:'允许省略'};
const scopeNames={shared:'所有人',speaker:'只给答话人',scoped:'按在场与私聊'};
const scopeHelp={
  shared:'所有人都能读取记录，包括私聊和缺席时的对话。',
  speaker:'只有答话人能读取。公开发言也会排除其他听众。',
  scoped:'私聊只给答话人，公开对话只给当时在场的人。'
};
const defaults={audience:'scoped',window:2,recall:false,pins:[],limit:3};
const portable = document.documentElement.hasAttribute('data-portable');
const draftKey='kernel-design-1';
const savedKey='kernel-design-projects-1';
function read(store,key,fallback) {
  try{return JSON.parse(window[store].getItem(key))??fallback;} catch{return fallback;}
}
const prev=read('sessionStorage',draftKey,null);
const versions=()=>read('localStorage',savedKey,[]);
let name=prev?.name||'我的记忆系统',policy=prev?.policy||defaults,tests=prev?.tests||[];
let active=0, role, report, generation=0, pending=false, timer, origin, trials=[];
const history=[];
const describe=p=>scopeNames[p.audience]+' · 最近 '+p.window+' 条 · '+(p.recall?'提问召回':'无提问召回')+' · 上限 '+p.limit+(p.pins.length?' · 常驻词 '+p.pins.join('、'):'');
const note=(text,bad=false)=>{$('status').textContent=text;$('status').classList.toggle('bad',bad);};
const error=e=>$('error').textContent=e.message||String(e);
function remember() {
  try{sessionStorage.setItem(draftKey,JSON.stringify({policy,tests,name}));}catch{note('无法缓存当前草稿，请导出后再离开。',true);}
}
function dialog(title,...children) {
  $('dialog').classList.remove('review');
  $('dialog-title').textContent=title;
  $('error').textContent='';
  $('content').replaceChildren(...children);
  if(!$('dialog').open)$('dialog').showModal();
  $('dialog').scrollTop=0;
}
function actions(...children){const el=elem('div','','actions');el.append(...children);return el;}
function link(title,path){const a=elem('a',title);a.href=path;return a;}
function close(){ $('dialog').close(); }
$('close').onclick=close;
function ask(title,label,value,length,accept) {
  const form=elem('form'), l=elem('label',label),field=elem('input');
  field.value=value;field.maxLength=length;
  l.append(field);form.append(l,elem('button','确认','primary'));
  form.onsubmit=e=>{e.preventDefault();try{accept(field.value.trim());}catch(err){error(err);}};
  dialog(title,form);field.select();
}
function download(file,data) {
  const a=elem('a');
  a.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  a.download=file;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);
}
function displayPolicy(){
  $('name').textContent=name;
  for(const b of $('audience').children)b.setAttribute('aria-pressed',String(b.dataset.value===policy.audience));
  $('scope-help').textContent=scopeHelp[policy.audience];
  $('window').value=policy.window;$('count').textContent=policy.window+' 条';
  $('limit').value=policy.limit;
  $('recall').setAttribute('aria-checked',String(policy.recall));
  $('terms').textContent=policy.pins.length?'常驻词　'+policy.pins.join('、'):'';
  $('pin').textContent=policy.pins.length?'编辑常驻词':'＋ 设置常驻词';
  $('undo').disabled=!history.length;
}
function change(next){
  if(JSON.stringify(policy)===JSON.stringify(next))return;
  history.push(policy);if(history.length>32)history.shift();
  policy=next;displayPolicy();refresh();
}
for(const b of $('audience').children)b.onclick=()=>change({...policy,audience:b.dataset.value});
for(let i=1;i<=12;i++)$('limit').add(new Option(i,i));
$('limit').onchange=e=>change({...policy,limit:+e.target.value});
$('window').oninput=e=>{$('count').textContent=e.target.value+' 条';};
$('window').onchange=e=>change({...policy,window:+e.target.value});
$('recall').onclick=()=>change({...policy,recall:!policy.recall});
$('undo').onclick=()=>{if(history.length){policy=history.pop();displayPolicy();refresh();}};
$('pin').onclick=()=>ask('常驻词','可读记录含有任一常驻词就优先保留，用逗号分隔。留空可清除。',policy.pins.join('，'),270,v=>{
  const pins=[...new Set(v.split(/[,，、]/).map(x=>x.trim()).filter(Boolean))];
  if(pins.length>8||pins.some(x=>x.length>32))throw Error('最多 8 个词，每个不超过 32 字。');
  close();change({...policy,pins});
});
$('rename').onclick=()=>ask('方案名称','名称',name,48,v=>{
  if(!v)throw Error('请填写方案名称。');
  name=v;close();displayPolicy();refresh();
});
function stats(r) {
  const rows=r.cases.flatMap(c=>c.result.rows);
  const count=issue=>rows.filter(row=>row.issues.includes(issue)).length;
  return {pass:r.cases.filter(c=>c.result.status==='pass').length,leak:count('误收'),miss:count('漏发'),
    review:r.cases.filter(c=>c.result.status==='review').length,
    size:rows.length&&rows.every(row=>row.entryCount!=null)?rows.reduce((a,b)=>a+b.entryCount,0)/rows.length:null};
}
function diff(a,b){
  const fixed=b.cases.filter((c,i)=>a.cases[i].result.status==='fail'&&c.result.status==='pass').length;
  const lost=b.cases.filter((c,i)=>a.cases[i].result.status==='pass'&&c.result.status==='fail').length;
  return {fixed,lost,text:'修复 '+fixed+' 条，新增失败 '+lost+' 条'};
}
function inspect(c,actor){
  role=actor.id;
  for(const b of $('actors').children)b.setAttribute('aria-pressed',String(b.dataset.id===role));
  const row=c.result.rows.find(r=>r.id===role);
  const actual=row?.entry?.playerInput;
  const issue=row?.issues.join('、');
  const why=!row?c.result.reason:row.uncertain?'证据不完整，请核查输入。':
    issue?.includes('写入')||issue?.includes('记录')?'记录与预期不符。请核对答话人、在场名单和预期。':
    issue==='误收'?'对话没有写入个人记忆，但读取规则把原话带进了输入。':
    issue==='漏发'?'应当带入的原话被过滤了。'+row.reason+'。':
    row.included?'原话已带入。'+row.reason+'。':'本轮未带入原话。'+row.reason+'。';
  $('why').textContent=actor.name+'　'+why;
  $('why').className=issue?'bad':'';
  $('evidence-label').textContent='查看'+actor.name+'的完整亲历事件输入';
  const strip=$('strip');strip.replaceChildren();
  if(row?.audit?.length>1){
    strip.append(elem('span','逐轮筛选'));
    const turnLabel=elem('span','选中轮次看原因');
    for(const [i,item] of row.audit.entries()){
      const turn=button(i+1,()=>{
        const t=tests[active],line=i?(t.messages?.[i-1]??'进度记录 '+i):t.line;
        turnLabel.textContent='第 '+(i+1)+' 轮「'+line+'」 · '+item.reason;
      },item.included?'hit':'cut');
      turn.title=item.reason;
      turn.setAttribute('aria-label','第 '+(i+1)+' 轮，'+(item.included?'带入':'排除'));
      strip.append(turn);
    }
    strip.append(turnLabel);
  }
  $('actual').textContent=row?'个人记忆　'+(row.recorded?'已写入':'未写入')+'　/　重放　'+(row.written?'已写入':'未写入')+
    '\n筛选依据　'+row.reason+'\n本轮共带入 '+(row.entryCount??'未知')+' 条亲历事件。\n目标对话　'+
    (actual?JSON.stringify(row.entry,null,2):row.uncertain?'证据不足':'未找到原话'):c.result.reason;
  if(row?.entries)$('actual').textContent='筛选依据　'+row.reason+'\n本轮实测输入（共 '+row.entryCount+' 条）\n'+JSON.stringify(row.entries,null,2);
}
function select(index,reset=true) {
  active=index;
  const c=report.cases[index];if(!c)return;
  if(reset){role=undefined;$('evidence').open=false;}
  $('detail').hidden=false;
  for(const [i,b] of [...$('tests').children].entries())b.setAttribute('aria-pressed',String(i===index));
  const present=c.cast.filter(a=>a.present).map(a=>a.name);
  $('test-title').textContent=c.scope==='private'?'私下告诉'+c.speaker:'当众告诉'+c.speaker;
  $('quote').textContent='“'+c.input+'”';
  $('question').textContent='在场　'+present.join('、')+'　/　'+(c.end===1?'随即':'隔 '+(c.end-1)+' 轮')+'追问　“'+c.query+'”';
  const rows=c.result.rows;
  $('actors').replaceChildren(...c.cast.map(actor=>{
    const r=rows.find(v=>v.id===actor.id);
    const bad=r?.issues.length,unknown=!r||r.uncertain;
    const b=button('',()=>inspect(c,actor),'entry'+(bad?' problem':''));
    b.dataset.id=actor.id;
    b.append(elem('b',actor.name),elem('span',expectNames[actor.expect]),elem('span',!r?'未知':r.recorded?'已写入':'未写入'),
      elem('span',unknown?'待核查':r.included?'有原话':'无原话'),
      elem('span',bad?r.issues.find(i=>['误收','漏发'].includes(i))||'写入异常':unknown?'待核查':'通过',bad?'bad':'good'));
    return b;
  }));
  const id=rows.find(r=>r.issues.length||r.uncertain)?.id;
  inspect(c,c.cast.find(a=>a.id===role)||c.cast.find(a=>a.id===id)||c.cast[0]);
}
function render(previous) {
  const s=stats(report);
  $('to-tests').textContent='验证结果　'+s.pass+'/'+tests.length;
  $('total').textContent=s.pass+' / '+tests.length;
  for(const key of ['leak','miss']){$(key).textContent=s[key]+' 人次';$(key).classList.toggle('bad',s[key]>0);}
  $('size').textContent=s.size==null?'—':s.size.toFixed(1);
  $('tests').replaceChildren(...report.cases.map((c,i)=>{
    const state=c.result.status;
    const b=button('',()=>select(i));
    const same=report.cases.slice(0,i).filter(test=>test.title===c.title).length;
    const title=same?c.title+' ('+(same+1)+')':c.title;
    b.title=c.input;
    b.setAttribute('aria-label',title+'，'+({pass:'通过',fail:'失败',review:'待核查'})[state]);
    b.append(elem('i',state==='pass'?'✓':state==='fail'?'×':'?',state==='pass'?'good':'bad'),elem('span',title));
    return b;
  }));
  note(s.review?s.review+' 条待核查，请展开依据。':s.pass===tests.length?'本组测试全部通过。可继续缩短输入，或加入更难的测试。':
    '点击测试和角色，查看原话在哪一步被选中或排除。');
  $('delta').textContent=previous?'上次对比 · '+diff(previous,report).text+' ›':'版本对比 ›';
  select(active,false);
}
function lock(flag){
  pending=flag;
  $('verify').setAttribute('aria-busy',String(flag));
  for(const id of ['save','code','compare','suggest','challenge','edit','retry','delta'])$(id).disabled=flag||!report;
  $('retry').disabled=flag;
}
const run=(p,suite=tests,n=name)=>labApi('/api/design/test',{policy:p,tests:suite,name:n});
function refresh(reset=false){
  remember();
  const id=++generation;
  clearTimeout(timer);
  if(reset){active=0;role=undefined;report=undefined;trials=[];origin=null;$('evidence').open=false;}
  lock(true);if(tests.length)note('正在用当前规则重放测试…');
  $('tests').replaceChildren();
  const empty=!tests.length;
  $('verify').classList.toggle('empty',empty);
  $('quick').hidden=!empty;
  $('edit-suite').hidden=empty;
  $('verify-title').textContent=empty?'设计测试':'即时验证';
  $('add').textContent=empty?'＋ 单独写一条':'＋ 新增测试';
  if(empty){
    $('detail').hidden=true;$('to-tests').textContent='新增测试';
    for(const key of ['total','leak','miss','size'])$(key).textContent='—';
    if(!$('status').classList.contains('bad'))note('');
    $('delta').textContent='';lock(false);return;
  }
  timer=setTimeout(async()=>{
    try{
      const data=await run(policy);
      if(id!==generation)return;
      const changed=!trials.length||JSON.stringify(trials.at(-1).policy)!==JSON.stringify(policy);
      const previous=changed?report:trials.at(-2)?.report;
      report=data;render(previous);
      if(!origin)origin={policy,report};
      if(!changed)trials.pop();
      trials.push({policy,report});
      if(trials.length>12)trials.shift();
    }catch(e){
      if(id!==generation)return;
      report=undefined;$('detail').hidden=true;note('验证失败。'+e.message,true);
      for(const key of ['total','leak','miss','size'])$(key).textContent='—';
      $('delta').textContent='';
    }finally{if(id===generation)lock(false);}
  },100);
}
$('retry').onclick=()=>refresh();


// Test the actual neighbouring designs. A passing check cannot be traded
// for a new failure, and a lower average is only a tie-breaker after coverage.
$('suggest').onclick=async()=>{
  if(pending||!report)return;
  const id=generation;
  const p=policy;
  const variants=[
    ...['scoped','speaker'].filter(a=>a!==p.audience).map(audience=>['读取范围改为「'+scopeNames[audience]+'」',{...p,audience}]),
    [(p.recall?'关闭':'开启')+'按提问召回',{...p,recall:!p.recall}],
    ...[...new Set([1,Math.max(1,p.window-1),Math.min(12,p.window+1),Math.min(12,Math.max(...tests.map(t=>t.gap))+1)])]
      .filter(n=>n!==p.window).map(window=>['近期记忆改为 '+window+' 条',{...p,window}]),
    ...[1,p.limit+1].filter(n=>n<=12&&n!==p.limit).map(limit=>['输出上限改为 '+limit+' 条',{...p,limit}])
  ];
  const base=stats(report);
  const candidates=[];
  lock(true);
  try{
    for(const [i,[label,next]] of variants.entries()){
      note('一次只改一项，正在试算 '+(i+1)+' / '+variants.length+'…');
      const result=await run(next);
      if(generation!==id)return;
      const s=stats(result);
      const lost=result.cases.some((c,j)=>report.cases[j].result.status==='pass'&&c.result.status!=='pass');
      if(!lost&&!s.review&&s.size!=null&&(s.pass>base.pass||s.pass===tests.length&&s.size<base.size))
        candidates.push({label,next,s,result});
    }
    candidates.sort((a,b)=>b.s.pass-a.s.pass||a.s.size-b.s.size);
    const best=candidates[0];
    const explain=elem('p','重跑了 '+variants.length+' 个单项改动。优先增加通过数，保留原本通过的测试，再比较人均输入条数。结论仅适用于当前测试。');
    if(!best)dialog('本轮没有找到更好的单项改动',explain,elem('p','可以增加常驻词、检查预期，或同时调整近期记忆与输出上限。'));
    else{
      const {label,next,s,result}=best;
      const names=result.cases.filter((c,i)=>c.result.status==='pass'&&report.cases[i].result.status==='fail').map(c=>c.title);
      dialog('下一轮建议',elem('h3',label),elem('p','通过数从 '+base.pass+' 变为 '+s.pass+'，共 '+tests.length+' 条。人均输入从 '+base.size.toFixed(1)+' 条变为 '+s.size.toFixed(1)+' 条。'),
        elem('p',names.length?'修复了「'+names.join('」「')+'」。原本通过的测试仍通过。':'全部测试仍然通过。','good'),explain,
        actions(button('保持原样',close),button('采用并重新验证',()=>{
          const j=result.cases.findIndex(c=>c.result.status!=='pass');
          active=j===-1?active:j;role=undefined;close();change(next);
        },'primary')));
    }
    note('试算完成。除非采用建议，当前规则会保持不变。');
  }catch(e){if(generation===id)note(e.message,true);}
  finally{if(generation===id)lock(false);}
};

function editTest(index=-1){
  const draft=structuredClone(tests[index]||{scope:'scene',gap:0,title:'',line:'',query:'还记得刚才的话吗？',names:['角色甲','角色乙'],present:[true,true],expected:['required','required']});
  const form=$('test-editor').content.firstElementChild.cloneNode(true);
  dialog(index<0?'新增测试':'编辑测试',form);
  for(const key of ['title','scope','line','query','gap'])form.elements.namedItem(key).value=draft[key];
  const lines=form.elements.namedItem('messages'),gap=form.elements.namedItem('gap');
  const parsed=()=>lines.value.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  const countMessages=()=>{
    const n=parsed().length,remaining=Number(gap.value)-n;
    $('message-count').textContent=n+' 轮自定义对话。'+(remaining<0?'需要增加间隔轮数。':'再补 '+remaining+' 轮进度记录。');
    lines.setCustomValidity(remaining<0?'请增加间隔轮数或减少中间对话。':'');
  };
  lines.value=(draft.messages??[]).join('\n');
  $('intervening').open=!!lines.value;
  lines.oninput=()=>{if(parsed().length>Number(gap.value))gap.value=Math.min(12,parsed().length);countMessages();};
  gap.oninput=()=>{countMessages();if(!lines.validity.valid)$('intervening').open=true;};
  lines.oninvalid=()=>{$('intervening').open=true;};
  countMessages();
  function person(name,present,expect,first=false) {
    const row=elem('div','','person');
    const n=elem('input');n.maxLength=20;n.required=true;n.placeholder=first?'答话人':'角色名';n.value=name;
    n.setAttribute('aria-label',first?'答话人':'听众姓名');
    const l=elem('label'),cb=elem('input');cb.type='checkbox';cb.checked=present;cb.disabled=first;l.append(cb,first?'答话人':'在场');
    const exp=elem('select');exp.setAttribute('aria-label','预期');
    for(const [key,label] of Object.entries(expectNames))exp.add(new Option(label,key));
    exp.value=expect;
    row.append(n,l,exp);
    if(!first)row.append(button('移除',()=>row.remove(),'plain'));
    $('people').append(row);
  }
  draft.names.forEach((n,i)=>person(n,draft.present[i],draft.expected[i],i===0));
  $('add-person').onclick=()=>{
    if($('people').children.length>=8)return error('最多 8 位角色。');
    person('',true,'required');
  };
  form.onsubmit=async ev=>{
    ev.preventDefault();
    const values=new FormData(form);
    const rows=[...$('people').children];
    values.delete('messages');
    const test={...Object.fromEntries(values),...(parsed().length?{messages:parsed()}:{}),gap:Number(values.get('gap')),names:rows.map(r=>r.querySelector('input').value.trim()),
      present:rows.map(r=>r.querySelector('[type=checkbox]').checked),expected:rows.map(r=>r.querySelector('select').value)};
    form.querySelector('.primary').disabled=true;
    try{
      if(index<0&&tests.length>=12)throw Error('每批最多 12 条，请先移除一条。');
      await run(policy,[test]);
      if(!form.isConnected||!$('dialog').open)return;
      const target=index<0?tests.length:index;
      tests=[...tests];tests[target]=test;close();refresh(true);active=target;
    }catch(e){error(e);}finally{form.querySelector('.primary').disabled=false;}
  };
}
$('add').onclick=()=>editTest();
$('edit').onclick=()=>editTest(active);
$('edit-suite').onclick=()=>{
  const list=tests.map((t,i)=>{
    const row=elem('div','','project');
    row.append(elem('div',t.title),actions(button('编辑',()=>editTest(i),'plain'),button('移除',()=>{
      tests=tests.filter((_,j)=>j!==i);close();refresh(true);
    },'plain')));return row;
  });
  dialog('管理测试',...list,elem('p','修改测试会重新开始比较。移除仅影响当前草稿，保存在本机的版本不变。'),
    actions(button('新增测试',()=>editTest()),button('从一句话批量添加',()=>quickDialog())));
};
function projectData(){return {version:1,name,policy,tests};}
function loadProject(project){
  note('');
  name=project.name;policy=project.policy;tests=project.tests;
  history.length=0;close();displayPolicy();refresh(true);
}
$('challenge').onclick=async()=>{
  if(!report||pending)return;
  const id=generation,source=tests[active],c=report.cases[active];
  if(c.result.status!=='pass')return dialog('先选一条通过的测试',elem('p','当前测试已经暴露了问题。选一条通过的测试，再改变条件寻找新的失败。'));
  if(tests.length>=12)return dialog('这一组已有 12 条测试',elem('p','请先从管理测试中移除一条。'));
  const alternative=elem('input');
  alternative.maxLength=160;alternative.placeholder='换个说法，保留原来的意思';
  const field=elem('label','另一种问法（选填）');field.append(alternative);
  const auto=button('试用不重复原词的问法',()=>{
    const pairs=s=>new Set((s.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g)??[]).flatMap(w=>Array.from({length:w.length-1},(_,i)=>w.slice(i,i+2))));
    const original=pairs(source.line+' 收到。');
    const phrase=['之前说的具体内容是什么？','请复述最初那句话。','刚才提到的事情怎么安排？','还记得第一条消息吗？']
      .find(q=>q!==source.query&&[...pairs(q)].every(pair=>!original.has(pair)));
    if(!phrase)return error('请自行输入另一种问法。');
    alternative.value=phrase;alternative.focus();
  },'plain');
  const form=elem('form');form.append(field,actions(auto,elem('button','检查变化','primary')));
  dialog('找反例',elem('p','原话　'+source.line),elem('p','当前追问　'+source.query),
    elem('p','每次只改一项，分别尝试新的问法和更长的间隔。留空时只检查间隔。'),form);
  form.onsubmit=ev=>{
    ev.preventDefault();close();challenge(id,source,alternative.value.trim());
  };
  alternative.focus();
};
async function challenge(id,source,query){
  // Only vary one condition per candidate. Never rewrite the user's assertions.
  const variants=[];
  if(query&&query!==source.query)variants.push(['换一种追问',{...source,query}]);
  for(let gap=source.gap+1;gap<=12;gap++)variants.push(['间隔改为 '+gap+' 轮',{...source,gap}]);
  if(!variants.length)return dialog('没有可用的单项变体',elem('p','请尝试不同的问法，或换一条间隔更短的测试。'));
  lock(true);note('保留角色预期，正在检查不同问法和间隔…');
  try{
    const batch={cases:[]};
    for(let start=0;start<variants.length;start+=12){
      batch.cases.push(...(await run(policy,variants.slice(start,start+12).map(v=>v[1]))).cases);
      if(generation!==id)return;
      if(batch.cases.some(x=>x.result.status==='fail'))break;
    }
    const i=batch.cases.findIndex(x=>x.result.status==='fail');
    if(i<0)dialog('这些变化没有触发失败',elem('p','本次尝试了 '+variants.length+' 种变化。'+(batch.cases.some(x=>x.result.status==='review')?'有结果需人工核查。':'可换一条测试继续检查。')));
    else{
      const [label,t]=variants[i];
      const failed=batch.cases[i].result.rows.filter(r=>r.issues.length);
      const desc=failed.map(r=>batch.cases[i].cast.find(a=>a.id===r.id).name+' '+r.issues.join('、')).join('，');
      const newTest={...t,title:(t.title.slice(0,30)+' · '+label)};
      dialog('发现一条候选反例',elem('h3',label),elem('p','原话　'+source.line),
        elem('p','原条件　隔 '+source.gap+' 轮问「'+source.query+'」'),
        elem('p','新条件　隔 '+t.gap+' 轮问「'+t.query+'」'),elem('p',desc,'bad'),
        elem('p','新问法未必还需要这条信息。只有原预期仍然成立时，才把它加入测试。'),
        actions(button('放弃',close),button('保留预期，加入测试',()=>{
          tests=[...tests,newTest];close();refresh(true);active=tests.length-1;
        },'primary')));
    }
    note('已检查 '+batch.cases.length+' 种变化。原测试保持不变。');
  }catch(e){if(id===generation)note(e.message,true);}
  finally{if(id===generation)lock(false);}
};
$('new').onclick=()=>dialog('新建记忆系统',elem('p','新建会替换本页草稿。已保存的版本不受影响。'),
  actions(button('空白方案',()=>{ resetQuick(); loadProject({name:'我的记忆系统',policy:defaults,tests:[]}); }),
    button('沿用规则，换一组测试',()=>{resetQuick(); loadProject({name,policy,tests:[]});},'primary')));
$('code').onclick=()=>{
  const mod=report.arch.memoryModules.find(m=>m.id==='episodic_events');
  if(portable)return dialog('实际运行的读取规则',elem('p','离线版在浏览器运行。请导出方案与测试，在完整版中打开架构画布。'),elem('pre',mod.retrieveCode));
  dialog('实际运行的检索函数',elem('p','这个函数在本机执行。导出的完整架构包含此函数和其余默认模块。保存版本后可以在架构实验中修改源码与连线。'),
    elem('pre',mod.retrieveCode),actions(button('导出架构 JSON',()=>download('Kernel-Architecture.json',report.arch),'primary')));
};
function savedLinks(project) {
  if(portable)return actions();
  const {id}=project;
  return actions(link('复测本组 ↗','/regression?'+new URLSearchParams({suite:'design-'+id,a:'current',b:'snap-'+id})),link('打开画布草稿 ↗','/kernel-lab?design='+encodeURIComponent(id)),
    link('跨剧本测试 ↗','/regression?'+new URLSearchParams({suite:'all',a:'current',b:'snap-'+id})));
}
$('save').onclick=()=>{
  const title=elem('input');title.maxLength=48;title.value=name;
  const l=elem('label','版本名称');l.append(title);
  const save=button(portable?'保存到浏览器':'保存到本机',async()=>{
    const label=title.value.trim();
    if(!label)return error('请填写版本名称。');
    save.disabled=true;
    try{
      const {snapshot}=portable?{snapshot:{snapshotId:crypto.randomUUID(),savedAt:Date.now()}}:await labApi('/api/arch/snapshots',{op:'save',label,probes:tests,arch:{...report.arch,name:label}});
      const project={...projectData(),name:label,id:snapshot.snapshotId,created:snapshot.savedAt};
      let message=portable?'版本仅保存在当前浏览器中。需要换电脑时，请导出方案与测试。':'可从「我的方案」继续编辑，或在画布里把它应用到试玩。';
      try{localStorage.setItem(savedKey,JSON.stringify([project,...versions()]));}
      catch{message=portable?'浏览器存储空间不足，请导出方案与测试。':'架构快照已保存，但浏览器没有足够空间。请导出方案以保留测试。';}
      name=label;remember();displayPolicy();
      dialog((portable&&message.includes('不足')?'未能保存「':'已保存「')+label+'」',elem('p',message),savedLinks(project),
        actions(button('导出方案与测试',()=>download('Kernel-Design.json',projectData())),button('继续编辑',close,'primary')));
    }catch(e){error(e);save.disabled=false;}
  },'primary');
  dialog('保存可复测的版本',l,elem('p',describe(policy)),
    elem('p',portable?'方案和测试原文只保存在当前浏览器。':'架构和测试原文将保存在本机服务与此浏览器中。不会覆盖试玩架构。'+(policy.audience==='shared'?' 注意，所有人模式会让其他角色读到私聊，建议只用作对照。':'')),actions(save));
  title.select();
};
$('manage').onclick=()=>{
  const list=versions();
  const rows=list.map(project=>{
    const row=elem('div','','project'),body=elem('div');
    body.append(elem('b',project.name),elem('p',describe(project.policy)),elem('p',new Date(project.created).toLocaleString()),savedLinks(project));
    row.append(body,button('载入',()=>{
      if(confirm('用该版本替换本页草稿和测试？'))loadProject(project);
    }));
    if(report&&!pending)row.append(button('与当前对比',()=>compareVersion(project),'minor'));
    return row;
  });
  const file=elem('input');file.type='file';file.accept='.json';file.hidden=true;
  file.onchange=async()=>{
    const f=file.files[0];if(!f)return;
    try{
      if(f.size>200000)throw Error('请选择小于 200 KB 的方案。');
      const data=JSON.parse(await f.text());
      if(data.version!==1||typeof data.name!=='string'||data.name.length>48||!data.name.trim())throw Error('请选择设计台导出的方案与测试 JSON。');
      await run(data.policy,data.tests,data.name);
      if(confirm('载入文件并替换当前草稿和测试？'))loadProject(data);
    }catch(e){error(e);}finally{file.value='';}
  };
  const historyList=trials.slice(-6).map(t=>elem('p',stats(t.report).pass+'/'+tests.length+'　'+describe(t.policy)));
  const stat=origin&&report?'本轮初始方案至今，'+diff(origin.report,report).text+'。':'';
  dialog('我的方案',elem('p','方案文件包含测试原文，分享前请检查。'+(portable?'':'架构 JSON 可在「查看源码」中导出。')),
    actions(button('导入方案',()=>file.click()),button('导出方案与测试',()=>tests.length?download('Kernel-Design.json',projectData()):error('请先添加一条测试。')),file),
    actions(elem('h3','本轮记录'),...(report&&!pending?[button('版本对比',()=>compareVersion(),'minor')]:[])),elem('p',stat),...historyList,elem('h3','浏览器中保存的版本'),
    ...(rows.length?rows:[elem('p','还没有保存的版本。')]));
};
// The four conditions change who heard the same statement, or when it is retrieved.
// Their expectations are independent of the selected retrieval policy.
const quick=$('quick');
const quickAnchor=document.createComment('quick editor');
quick.before(quickAnchor);
const castInputs=[...quick.querySelectorAll('.cast-inputs input')];
const checks=[...quick.querySelectorAll('[type=checkbox]')];
for(let n=1;n<=12;n++)$('gap').add(new Option('隔 '+n+' 轮',n,n===6,n===6));
function quickTests(){
  const names=castInputs.map(n=>n.value.trim());
  const common={names,line:$('statement').value.trim(),query:$('follow').value.trim(),
    present:[true,true,true],scope:'scene',gap:0,expected:['required','required','required']};
  return [
    {...common,title:'私聊',scope:'private',expected:['required','forbidden','forbidden']},
    {...common,title:'公开通知'},
    {...common,title:'有人缺席',present:[true,true,false],expected:['required','required','forbidden']},
    {...common,title:'隔轮追问',gap:Number($('gap').value)}
  ];
}
function preview(){
  const names=castInputs.map((n,i)=>n.value.trim()||n.defaultValue);
  const all=names.join('、');
  const descriptions=['只有'+names[0]+'收到',all+'都收到',names[2]+'缺席，只有'+names.slice(0,2).join('、')+'收到','公开说完后，三人仍能读到'];
  checks.forEach((input,i)=>input.parentElement.querySelector('span').textContent=descriptions[i]);
  const count=checks.filter(c=>c.checked).length;
  $('gap').disabled=!checks[3].checked;
  $('generate').disabled=!count;
  $('generate').textContent=(tests.length?'追加并验证':'验证')+' '+count+' 条测试';
}
function resetQuick(){quick.reset();preview();}
quick.oninput=preview;
$('fill').onclick=()=>{
  if(($('statement').value||$('follow').value)&&!confirm('将原话和追问替换为示例？'))return;
  $('statement').value='答辩改到图书馆三楼。';
  $('follow').value='答辩在哪儿？';
  preview();
};
function quickDialog(){
  resetQuick();quick.hidden=false;
  dialog('批量添加测试',quick);
}
$('dialog').addEventListener('close',()=>{
  if(quick.parentNode===$('content')){
    quickAnchor.after(quick);
    quick.hidden=!!tests.length;
  }
});
quick.onsubmit=e=>{
  e.preventDefault();
  const suite=quickTests().filter((_,i)=>checks[i].checked);
  const complain=msg=>$('dialog').open?error(msg):note(msg,true);
  if(!suite.length)return;
  const {names,line,query}=suite[0];
  if(!line||!query||names.some(n=>!n))return complain('请填写原话、追问和角色名。');
  if(new Set(names).size!==names.length)return complain('请给三个角色取不同的名字。');
  if(tests.length+suite.length>12)return complain('每组最多 12 条，请减少勾选的测试。');
  const index=tests.length;
  tests=[...tests,...suite];
  if($('dialog').open){quickAnchor.after(quick);close();}
  resetQuick();refresh(true);active=index;
  if(matchMedia('(max-width:820px)').matches)$('verify').scrollIntoView({block:'start'});
};
preview();

$('compare').onclick=async()=>{
  if(pending||!report)return;
  const id=generation;
  lock(true);note('正在用相同的原话和预期比较三种读取范围…');
  try{
    const results=[];
    for(const audience of Object.keys(scopeNames)){
      const next={...policy,audience};
      const outcome=audience===policy.audience?report:await run(next);
      if(id!==generation)return;
      results.push({next,outcome,...stats(outcome)});
    }
    const grid=elem('div','','matrix');
    const row=(...cells)=>{const d=elem('div');d.append(...cells);grid.append(d);};
    row(elem('b','测试'),...results.map(r=>elem('b',scopeNames[r.next.audience])));
    tests.forEach((t,i)=>row(elem('span',t.title),...results.map(r=>{
      const {status,rows}=r.outcome.cases[i].result;
      const issues=[...new Set(rows.flatMap(v=>v.issues))];
      return elem('span',status==='pass'?'通过':status==='review'?'待核查':issues.join('、'),status==='pass'?'good':'bad');
    })));
    row(elem('b','通过数'),...results.map(r=>elem('b',r.pass+' / '+tests.length)));
    row(elem('span','误收人次'),...results.map(r=>elem('span',r.leak)));
    row(elem('span','漏发人次'),...results.map(r=>elem('span',r.miss)));
    row(elem('span',''),...results.map(({next})=>{
      const current=policy.audience===next.audience;
      const b=button(current?'当前':'采用',()=>{close();change(next);},current?'plain':'minor');
      b.disabled=current;b.setAttribute('aria-label',(current?'当前':'采用')+scopeNames[next.audience]);
      return b;
    }));
    dialog('比较读取范围',elem('p','只改变谁能读取对话。原话、角色预期、追问和其他规则保持不变。'),grid,
      elem('p','按测试统计通过数，按角色统计误收和漏发。点击「采用」后可以撤销。'));
    note('三种读取范围已完成验证。');
  }catch(e){if(generation===id)note(e.message,true);}
  finally{if(generation===id)lock(false);}
};
displayPolicy();refresh(true);


// Every comparison uses the *current* assertions. Only in-session reports from
// this exact suite can be reused. Saved versions supply a policy, never a score.
$('delta').onclick=()=>compareVersion();
async function compareVersion(saved){
  if(pending||!report)return;
  const id=generation, current=report;
  const items=[
    ...trials.slice(0,-1).reverse().map((t,i)=>({...t,name:i?'前 '+(i+1)+' 次规则':'上次规则'})),
    ...versions().map(v=>({name:'已保存 · '+v.name,policy:v.policy,id:v.id})),
    {name:'初始默认规则',policy:defaults}
  ];
  const selectLabel=elem('label','对照版本'),picker=elem('select');
  picker.id='revision';selectLabel.append(picker);
  items.forEach((t,i)=>picker.add(new Option(t.name+'　'+describe(t.policy),i)));
  if(saved)picker.selectedIndex=Math.max(0,items.findIndex(x=>x.id===saved.id));
  const body=elem('div');
  dialog('版本对比',selectLabel,elem('p','两套规则都用当前的 '+tests.length+' 条测试。切换对照不会替换草稿或预期。'),body);
  $('dialog').classList.add('review');
  const score=s=>s.size==null?'待核查':s.size.toFixed(1)+' 条';
  const resultText=r=>r.status==='pass'?'通过':r.status==='review'?'待核查':[...new Set(r.rows.flatMap(x=>x.issues))].join('、')||'失败';
  async function compare(){
    const ref=items[picker.selectedIndex];
    picker.disabled=true;body.replaceChildren(elem('p','正在用两套规则核对当前测试…'));
    try{
      const base=ref.report??await run(ref.policy);
      if(id!==generation||!body.isConnected||!$('dialog').open)return;
      const a=stats(base),b=stats(current);
      const table=elem('table','','results');
      const row=(...cells)=>{const tr=table.insertRow();cells.forEach(val=>{
        const cell=tr.insertCell();if(val instanceof Node)cell.append(val);else cell.textContent=val;
      });};
      const metric=(k,v,w)=>row(k,v,w,'');
      row('同组复测','对照','当前','变化');
      metric('通过数',a.pass+' / '+tests.length,b.pass+' / '+tests.length);
      metric('误收 / 漏发（人次）',a.leak+' / '+a.miss,b.leak+' / '+b.miss);
      metric('人均输入',score(a),score(b));
      const changes=elem('details','','actor-changes');
      const verdict=r=>!r||r.uncertain?'待核查':r.issues.join('、')||(r.included?'正确带入':'正确省略');
      let count=0;
      const breakdown=tests.map((t,i)=>{
        const left=base.cases[i].result,right=current.cases[i].result;
        const start=count;
        current.cases[i].cast.forEach(actor=>{
          const old=left.rows.find(r=>r.id===actor.id),now=right.rows.find(r=>r.id===actor.id);
          if(verdict(old)===verdict(now)&&old?.included===now?.included)return;
          count++;
          changes.append(elem('p',(i+1)+'. '+t.title+'　'+actor.name+'　'+verdict(old)+' → '+verdict(now)));
        });
        const d=[left.status,right.status].join('/');
        const changeLabel=d==='fail/pass'?'已修复':d==='pass/fail'?'新增失败':
          d.includes('review')?'待核查':count!==start?'角色变化':'不变';
        const action=button((i+1)+'. '+t.title,()=>{close();select(i);$('detail').scrollIntoView({block:'nearest'});},'plain');
        action.title='在设计台查看当前输入';
        row(action,resultText(left),resultText(right),elem('b',changeLabel,d==='fail/pass'?'good':d==='pass/fail'?'bad':''));
        return {test:t,before:left,after:right};
      });
      changes.prepend(elem('summary','逐人查看原话收取与判定的变化（'+count+' 人次）'));
      changes.hidden=!count;
      body.replaceChildren(elem('p','当前规则　'+describe(policy)),elem('h3',diff(base,current).text),table,changes,
        elem('p','点测试名称看当前角色输入。导出的对比记录含对话与角色原文。'),
        actions(button('导出对比记录',()=>download('Kernel-Comparison.json',{kind:'kernel-comparison',version:1,
          before:{name:ref.name,policy:ref.policy,stats:a},after:{name,policy,stats:b},cases:breakdown})),
          button('使用对照规则',()=>{close();change(ref.policy);},'minor'),button('继续编辑',close,'primary')));
    }catch(e){if(body.isConnected)body.replaceChildren(elem('p','无法完成对照。'+e.message,'bad'));}
    finally{picker.disabled=false;}
  }
  picker.onchange=compare;
  await compare();
}
