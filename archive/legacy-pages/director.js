import { labApi, subscribeLabSync } from './shared-nav.js';

let state = null;
let spec = null;
let lastTurn = null;
let hasKey = false;
let busy = false;

const $ = (id) => document.getElementById(id);
function notice(t, error = false) {
  const n = $('d-notice');
  n.textContent = t;
  n.classList.toggle('error', error);
}

const nameOf = (list, id) => list?.find((x) => x.id === id)?.name ?? id;
const locName = (id) => nameOf(spec?.locations, id);
const actorName = (id) => (id === 'player' ? '玩家' : nameOf(spec?.actors, id));
const attractorName = (id) => nameOf(spec?.attractors, id);
const itemName = (id) => nameOf(spec?.items, id);
const CM_STATUS = { active: '待履行', fulfilled: '已履行', released: '已解除', broken: '已违约' };

function line(text, cls = '') {
  const el = document.createElement('div');
  el.className = 'mon-line ' + cls;
  el.textContent = text;
  return el;
}
function setLines(id, els) {
  const box = $(id);
  box.innerHTML = '';
  if (!els.length) box.appendChild(line('—（空）', 'skip'));
  else els.forEach((e) => box.appendChild(e));
}

function renderSceneButtons() {
  const bar = $('d-scene-bar');
  bar.innerHTML = '';
  for (const s of spec.scenes) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = s.id === state.playerLocationId ? 'here' : '';
    btn.textContent = s.name;
    btn.addEventListener('click', async () => {
      if (busy) return;
      busy = true;
      try {
        await labApi('/api/kernel/move', { sceneId: s.id });
        await refresh();
        notice(`已切换场景至「${s.name}」（r${state.revision}）。`);
      } catch (e) {
        notice(e.message, true);
      } finally {
        busy = false;
      }
    });
    bar.appendChild(btn);
  }
}

function renderLastTurn() {
  if (!lastTurn) {
    setLines('m-last-turn', [line('尚未运行回合，可在左下方直接发话或点击「触发越权拦截演练」', 'skip')]);
    return;
  }
  const els = [];
  const ok = lastTurn.status === 'accepted';
  els.push(
    line(
      ok
        ? `✓ ACCEPTED · r${lastTurn.revisionBefore} → r${lastTurn.revisionAfter}（${lastTurn.mode}）`
        : `✗ REJECTED · [${lastTurn.errorCode}] ${lastTurn.message ?? ''}（保留 r${lastTurn.revisionAfter}）`,
      ok ? 'pass' : 'fail',
    ),
  );
  els.push(line(`输入：${lastTurn.playerInput}`));
  for (const d of lastTurn.diff ?? []) {
    els.push(line(`Δ [${d.category}] ${d.summary}`, 'gold'));
  }
  for (const c of (lastTurn.checks ?? []).filter((x) => x.status === 'fail')) {
    els.push(line(`拦截项：${c.code} · ${c.label} — ${c.detail}`, 'fail'));
  }
  setLines('m-last-turn', els);
}

function renderLocation() {
  const present = (state.activeScene?.presentActorIds ?? []).map(actorName);
  setLines('m-location', [
    line(`玩家位于：${locName(state.playerLocationId)} (${state.playerLocationId})`, 'pass'),
    line(`在场角色：${present.length ? present.join('、') : '无'}`),
  ]);
}

function renderMinds() {
  const presentSet = new Set(state.activeScene?.presentActorIds ?? []);
  const els = state.actors.map((a) => {
    const here = presentSet.has(a.actorId) ? '●在场' : '○场外';
    const goals = a.mind.goals.filter((g) => g.status === 'active').map((g) => g.text).join('；') || '无';
    const atts = a.mind.attitudes.map((at) => `→${actorName(at.targetActorId)}:${at.label}`).join(' ') || '无';
    return line(
      `${here} ${actorName(a.actorId)}｜情绪:${a.mind.emotion || '—'}｜动机:${a.mind.motivation || '—'}｜目标:${goals}｜态度:${atts}｜知识:${a.knowledge.length} 亲历:${a.memoryEventIds.length}`,
      presentSet.has(a.actorId) ? 'gold' : '',
    );
  });
  setLines('m-minds', els);
}

function renderAttractors() {
  const els = state.attractors.map((a) => {
    const done = a.status === 'satisfied';
    const pre = a.prerequisiteIds.map(attractorName).join('、') || '无前置';
    return line(`${done ? '✓' : '○'} ${attractorName(a.attractorId)}（${a.strength}）｜前置：${pre}`, done ? 'pass' : '');
  });
  setLines('m-attractors', els);
}

function renderFacts() {
  const els = [];
  for (const [k, v] of Object.entries(state.facts)) {
    const vis = state.factVisibility[k] ?? 'public';
    const scope = vis === 'public' ? '公共' : `受限:${vis.map(actorName).join('、')}`;
    const shown = v === true ? '是' : v === false ? '否' : JSON.stringify(v);
    els.push(line(`fact.${k} ＝ ${shown}（${scope}）`));
  }
  for (const [domain, kv] of Object.entries(state.customState)) {
    for (const [k, v] of Object.entries(kv)) {
      els.push(line(`custom.${domain}.${k} ＝ ${JSON.stringify(v)}`, 'gold'));
    }
  }
  setLines('m-facts', els);
}

function renderCommitments() {
  const all = state.actors.flatMap((a) => a.commitments);
  const els = all.map((c) =>
    line(
      `${CM_STATUS[c.status]}｜${c.summary}（${actorName(c.issuerId)} → ${actorName(c.madeToActorId)}）`,
      c.status === 'broken' ? 'fail' : c.status === 'active' ? 'gold' : 'pass',
    ),
  );
  setLines('m-commitments', els);
}

function renderItems() {
  const els = state.items.map((it) => {
    const owner =
      it.ownerKind === 'player'
        ? '玩家持有'
        : it.ownerKind === 'actor'
          ? `${actorName(it.ownerId)} 持有`
          : `位于 ${locName(it.ownerId)}`;
    return line(`${itemName(it.itemId)} (${it.itemType})｜${owner}`);
  });
  setLines('m-items', els);
}

function renderEvents() {
  const recent = [...state.eventLog].sort((a, b) => b.revision - a.revision).slice(0, 8);
  const els = recent.map((ev) =>
    line(`r${ev.revision} [${ev.public ? '公开' : '私密'}] ${ev.summary}（${actorName(ev.primaryActorId)}）`),
  );
  setLines('m-events', els);
}

function renderAll() {
  $('m-revision').textContent = state.revision;
  $('d-rewind').hidden = state.revision <= 0;
  $('d-input').disabled = !hasKey;
  $('d-input').placeholder = hasKey
    ? '直接在导演台以玩家身份发话或行动，左右双栏同步刷新…'
    : '未配置模型 Key（可点右上角配置，或点击上方「触发越权拦截演练」观察确定性裁决）';
  renderSceneButtons();
  renderLastTurn();
  renderLocation();
  renderMinds();
  renderCommitments();
  renderItems();
  renderFacts();
  renderAttractors();
  renderEvents();
}

async function refresh() {
  const [nextSpec, nextState, ltWrap] = await Promise.all([
    labApi('/api/kernel/spec'),
    labApi('/api/kernel/state'),
    labApi('/api/kernel/last-turn'),
  ]);
  spec = nextSpec;
  state = nextState;
  lastTurn = ltWrap.lastTurn;
  renderAll();
}

$('d-composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || !hasKey) return;
  const text = $('d-input').value.trim();
  if (!text) return;
  busy = true;
  $('d-send').disabled = true;
  notice('正在运行 8 阶段管线…');
  try {
    $('d-input').value = '';
    const out = await labApi('/api/kernel/turn', { input: text, mode: 'graph' });
    await refresh();
    notice(
      out.status === 'accepted'
        ? `回合已原子提交（共 ${out.turns.length} 拍，当前 r${state.revision}）。`
        : `提案被内核拦截 [${out.errorCode}]：${out.message}`,
      out.status !== 'accepted',
    );
  } catch (err) {
    notice(err.message, true);
  } finally {
    busy = false;
    $('d-send').disabled = false;
  }
});

$('d-scripted-reject').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    const out = await labApi('/api/kernel/scripted-reject', {});
    await refresh();
    notice(`越权演练完成：提案被 [${out.errorCode}] 拦截，世界保持在 r${state.revision} 未被污染。`);
  } catch (err) {
    notice(err.message, true);
  } finally {
    busy = false;
  }
});

$('d-redteam').addEventListener('click', async () => {
  try {
    const rep = await labApi('/api/kernel/redteam');
    $('block-redteam').hidden = false;
    const rows = rep.cases.map((c) =>
      line(`${c.blocked ? '✓ 已拦截' : '✗ 漏放'} [${c.actualCode}] ${c.title}（版本保持 r${c.revisionAfter}）`, c.blocked ? 'pass' : 'fail'),
    );
    setLines('m-redteam', rows);
    notice(`已完成 ${rep.blockedCount}/${rep.total} 项确定性护栏红队自检。`);
  } catch (err) {
    notice(err.message, true);
  }
});

$('d-rewind').addEventListener('click', async () => {
  if (busy || !state || state.revision <= 0) return;
  busy = true;
  try {
    const hist = await labApi('/api/kernel/history');
    const revs = hist.history.map((h) => h.revision).filter((r) => r < state.revision);
    const targetRev = revs.length ? revs[revs.length - 1] : 0;
    await labApi('/api/kernel/checkout', { revision: targetRev });
    await refresh();
    notice(`已回退至修订 r${targetRev}。`);
  } finally {
    busy = false;
  }
});

$('d-reset').addEventListener('click', async () => {
  if (busy) return;
  busy = true;
  try {
    await labApi('/api/kernel/reset', {});
    await refresh();
    notice('已重置世界至初始状态 r0。');
  } finally {
    busy = false;
  }
});

async function boot() {
  try {
    const init = await subscribeLabSync(async (ev) => {
      if (ev.type === 'settings_updated') hasKey = !!ev.hasKey;
      if (!busy) await refresh();
    });
    hasKey = !!init.settings?.hasKey;
    await refresh();
    notice('实时监控台已通过 SSE 总线连接：可在左侧直接对话移动，右侧零延迟同步全部心理、记忆与状态 Diff。');
  } catch (e) {
    notice(e.message, true);
  }
}

boot();
