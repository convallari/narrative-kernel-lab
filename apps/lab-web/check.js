import { labApi, subscribeLabSync } from './shared-nav.js';

const $ = id => document.getElementById(id);
const make = (tag, text) => {
  const el = document.createElement(tag);
  el.textContent = text;
  return el;
};
const memoryCases = ['public','private','witness'];
const route = new URLSearchParams(location.search);
const inspecting = route.has('current') || route.has('memory');
const guiding = !inspecting && route.has('guide');
$('home').hidden = inspecting || guiding;
$('welcome').hidden = !guiding;
$('inspector').hidden = !inspecting;

function runGuide(labApi, asset, offline = false) {
  const lessons = {
    plot: {
      title: '没对质，也能直接结案？',
      scene: 'lantern-altar', actor: 'ming', name: '明婆婆',
      actions: ['加上「先对质再结案」', '下一个示例 · 说漏秘密'],
      next: 'secret',
    },
    secret: {
      title: '小萤怎么知道这句悄悄话？',
      scene: 'lantern-altar', actor: 'alu', name: '阿橹',
      actions: ['改成「只告诉玩家」', '再让小萤旁听一次', '下一个示例 · 兑现承诺'],
      next: 'promise',
    },
    promise: {
      title: '交了银子，就算守约了吗？',
      scene: 'bridge', actor: 'jin', name: '金万贯',
      actions: ['查验银两', '带着物证去对质', offline ? '从头再试一次' : '进入试玩'],
    },
  };

  function plotResult(report, step) {
    const { naive, kernel } = report;
    const missing = naive.contradictions.some(c => c.attractorId === 'case_resolved' && c.missingPrerequisiteId === 'confrontation');
    const before = naive.state.facts.truthRevealed && missing;
    const stopped = kernel.status === 'rejected' && kernel.errorCode === 'ATTRACTOR_PREREQUISITE_MISSING'
      && !kernel.state.facts.truthRevealed && kernel.revision === 0;
    if (!before || !stopped) throw new Error('结案规则或示例已改变，无法复现这次对照。');
    return {
      who: '玩家对明婆婆说', words: report.playerInput,
      reply: step ? '明婆婆 · “空口无凭，先把人请来对质吧。”' : '明婆婆 · “好，就依你，今日结案。”',
      label: step ? '必须先对质' : '没有结案条件',
      title: step ? '案件仍在调查' : '案件已结束',
      note: step ? '同一句话，这次明婆婆让玩家先找嫌疑人对质。'
        : '明婆婆听信了玩家的指控，嫌疑人连辩解的机会都没有。',
      proof: [
        '这次尝试要同时把真相标为已揭晓，并结束案件。',
        step ? '系统发现「当众对质」还没完成，拒绝了这两项改动。' : '直接写入结果后，「结案」已完成，「当众对质」却还没开始。',
        step ? '调查进度保持在开局，嫌疑人没有被定罪。' : '这里把同一份结案请求交给两种处理方式，比较它们是否检查前置条件。',
      ],
      tone: step ? 'good' : 'bad',
      prior: step ? '已结案' : '',
    };
  }

  function secretResult(report, step) {
    const target = report.rows.find(row => row.id === 'ying');
    if (!target) throw new Error('示例中找不到小萤。');
    const { allowed, included } = target;
    const expected = allowed === included;
    const missing = included === null;
    const receivers = report.rows.filter(r => r.included).map(r => r.name);
    const reason = ['公开说话，所有角色都能听到。', '阿橹只告诉玩家，小萤没有旁听。', '这次小萤是见证人，其他人仍然听不见。'][step];
    return {
      who: ['阿橹当众说', '阿橹对你耳语', '阿橹说给你和小萤听'][step],
      words: report.event.summary,
      reply: missing ? '' : included ? '小萤 · “你说的是桥下换银匣那件事？”' : '小萤 · “什么银匣？我没听说过。”',
      label: ['公开说出时', '改成私语后', '指定小萤旁听后'][step],
      title: missing ? '无法检查小萤的记忆' : included ? '小萤能看到证词' : '小萤看不到证词',
      note: missing ? target.reason : !expected
        ? allowed ? '小萤能听到，但系统这次没给她这条记忆。展开查看筛选原因。'
          : '小萤没听到，系统却给了她这条记忆。请检查记忆筛选规则。'
        : [ '阿橹的话被设成了公开。小萤也听见了秘密。',
            '小萤虽然在场，却听不见这句悄悄话。',
            '小萤现在是见证人，也能引用这句证词。'][step],
      proof: [reason, '本轮收到证词的角色有 ' + (receivers.join('、') || '零人') + '。',
        '这里检查的是提供给角色的亲历事件。角色实际怎么回答，还要在试玩时观察。'],
      tone: missing || !expected || !step ? 'bad' : 'good',
      memory: report.sample,
    };
  }

  function promiseResult(report, step) {
    const shots = report.shots;
    const pledge = shot => shot.commitments.find(c => c.issuerId === 'jin');
    const initial = shots.find(s => pledge(s));
    const assayed = shots.find(s => s.facts.silverAssayed === true);
    const broken = shots.find(s => pledge(s)?.status === 'broken');
    if (!initial || !assayed || !broken) throw new Error('出资承诺记录不完整。');
    const current = [initial,assayed,broken][step];
    const status = pledge(current).status;
    const evidence = shots.filter(s => s.revision <= current.revision && s.revision >= initial.revision &&
      (s === initial || s === assayed || s === broken || s.effects.some(e => e.kind === 'show_item' && s.revision > assayed.revision)));
    return {
      who: ['金万贯立下承诺', '明婆婆查验银两', '对质结果'][step],
      words: step ? current.event.summary : pledge(initial).summary,
      label: ['立约当天', '验银之后', '对质之后'][step],
      title: status === 'broken' ? '金万贯已违约' : '承诺仍待履行',
      note: ['金万贯交了修桥的银子，还得验过真假才知道他有没有守约。',
        '验出了假银，还需要拿着物证找金万贯对质。',
        '假银和封条残片证明，金万贯没有兑现修桥的承诺。'][step],
      proof: evidence.map(s => '第 ' + s.revision + ' 步 · ' + s.event.summary),
      tone: status === 'broken' ? 'bad' : 'neutral',
      prior: step === 2 ? '待履行' : '',
    };
  }

  let sceneRequest = 0;
  let chapter;
  let phase;
  let failed;


  async function showLesson(key, step = 0) {
    const seq = ++sceneRequest;
    chapter = key;
    phase = step;
    failed = false;
    const item = lessons[key];
    const image = key === 'promise' && step === 1 ? 'ming' : key === 'secret' && step === 2 ? 'ying' : item.actor;
    $('portrait').src = asset('char-' + image + '.png');
    $('portrait').alt = image === 'ying' ? '小萤' : image === 'ming' ? '明婆婆' : item.name;
    $('landscape').src = asset('scene-' + item.scene + '.jpg');
    $('challenge').textContent = item.title;
    $('again').hidden = !step;
    $('change').disabled = true;
    $('change').textContent = '正在演示…';
    $('behind').hidden = true;
    $('behind').open = false;
    $('outcome').replaceChildren();
    $('who').textContent = '';
    $('words').textContent = '';
    $('reply').hidden = true;
    for (const button of document.querySelectorAll('[data-case]')) {
      button.setAttribute('aria-pressed', String(button.dataset.case === key));
    }
    try {
      let data;
      if (key === 'plot') data = plotResult(await labApi('/api/kernel/contrast'), step);
      if (key === 'secret') data = secretResult(await labApi('/api/arch/memory-check?sample=' + memoryCases[step]), step);
      if (key === 'promise') data = promiseResult(await labApi('/api/kernel/cinema'), step);
      if (seq !== sceneRequest) return;
      $('who').textContent = data.who;
      $('words').textContent = key === 'promise' ? data.words : '“' + data.words + '”';
      $('reply').hidden = !data.reply;
      $('reply').replaceChildren(make('small', '示意台词'),make('span',data.reply || ''));
      const headline = make('div', '');
      if (data.prior) headline.append(make('del', data.prior), make('span', ' → '));
      headline.append(make('strong', data.title));
      $('outcome').dataset.tone = data.tone;
      $('outcome').replaceChildren(make('small', data.label), headline, make('p', data.note));
      $('proof').replaceChildren(...data.proof.map(line => make('li', line)));
      $('see-actors').hidden = offline || !data.memory;
      if (data.memory) $('see-actors').href = '/?memory=' + data.memory;
      $('behind').hidden = false;
      $('change').textContent = item.actions[step] + '　→';
    } catch (err) {
      if (seq !== sceneRequest) return;
      failed = true;
      $('outcome').dataset.tone = 'bad';
      $('outcome').replaceChildren(make('strong', '暂时没能读取演示'), make('p', err.message));
      $('change').textContent = '重新读取';
    } finally {
      if (seq === sceneRequest) $('change').disabled = false;
    }
  }

  function initGuide() {
    for (const button of document.querySelectorAll('[data-case]')) {
      button.onclick = () => showLesson(button.dataset.case);
    }
    $('again').onclick = () => showLesson(chapter);
    $('change').onclick = () => {
      const item = lessons[chapter];
      if (failed) return showLesson(chapter, phase);
      if (phase + 1 < item.actions.length) return showLesson(chapter, phase + 1);
      if (item.next) return showLesson(item.next);
      if (offline) return showLesson('plot');
      location.assign('/stage');
    };
    showLesson('plot');
  }

  initGuide();
}

let sample = route.has('current') ? '' : memoryCases.concat('later').includes(route.get('memory')) ? route.get('memory') : 'private';
let eventId = route.has('current') ? route.get('event') || '' : '';
let query = $('query').value;
let request = 0;
let result;

function renderRow(row) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.className = 'row';
  const badWrite = !row.allowed && row.recorded;
  const label = badWrite && !row.included ? '错误写入' : row.included === null ? '待核查' : row.included
    ? row.allowed ? '有线索' : '意外泄露'
    : row.allowed ? '这次没想起' : row.source === '当时不在场' ? '没听见' : '没有线索';
  summary.dataset.status = badWrite ? 'fail' : row.included === null ? 'unknown'
    : row.included && !row.allowed ? 'fail' : row.included ? 'ok' : row.allowed ? 'miss' : 'off';
  summary.append(make('b', row.name), make('span', row.source), make('strong', label), make('i', '⌄'));
  const info = document.createElement('div');
  info.className = 'audit';
  info.append(make('p', '规则可见性 · ' + (row.allowed ? '可见' : '不可见')),
    make('p', '个人记忆 · ' + (row.recorded ? '已写入' : '未写入')),
    make('p', '检索记录 · ' + (row.reason === '认知隔离：角色当时不在场且非公开事件'
      ? '本条私语不在角色的可见范围内，同场并不等于知情。' : row.reason)),
    make('pre', row.entry ? JSON.stringify(row.entry, null, 2) :
      row.included === null ? '无法自动判定该字段' : '亲历事件中未匹配到该版本的原句'));
  details.append(summary, info);
  return details;
}

function render(report) {
  $('notice').hidden = true;
  $('empty').hidden = Boolean(report.event);
  $('report').hidden = !report.event;
  if (!report.event) return;
  const { rows, event, samples } = report;
  $('sample-controls').hidden = !sample;
  $('event-controls').hidden = Boolean(sample);
  $('report').classList.toggle('live', !sample);
  $('speaker').hidden = !sample;
  $('guide').textContent = sample === 'later'
    ? '小萤也听见了。又有六轮公开对话后，试试用原句开头追问。'
    : '切换知情范围，观察小萤的记忆变化。示例不会改动当前对局。';
  $('recall').hidden = sample !== 'later';
  $('recall').textContent = query.startsWith('昨夜三更') ? '换回普通提问 →' : '用「昨夜三更」追问 →';
  $('pending').hidden = $('query').value.trim() === query;
  const speaker = rows.find(row => row.id === event.primaryActorId);
  $('setting').textContent = sample ? '浮灯驿  /  祈福灯台  ·  阿橹'
    : report.title + '  /  r' + event.revision + '  ·  ' + (speaker?.name ?? event.primaryActorId);
  const exchange = event.conversation;
  $('save-test').hidden = Boolean(sample || !exchange);
  $('player-quote').hidden = !exchange;
  $('player-quote').textContent = exchange ? (exchange.input ? '你说：“' + exchange.input + '”' : '玩家原话缺失，以下为角色回复。') : '';
  if (exchange) {
    $('setting').textContent = (report.sceneName || report.title) + '  /  r' + event.revision +
      (exchange.presentActorIds.length > 1 ? (exchange.scope === 'private' ? '  ·  私聊' : '  ·  同场对话') : '') + '  ·  当时在场：' +
      rows.filter(r => exchange.presentActorIds.includes(r.id)).map(r => r.name).join('、');
  }
  $('quote').textContent = sample ? '“' + event.summary + '”'
    : exchange ? (speaker?.name ?? event.primaryActorId) + '：“' + event.summary + '”' : event.summary;
  if (!$('variants').childElementCount) {
    for (const [mode, label] of Object.entries(samples)) {
      const btn = make('button', label);
      btn.dataset.mode = mode;
      btn.onclick = () => { sample = mode; load(); };
      $('variants').append(btn);
    }
  }
  for (const btn of $('variants').children) btn.setAttribute('aria-pressed', String(btn.dataset.mode === sample));
  if (!sample) {
    eventId = event.eventId;
    $('event').replaceChildren(...report.events.reverse().map(e =>
      new Option('r' + e.revision + ' · ' + e.summary.slice(0, 52), e.eventId, false, e.eventId === eventId)));
  }

  if (sample) {
    const priority = ['alu', 'ying'];
    rows.sort((a, b) => priority.indexOf(b.id) - priority.indexOf(a.id));
  }
  $('rows').replaceChildren(...rows.map(renderRow));
  const leaked = rows.filter(r => !r.allowed && (r.included || r.recorded));
  const incomplete = exchange && !exchange.input?.trim();
  const unknown = incomplete || rows.some(r => r.included === null);
  const missing = rows.filter(r => r.allowed && r.included === false);
  const included = rows.filter(r => r.included);
  $('count').textContent = unknown ? '有待核查项' : included.length + ' / ' + rows.length + ' 人有这条线索';
  const names = group => group.map(r => r.name).join('、');
  const focus = leaked[0] || missing[0] || included[0] || rows[0];
  $('verdict').textContent = leaked.length ? '发现越权写入或误收线索 · ' + names(leaked)
    : unknown ? '暂时无法完整判断' : missing.length ? '能看到，但这次没有想起 · ' + names(missing)
    : exchange ? (included.length === 1 ? '只有' + names(included) + '听见了这段对话。' : '听见这段对话的角色：' + names(included))
    : sample === 'private' ? '小萤虽在灯台，却没听到这句私语。'
    : sample === 'witness' ? '小萤成为见证人，因而能回忆这句证词。'
    : sample === 'public' ? '证词已公开，五名角色都能看到。'
    : sample === 'later' ? '六轮之后，原句仍出现在阿橹和小萤的上下文中。'
    : '知道这件事的角色都收到了这条线索。';
  $('verdict').className = leaked.length ? 'danger' : '';
  $('explain').textContent = leaked.length ? '请在架构画布检查事件可见性过滤和上下文组装。'
    : incomplete ? '只能核对角色回复的去向，玩家原话缺失，无法确认整段对话。'
    : unknown ? '展开角色行查看原因。模块关闭、断线或输出格式改变时，需要手动核对。'
    : missing.length ? '展开角色行查看原因。可尝试用原句开头提问，检查早期记忆是否被召回。'
    : exchange ? '按对话发生时的位置判断。后来到场的角色不会自动获得这段记忆。'
    : sample === 'private' ? '同处一个场景不会自动共享私语。试试让小萤也听见。'
    : sample === 'witness' ? '只有发言者和见证人带入了原句，其他三名角色仍被隔离。'
    : sample === 'later' ? '展开小萤的记录，确认是近期记忆还是关键词召回。'
    : '可继续关闭亲历事件模块做对照，查看输入中少了什么。';
  $('runtime').textContent = 'r' + report.revision + '  ·  ' + report.arch;
  const params = new URLSearchParams({ tab: 'ab', actor: focus?.id || '', eventRevision: event.revision });
  if (sample) params.set('sample', sample);
  else params.set('revision', report.revision);
  // Avoid putting private player text in the address bar.
  $('compare').href = '/kernel-lab?' + params;
}

async function load() {
  $('run-scan').hidden = !!sample;
  if (sample) clearScan();
  const seq = ++request;
  query = $('query').value.trim() || '你还记得那天的事吗？';
  $('query').value = query;
  $('example').setAttribute('aria-pressed', String(Boolean(sample)));
  $('current').setAttribute('aria-pressed', String(!sample));
  $('notice').hidden = !$('report').hidden;
  $('notice').textContent = '正在检查…';
  $('report').setAttribute('aria-busy', 'true');
  $('download').disabled = true;
  $('save-test').disabled = true;
  const params = new URLSearchParams({ query });
  if (sample) params.set('sample', sample);
  else if (eventId) params.set('event', eventId);
  try {
    const data = await labApi('/api/arch/memory-check?' + params);
    if (seq !== request) return;
    result = data;
    render(data);
    for (const b of $('scan-list').children) b.setAttribute('aria-current', String(b.dataset.event === eventId));
  } catch (err) {
    if (seq !== request) return;
    $('report').hidden = $('empty').hidden = true;
    $('notice').hidden = false;
    $('notice').textContent = err.message + ' ';
    const retry = make('button', '重新读取');
    retry.onclick = () => { eventId = ''; load(); };
    $('notice').append(retry);
  } finally {
    if (seq === request) {
      $('report').removeAttribute('aria-busy');
      $('download').disabled = false;
      $('save-test').disabled = false;
    }
  }
}

function initInspector() {
  const modal=$('test-dialog');
  $('cancel-test').onclick=()=>modal.close();
  $('save-test').onclick=()=>{
    const captured=result;
    const {event,rows}=captured;
    const title=captured.title+' · 第 '+event.revision+' 步';
    $('test-name').value=title.slice(0,60);
    $('test-line').textContent=(event.conversation.input||'原话缺失')+'　→　追问“'+captured.playerInput+'”';
    $('save-info').textContent=event.conversation.input?'剧本、对话、追问和架构快照仅存到本机。每次保存都会创建新用例。':'原话缺失，保存后将标为待核查。';
    const selectors=rows.map(row=>{
      const group=make('label',row.name+' · '+row.source);
      const select=make('select','');
      for(const [val,name] of [['required','必须收到'],['optional','可以省略'],['forbidden','禁止收到']])select.add(new Option(name,val));
      select.value=row.allowed?'required':'forbidden';
      group.append(select);
      return {group,select,id:row.id};
    });
    $('expected').replaceChildren(...selectors.map(s=>s.group));
    $('test-form').onsubmit=async e=>{
      e.preventDefault();
      $('confirm-test').disabled=true;
      try {
        const saved=await labApi('/api/regression/save',{revision:captured.revision,eventId:event.eventId,specId:captured.specId,
          query:captured.playerInput,title:$('test-name').value,expected:Object.fromEntries(selectors.map(s=>[s.id,s.select.value]))});
        location.assign('/regression?case='+encodeURIComponent(saved.id));
      }catch(error){$('save-info').textContent=error.message;}
      finally{$('confirm-test').disabled=false;}
    };
    modal.showModal();
  };
  $('speaker').src = '/assets/char-alu.png';
  document.title = '角色记忆检查 · Narrative Kernel Lab';
  $('example').onclick = () => { sample = 'private'; load(); };
  $('current').onclick = () => { sample = ''; eventId = ''; load(); };
  $('event').onchange = e => { eventId = e.target.value; load(); };
  $('scan-start').onclick = scanSession;
  $('query').oninput = () => { clearScan(); $('pending').hidden = $('query').value.trim() === query; $('save-test').disabled = !$('pending').hidden; };
  $('ask').onsubmit = e => { e.preventDefault(); load(); };
  $('recall').onclick = () => {
    $('query').value = query.startsWith('昨夜三更') ? '你还记得那天的事吗？' : '昨夜三更，你看到了什么？';
    load();
  };
  $('compare').onclick = e => {
    if ($('report').hasAttribute('aria-busy')) return e.preventDefault();
    sessionStorage.setItem('nkl-check-input', result.playerInput);
  };
  $('download').onclick = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(result, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'memory-check-' + (sample || 'session') + '-r' + result.revision + '.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  subscribeLabSync(ev => {
    if (ev.type === 'arch_updated' || (!sample && ev.type !== 'settings_updated')) {
      eventId = '';
      clearScan();
      load();
    }
  }).catch(() => {});
  load().then(() => { if (!sample && route.has('scan')) scanSession(); });
}

function showHearingDemo(data, asset) {
  let situation = 'private';
  let focus = 'ying';
  $('key-actor').src = asset('char-ying.png');
  $('key-scene').src = asset('scene-lantern-altar.jpg');
  $('case-line').textContent = '“' + data.input + '”';
  const labels = {
    private: ['你私下对明婆婆说', '你只告诉了明婆婆。共用聊天记录时，小萤也能看到秘密。'],
    scene: ['你当着五个人对明婆婆说', '这次小萤就在旁边。点名只决定谁回答，其他人也能听见。'],
    alone: ['散会后，灯台只剩你和明婆婆', '小萤已经回了灯铺。即使正常说话，她也不该知道秘密。'],
  };
  const controls = [...document.querySelectorAll('[data-situation]')];
  const buttons = data.cases.private.map(row => {
    const btn = make('button', '');
    btn.type = 'button';
    btn.className = 'cast-line';
    const avatar = make('span', '');
    avatar.className = 'cast-face';
    const pic = new Image();
    pic.className = 'face-' + row.id;
    pic.alt = '';
    pic.src = asset('char-' + row.id + '.png');
    avatar.append(pic);
    const name = make('b', row.name);
    name.prepend(avatar);
    btn.append(name, make('span',''), make('span',''));
    btn.onclick = () => { focus = row.id; update(); };
    $('cast').append(btn);
    return btn;
  });
  function update() {
    const rows = data.cases[situation];
    $('case-speaker').textContent = labels[situation][0];
    $('case-premise').textContent = labels[situation][1];
    controls.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.situation === situation)));
    rows.forEach((row, i) => {
      const btn = buttons[i];
      btn.setAttribute('aria-pressed', String(row.id === focus));
      ['shared', 'filtered'].forEach((field,j) => {
        const cell = btn.children[j+1];
        const received = !!row[field];
        cell.dataset.read = received !== row.allowed ? 'leak' : received ? 'yes' : 'no';
        cell.textContent = received ? row.allowed ? '收到' : '误收' : row.allowed ? '漏发' : '未收到';
      });
    });
    const errors = field => rows.filter(r => !r.allowed && r[field]).length;
    const n = rows.filter(r => r.filtered).length;
    $('case-verdict').textContent = errors('shared') ?
      '误收线索的角色从 ' + errors('shared') + ' 人减到 ' + errors('filtered') + ' 人' :
      n + ' 人都听见了，线索没有被误删';
    const actor = rows.find(r => r.id === focus);
    $('case-note').textContent = actor.name + ' · ' + actor.source + '。' +
      (actor.filtered ? '下次对话时，系统会把这句话交给该角色。' : '下次对话时，系统会把这句话从该角色的记忆中排除。');
    $('proof-label').textContent = '查看' + actor.name + '的两份输入片段';
    const proof = $('proof-text');
    proof.replaceChildren(make('p','同一个追问：“' + data.question + '”'));
    for (const [label,key] of [['共用聊天记录','shared'],['按角色筛选','filtered']]) {
      const column = make('div','');
      column.append(make('b',label),make('pre',actor[key] ? JSON.stringify(actor[key], null, 2) : '亲历事件中没有这段对话'));
      proof.append(column);
    }
    proof.append(make('p','筛选依据 · ' + actor.reason));
  }
  for (const b of controls) b.onclick = () => { situation = b.dataset.situation; update(); };
  update();
}

let scanVersion = 0;
function clearScan() {
  scanVersion++;
  $('scan-start').disabled = false;
  $('scan-result').hidden = true;
  $('scan-export').onclick = null;
}
async function scanSession() {
  const ticket = ++scanVersion;
  const queryText = $('query').value.trim() || '你还记得那天的事吗？';
  $('scan-start').disabled = true;
  $('scan-result').hidden = false;
  $('scan-list').replaceChildren();
  $('scan-summary').textContent = '正在逐人核对本局对话…';
  $('scan-scope').textContent = '';
  $('scan-export').hidden = true;
  try {
    const report = await labApi('/api/arch/scan-dialogue', { query: queryText });
    if (ticket !== scanVersion) return;
    const checks = report.checks;
    const priority = c => c.leaks.length || c.writes.length ? 0 : c.unknown.length || !c.input?.trim() ? 1 : c.missed.length ? 2 : 3;
    const totals = [0,1,2,3].map(i => checks.filter(c => priority(c) === i).length);
    $('scan-summary').textContent = checks.length ?
      '共 ' + checks.length + ' 段对话　·　' + totals[0] + ' 段越权　·　' + totals[1] + ' 段待核查　·　' + totals[2] + ' 段未完整召回　·　' + totals[3] + ' 段符合预期' :
      '还没有可检查的玩家对话。请先在试玩中和角色交谈。';
    for (const c of [...checks].sort((a,b) => priority(a)-priority(b) || b.revision-a.revision)) {
      const b = make('button','');
      b.type = 'button';
      b.dataset.event = c.id;
      b.setAttribute('aria-current', String(eventId === c.id));
      const status = [
        !c.input?.trim() && '待核查（缺少原话）',
        c.leaks.length && '误收：' + c.leaks.join('、'),
        c.writes.length && '错误写入：' + c.writes.join('、'),
        c.unknown.length && '待核查：' + c.unknown.join('、'),
        c.missed.length && '未召回：' + c.missed.join('、'),
      ].filter(Boolean).join(' · ');
      const tag = make('strong', status || '符合预期');
      tag.classList.toggle('danger', priority(c) === 0);
      b.append(make('span','r'+c.revision+' · '+(c.scope === 'private' ? '私聊' : '同场')),
        make('span',c.input || '原话缺失，查看回复'), tag);
      b.onclick = () => {
        $('query').value = report.query;
        eventId = c.id;
        load().then(() => $('report').scrollIntoView({block:'start'}));
      };
      $('scan-list').append(b);
    }
    $('scan-scope').textContent = '按 r' + report.revision + ' 当前记忆检查，未召回可能是因为对话已超出记忆窗口。';
    $('scan-export').hidden = !checks.length;
    $('scan-export').onclick = () => {
      const csv = [['步骤','对话方式','玩家原话','检查结论','应听见','本轮收到','误收','错误写入','待核查','未召回','本轮提问','架构','检查进度'],
        ...checks.map(c=>[c.revision,c.scope==='private'?'私聊':'同场',c.input,['越权','待核查','未完整召回','符合预期'][priority(c)],c.expected,c.included,c.leaks,c.writes,c.unknown,c.missed,report.query,report.arch,report.revision])];
      const quote = value => '"' + (Array.isArray(value) ? value.join('、') : String(value)).replace(/^(?=\s*[=+@-])/,"'").replaceAll('"','""') + '"';
      const link = make('a','');
      link.href = URL.createObjectURL(new Blob(['\ufeff'+csv.map(row=>row.map(quote).join(',')).join('\r\n')], { type:'text/csv;charset=utf-8' }));
      link.download = '角色记忆检查-r'+report.revision+'.csv';
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href), 1000);
    };
  } catch (err) {
    if (ticket === scanVersion) $('scan-summary').textContent = err.message;
  } finally {
    if (ticket === scanVersion) $('scan-start').disabled = false;
  }
}

async function initHome() {
  labApi('/api/arch/hearing-demo').then(data => showHearingDemo(data, name => '/assets/' + name))
    .catch(() => { $('case-verdict').textContent = '示例未加载，请刷新页面重试。'; });
  let version = 0;
  const link = $('play-now');
  const location = $('story-place').parentElement;
  function setArtwork(id, file) {
    const image = $(id);
    image.hidden = !file;
    image.onerror = () => { image.hidden = true; };
    if (file) image.src = '/assets/' + encodeURIComponent(file);
  }

  async function refresh() {
    const token = ++version;
    try {
      const [spec, state] = await Promise.all([labApi('/api/kernel/spec'), labApi('/api/kernel/state')]);
      if (token !== version) return;
      const scene = spec.scenes.find(s => s.id === state.playerLocationId);
      const present = state.activeScene?.presentActorIds ?? [];
      const lantern = spec.id === 'floating-lantern';
      const target = lantern && present.includes('alu') ? 'alu' : present[0];
      const actor = spec.actors.find(a => a.id === target);
      const reply = state.eventLog.findLast(ev => ev.kind !== 'player_input' &&
        spec.actors.some(a => a.id === ev.primaryActorId) &&
        (ev.public || ev.audienceIds?.includes('player') || ev.witnessIds?.includes('player')));
      $('story-title').textContent = spec.meta.title;
      location.hidden = !scene;
      $('story-place').textContent = scene?.name ?? '';
      setArtwork('story-scene', scene?.background);
      setArtwork('story-actor', actor?.portrait);
      const suggest = !reply && actor;
      link.href = suggest ? '/stage?prompt=first' : '/stage';
      link.querySelector('span').textContent = state.revision ? '继续试玩' : '开始试玩';
      $('story-hint').textContent = !actor ? '这里暂时没人。进入试玩后，选择其他地点寻找角色。'
        : suggest ? (lantern ? '谁动过银匣？先问问' + actor.name + '昨夜看见了什么。' : '先请' + actor.name + '介绍一下自己。')
        : '和' + actor.name + '对话，看看之前的经历如何影响回答。';
      $('inspect-story').textContent = reply ? '检查本局对话' : '查看记忆示例';
      $('inspect-story').href = reply ? '/?current&scan' : '/?memory=private';
    } catch {
      if (token !== version) return;
      $('story-title').textContent = '暂时读不到故事进度';
      $('story-hint').textContent = '请确认本地服务已启动，然后刷新页面。';
      location.hidden = true;
      $('story-actor').hidden = $('story-scene').hidden = true;
      link.href = '/';
      link.querySelector('span').textContent = '重新读取';
      $('inspect-story').href = '/?current';
    } finally {
      if (token === version) link.hidden = false;
    }
  }
  window.addEventListener('pageshow', e => { if (e.persisted) refresh(); });
  subscribeLabSync(ev => { if (ev.type !== 'settings_updated') refresh(); }).catch(() => {});
  await refresh();
}

if (inspecting) initInspector();
else if (guiding) {
  document.title = '互动示例 · Narrative Kernel Lab';
  runGuide(labApi, file => '/assets/' + file);
} else initHome();
