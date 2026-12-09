import { labApi, subscribeLabSync } from './shared-nav.js';

let state = null;
let spec = null;
let historyItems = [];

const $ = (id) => document.getElementById(id);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function notice(text, error = false) {
  $('notice').textContent = text;
  $('notice').classList.toggle('error', error);
}

function actorName(id) {
  if (id === 'player') return '玩家';
  if (id === 'environment') return '环境';
  return spec?.actors?.find((a) => a.id === id)?.name ?? id;
}
function locName(id) {
  return spec?.locations?.find((l) => l.id === id)?.name ?? id;
}

const CM_STATUS = { active: '待履行', fulfilled: '已履行', released: '已解除', broken: '已违约' };
const EVENT_KIND = { dialogue: '对话', action: '行动', environment: '环境', player_input: '移动/输入' };

function effectsForEventFallback(eventId) {
  const out = [];
  for (const actor of state.actors) {
    for (const kn of actor.knowledge) {
      if (kn.sourceEventId === eventId) {
        out.push({ kind: 'knowledge', text: `${actorName(actor.actorId)} 新增知识：${kn.statement}` });
      }
    }
    for (const cm of actor.commitments) {
      if (cm.sourceEventId === eventId) {
        out.push({ kind: 'commitment-create', text: `${actorName(cm.issuerId)} 向 ${actorName(cm.madeToActorId)} 承诺：${cm.summary}` });
      }
      if (cm.resolutionEventId === eventId) {
        out.push({ kind: 'commitment-resolve', text: `承诺「${cm.summary}」转为 ${CM_STATUS[cm.status]}` });
      }
    }
  }
  for (const attractor of state.attractors) {
    if (attractor.satisfiedByEventId === eventId) {
      out.push({ kind: 'attractor', text: `因果节点 ${attractor.attractorId} 已满足` });
    }
  }
  return out;
}

function renderCommitments() {
  const wrap = $('commitment-cards');
  const all = state.actors.flatMap((a) => a.commitments);
  if (!all.length) {
    wrap.innerHTML = '<p class="empty">当前世界还没有立下承诺。</p>';
    return;
  }
  wrap.innerHTML = all.map((cm) => `
    <div class="cm-card" data-status="${esc(cm.status)}">
      <span class="cm-status"><span class="dot"></span>${esc(CM_STATUS[cm.status])}</span>
      <p class="cm-summary">${esc(cm.summary)}</p>
      <div class="cm-meta">
        <span class="m"><span class="k">发起者</span><span class="v">${esc(actorName(cm.issuerId))}</span></span>
        <span class="m"><span class="k">承诺对象</span><span class="v">${esc(actorName(cm.madeToActorId))}</span></span>
        <span class="m"><span class="k">来源事件</span><span class="v">${esc(cm.sourceEventId)}</span></span>
        <span class="m"><span class="k">终结事件</span><span class="v">${esc(cm.resolutionEventId ?? '尚未终结')}</span></span>
      </div>
    </div>`).join('');
}

function renderTimeline() {
  const wrap = $('world-timeline');
  const snapMap = new Map(historyItems.map((h) => [h.revision, h]));
  const events = [...state.eventLog].sort((a, b) => a.revision - b.revision);

  const isAtZero = state.revision === 0;
  let html = `
    <div class="tl-node r0 open">
      <div class="tl-card">
        <div class="tl-card-head" style="cursor:default">
          <span class="rev-pill">r0</span>
          <span class="t-title">初始世界《${esc(spec?.meta?.title ?? '')}》· 起点：${esc(locName(spec?.start?.playerSceneId ?? state.playerLocationId))}</span>
          ${isAtZero
            ? '<span class="tl-current-tag">● 当前所在版本</span>'
            : '<button type="button" class="tl-rewind-btn" data-checkout="0">↶ 时光回退到 r0</button>'}
        </div>
      </div>
    </div>`;

  for (const ev of events) {
    const snap = snapMap.get(ev.revision);
    const diffs = snap?.diff?.length
      ? snap.diff.map((d) => ({ kind: d.category, text: d.summary }))
      : effectsForEventFallback(ev.eventId);

    const effectHtml = diffs.length
      ? diffs.map((e) => `
          <div class="effect-line">
            <span class="effect-kind ${esc(e.kind)}">${esc(e.kind)}</span>
            <span class="effect-text">${esc(e.text)}</span>
          </div>`).join('')
      : `<p class="no-effects">该事件（${ev.public ? '公开' : '在场私密'}）已记入受众 [${esc(ev.audienceIds.map(actorName).join('、') || '无')}] 的亲历事件流 visibleEvents。</p>`;

    const canCheckout = snapMap.has(ev.revision) && ev.revision !== state.revision;
    const isCurrent = ev.revision === state.revision;

    html += `
      <div class="tl-node turn open" data-event="${esc(ev.eventId)}">
        <div class="tl-card">
          <div class="tl-card-head" data-toggle-card="1">
            <span class="rev-pill">r${ev.revision}</span>
            <span class="t-title">${esc(ev.summary)}</span>
            <span class="t-actor">${esc(actorName(ev.primaryActorId))} · ${esc(EVENT_KIND[ev.kind] ?? ev.kind)}</span>
            ${isCurrent ? '<span class="tl-current-tag">● 当前版本</span>' : ''}
            ${canCheckout ? `<button type="button" class="tl-rewind-btn" data-checkout="${ev.revision}">↶ 回退到 r${ev.revision}</button>` : ''}
            <span class="expand-mark">▶</span>
          </div>
          <div class="tl-effects">${effectHtml}</div>
        </div>
      </div>`;
  }
  wrap.innerHTML = html;
}

function renderFacts() {
  const wrap = $('facts-now');
  const items = [];
  for (const [key, value] of Object.entries(state.facts)) {
    const visibility = state.factVisibility[key] ?? 'public';
    const scope = visibility === 'public' ? '公共事实' : `受限事实（仅 ${visibility.map(actorName).join('、')}）`;
    items.push(`
      <div class="fact-item">
        <span class="fk">${esc(key)} · ${esc(scope)}</span>
        <span class="fv">${esc(JSON.stringify(value))}</span>
      </div>`);
  }
  for (const [domain, kv] of Object.entries(state.customState)) {
    for (const [key, value] of Object.entries(kv)) {
      items.push(`
        <div class="fact-item" style="border-color:#c99a3d">
          <span class="fk">自定义状态 · ${esc(domain)}.${esc(key)}</span>
          <span class="fv">${esc(JSON.stringify(value))}</span>
        </div>`);
    }
  }
  wrap.innerHTML = items.length ? items.join('') : '<p class="empty">暂无世界事实或自定义状态。</p>';
}

async function onTimelineClick(event) {
  const checkoutBtn = event.target.closest('[data-checkout]');
  if (checkoutBtn) {
    event.stopPropagation();
    const targetRev = Number(checkoutBtn.dataset.checkout);
    try {
      await labApi('/api/kernel/checkout', { revision: targetRev });
      await refresh();
      notice(`已成功将世界回退至 r${targetRev}！现在可去 Kernel Lab 修改记忆或规则后从 r${targetRev} 重新分叉试玩。`);
    } catch (err) {
      notice(err.message, true);
    }
    return;
  }
  const head = event.target.closest('[data-toggle-card]');
  if (!head) return;
  head.closest('.tl-node').classList.toggle('open');
}

async function refresh() {
  const [nextSpec, nextState, histWrap] = await Promise.all([
    labApi('/api/kernel/spec'),
    labApi('/api/kernel/state'),
    labApi('/api/kernel/history'),
  ]);
  spec = nextSpec;
  state = nextState;
  historyItems = histWrap.history ?? [];
  renderTimeline();
  renderCommitments();
  renderFacts();
}

async function boot() {
  try {
    await subscribeLabSync(async () => {
      await refresh();
    });
    await refresh();
    notice(`已连接实时修订时间线（当前 r${state.revision}）。任何页面产生的提交将实时追加到此处。`);
  } catch (error) {
    notice(error.message, true);
  }
}

$('world-timeline').addEventListener('click', onTimelineClick);
boot();
