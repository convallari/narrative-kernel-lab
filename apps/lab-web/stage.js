import { labApi, subscribeLabSync, openSettingsModal } from './shared-nav.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fit = (t, max) => { t = String(t ?? ''); return t.length > max ? t.slice(0, max - 1) + '…' : t; };

const COMMIT_LIGHT = {
  active: { color: '#f0cd7e', label: '待履行' },
  fulfilled: { color: '#7fc8c0', label: '已履行' },
  broken: { color: '#e06a5f', label: '已违约' },
  released: { color: '#dce6ef', label: '已解除' },
};

const ERROR_WORLD = {
  ATTRACTOR_PREREQUISITE_MISSING: '证据链尚未完整，关键前置条件还未达成。',
  KNOWLEDGE_WITHOUT_OBSERVATION: '该角色并不在场，无法凭空知晓此事。',
  EFFECT_NOT_ALLOWED: '该角色没有此项动作或记忆槽的写入权限。',
  TARGET_NOT_ALLOWED: '无法对该目标对象施加影响。',
  ILLEGAL_COMMITMENT_TRANSITION: '终态契约不可再次改写。',
  ITEM_NOT_HELD: '并未真实持有这件物品，口头声称无效。',
  ITEM_TARGET_NOT_PRESENT: '接收物品的角色不在当前现场。',
  MIND_OWNERSHIP_MISMATCH: '角色只能改变自己的内心状态。',
  INVALID_CUSTOM_STATE: '自定义记忆槽数值超出合法范围或类型不符。',
  EXTENSION_VIOLATION: '自定义规则拦截了本次行动。',
};

const VIS_LABELS = {
  private: '角色私密',
  scene_shared: '同场可见',
  public: '全知公开',
};

const SHOT_MS = 3800;

let spec = null;
let ACTOR_INFO = {};
let SCENE_INFO = {};
let SCENE_ORDER = [];
let SCENE_INTRO = {};

let hasKey = false;
let isDebugMode = false;     // 默认纯净玩家模式
let dockTab = 'trace';       // 'trace' | 'memory' | 'timeline'
let memActorId = '';         // 选中的角色 ID 或 '__graph__'

let liveState = null;
let lastTurn = null;
let historyItems = [];
let redTeamReport = null;

let timer = null;
let prevBg = '';
let busy = false;

function setNotice(text, kind = '') {
  const el = $('s-notice');
  if (!el) return;
  el.textContent = text;
  el.className = kind;
}

const actorName = (id) => (id === 'player' ? '玩家' : id === 'environment' ? '环境' : (ACTOR_INFO[id]?.name ?? id));
const sceneName = (id) => SCENE_INFO[id]?.name ?? id;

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
  document.title = `《${spec.meta.title}》 · Narrative Kernel`;
  $('game-title').textContent = `《${spec.meta.title}》`;
  $('game-subtitle').textContent = spec.meta.subtitle || '';
  $('rack-title').textContent = spec.labels?.commitment || '契约';
  $('inventory-title').textContent = spec.labels?.inventory || '随身物品';
  prevBg = '';
}

function setViewMode(debug) {
  isDebugMode = !!debug;
  document.body.classList.toggle('player-pure', !isDebugMode);
  $('btn-mode-player').classList.toggle('active', !isDebugMode);
  $('btn-mode-debug').classList.toggle('active', isDebugMode);
  $('debug-toolbar').hidden = !isDebugMode;
  renderSceneNav();
  if (isDebugMode) {
    renderDock();
  }
}

/* ---------------- 游戏舞台渲染 ---------------- */

function stateToView(state) {
  let showEvent = null;
  for (let i = state.eventLog.length - 1; i >= 0; i--) {
    const ev = state.eventLog[i];
    if (
      ev &&
      ev.kind !== 'player_input' &&
      (ev.public || ev.audienceIds?.includes('player') || ev.witnessIds?.includes('player'))
    ) {
      showEvent = ev;
      break;
    }
  }
  return {
    sceneId: state.playerLocationId,
    present: state.activeScene ? [...state.activeScene.presentActorIds] : [],
    commitments: state.actors.flatMap((a) => a.commitments),
    items: state.items,
    event: showEvent ? { actorId: showEvent.primaryActorId, summary: showEvent.summary } : null,
    isReject: false,
    duration: SHOT_MS,
  };
}

function syncBackground(view) {
  const fallback = spec?.start?.playerSceneId ?? SCENE_ORDER[0];
  const info = SCENE_INFO[view.sceneId] ?? SCENE_INFO[fallback];
  if (!info || prevBg === info.bg) return;
  $('scene-img').src = '/assets/' + info.bg;
  prevBg = info.bg;
}

function actorSlots(n) {
  const height = n >= 5 ? 46 : n >= 4 ? 50 : n >= 3 ? 54 : n >= 2 ? 58 : 63;
  return Array.from({ length: n }, (_, i) => ({
    x: ((i + 0.5) * 100) / n,
    height,
  }));
}

function ensureBubble(el, view, actorId) {
  const old = el.querySelector('.actor-bubble');
  if (old) old.remove();
  if (!view.event || view.event.actorId !== actorId) return;
  const bubble = document.createElement('div');
  const side = Number(el.dataset.x) > 60 ? 'align-right' : 'align-left';
  bubble.className = 'actor-bubble ' + side;
  bubble.innerHTML = `<span class="who">${esc(actorName(actorId))}</span>${esc(view.event.summary)}`;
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
      el.style.animationDelay = i * 0.08 + 's';
      const img = document.createElement('img');
      img.src = '/assets/' + (ACTOR_INFO[actorId]?.img ?? spec.actors[0]?.portrait ?? '');
      img.alt = actorName(actorId);
      el.appendChild(img);
      layer.appendChild(el);
    }
    el.dataset.x = slot.x;
    el.style.left = slot.x + '%';
    el.style.height = slot.height + '%';
    ensureBubble(el, view, actorId);
  });
}

function syncHud(view) {
  const mine = view.items.filter((it) => it.ownerKind === 'player');
  const commits = view.commitments ?? [];
  const present = view.present ?? [];

  const invGroup = $('hud-inventory');
  const comGroup = $('hud-commitments');
  const strips = $('hud-strips');

  if (mine.length > 0) {
    invGroup.hidden = false;
    const box = $('inventory-items');
    box.innerHTML = mine.map((it) => `
      <span class="inv-pill">
        <span>📦 ${esc(it.name)}</span>
        <button type="button" class="inv-chip" data-item-show="${esc(it.itemId)}" data-item-name="${esc(it.name)}">出示</button>
        ${present.map((aid) => `<button type="button" class="inv-chip" data-item-give="${esc(it.itemId)}" data-item-name="${esc(it.name)}" data-target-actor="${esc(aid)}">交给${esc(actorName(aid))}</button>`).join('')}
      </span>
    `).join('');

    box.querySelectorAll('[data-item-show]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.itemName;
        const id = btn.dataset.itemShow;
        const targets = present.map(actorName).join('、') || '众人';
        if (hasKey) {
          $('player-input').value = `我当面向${targets}出示【${name}】（物品ID: ${id}）。`;
          $('player-input').focus();
        } else if (present[0]) {
          submitDeterministicDraft({
            primaryActor: present[0],
            kind: 'action',
            summary: `${actorName(present[0])}仔细查验了你当面出示的【${name}】，神情微变。`,
            isPublic: false,
            audience: ['player', ...present.slice(1)],
            witnesses: [],
            effects: [{ type: 'show_item', item: id, fromOwnerKind: 'player', fromOwnerId: 'player' }],
          });
        }
      });
    });

    box.querySelectorAll('[data-item-give]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const name = btn.dataset.itemName;
        const id = btn.dataset.itemGive;
        const targetId = btn.dataset.targetActor;
        if (hasKey) {
          $('player-input').value = `我把随身持有的【${name}】（物品ID: ${id}）交给${actorName(targetId)}。`;
          $('player-input').focus();
        } else {
          submitDeterministicDraft({
            primaryActor: targetId,
            kind: 'action',
            summary: `${actorName(targetId)}接过了你递来的【${name}】。`,
            isPublic: false,
            audience: ['player'],
            witnesses: [],
            effects: [{ type: 'transfer_item', item: id, fromOwnerKind: 'player', fromOwnerId: 'player', toOwnerKind: 'actor', toOwnerId: targetId }],
          });
        }
      });
    });
  } else {
    invGroup.hidden = true;
  }

  if (commits.length > 0) {
    comGroup.hidden = false;
    $('rack-lamps').innerHTML = commits.map((c) => {
      const light = COMMIT_LIGHT[c.status] ?? COMMIT_LIGHT.active;
      return `
        <span class="lamp-pill" title="${esc(c.summary)}">
          <span class="flame-dot" style="background:${light.color};box-shadow:0 0 8px ${light.color}"></span>
          <span>${esc(actorName(c.issuerId))}：${esc(fit(c.summary, 18))}（${esc(light.label)}）</span>
        </span>
      `;
    }).join('');
  } else {
    comGroup.hidden = true;
  }

  strips.hidden = invGroup.hidden && comGroup.hidden;
}

function renderStageView(view) {
  $('cinema-frame').classList.toggle('attack', !!view.isReject);
  syncBackground(view);
  syncActors(view);
  syncHud(view);
  const cap = $('caption-text');
  if (view.isReject) {
    cap.innerHTML = `<b>行动未成立：</b>${esc(view.rejectReason || '当前条件不足，该行动被规则拦截。')}`;
  } else {
    cap.textContent = view.event ? view.event.summary : (SCENE_INTRO[view.sceneId] ?? '');
  }
}

function renderSceneNav() {
  if ($('world-clock-pill')) {
    $('world-clock-pill').textContent = `⏱ 第 ${liveState?.tick ?? 0} 刻`;
  }
  const nav = $('scene-nav');
  nav.innerHTML = '';
  for (const sceneId of SCENE_ORDER) {
    const b = document.createElement('button');
    b.type = 'button';
    const isHere = sceneId === liveState?.playerLocationId;
    b.className = isHere ? 'here' : '';
    const countHere = (liveState?.actors ?? []).filter((a) => a.locationId === sceneId).length;
    b.textContent = SCENE_INFO[sceneId].name + (isDebugMode && countHere > 0 ? ` (${countHere})` : '');
    b.addEventListener('click', () => moveToScene(sceneId));
    nav.appendChild(b);
  }
}

/* ---------------- 调试模式右侧透视面板 ---------------- */

function syncDockTabButtons() {
  document.querySelectorAll('#dock-tabs button[data-dtab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.dtab === dockTab);
  });
  $('tl-rev-count').textContent = `r${liveState?.revision ?? 0}`;
}

async function renderDock() {
  if (!isDebugMode) return;
  syncDockTabButtons();
  const body = $('dock-body');
  if (!liveState || !spec) return;

  if (dockTab === 'trace') {
    renderTraceTab(body);
    return;
  }
  if (dockTab === 'memory') {
    await renderMemorySlotsTab(body);
    return;
  }
  renderTimelineTab(body);
}

function buildSpatialRadarCard() {
  if (!liveState || !spec) return '';
  const totalSt = (spec.storylets ?? []).length;
  const firedSt = (liveState.triggeredStorylets ?? []).length;
  const cells = SCENE_ORDER.map((locId) => {
    const isPlayerHere = liveState.playerLocationId === locId;
    const actorsHere = (liveState.actors ?? []).filter((a) => a.locationId === locId);
    const actorTags = actorsHere.map((a) => {
      const home = a.homeLocationId ?? a.locationId;
      const movedAway = home !== a.locationId;
      return `${esc(actorName(a.actorId))}${movedAway ? `<span style="color:var(--gold-bright)" title="常驻地：${esc(sceneName(home))}">↗异地</span>` : ''}`;
    }).join('、') || '<span style="color:var(--text-3)">空无一人</span>';
    return `
      <div class="radar-loc${isPlayerHere ? ' here' : ''}">
        <div class="radar-loc-head">
          <span>${esc(sceneName(locId))}</span>
          ${isPlayerHere ? '<span style="color:var(--gold-bright);font-size:10.5px">📍玩家在此</span>' : ''}
        </div>
        <div class="radar-actors">${actorTags}</div>
      </div>
    `;
  }).join('');

  return `
    <div class="d-card">
      <h4>
        <span>🗺️ 全图物理位置真源雷达（第 ${liveState.tick ?? 0} 刻）</span>
        <a href="/world" style="font-size:11px;color:var(--teal-text);text-decoration:none">⚡ Storylet ${firedSt}/${totalSt} →</a>
      </h4>
      <div class="radar-grid">${cells}</div>
    </div>
  `;
}

function formatOpenBeatTitle(b) {
  if (b.phase === 'reflector') return `🧠 回合后反思整合 · ${esc(actorName(b.actorId))}`;
  if (b.phase === 'world_pulse') return `⚡ Storylet 叙事节拍触发`;
  if (b.phase === 'offscreen_agent') return `🕵️ 场外自治 (@${esc(sceneName(b.originLocationId || ''))} · 对玩家保密) · ${esc(actorName(b.actorId))}`;
  if (b.phase === 'world_director') return `🎭 宏观世界导演动态控场`;
  return `💬 角色演绎 · ${esc(actorName(b.actorId))}`;
}

function renderTraceTab(body) {
  let html = buildSpatialRadarCard();

  if (!lastTurn) {
    html += `
      <div class="d-card">
        <h4>等待首轮互动</h4>
        <div style="font-size:12px;color:var(--text-2)">在左侧发送一句话，或使用下方「无模型快测」，这里将逐步展示你在 <a href="/kernel-lab" style="color:var(--teal-text)">记忆与运行时</a> 中搭好的积木管线是如何执行的。</div>
      </div>
    `;
  } else {
    const ok = lastTurn.status === 'accepted';
    const diffs = lastTurn.diff ?? [];
    const blockTrace = lastTurn.openNodeTrace ?? lastTurn.blockTrace ?? [];
    const openBeats = lastTurn.openBeats ?? [];
    const modBeats = lastTurn.modularBeats ?? [];
    const legacyBeats = lastTurn.graphTrace?.beats ?? [];
    const checks = lastTurn.checks ?? [];

    html += `
      <div class="d-card" style="border-color:${ok ? 'var(--pass)' : 'var(--fail)'}">
        <h4>
          <span style="color:${ok ? 'var(--pass-text)' : 'var(--fail-text)'}">${ok ? `✓ 提交成功 r${lastTurn.revisionBefore} → r${lastTurn.revisionAfter}` : `✗ 规则拦截 [${esc(lastTurn.errorCode)}]`}</span>
          <a href="/kernel-lab" style="font-size:11.5px;color:var(--teal-text);text-decoration:none">调整管线 →</a>
        </h4>
        <div style="font-size:12px;margin-bottom:6px"><b>玩家输入：</b>${esc(lastTurn.playerInput)}</div>
        ${!ok ? `<div class="chk-row fail">${esc(ERROR_WORLD[lastTurn.errorCode] ?? lastTurn.message)}</div>` : ''}
        ${diffs.length > 0
          ? `<div style="margin-top:6px">${diffs.map((d) => `<div class="diff-row">[${esc(d.category)}] ${esc(d.summary)}</div>`).join('')}</div>`
          : `<div style="font-size:11.5px;color:var(--text-3)">${ok ? '对话已记入在场角色亲历记忆。' : '状态已原子回滚，无脏数据残留。'}</div>`}
      </div>
    `;

    if (blockTrace.length > 0) {
      html += `
        <div class="d-card">
          <h4>管线积木执行轨迹 (${blockTrace.length} 步)</h4>
          <div class="trace-list">
            ${blockTrace.map((st, idx) => `
              <div class="trace-step ${esc(st.status)}">
                <span class="ts-badge">#${idx + 1}</span>
                <div class="ts-body">
                  <div class="ts-title">
                    <span>${esc(st.name)} ${st.hasCodeHook ? '<code style="color:var(--purple-text)">&lt;/&gt; JS</code>' : ''}</span>
                    <span class="ts-ms">${st.status === 'skipped' ? '跳过' : `${st.durationMs}ms`}</span>
                  </div>
                  <div class="ts-sum">${esc(st.summary)}</div>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      `;
    }

    if (openBeats.length > 0) {
      html += openBeats.map((b) => `
        <details class="fold-box" open>
          <summary>${formatOpenBeatTitle(b)} (${b.status === 'accepted' ? `r${b.revisionBefore}→r${b.revisionAfter}` : `拦截 ${esc(b.errorCode)}`})</summary>
          <div class="fold-body">
            <div class="beat-quote-box">${esc(b.summary)}</div>
            ${b.openActions?.length ? `<div style="font-size:11.5px;color:var(--purple-text);margin-bottom:6px">⚡ 触发开放动作：<code>${esc(JSON.stringify(b.openActions))}</code></div>` : ''}
            <details style="margin-bottom:5px">
              <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看本拍实际发送的完整 System Prompt</summary>
              <pre class="code-pre">${esc(b.systemPrompt)}</pre>
            </details>
            <details style="margin-bottom:5px">
              <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看注入给该角色的组装记忆 JSON</summary>
              <pre class="code-pre">${esc(JSON.stringify(b.projectedWorld, null, 2))}</pre>
            </details>
            <details>
              <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看规则与模块动作核验 (${b.checks.length} 项)</summary>
              <pre class="code-pre">${esc(JSON.stringify({ coreEffects: b.coreEffects, openActions: b.openActions }, null, 2))}</pre>
              <div style="margin-top:5px">
                ${b.checks.map((c) => `<div class="chk-row ${c.status}">${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'} ${esc(c.label)} · ${esc(c.detail)}</div>`).join('')}
              </div>
            </details>
          </div>
        </details>
      `).join('');
    } else if (modBeats.length > 0) {
      html += modBeats.map((b) => `
        <details class="fold-box" open>
          <summary>${b.phase === 'memory_reflector' ? '🔁 记忆反思整合' : '💬 角色回应'} · ${esc(actorName(b.actorId))} (${b.status === 'accepted' ? `r${b.revisionBefore}→r${b.revisionAfter}` : `拦截 ${esc(b.errorCode)}`})</summary>
          <div class="fold-body">
            <div class="beat-quote-box">${esc(b.summary)}</div>
            ${b.systemPrompt ? `
              <details style="margin-bottom:5px">
                <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看本拍实际发送的完整 System Prompt</summary>
                <pre class="code-pre">${esc(b.systemPrompt)}</pre>
              </details>
            ` : ''}
            <details style="margin-bottom:5px">
              <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看注入给该角色的记忆槽上下文 JSON</summary>
              <pre class="code-pre">${esc(JSON.stringify(b.projectedWorld, null, 2))}</pre>
            </details>
            <details>
              <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看模型提议动作与规则核验 (${b.checks.length} 项)</summary>
              <pre class="code-pre">${esc(JSON.stringify(b.draft.effects, null, 2))}</pre>
              <div style="margin-top:5px">
                ${b.checks.map((c) => `<div class="chk-row ${c.status}">${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'} ${esc(c.label)} · ${esc(c.detail)}</div>`).join('')}
              </div>
            </details>
          </div>
        </details>
      `).join('');
    } else if (legacyBeats.length > 0) {
      html += legacyBeats.map((b) => `
        <details class="fold-box">
          <summary>节拍 #${b.beatIndex} · ${esc(actorName(b.actorId))}</summary>
          <div class="fold-body">
            <div style="font-size:12px;color:var(--text-1);margin-bottom:6px">${esc(b.draft.summary)}</div>
            <pre class="code-pre">${esc(JSON.stringify(b.draft.effects, null, 2))}</pre>
          </div>
        </details>
      `).join('');
    } else if (checks.length > 0) {
      html += `
        <details class="fold-box">
          <summary>规则核验明细 (${checks.length} 项)</summary>
          <div class="fold-body">
            ${checks.map((c) => `<div class="chk-row ${c.status}">${c.status === 'pass' ? '✓' : c.status === 'fail' ? '✗' : '–'} ${esc(c.label)} · ${esc(c.detail)}</div>`).join('')}
          </div>
        </details>
      `;
    }
  }

  html += `
    <details class="fold-box" ${!hasKey ? 'open' : ''}>
      <summary>🧪 无模型确定性快测 &amp; 护栏自检</summary>
      <div class="fold-body">
        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
          <button type="button" class="mini-btn" id="xr-sim-know">演练：记住线索+开放信任动作</button>
          <button type="button" class="mini-btn" id="xr-sim-commit">演练：立下承诺</button>
          <button type="button" class="mini-btn" id="xr-sim-reject">演练：越权跳步（测回滚）</button>
          <button type="button" class="mini-btn primary" id="xr-run-redteam">8 类越权攻击自检</button>
        </div>
        ${redTeamReport ? `
          <div style="border-top:1px solid var(--line);padding-top:7px">
            <div style="font-size:11.5px;color:var(--pass-text);margin-bottom:4px">确定性护栏已拦截 ${redTeamReport.blockedCount}/${redTeamReport.total} 类越权提案：</div>
            ${redTeamReport.cases.map((c) => `<div class="chk-row ${c.blocked ? 'pass' : 'fail'}">${c.blocked ? '✓' : '✗'} [${esc(c.actualCode)}] ${esc(c.title)}</div>`).join('')}
          </div>
        ` : ''}
      </div>
    </details>
  `;

  body.innerHTML = html;

  const present = liveState.activeScene?.presentActorIds ?? [];
  const primary = present[0] ?? liveState.actors[0]?.actorId;
  $('xr-sim-know')?.addEventListener('click', () => {
    if (!primary) return;
    submitDeterministicDraft({
      primaryActor: primary,
      kind: 'dialogue',
      summary: `${actorName(primary)}低声道：「昨晚子时我亲眼看见有人靠近银匣。」`,
      isPublic: false,
      audience: ['player', ...present.slice(1)],
      witnesses: [],
      effects: [
        { type: 'add_knowledge', actor: primary, statement: '已向玩家透露子时银匣人影线索' },
        { type: 'shift_trust', delta: 15, reason: '与公断人达成初步互信' },
        { type: 'set_emotion', actor: primary, emotion: '警觉而坦诚', reason: '说出关键目击线索' },
      ],
    });
  });
  $('xr-sim-commit')?.addEventListener('click', () => {
    if (!primary) return;
    submitDeterministicDraft({
      primaryActor: primary,
      kind: 'dialogue',
      summary: `${actorName(primary)}郑重承诺：「天亮前我一定把原始账册取来对质！」`,
      isPublic: false,
      audience: ['player'],
      witnesses: [],
      effects: [
        { type: 'create_commitment', issuer: primary, recipient: 'player', summary: '天亮前取来原始账册当面对质' },
      ],
    });
  });
  $('xr-sim-reject')?.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      const out = await labApi('/api/kernel/scripted-reject', {});
      await refreshAll();
      renderStageView({
        ...stateToView(liveState),
        isReject: true,
        rejectReason: ERROR_WORLD[out.errorCode] ?? out.message,
        event: { actorId: primary ?? 'ming', summary: out.proposal?.event?.summary ?? '试图跳过证据链直接定案' },
      });
      setNotice(`已拦截越权提案 [${out.errorCode}]，世界安全保持在 r${liveState.revision}。`, 'err');
    } finally { busy = false; }
  });
  $('xr-run-redteam')?.addEventListener('click', async () => {
    redTeamReport = await labApi('/api/kernel/redteam');
    renderTraceTab(body);
  });
}

function canActorObserveEvent(ev, actorId) {
  if (!ev) return false;
  const actor = liveState?.actors?.find((a) => a.actorId === actorId);
  return (
    ev.public ||
    ev.primaryActorId === actorId ||
    ev.audienceIds.includes(actorId) ||
    ev.witnessIds.includes(actorId) ||
    (actor?.memoryEventIds?.includes(ev.eventId) ?? false)
  );
}

function buildMemorySvgGraph(s) {
  const nodes = [];
  const edges = [];
  const actorIds = [...s.actors.map((a) => a.actorId), 'player'];
  actorIds.forEach((id, i) => {
    nodes.push({ id: 'actor:' + id, kind: 'actor', refId: id, cx: 80 + i * 165, cy: 38 });
  });
  const sortedEvs = [...s.eventLog].sort((a, b) => a.revision - b.revision);
  sortedEvs.forEach((ev, i) => {
    nodes.push({ id: 'event:' + ev.eventId, kind: 'event', data: ev, cx: 95 + i * 175, cy: 128 });
  });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const stackCount = new Map();

  for (const actor of s.actors) {
    for (const kn of actor.knowledge) {
      const id = 'kn:' + kn.knowledgeId;
      const idx = stackCount.get(kn.sourceEventId) ?? 0;
      stackCount.set(kn.sourceEventId, idx + 1);
      const evNode = byId.get('event:' + kn.sourceEventId);
      const n = { id, kind: 'knowledge', data: kn, owner: actor.actorId, cx: evNode ? evNode.cx : 95, cy: 212 + idx * 58 };
      nodes.push(n);
      byId.set(id, n);
      if (evNode) edges.push({ from: id, to: evNode.id, type: 'source' });
      edges.push({ from: id, to: 'actor:' + actor.actorId, type: 'owner' });
    }
    for (const cm of actor.commitments) {
      const id = 'cm:' + cm.commitmentId;
      const idx = stackCount.get(cm.sourceEventId) ?? 0;
      stackCount.set(cm.sourceEventId, idx + 1);
      const evNode = byId.get('event:' + cm.sourceEventId);
      const n = { id, kind: 'commitment', data: cm, owner: actor.actorId, cx: evNode ? evNode.cx : 95, cy: 212 + idx * 58 };
      nodes.push(n);
      byId.set(id, n);
      if (evNode) edges.push({ from: id, to: evNode.id, type: 'source' });
      edges.push({ from: id, to: 'actor:' + actor.actorId, type: 'owner' });
      edges.push({ from: id, to: 'actor:' + cm.madeToActorId, type: 'recipient' });
    }
  }

  const maxStack = Math.max(0, ...stackCount.values());
  const width = Math.max(580, 120 + Math.max(actorIds.length * 165, sortedEvs.length * 175));
  const height = sortedEvs.length ? 212 + maxStack * 58 + 36 : 100;

  const edgeSvg = edges.map((e) => {
    const a = byId.get(e.from), b = byId.get(e.to);
    if (!a || !b) return '';
    const midY = (a.cy + b.cy) / 2;
    return `<path class="edge ${e.type}" d="M ${a.cx} ${a.cy} C ${a.cx} ${midY}, ${b.cx} ${midY}, ${b.cx} ${b.cy}"></path>`;
  }).join('');

  const nodeSvg = nodes.map((n) => {
    const [w, h] = n.kind === 'actor' ? [132, 38] : [156, 44];
    let title = '', sub = '';
    if (n.kind === 'actor') {
      const a = s.actors.find((x) => x.actorId === n.refId);
      title = actorName(n.refId);
      sub = a ? `知${a.knowledge.length} · 诺${a.commitments.length} · 历${a.memoryEventIds.length}` : '玩家';
    } else if (n.kind === 'event') {
      title = fit(n.data.summary, 11);
      sub = `r${n.data.revision} · ${n.data.public ? '公开' : '私密'}`;
    } else if (n.kind === 'knowledge') {
      title = fit(n.data.statement, 11);
      sub = `认知 · ${actorName(n.owner)}`;
    } else {
      title = fit(n.data.summary, 11);
      sub = `契约 · ${COMMIT_LIGHT[n.data.status]?.label ?? n.data.status}`;
    }
    return `
      <g class="g-node ${n.kind}">
        <rect x="${n.cx - w / 2}" y="${n.cy - h / 2}" width="${w}" height="${h}" rx="8"></rect>
        <text class="n-title" x="${n.cx}" y="${n.cy - 2}" text-anchor="middle">${esc(title)}</text>
        <text class="n-sub" x="${n.cx}" y="${n.cy + 12}" text-anchor="middle">${esc(sub)}</text>
      </g>
    `;
  }).join('');

  return `<svg viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${edgeSvg}${nodeSvg}</svg>`;
}

async function renderMemorySlotsTab(body) {
  if (!memActorId || (memActorId !== '__graph__' && !liveState.actors.some((a) => a.actorId === memActorId))) {
    const firstPresent = liveState.activeScene?.presentActorIds?.[0];
    memActorId = firstPresent || liveState.actors[0]?.actorId || '__graph__';
  }

  const pillsHtml = `
    <div class="mem-view-pills">
      ${liveState.actors.map((a) => `
        <button type="button" data-mpick="${esc(a.actorId)}" class="${memActorId === a.actorId ? 'active' : ''}">${esc(actorName(a.actorId))}</button>
      `).join('')}
      <button type="button" data-mpick="__graph__" class="${memActorId === '__graph__' ? 'active' : ''}">全知溯源图</button>
    </div>
  `;

  if (memActorId === '__graph__') {
    body.innerHTML = `
      ${pillsHtml}
      <div class="d-card">
        <h4>全局因果溯源图（事件 ${liveState.eventLog.length} 条）</h4>
        <div class="svg-wrap">${buildMemorySvgGraph(liveState)}</div>
      </div>
    `;
  } else {
    try {
      const view = await labApi(`/api/arch/dry-run?actorId=${encodeURIComponent(memActorId)}`);
      const slotsHtml = view.modules.map((m) => {
        const previewText = JSON.stringify(m.projectedData ?? m.liveModuleState, null, 2);
        return `
          <div class="slot-snap-card ${m.enabled ? '' : 'off'}">
            <div class="ss-head">
              <strong>${esc(m.icon)} ${esc(m.name)} ${m.enabled ? '' : '<span style="color:var(--text-3);font-weight:400">(已旁路)</span>'}</strong>
              <span class="ss-tag">✓ 筛入 ${m.includedCount} / 剔除 ${m.excludedCount} · ${m.tokens}t</span>
            </div>
            <div class="ss-preview">${esc(previewText)}</div>
          </div>
        `;
      }).join('');

      body.innerHTML = `
        ${pillsHtml}
        <div class="d-card">
          <h4>
            <span>「${esc(actorName(memActorId))}」自举记忆模块状态（r${view.revision} · ~${view.totalTokens}t）</span>
            <a href="/kernel-lab" style="font-size:11.5px;color:var(--teal-text);text-decoration:none">编辑架构源码 →</a>
          </h4>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:8px">所有角色记忆均由架构在对局中自动演化（无人工篡改入口）</div>
          <div class="slot-snap-grid">${slotsHtml}</div>
          <details style="margin-top:9px">
            <summary style="cursor:pointer;font-size:11.5px;color:var(--teal-text)">查看发给模型的完整组装 user.world JSON</summary>
            <pre class="code-pre">${esc(JSON.stringify(view.assembledWorld, null, 2))}</pre>
          </details>
        </div>
      `;
    } catch (e) {
      body.innerHTML = `${pillsHtml}<div class="d-card">读取记忆模块失败：${esc(e.message)}</div>`;
    }
  }

  body.querySelectorAll('[data-mpick]').forEach((btn) => {
    btn.addEventListener('click', () => {
      memActorId = btn.dataset.mpick;
      renderMemorySlotsTab(body);
    });
  });
}

function renderTimelineTab(body) {
  const snapMap = new Map(historyItems.map((h) => [h.revision, h]));
  const events = [...liveState.eventLog].sort((a, b) => b.revision - a.revision);

  let html = `
    <div style="font-size:12px;color:var(--text-2);margin-bottom:4px">随时回退到过去任意一步，修改记忆槽或管线后再说同一句话对比效果：</div>
  `;

  for (const ev of events) {
    const snap = snapMap.get(ev.revision);
    const diffs = snap?.diff ?? [];
    const isCurrent = ev.revision === liveState.revision;
    const canRewind = snapMap.has(ev.revision) && !isCurrent;
    const originCls = ev.origin && ['storylet', 'offscreen', 'world_director'].includes(ev.origin) ? ` ${ev.origin}` : '';
    const originBadge =
      ev.origin === 'storylet'
        ? '<span class="origin-tag storylet">⚡ Storylet</span>'
        : ev.origin === 'offscreen'
          ? `<span class="origin-tag offscreen">🕵️ 场外自治${ev.locationId ? ` @${esc(sceneName(ev.locationId))}` : ''}</span>`
          : ev.origin === 'world_director'
            ? '<span class="origin-tag world_director">🎭 世界导演</span>'
            : '';
    html += `
      <div class="tl-item${originCls}">
        <div class="tl-head">
          <span class="tl-rev">r${ev.revision}</span>
          ${originBadge}
          <span class="tl-sum">${esc(ev.summary)}</span>
          ${isCurrent ? '<span style="font-size:11px;color:var(--pass-text);font-weight:700">● 当前</span>' : ''}
          ${canRewind ? `<button type="button" class="mini-btn" data-checkout-rev="${ev.revision}">↶ 回退到此步</button>` : ''}
        </div>
        <div style="font-size:11px;color:var(--text-3);margin-top:3px">${esc(actorName(ev.primaryActorId))} · ${ev.public ? '全知公开' : `认知隔离受众 [${ev.audienceIds.map(actorName).join('、') || '仅本人'}]`}</div>
        ${diffs.length > 0 ? `<div class="tl-eff">${diffs.map((d) => `Δ [${esc(d.category)}] ${esc(d.summary)}`).join('<br>')}</div>` : ''}
      </div>
    `;
  }

  const atZero = liveState.revision === 0;
  html += `
    <div class="tl-item r0">
      <div class="tl-head">
        <span class="tl-rev">r0</span>
        <span class="tl-sum">开局起点 · ${esc(sceneName(spec.start.playerSceneId))}</span>
        ${atZero ? '<span style="font-size:11px;color:var(--pass-text);font-weight:700">● 当前起点</span>' : '<button type="button" class="mini-btn" data-checkout-rev="0">↶ 回到开局 r0</button>'}
      </div>
    </div>
  `;

  body.innerHTML = html;

  body.querySelectorAll('[data-checkout-rev]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const targetRev = Number(btn.dataset.checkoutRev);
      if (busy) return;
      busy = true;
      try {
        await labApi('/api/kernel/checkout', { revision: targetRev });
        await refreshAll();
        setNotice(`已回退至 r${targetRev}。`, 'ok');
      } catch (e) {
        setNotice(e.message, 'err');
      } finally {
        busy = false;
      }
    });
  });
}

/* ---------------- 核心动作执行 ---------------- */

async function moveToScene(sceneId) {
  if (busy) return;
  busy = true;
  try {
    const out = await labApi('/api/kernel/move', { sceneId });
    await refreshAll();
    const stNames = (out.triggeredStorylets ?? []).map((x) => x.name).join('、');
    setNotice(
      stNames
        ? `已前往「${sceneName(sceneId)}」（第 ${liveState.tick} 刻 · 触发叙事节拍：${stNames}）。`
        : `已前往「${sceneName(sceneId)}」（第 ${liveState.tick} 刻）。`,
      'ok',
    );
  } catch (e) {
    setNotice(e.message, 'err');
  } finally {
    busy = false;
  }
}

function stopBeatTimer() {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
}

function beatTempView(turn, sceneId, present) {
  const ev = turn.proposal.event;
  return {
    sceneId,
    present: [...present],
    commitments: liveState?.actors?.flatMap((a) => a.commitments) ?? [],
    items: liveState?.items ?? [],
    event: { actorId: ev.primaryActorId, summary: ev.summary },
    isReject: turn.status === 'rejected',
    rejectReason: turn.status === 'rejected' ? (ERROR_WORLD[turn.errorCode] ?? turn.message) : '',
    duration: SHOT_MS,
  };
}

function playBeatSequence(views) {
  stopBeatTimer();
  const step = (idx) => {
    renderStageView(views[idx]);
    if (idx < views.length - 1) {
      timer = setTimeout(() => step(idx + 1), views[idx].duration);
    }
  };
  step(0);
}

async function submitFreeTurn(text) {
  if (busy) return;
  busy = true;
  $('btn-send').disabled = true;
  $('btn-send').textContent = '思考中…';
  setNotice('正在按当前运行时管线推演回合…');
  try {
    const prevScene = liveState.playerLocationId;
    const prevPresent = liveState.activeScene?.presentActorIds ?? [];
    const out = await labApi('/api/kernel/turn', { input: text, mode: 'arch' });
    await refreshDataOnly();
    renderSceneNav();
    await renderDock();

    if (out.status === 'accepted') {
      const finalView = stateToView(liveState);
      const turns = out.turns ?? [];
      if (turns.length <= 1) {
        stopBeatTimer();
        renderStageView(finalView);
      } else {
        const middle = turns.slice(0, -1).map((t) => beatTempView(t, prevScene, prevPresent));
        playBeatSequence([...middle, finalView]);
      }
      setNotice(`回合完成（r${liveState.revision}）。`, 'ok');
    } else {
      stopBeatTimer();
      renderStageView(beatTempView(out, prevScene, prevPresent));
      setNotice(`行动未通过规则 [${out.errorCode}]：${ERROR_WORLD[out.errorCode] ?? out.message}`, 'err');
    }
  } catch (e) {
    setNotice(`执行失败：${e.message}`, 'err');
  } finally {
    busy = false;
    $('btn-send').disabled = !hasKey;
    $('btn-send').textContent = '发送';
  }
}

async function submitDeterministicDraft(draftObj) {
  if (busy) return;
  busy = true;
  try {
    const out = await labApi('/api/arch/simulate-open', { draft: draftObj, commit: true });
    await refreshAll();
    if (out.status !== 'accepted') {
      renderStageView({
        ...stateToView(liveState),
        isReject: true,
        rejectReason: ERROR_WORLD[out.errorCode] ?? out.message,
        event: { actorId: draftObj.primaryActor, summary: draftObj.summary },
      });
      setNotice(`草案被拦截 [${out.errorCode}]：${out.message}`, 'err');
    } else {
      setNotice(`演练动作已提交至 r${liveState.revision}。`, 'ok');
    }
  } catch (e) {
    setNotice(e.message, 'err');
  } finally {
    busy = false;
  }
}

async function refreshDataOnly() {
  const [st, ltWrap, histWrap] = await Promise.all([
    labApi('/api/kernel/state'),
    labApi('/api/kernel/last-turn'),
    labApi('/api/kernel/history'),
  ]);
  liveState = st;
  lastTurn = ltWrap.lastTurn;
  historyItems = histWrap.history ?? [];
  $('btn-rewind-step').hidden = liveState.revision <= 0;
  $('player-input').disabled = !hasKey;
  $('btn-send').disabled = !hasKey;
  $('no-key-bar').hidden = hasKey;
}

async function refreshAll() {
  await refreshDataOnly();
  renderSceneNav();
  renderStageView(stateToView(liveState));
  await renderDock();
}

function bindEvents() {
  $('btn-mode-player').addEventListener('click', () => setViewMode(false));
  $('btn-mode-debug').addEventListener('click', () => setViewMode(true));

  $('btn-open-key').addEventListener('click', () => openSettingsModal());
  $('btn-go-debug-sim').addEventListener('click', () => {
    setViewMode(true);
    dockTab = 'trace';
    renderDock();
  });

  $('dock-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-dtab]');
    if (!b) return;
    dockTab = b.dataset.dtab;
    renderDock();
  });

  $('composer').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!hasKey) return;
    const text = $('player-input').value.trim();
    if (!text) return;
    $('player-input').value = '';
    submitFreeTurn(text);
  });
  $('player-input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      $('composer').requestSubmit();
    }
  });

  $('btn-rewind-step').addEventListener('click', async () => {
    if (busy || !liveState || liveState.revision <= 0) return;
    busy = true;
    try {
      const revs = historyItems.map((h) => h.revision).filter((r) => r < liveState.revision);
      const targetRev = revs.length ? revs[revs.length - 1] : 0;
      await labApi('/api/kernel/checkout', { revision: targetRev });
      await refreshAll();
      setNotice(`已撤回到 r${targetRev}。`, 'ok');
    } finally { busy = false; }
  });

  $('btn-step-tick')?.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    const btn = $('btn-step-tick');
    btn.disabled = true;
    btn.textContent = '推演中…';
    try {
      const out = await labApi('/api/world/pulse', { allowLlm: hasKey });
      await refreshAll();
      const stNames = (out.triggeredStorylets ?? []).map((x) => x.name).join('、');
      setNotice(
        stNames
          ? `世界已演化至第 ${out.tick} 刻（r${out.revision} · 触发：${stNames}）。`
          : `世界已演化至第 ${out.tick} 刻（r${out.revision}）。`,
        'ok',
      );
    } catch (e) {
      setNotice(`演化步进失败：${e.message}`, 'err');
    } finally {
      busy = false;
      btn.disabled = false;
      btn.textContent = '⏩ 推演 +1 刻';
    }
  });

  $('btn-load-demo').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      await labApi('/api/kernel/load-demo', {});
      indexSpec(await labApi('/api/kernel/spec'));
      dockTab = 'memory';
      await refreshAll();
      setNotice('已载入演示调查进度，可在右侧查看各角色记忆槽与隔离效果。', 'ok');
    } finally { busy = false; }
  });

  $('btn-reset').addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      await labApi('/api/kernel/reset', {});
      await refreshAll();
      setNotice('已重置回开局起点 r0。', 'ok');
    } finally { busy = false; }
  });
}

async function boot() {
  bindEvents();
  const params = new URLSearchParams(location.search);
  const initialTab = params.get('tab');
  if (['trace', 'memory', 'timeline'].includes(initialTab)) {
    dockTab = initialTab;
    setViewMode(true);
  } else if (params.get('debug') === '1') {
    setViewMode(true);
  } else {
    setViewMode(false);
  }

  try {
    const init = await subscribeLabSync(async (ev) => {
      if (ev.type === 'settings_updated') {
        hasKey = !!ev.hasKey;
        await refreshDataOnly();
        return;
      }
      if (['spec_loaded', 'spec_saved'].includes(ev.type)) {
        indexSpec(await labApi('/api/kernel/spec'));
      }
      if (!busy) await refreshAll();
    });
    hasKey = !!init.settings?.hasKey;
    indexSpec(await labApi('/api/kernel/spec'));
    await refreshAll();
  } catch (e) {
    setViewMode(true);
    setNotice(`启动失败：${e.message}`, 'err');
  }
}

boot();
