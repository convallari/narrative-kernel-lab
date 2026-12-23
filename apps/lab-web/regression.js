import { labApi } from './shared-nav.js';

const $ = id => document.getElementById(id);
const text = (id,line) => { $(id).textContent=line; };
const el = (tag,line) => { const e=document.createElement(tag); e.textContent=line; return e; };
const offline = null;
const route = new URLSearchParams(location.search);
const categories = ['全部','新增问题','已修复','持续失败','持续通过','待核查'];
const expectations = {required:'必须收到',optional:'可以省略',forbidden:'禁止收到'};
const outcomes = {pass:'通过',fail:'失败',review:'待核查'};
let returning=route.has('focus');
let report, filter=0, selected, options, busy=false;
const category = ([a,b]) => a.status==='review'||b.status==='review' ? 5 :
  a.status==='pass' ? b.status==='fail'?1:4 : b.status==='pass'?2:3;
const rowFor=(r,actor)=>r.rows.find(x=>x.id===actor.id);
function label(row) {
  if(!row) return '待核查';
  if(row.issues.length) return row.issues.join('、');
  if(row.uncertain) return '待核查';
  return row.included?'收到':'未收到';
}
function inspect(c,actor) {
  if(!offline) $('open-arch').href='/kernel-lab?'+new URLSearchParams({tab:'ab',test:c.id,actor:actor.id,
    eventRevision:c.revision,a:report.plans[0].id,b:report.plans[1].id,suite:$('suite').value,filter});
  const data=c.results.map(r=>rowFor(r,actor));
  for(const b of $('comparison').querySelectorAll('button')) b.setAttribute('aria-pressed',String(b.dataset.id===actor.id));
  const [a,b]=data;
  const issue=b?.issues.length?b:a?.issues.length?a:null;
  const message=issue?.issues.includes('误收')?'不应知道这段对话，却在亲历事件里找到了原文。':
    issue?.issues.includes('漏发')?'理应收到这段对话，但下一轮输入中没有找到。':
    issue?'个人记忆写入与预期不符，查看下方记录。':
    b?.uncertain||a?.uncertain||!a||!b?'证据不足，需人工核查。':'两个方案都符合该角色的预期。';
  const reason = issue ? (issue===b?'B · ':'A · ') : '';
  text('cause',actor.name+'　'+reason+message);
  text('trace-label','查看'+actor.name+'的写入和输入片段');
  $('entries').replaceChildren(...data.map((r,i)=>{
    const box=el('div','');
    box.append(el('strong',(i?'B':'A')+' · '+report.plans[i].label));
    if(r) box.append(el('p','原记录'+(r.recorded?'已写入':'未写入')+' · 重放'+(r.written?'已写入':'未写入')),
      el('p',r.reason),el('pre',r.entry?JSON.stringify(r.entry,null,2):r.uncertain?'无法判定':'没有这段对话'));
    else box.append(el('p',c.results[i].reason));
    return box;
  }));
}
function showCase(c,byUser=false) {
  selected=c.id;
  for (const b of $('cases').children) b.setAttribute('aria-current',String(b.dataset.id===selected));
  text('scene',c.story+'  /  '+c.group+'  /  第 '+c.revision+' 步');
  text('title',c.title);
  text('player',(c.scope==='private'?'你私下对':'你对')+c.speaker+'说　'+(c.input||'原话缺失'));
  text('reply-line',c.speaker+'　'+c.reply);
  const names=key=>c.cast.filter(a=>a[key]).map(a=>a.name).join('、')||'无人';
  text('context','当时在场　'+names('present')+(names('present')!==names('now')?'　·　检查时在场　'+names('now'):''));
  $('timeline').hidden=!c.events.length;
  $('timeline').open=false;
  $('steps').replaceChildren(...c.events.map(e=>el('li','第 '+e.rev+' 步　'+e.text)));
  text('question','第 '+c.end+' 步后追问　“'+c.query+'”');
  const head=el('div','');
  head.append(...['角色','角色预期','原方案 A','新方案 B'].map(t=>el('span',t)));
  $('comparison').replaceChildren(head);
  for(const actor of c.cast) {
    const b=el('button','');
    b.dataset.id=actor.id;
    b.append(el('b',actor.name),el('span',expectations[actor.expect]));
    for(const result of c.results) {
      const r=rowFor(result,actor);
      const cell=el('span',label(r));
      cell.className=r?.issues.length?'bad':!r||r.uncertain?'warn':'good';
      b.append(cell);
    }
    b.onclick=()=>inspect(c,actor);
    $('comparison').append(b);
  }
  $('trace').open=false;
  const problem=i=>c.cast.find(a=>rowFor(c.results[i],a)?.issues.length);
  const previous=returning&&route.get('focus')===c.id&&c.cast.find(a=>a.id===route.get('actor'));
  inspect(c,previous||problem(1)||problem(0)||c.cast[0]);
  if(byUser && matchMedia('(max-width: 830px)').matches) $('evidence').scrollIntoView({block:'start'});
}
function showList() {
  const visible=report.cases.filter(c=>!filter||category(c.results)===filter);
  const order=[1,3,5,2,4];
  visible.sort((a,b)=>order.indexOf(category(a.results))-order.indexOf(category(b.results)));
  for(const [i,b] of [...$('breakdown').children].entries()) b.setAttribute('aria-pressed',String(i===filter));
  text('case-count',categories[filter]+' · '+visible.length);
  $('cases').replaceChildren(...visible.map(c=>{
    const b=el('button','');
    b.dataset.id=c.id;
    const tag=el('span',categories[category(c.results)]);
    tag.className='tag type'+category(c.results);
    b.append(el('small',c.group+' · '+c.revision+' 步'),tag,el('b',c.title));
    b.onclick=()=>showCase(c,true);
    return b;
  }));
  $('cases').scrollTop=0;
  showCase(visible.find(c=>c.id===(route.get('case')||route.get('focus')))||visible[0]);
  const current=$('cases').querySelector('[aria-current=true]');
  if(current) $('cases').scrollTop=current.offsetTop-$('cases').firstElementChild.offsetTop;
}
function render() {
  const cases=report.cases;
  const counts=categories.map((_,i)=>cases.filter(c=>!i||category(c.results)===i).length);
  const passed=i=>cases.filter(c=>c.results[i].status==='pass').length;
  const remaining=counts[1]+counts[3];
  const title=counts[1]?'修复 '+counts[2]+' 条，新增 '+counts[1]+' 个问题':
    remaining?'修复 '+counts[2]+' 条，仍有 '+remaining+' 条失败':
    counts[5]?'没有新增失败，'+counts[5]+' 条待核查':'新方案通过全部 '+cases.length+' 条测试';
  text('headline',title);
  const hint=report.plans[1].id==='named'&&counts[1]?'只给答话人会漏掉在场听众。':'';
  const change=passed(0)===passed(1)?'两种方案各通过 '+passed(0)+' 条，共 '+cases.length+' 条。':'通过数从 '+passed(0)+' 变为 '+passed(1)+'，共 '+cases.length+' 条。';
  text('hint',hint+change+'点下方结果查看原因。');
  $('conclusion').className=remaining||counts[5]?'warning':'safe';
  $('retry').hidden=report.plans[1].id==='scoped'||!['named','shared'].includes(report.plans[1].id);
  $('breakdown').replaceChildren(...categories.map((name,i)=>{
    const b=el('button',name+' '+counts[i]);
    b.className='type'+i;
    b.disabled=!counts[i];
    b.onclick=()=>{filter=i;showList();};
    return b;
  }));
  const original=Number(route.get('filter'));
  filter=returning&&counts[original]?original:0;
  $('findings').hidden=false;
  showList();
  returning=false;
}
function dirty(){
  $('findings').hidden=true;
  text('run-note','选择已改变，请运行对比。');
}
function plans(a,b){
  const list=options.plans.filter(v=>v.id!=='frozen'||$('suite').value==='saved');
  for(const [key,val] of [['base',a],['candidate',b]]) {
    $(key).replaceChildren(...list.map(v=>new Option(v.label,v.id)));
    $(key).value=val;
  }
}
async function run(){
  if(busy)return;
  const params={suite:$('suite').value,a:$('base').value,b:$('candidate').value};
  if(!params.suite){text('run-note','请先选择测试集。');return;}
  if(params.a===params.b){text('run-note','请选择两种不同的方案。');return;}
  busy=true;
  $('findings').hidden=true;
  const lock=flag=>{ for(const e of $('plans').elements)e.disabled=flag; };
  lock(true);
  text('run','正在对比…');
  text('run-note','正在重放对话并逐人核对两个方案的输入，正式对局不会变化。');
  try {
    if(offline) {
      const ix=[params.a,params.b].map(id=>offline.plans.findIndex(p=>p.id===id));
      report={plans:ix.map(i=>offline.plans[i]),cases:offline.cases.filter(c=>params.suite==='all'||c.specId===params.suite)
        .map(c=>({...c,results:ix.map(i=>c.results[i])}))};
    } else report=await labApi('/api/regression/run',params);
    if(!report.cases.length)throw new Error('请先在记忆检查中保存一个测试。');
    text('run-note',offline?'离线演示 · 使用内核预先运行的结果，切换方案可重新比较。':'本机完成 · 未调用模型，未改变对局。');
    render();
  } catch(err) {text('run-note',err.message);}
  finally {busy=false;lock(false);text('run',offline?'对比结果':'运行对比');}
}
$('export').onclick=()=>{
  const anonymized=report.cases.map((c,i)=>({
    case:c.group==='设计台'||c.group==='我的测试'?'case-'+(i+1):c.id,
    change:categories[category(c.results)],
    results:c.results.map(r=>({status:outcomes[r.status],actors:r.rows.map((row,j)=>({
      role:j+1,expect:expectations[c.cast.find(a=>a.id===row.id)?.expect],observed:label(row),
      recorded:row.recorded,replayed:row.written,uncertain:row.uncertain,
    }))})),
  }));
  const payload={plans:report.plans.map((p,i)=>['shared','named','scoped'].includes(p.id)?p.label:'自定义方案 '+(i?'B':'A')),cases:anonymized};
  const link=el('a','');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
  link.download='Kernel-Lab-Report.json';link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1500);
};
$('plans').onsubmit=e=>{e.preventDefault();run();};
$('suite').onchange=()=>{
  $('start-options').hidden=true;
  $('run').disabled=false;
  text('lead',$('suite').value==='saved'?'对比存为测试时的架构与当前架构，检查原有对话。':'用相同的对话和预期，检查两套规则分别改变了谁的输入。');
  const design=options.designs?.find(d=>d.id===$('suite').value);
  if($('suite').value==='saved')plans('frozen','current');
  else if(design){plans('current',design.plan);text('lead','使用设计台保存的测试，对照两个版本逐人检查。');}
  else if(!offline&&options.designs?.length){plans('current',options.designs[0].plan);text('lead','用不同剧本检查相同的记忆规则。');}
  else plans('shared','named');
  dirty();
};
$('base').onchange=$('candidate').onchange=dirty;
$('retry').onclick=()=>{
  $('base').value=$('candidate').value;
  $('candidate').value='scoped';
  run();
};
async function init(){
  options=offline||await labApi('/api/regression/options');
  if(offline){plans('shared','named');await run();return;}
  const designs=options.designs||[];
  const chooser=$('suite');
  const mine=new Option('试玩记录 · '+options.count+' 条','saved');
  mine.disabled=!options.count;
  chooser.prepend(mine);
  for(const d of [...designs].reverse())chooser.prepend(new Option('我的方案 · '+d.label+' · '+d.count+' 条',d.id));
  const suite=route.get('suite')||(route.has('case')?'saved':designs[0]?.id||(options.count?'saved':''));
  if(!suite||suite==='saved'&&!options.count){
    const placeholder=new Option('选择测试集…','');
    placeholder.disabled=true;
    chooser.prepend(placeholder);chooser.value='';
    plans('shared','named');
    $('start-options').hidden=false;
    $('sample-run').onclick=()=>{chooser.value='all';chooser.onchange();run();};
    return;
  }
  chooser.value=suite;
  if(!chooser.value)throw Error('找不到这组测试，请重新选择。');
  chooser.onchange();
  if(route.has('focus')||route.has('b')){
    plans(route.get('a'),route.get('b'));
    if(!$('base').value||!$('candidate').value)throw new Error('快照已变化，请重新选择方案。');
  }
  await run();
}
init().catch(err=>text('run-note','加载失败，请刷新页面。'+err.message));
