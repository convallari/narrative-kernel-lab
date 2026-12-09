import { labApi, subscribeLabSync } from './shared-nav.js';

let state = null;
let spec = null;
let view = 'all';
let selected = null;
let graph = null;

const $ = (id) => document.getElementById(id);
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function fit(text, max) {
  text = String(text);
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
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

function canObserve(ev, actorId) {
  if (!ev) return false;
  const actor = state?.actors?.find((a) => a.actorId === actorId);
  return (
    ev.public ||
    ev.primaryActorId === actorId ||
    ev.audienceIds.includes(actorId) ||
    ev.witnessIds.includes(actorId) ||
    (actor?.memoryEventIds?.includes(ev.eventId) ?? false)
  );
}

const EVENT_KIND = { dialogue: '对话', action: '行动', environment: '环境', player_input: '移动/输入' };
const CM_STATUS = { active: '待履行', fulfilled: '已履行', released: '已解除', broken: '已违约' };
const REASON_CN = { self: '本人行动', audience: '当场受众', witness: '现场见证', public: '公开事件', recorded: '亲历记录', omniscient: '全知视野' };

function buildGraph(s) {
  const nodes = [];
  const edges = [];
  const actorIds = [...s.actors.map((a) => a.actorId), 'player'];
  for (const id of actorIds) {
    nodes.push({ id: 'actor:' + id, kind: 'actor', refId: id, owner: null });
  }
  for (const ev of s.eventLog) {
    nodes.push({ id: 'event:' + ev.eventId, kind: 'event', refId: ev.eventId, data: ev, owner: null });
  }
  for (const actor of s.actors) {
    for (const kn of actor.knowledge) {
      const id = 'kn:' + kn.knowledgeId;
      nodes.push({ id, kind: 'knowledge', data: kn, owner: actor.actorId });
      if (s.eventLog.some((e) => e.eventId === kn.sourceEventId)) {
        edges.push({ from: id, to: 'event:' + kn.sourceEventId, type: 'source' });
      }
      edges.push({ from: id, to: 'actor:' + actor.actorId, type: 'owner' });
    }
    for (const cm of actor.commitments) {
      const id = 'cm:' + cm.commitmentId;
      nodes.push({ id, kind: 'commitment', data: cm, owner: actor.actorId });
      if (s.eventLog.some((e) => e.eventId === cm.sourceEventId)) {
        edges.push({ from: id, to: 'event:' + cm.sourceEventId, type: 'source' });
      }
      edges.push({ from: id, to: 'actor:' + actor.actorId, type: 'owner' });
      edges.push({ from: id, to: 'actor:' + cm.madeToActorId, type: 'recipient' });
      if (cm.resolutionEventId && s.eventLog.some((e) => e.eventId === cm.resolutionEventId)) {
        edges.push({ from: id, to: 'event:' + cm.resolutionEventId, type: 'resolve' });
      }
    }
  }
  return { nodes, edges };
}

function layout(g, s) {
  const margin = 70, colW = 210;
  const actorY = 58, eventY = 195, memStartY = 295, rowH = 74;
  const byId = new Map(g.nodes.map((n) => [n.id, n]));

  const actors = g.nodes.filter((n) => n.kind === 'actor');
  actors.forEach((n, i) => { n.cx = margin + i * 210 + 30; n.cy = actorY; });

  const events = [...s.eventLog].sort((a, b) => a.revision - b.revision);
  events.forEach((ev, i) => {
    const n = byId.get('event:' + ev.eventId);
    if (n) { n.cx = margin + 80 + i * colW; n.cy = eventY; }
  });

  const stackCount = new Map();
  const memories = g.nodes.filter((n) => n.kind === 'knowledge' || n.kind === 'commitment');
  for (const n of memories) {
    const src = n.data.sourceEventId;
    const idx = stackCount.get(src) ?? 0;
    stackCount.set(src, idx + 1);
    const evNode = byId.get('event:' + src);
    n.cx = evNode ? evNode.cx : margin + 80;
    n.cy = memStartY + idx * rowH;
  }

  const width = Math.max(820, margin * 2 + Math.max(actors.length * 210, events.length * colW));
  const maxStack = Math.max(0, ...stackCount.values());
  const height = (memories.length ? memStartY + maxStack * rowH : eventY + 70) + 28;
  return { width, height };
}

function nodeVisible(n, s) {
  if (view === 'all' || n.kind === 'actor') return true;
  const actorObj = s.actors.find((a) => a.actorId === view);
  const observableOthers = new Set(actorObj?.perception?.observableActorIds ?? []);
  const srcEvent = n.data?.sourceEventId ? s.eventLog.find((e) => e.eventId === n.data.sourceEventId) : null;
  if (n.kind === 'event') return canObserve(n.data, view);
  if (n.kind === 'knowledge') {
    return (n.owner === view || observableOthers.has(n.owner)) && (!srcEvent || canObserve(srcEvent, view) || observableOthers.has(n.owner));
  }
  const involved = n.owner === view || n.data.madeToActorId === view || observableOthers.has(n.owner);
  return involved && (!srcEvent || canObserve(srcEvent, view) || observableOthers.has(n.owner));
}

function edgePath(a, b) {
  const midY = (a.cy + b.cy) / 2;
  return `M ${a.cx} ${a.cy} C ${a.cx} ${midY}, ${b.cx} ${midY}, ${b.cx} ${b.cy}`;
}

function renderGraph() {
  const svg = $('graph');
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  for (const n of graph.nodes) n.visible = nodeVisible(n, state);

  const neighbor = new Set();
  if (selected) {
    neighbor.add(selected);
    for (const e of graph.edges) {
      if (e.from === selected) neighbor.add(e.to);
      if (e.to === selected) neighbor.add(e.from);
    }
  }

  let edgeSvg = '';
  for (const e of graph.edges) {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) continue;
    const endpointsVisible = a.visible && b.visible;
    let cls = 'edge ' + e.type;
    if (!endpointsVisible) cls += ' dim';
    if (selected && (e.from === selected || e.to === selected)) cls += ' lit';
    else if (selected) cls += ' dim';
    edgeSvg += `<path class="${cls}" d="${edgePath(a, b)}"></path>`;
  }

  let nodeSvg = '';
  for (const n of graph.nodes) {
    const dims = { actor: [154, 46], event: [176, 58], knowledge: [184, 52], commitment: [184, 54] };
    const [w, h] = dims[n.kind];
    let cls = 'node ' + n.kind;
    if (!n.visible) cls += ' dim';
    if (n.id === selected) cls += ' selected';
    else if (selected && neighbor.has(n.id)) cls += ' lit';
    const attr = n.kind === 'commitment' ? `data-status="${esc(n.data.status)}"` : '';
    let title = '', sub = '';
    if (n.kind === 'actor') {
      const a = state.actors.find((x) => x.actorId === n.refId);
      title = actorName(n.refId);
      sub = a ? `知识 ${a.knowledge.length} · 情绪:${fit(a.mind.emotion || '平静', 6)}` : '玩家视角';
    } else if (n.kind === 'event') {
      title = fit(n.data.summary, 13);
      sub = `r${n.data.revision} · ${EVENT_KIND[n.data.kind] ?? n.data.kind} · ${n.data.public ? '公开' : '私密'}`;
    } else if (n.kind === 'knowledge') {
      title = fit(n.data.statement, 13);
      sub = `知识 · ${actorName(n.owner)}`;
    } else {
      title = fit(n.data.summary, 13);
      sub = `承诺 · ${CM_STATUS[n.data.status]}`;
    }
    nodeSvg += `
      <g class="${cls}" ${attr} data-id="${esc(n.id)}">
        <rect x="${n.cx - w / 2}" y="${n.cy - h / 2}" width="${w}" height="${h}" rx="9"></rect>
        <text class="n-title" x="${n.cx}" y="${n.cy - 2}" text-anchor="middle">${esc(title)}</text>
        <text class="n-sub" x="${n.cx}" y="${n.cy + 14}" text-anchor="middle">${esc(sub)}</text>
      </g>`;
  }

  svg.setAttribute('viewBox', `0 0 ${graph.box.width} ${graph.box.height}`);
  svg.setAttribute('width', graph.box.width);
  svg.setAttribute('height', graph.box.height);
  svg.innerHTML = edgeSvg + nodeSvg;
}

function detailRows(n) {
  const row = (k, v, cls = '') => `<div class="detail-row"><span class="k">${esc(k)}</span><span class="v ${cls}">${esc(v)}</span></div>`;
  if (n.kind === 'actor') {
    const a = state.actors.find((x) => x.actorId === n.refId);
    if (!a) return row('身份', '玩家（作为世界交互主体，通过对话与实物行动影响角色记忆）');
    const goals = a.mind.goals.map((g) => `[${g.status}] ${g.text}`).join('；') || '无';
    const atts = a.mind.attitudes.map((at) => `对 ${actorName(at.targetActorId)}: ${at.label}`).join('；') || '无';
    return (
      row('角色 / 职业', `${actorName(a.actorId)} · ${a.identity?.role ?? '—'}`) +
      row('所在位置', a.locationId) +
      row('当下情绪', a.mind.emotion || '—', 'gold') +
      row('内在动机', a.mind.motivation || '—') +
      row('目标列表', goals) +
      row('对他人态度', atts) +
      row('记忆计数', `亲历事件 ${a.memoryEventIds.length} · 知识 ${a.knowledge.length} · 承诺 ${a.commitments.length}`)
    );
  }
  if (n.kind === 'event') {
    const e = n.data;
    return (
      row('修订号', `r${e.revision}`) +
      row('事件类型', `${EVENT_KIND[e.kind] ?? e.kind}（${e.public ? '全镇公开' : '仅在场受众可见'}）`) +
      row('主导执行者', actorName(e.primaryActorId)) +
      row('受众 (audience)', e.audienceIds.map(actorName).join('、') || '无') +
      row('见证 (witnesses)', e.witnessIds.map(actorName).join('、') || '无') +
      row('完整内容', e.summary)
    );
  }
  if (n.kind === 'knowledge') {
    return row('知识陈述', n.data.statement) + row('归属角色', actorName(n.owner)) + row('来源事件 ID', n.data.sourceEventId);
  }
  const c = n.data;
  return (
    row('承诺内容', c.summary) +
    row('当前状态', CM_STATUS[c.status], c.status === 'broken' ? 'bad' : c.status === 'fulfilled' ? 'gold' : '') +
    row('发起人', actorName(c.issuerId)) +
    row('承诺对象', actorName(c.madeToActorId)) +
    row('来源事件', c.sourceEventId) +
    row('终结事件', c.resolutionEventId ?? '尚未终结')
  );
}

async function renderBottomPanel() {
  const box = $('node-detail');
  if (selected) {
    const n = graph.nodes.find((x) => x.id === selected);
    if (n) {
      box.innerHTML = `<p class="mono-label">NODE DETAIL · ${esc(n.kind.toUpperCase())}</p><div class="detail-grid">${detailRows(n)}</div>`;
      return;
    }
  }

  if (view === 'all') {
    box.innerHTML = `
      <p class="mono-label">ALL ACTORS MIND &amp; MEMORY OVERVIEW · 全角色四维心理与记忆概览（r${state.revision}）</p>
      <div class="mem-four-grid">
        ${state.actors.map((a) => `
          <div class="mem-box">
            <h4>${esc(actorName(a.actorId))} <span style="font-weight:400;color:#657383">(${esc(a.identity?.role ?? a.actorId)})</span></h4>
            <div><b>情绪：</b>${esc(a.mind.emotion || '—')} ｜ <b>动机：</b>${esc(a.mind.motivation || '—')}</div>
            <div style="margin-top:4px"><b>活跃目标：</b>${esc(a.mind.goals.filter((g) => g.status === 'active').map((g) => g.text).join('；') || '无')}</div>
            <div style="margin-top:4px">
              <span class="mem-tag">亲历事件 ${a.memoryEventIds.length}</span>
              <span class="mem-tag">提炼知识 ${a.knowledge.length}</span>
              <span class="mem-tag">承诺 ${a.commitments.length}</span>
            </div>
          </div>
        `).join('')}
      </div>
    `;
    return;
  }

  // 选中特定角色视角时，直接调用四层记忆透视器展示完整 4 层剖析！
  try {
    const rep = await labApi(`/api/kernel/memory-preview?target=actor:${encodeURIComponent(view)}`);
    const l1 = rep.layer1_perception;
    const l2 = rep.layer2_storage;
    const l3 = rep.layer3_projection;
    const l4 = rep.layer4_writeGates;
    box.innerHTML = `
      <p class="mono-label">FOUR-LAYER MEMORY ANATOMY · 「${esc(actorName(view))}」四层记忆实时解剖（r${rep.revision}）</p>
      <div class="mem-four-grid">
        <div class="mem-box">
          <h4>① 感知边界与被遮蔽私密 (${l1.maskedItems.length})</h4>
          <div>可见事件 ${l1.visibleSummary.visibleEventsCount} 条 · 遮蔽事件 ${l1.visibleSummary.maskedEventsCount} 条</div>
          <div style="margin-top:5px">
            ${l1.maskedItems.length === 0
              ? '<span style="color:#657383">当前无被遮蔽项</span>'
              : l1.maskedItems.slice(0, 6).map((m) => `<span class="mem-tag masked" title="${esc(m.reason)}">遮蔽: ${esc(fit(m.summary, 18))}</span>`).join('')}
          </div>
        </div>

        <div class="mem-box">
          <h4>② 四维记忆存储快照</h4>
          <div><b>亲历事件 (${l2.episodicEvents.length})：</b>${l2.episodicEvents.length ? l2.episodicEvents.slice(-3).map((e) => `r${e.revision}[${REASON_CN[e.observeReason] ?? e.observeReason}] ${fit(e.summary, 14)}`).join('；') : '暂无'}</div>
          <div style="margin-top:4px"><b>知识 (${l2.semanticKnowledge.length})：</b>${l2.semanticKnowledge.map((k) => fit(k.statement, 18)).join('；') || '暂无'}</div>
          <div style="margin-top:4px"><b>心理：</b>情绪「${esc(l2.mind?.emotion || '—')}」· 目标 ${l2.mind?.goals?.length ?? 0} 项</div>
        </div>

        <div class="mem-box">
          <h4>③ 检索窗口与实际投影 JSON</h4>
          <div>滑动窗口容量：<b>${l3.visibleEventsWindow === 0 ? '全量' : l3.visibleEventsWindow}</b>（注入 ${l3.projectedEventsCount} 条，滑出窗口 ${l3.truncatedOldEventsCount} 条）</div>
          <pre class="mem-pre">${esc(JSON.stringify(l3.projectedPayload, null, 2))}</pre>
        </div>

        <div class="mem-box">
          <h4>④ 当前场景记忆写入权限</h4>
          <div>所在活动场景：<code>${esc(l4.activeSceneId ?? '无')}</code> · <b>${l4.isPresentInActiveScene ? '在场可行动' : '不在场'}</b></div>
          <div style="margin-top:5px">
            ${l4.allowedEffects.map((k) => `<span class="mem-tag">${esc(k)}</span>`).join('') || '<span style="color:#657383">当前场景无授权写入动作</span>'}
          </div>
        </div>
      </div>
    `;
  } catch (e) {
    box.innerHTML = `<p class="detail-hint">加载四层透视失败：${esc(e.message)}</p>`;
  }
}

function onGraphClick(event) {
  const gNode = event.target.closest('.node');
  if (!gNode) {
    selected = null;
    renderGraph();
    renderBottomPanel();
    return;
  }
  const id = gNode.dataset.id;
  selected = selected === id ? null : id;
  renderGraph();
  renderBottomPanel();
}

function buildActorViews() {
  const box = $('actor-views');
  box.innerHTML = '';
  for (const actor of state.actors) {
    const b = document.createElement('button');
    b.type = 'button';
    b.dataset.view = actor.actorId;
    b.className = view === actor.actorId ? 'active' : '';
    b.textContent = `${actorName(actor.actorId)}视角`;
    b.addEventListener('click', () => setView(actor.actorId));
    box.appendChild(b);
  }
}

function setView(next) {
  view = next;
  selected = null;
  document.querySelectorAll('.view-switch button').forEach((b) => b.classList.toggle('active', b.dataset.view === next));
  renderGraph();
  renderBottomPanel();
}

async function refresh() {
  const [nextSpec, nextState] = await Promise.all([
    labApi('/api/kernel/spec'),
    labApi('/api/kernel/state'),
  ]);
  spec = nextSpec;
  state = nextState;
  if (view !== 'all' && !state.actors.some((a) => a.actorId === view)) {
    view = 'all';
  }
  buildActorViews();
  graph = buildGraph(state);
  graph.box = layout(graph, state);
  renderGraph();
  await renderBottomPanel();
}

async function loadDemo() {
  await labApi('/api/kernel/load-demo', {});
  await refresh();
  notice('已载入完整浮灯驿演示世界：点击上方各角色视角按钮，即可对比各自看到的私密事件与被遮蔽项！');
}

async function boot() {
  try {
    await subscribeLabSync(async () => {
      await refresh();
    });
    await refresh();
    if (!state.eventLog.length) {
      notice('当前世界在初始状态 r0（无历史事件）。可在 Kernel Lab / Play 进行几回合互动，或点右侧「载入完整演示案例」查看多角色认知隔离图谱。');
    } else {
      notice(`已实时同步世界状态 r${state.revision}。切换角色视角即可检验四层记忆隔离效果。`);
    }
  } catch (error) {
    notice(error.message, true);
  }
}

$('graph').addEventListener('click', onGraphClick);
document.querySelector('.view-switch button[data-view="all"]').addEventListener('click', () => setView('all'));
$('load-demo').addEventListener('click', loadDemo);
boot();
