import { labApi, subscribeLabSync } from './shared-nav.js';

const $ = (id) => document.getElementById(id);

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

let spec = null;
let ACTOR_INFO = {};
let SCENE_INFO = {};
let SCENE_ORDER = [];
let SCENE_INTRO = {};

function indexSpec(nextSpec) {
  spec = nextSpec;
  ACTOR_INFO = {};
  for (const a of spec.actors) ACTOR_INFO[a.id] = { name: a.name, img: a.portrait };
  SCENE_INFO = {};
  SCENE_INTRO = {};
  SCENE_ORDER = [];
  for (const s of spec.scenes) {
    SCENE_INFO[s.id] = { name: s.name, bg: s.background };
    SCENE_INTRO[s.id] = s.intro;
    SCENE_ORDER.push(s.id);
  }
  document.title = 'Play · ' + spec.meta.title;
  $('brand-subtitle').textContent = '《' + spec.meta.title + '》· ' + spec.meta.subtitle;
  $('rack-title').textContent = spec.labels?.commitment ?? '承诺';
  $('inventory-title').textContent = spec.labels?.inventory ?? '物品';
  prevBg = '';
}
function fallbackSceneId() {
  return spec?.start?.playerSceneId ?? SCENE_ORDER[0];
}

const COMMIT_LIGHT = {
  active: { color: '#f0cd7e', label: '待履行' },
  fulfilled: { color: '#7fc8c0', label: '已履行' },
  broken: { color: '#c0504a', label: '已违约' },
  released: { color: '#f4f1e8', label: '已解除' },
};

const ERROR_WORLD = {
  ATTRACTOR_PREREQUISITE_MISSING: '证据链还不完整，心灯不予推进。',
  KNOWLEDGE_WITHOUT_OBSERVATION: '他不在场，无从知道这件事。',
  EFFECT_NOT_ALLOWED: '这个动作不在他能做的范围内。',
  TARGET_NOT_ALLOWED: '他无法对那个对象采取行动。',
  STALE_REVISION: '世界已经变化，请基于最新情况再试。',
  DUPLICATE_EVENT_ID: '这件事已经记录过了。',
  UNKNOWN_ACTION: '他没有这个动作。',
  ILLEGAL_COMMITMENT_TRANSITION: '承诺不能这样转变。',
  UNKNOWN_LOCATION: '没有这个地点。',
  ITEM_NOT_HELD: '他手上没有这件物品。',
  ITEM_TARGET_NOT_PRESENT: '对方不在场，无法交付。',
  ITEM_TARGET_INVALID: '物品的归属不合法。',
  MIND_OWNERSHIP_MISMATCH: '他人无法直接改写角色自己的内心。',
  EXTENSION_VIOLATION: '自定义扩展规则驳回了此次行动。',
};
const SHOT_MS = 4600;
const REJECT_MS = 7000;

let hasKey = false;
let mode = 'free';
let report = null;
let playlist = [];
let current = 0;
let playing = false;
let timer = null;
let liveState = null;
let lastTurn = null;
let showXray = true;
let busy = false;

function notice(t) { $('c-notice').textContent = t; }

function shotToView(shot) {
  return {
    key: shot.id,
    sceneId: shot.sceneId,
    present: shot.presentActorIds,
    facts: shot.facts,
    commitments: shot.commitments,
    items: shot.items,
    event: shot.event ? { actorId: shot.event.primaryActorId, summary: shot.event.summary } : null,
    isReject: false,
    duration: SHOT_MS,
  };
}
function rejectView() {
  const startSceneId = spec.start.playerSceneId;
  const startScene = spec.scenes.find((s) => s.id === startSceneId) ?? null;
  const anchor = startScene?.presentActorIds?.[0] ?? null;
  return {
    key: 'reject',
    sceneId: startSceneId,
    present: startScene ? [...startScene.presentActorIds] : [],
    facts: {},
    commitments: [],
    items: [],
    event: anchor ? { actorId: anchor, summary: report.reject.intentSummary } : null,
    isReject: true,
    duration: REJECT_MS,
  };
}
function stateToView(state) {
  const last = state.eventLog[state.eventLog.length - 1] ?? null;
  const showEvent = last && last.kind !== 'player_input' ? last : null;
  return {
    key: 'live',
    sceneId: state.playerLocationId,
    present: state.activeScene ? [...state.activeScene.presentActorIds] : [],
    facts: state.facts,
    commitments: state.actors.flatMap((a) => a.commitments),
    items: state.items,
    event: showEvent ? { actorId: showEvent.primaryActorId, summary: showEvent.summary } : null,
    isReject: false,
    duration: SHOT_MS,
  };
}

let prevBg = '';
function syncBackground(view) {
  const info = SCENE_INFO[view.sceneId] ?? SCENE_INFO[fallbackSceneId()];
  if (!info || prevBg === info.bg) return;
  $('scene-img').src = '/assets/' + info.bg;
  prevBg = info.bg;
}

function actorSlots(n) {
  const height = n >= 5 ? 45 : n >= 4 ? 49 : n >= 3 ? 53 : n >= 2 ? 57 : 62;
  return Array.from({ length: n }, (_, i) => ({
    x: ((i + 0.5) * 100) / n,
    height,
  }));
}

function ensureBubble(el, view, actorId) {
  const old = el.querySelector('.actor-bubble');
  if (old) old.remove();
  if (!view.event || view.event.actorId !== actorId) return;
  const info = ACTOR_INFO[actorId];
  const bubble = document.createElement('div');
  const side = Number(el.dataset.x) > 60 ? 'align-right' : 'align-left';
  bubble.className = 'actor-bubble ' + side;
  bubble.innerHTML = `<span class="who">${esc(info?.name ?? actorId)}</span>${esc(view.event.summary)}`;
  el.appendChild(bubble);
}

function syncActors(view) {
  const layer = $('actor-layer');
  const next = new Set(view.present);
  layer.querySelectorAll('.actor').forEach((el) => {
    if (!next.has(el.dataset.actor)) el.remove();
  });
  const slots = actorSlots(view.present.length);
  view.present.forEach((actorId, i) => {
    const slot = slots[i];
    let el = layer.querySelector('.actor[data-actor="' + CSS.escape(actorId) + '"]');
    if (!el) {
      el = document.createElement('div');
      el.className = 'actor enter';
      el.dataset.actor = actorId;
      el.style.animationDelay = i * 0.1 + 's';
      const img = document.createElement('img');
      img.src = '/assets/' + (ACTOR_INFO[actorId]?.img ?? spec.actors[0]?.portrait ?? '');
      img.alt = '';
      el.appendChild(img);
      layer.appendChild(el);
    }
    el.dataset.x = slot.x;
    el.style.left = slot.x + '%';
    el.style.height = slot.height + '%';
    ensureBubble(el, view, actorId);
  });
}

function syncLanterns(view) {
  const box = $('rack-lamps');
  box.innerHTML = '';
  if (!view.commitments.length) {
    const empty = document.createElement('p');
    empty.className = 'rack-empty';
    empty.textContent = '暂无承诺';
    box.appendChild(empty);
    return;
  }
  view.commitments.forEach((c) => {
    const light = COMMIT_LIGHT[c.status] ?? COMMIT_LIGHT.active;
    const who = ACTOR_INFO[c.issuerId]?.name ?? c.issuerId;
    const lamp = document.createElement('div');
    lamp.className = 'lamp';
    lamp.innerHTML =
      `<span class="flame" style="background:${light.color};box-shadow:0 0 12px ${light.color}"></span>` +
      `<span class="lamp-text"><b>${esc(who)}</b><i>${esc(light.label)}</i><em>${esc(c.summary)}</em></span>`;
    box.appendChild(lamp);
  });
}

function syncInventory(view) {
  const box = $('inventory-items');
  box.innerHTML = '';
  const mine = view.items.filter((it) => it.ownerKind === 'player');
  if (!mine.length) {
    const empty = document.createElement('span');
    empty.className = 'inv-empty';
    empty.textContent = '暂无物品';
    box.appendChild(empty);
    return;
  }
  mine.forEach((it) => {
    const el = document.createElement('span');
    el.className = 'inv-item';
    el.textContent = it.name;
    box.appendChild(el);
  });
}

function syncXray() {
  const panel = $('xray-panel');
  const btn = $('btn-toggle-xray');
  btn.classList.toggle('active', showXray);
  if (!showXray || mode !== 'free' || !liveState) {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const presentIds = liveState.activeScene?.presentActorIds ?? [];
  const presentActors = liveState.actors.filter((a) => presentIds.includes(a.actorId));

  let html = `<div style="font-size:11px;color:#9fb4c6">当前修订 <b style="color:#f0cd7e">r${liveState.revision}</b> · 在场角色实时记忆与心境：</div>`;
  if (presentActors.length === 0) {
    html += `<div class="xr-actor"><span>当前场景无角色在场</span></div>`;
  } else {
    for (const a of presentActors) {
      const activeGoals = a.mind.goals.filter((g) => g.status === 'active').map((g) => g.text).join('；') || '无';
      html += `
        <div class="xr-actor">
          <b>${esc(ACTOR_INFO[a.actorId]?.name ?? a.actorId)}</b>
          <span style="display:inline;color:#7fc8c0">知识 ${a.knowledge.length} · 承诺 ${a.commitments.length} · 亲历 ${a.memoryEventIds.length}</span>
          <span>情绪：${esc(a.mind.emotion || '平静')} ｜ 目标：${esc(activeGoals)}</span>
        </div>
      `;
    }
  }

  if (lastTurn) {
    const ok = lastTurn.status === 'accepted';
    const diffs = lastTurn.diff ?? [];
    html += `
      <div class="xr-turn${ok ? '' : ' rejected'}">
        <div><b>上回合裁决：</b>${ok ? `✓ 原子提交 r${lastTurn.revisionBefore}→r${lastTurn.revisionAfter}` : `✗ 驳回 [${esc(lastTurn.errorCode)}]`}</div>
        ${!ok ? `<div>原因：${esc(ERROR_WORLD[lastTurn.errorCode] ?? lastTurn.message)}（<code>${esc(lastTurn.message)}</code>）</div>` : ''}
        ${diffs.length > 0 ? `<div style="margin-top:3px">${diffs.slice(0, 4).map((d) => `• ${esc(d.summary)}`).join('<br>')}</div>` : ''}
      </div>
    `;
  }
  $('xray-body').innerHTML = html;
  $('btn-rewind').hidden = liveState.revision <= 0;
}

function captionFor(view) {
  if (view.isReject) return '另一条时间线 · 证据不足，<b>内核驳回了这次行动</b>。';
  if (view.event) return esc(view.event.summary);
  return esc(SCENE_INTRO[view.sceneId] ?? '');
}

function render(view) {
  const frame = $('cinema-frame');
  frame.classList.toggle('attack', !!view.isReject);
  syncBackground(view);
  syncActors(view);
  syncLanterns(view);
  syncInventory(view);
  syncXray();
  const cap = $('caption-text');
  cap.innerHTML = captionFor(view);
  cap.style.animation = 'none';
  void cap.offsetWidth;
  cap.style.animation = '';
  if (window.parent !== window) {
    window.parent.postMessage({ type: 'shot', index: current, key: view.key }, location.origin);
  }
}

function renderCurrent() { render(playlist[current]); }
function next() {
  if (current < playlist.length - 1) { current += 1; renderCurrent(); }
  else stop();
}
function tick() {
  timer = setTimeout(() => { next(); if (playing) tick(); }, playlist[current].duration);
}
function play() {
  if (current >= playlist.length - 1) { current = 0; renderCurrent(); }
  playing = true; $('btn-play').textContent = '暂停';
  tick();
}
function stop() {
  playing = false; $('btn-play').textContent = '播放';
  if (timer) { clearTimeout(timer); timer = null; }
}

function setMode(nextMode) {
  mode = nextMode;
  stop();
  $('mode-replay').classList.toggle('active', mode === 'replay');
  $('mode-free').classList.toggle('active', mode === 'free');
  $('replay-actions').hidden = mode !== 'replay';
  $('free-controls').hidden = mode !== 'free';
  if (mode === 'replay') {
    $('xray-panel').hidden = true;
    current = Math.min(current, playlist.length - 1);
    renderCurrent();
    notice('剧情回放：以下画面全部来自真实内核快照，可逐镜复盘。');
  } else {
    enterFreeMode();
  }
}

async function enterFreeMode() {
  try {
    const [st, ltWrap] = await Promise.all([
      labApi('/api/kernel/state'),
      labApi('/api/kernel/last-turn'),
    ]);
    liveState = st;
    lastTurn = ltWrap.lastTurn;
    render(stateToView(liveState));
    highlightNav();
    if (hasKey) {
      $('player-input').disabled = false;
      $('free-hint').textContent = '自由输入；移动不经过模型，对话与行动经 8 阶段管线与内核裁决。';
      notice(`自由调查（r${liveState.revision}）：当前世界与 Kernel Lab / Memory / Timeline 实时联动。`);
    } else {
      $('player-input').disabled = true;
      $('free-hint').textContent = '未配置模型 Key：点右上角「配置模型 Key」即可自由对话，或去 Kernel Lab 用无模型直测。';
      notice('自由调查（受限）：可切换场景，配置模型 Key 后开放自由对话。');
    }
  } catch (e) { notice(e.message); }
}

function buildSceneNav() {
  const nav = $('scene-nav');
  nav.innerHTML = '';
  SCENE_ORDER.forEach((sceneId) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.scene = sceneId;
    b.textContent = SCENE_INFO[sceneId].name;
    b.addEventListener('click', () => moveTo(sceneId));
    nav.appendChild(b);
  });
}
function highlightNav() {
  $('scene-nav').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('here', b.dataset.scene === liveState?.playerLocationId);
  });
}

async function moveTo(sceneId) {
  if (busy) return;
  busy = true;
  try {
    await labApi('/api/kernel/move', { sceneId });
    liveState = await labApi('/api/kernel/state');
    render(stateToView(liveState));
    highlightNav();
  } catch (e) { notice(e.message); }
  finally { busy = false; }
}

function beatView(turn, sceneId, present) {
  const event = turn.proposal.event;
  return {
    key: 'beat-' + event.eventId,
    sceneId,
    present: [...present],
    facts: liveState?.facts ?? {},
    commitments: liveState?.actors?.flatMap((a) => a.commitments) ?? [],
    items: liveState?.items ?? [],
    event: { actorId: event.primaryActorId, summary: event.summary },
    isReject: turn.status === 'rejected',
    duration: SHOT_MS,
  };
}

function playBeatSequence(views) {
  stop();
  const renderAt = (index) => {
    render(views[index]);
    if (index < views.length - 1) {
      timer = setTimeout(() => renderAt(index + 1), views[index].duration);
    }
  };
  renderAt(0);
}

async function submitTurn(text) {
  if (busy) return;
  busy = true;
  notice('正在运行 8 阶段管线（选角 → 导演多拍 → 角色演绎 → 规则裁决）…');
  try {
    const out = await labApi('/api/kernel/turn', { input: text, mode: 'graph' });
    const ltWrap = await labApi('/api/kernel/last-turn');
    lastTurn = ltWrap.lastTurn;
    const sceneId = liveState.playerLocationId;
    const present = liveState.activeScene?.presentActorIds ?? [];
    if (out.status === 'accepted') {
      liveState = out.state;
      const finalView = stateToView(liveState);
      if (out.turns.length <= 1) {
        stop();
        render(finalView);
      } else {
        const middle = out.turns.slice(0, -1).map((t) => beatView(t, sceneId, present));
        playBeatSequence([...middle, finalView]);
      }
      notice(`本回合 ${out.turns.length} 个角色节拍已全部原子提交（r${liveState.revision}）。`);
    } else {
      stop();
      render(beatView(out, sceneId, present));
      const worldMsg = ERROR_WORLD[out.errorCode] ?? '';
      notice(`行动被内核驳回 [${out.errorCode}]：${worldMsg}（${out.message ?? ''}）`);
    }
    highlightNav();
  } catch (e) { notice(e.message); }
  finally { busy = false; }
}

window.addEventListener('message', (event) => {
  if (event.origin !== location.origin || mode !== 'replay') return;
  const msg = event.data;
  if (msg.type === 'goto') { stop(); current = Math.max(0, Math.min(msg.index, playlist.length - 1)); renderCurrent(); }
  if (msg.type === 'play') play();
  if (msg.type === 'pause') stop();
  if (msg.type === 'next') { stop(); next(); }
  if (msg.type === 'prev') { stop(); current = Math.max(0, current - 1); renderCurrent(); }
  if (msg.type === 'sync' && window.parent !== window) {
    window.parent.postMessage({ type: 'shot', index: current, key: playlist[current].key }, location.origin);
  }
});

$('btn-toggle-xray').addEventListener('click', () => {
  showXray = !showXray;
  syncXray();
});
$('btn-play').addEventListener('click', () => { playing ? stop() : play(); });
$('btn-next').addEventListener('click', () => { stop(); next(); });
$('btn-prev').addEventListener('click', () => { stop(); current = Math.max(0, current - 1); renderCurrent(); });
$('mode-replay').addEventListener('click', () => setMode('replay'));
$('mode-free').addEventListener('click', () => setMode('free'));

$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const ta = $('player-input');
  const text = ta.value.trim();
  if (!text) return;
  ta.value = '';
  submitTurn(text);
});

$('btn-rewind').addEventListener('click', async () => {
  if (busy || !liveState || liveState.revision <= 0) return;
  busy = true;
  try {
    const hist = await labApi('/api/kernel/history');
    const revs = hist.history.map((h) => h.revision).filter((r) => r < liveState.revision);
    const targetRev = revs.length ? revs[revs.length - 1] : 0;
    await labApi('/api/kernel/checkout', { revision: targetRev });
    await enterFreeMode();
    notice(`已回退到修订 r${targetRev}。`);
  } finally { busy = false; }
});

$('btn-reset').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    await labApi('/api/kernel/reset', {});
    await enterFreeMode();
  } finally { busy = false; }
});
$('btn-load-demo').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    await labApi('/api/kernel/load-demo', {});
    await enterFreeMode();
  } finally { busy = false; }
});

async function boot() {
  try {
    const params = new URLSearchParams(location.search);
    if (params.has('clean')) document.body.classList.add('clean');
    if (params.get('embed') === 'monitor') document.body.classList.add('monitor');

    const init = await subscribeLabSync(async (ev) => {
      if (ev.type === 'settings_updated') {
        hasKey = !!ev.hasKey;
        if (mode === 'free') await enterFreeMode();
        return;
      }
      if (ev.type === 'spec_loaded' || ev.type === 'spec_saved') {
        indexSpec(await labApi('/api/kernel/spec'));
        buildSceneNav();
      }
      if (mode === 'free' && !busy) {
        await enterFreeMode();
      }
    });
    hasKey = !!init.settings?.hasKey;
    indexSpec(await labApi('/api/kernel/spec'));
    report = await labApi('/api/kernel/cinema');
    playlist = [...report.shots.map(shotToView), rejectView()];
    buildSceneNav();
    current = 0;
    if (params.has('auto')) play();
    if (params.get('mode') === 'replay') {
      setMode('replay');
    } else {
      setMode('free');
    }
  } catch (e) { notice('启动失败：' + e.message); }
}

window.__cinema = {
  goto: (key) => {
    const i = playlist.findIndex((v) => v.key === key);
    if (i >= 0) { current = i; render(playlist[i]); }
    return i;
  },
  get current() { return current; },
  get playlist() { return playlist; },
};

boot();
