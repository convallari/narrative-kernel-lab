import { labApi, subscribeLabSync } from './shared-nav.js';
import {
  EFFECT_KINDS,
  MIND_EFFECTS,
  BEHAVIOR_TEMPLATES,
  activeTemplateId,
  applyTemplateEffects,
  withMindEffects,
  defaultActionFor,
} from './build-templates.js';

const $ = (id) => document.getElementById(id);
const clone = (v) => structuredClone(v);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let draft = null;
let specList = [];
let assetNames = [];
let activeSceneId = null;
let selectedActorId = null;
let activeTab = 'actors';
let uploadTarget = null;

let undoStack = [];
let redoStack = [];
let validateTimer = null;

function setNotice(text, kind = '') {
  const el = $('w-notice');
  el.textContent = text;
  el.className = kind;
}

function usedIds() {
  return new Set([
    ...draft.locations.map((x) => x.id),
    ...draft.actors.map((x) => x.id),
    ...draft.scenes.map((x) => x.id),
    ...draft.attractors.map((x) => x.id),
    ...draft.items.map((x) => x.id),
    ...(draft.storylets ?? []).map((x) => x.id),
  ]);
}

function genId(prefix) {
  const used = usedIds();
  let id = '';
  do { id = `${prefix}_${Math.random().toString(36).slice(2, 7)}`; } while (used.has(id));
  return id;
}

function syncLocationsAndActions() {
  if (!Array.isArray(draft.storylets)) draft.storylets = [];
  const sceneMap = new Map(draft.scenes.map((s) => [s.id, s.name]));
  const nextLocations = draft.scenes.map((s) => ({ id: s.id, name: s.name || s.id }));
  for (const loc of draft.locations) {
    if (!sceneMap.has(loc.id)) nextLocations.push(loc);
  }
  draft.locations = nextLocations;

  const validLocIds = new Set(draft.locations.map((l) => l.id));
  const fallbackLoc = draft.scenes[0]?.id ?? draft.locations[0]?.id ?? '';
  for (const actor of draft.actors) {
    if (!validLocIds.has(actor.locationId) && fallbackLoc) {
      actor.locationId = fallbackLoc;
    }
    if (!actor.homeLocationId || !validLocIds.has(actor.homeLocationId)) {
      actor.homeLocationId = actor.locationId;
    }
  }

  if (!sceneMap.has(draft.start?.playerSceneId) && draft.scenes[0]) {
    draft.start = { playerSceneId: draft.scenes[0].id };
  }

  // 物理位置唯一真源：每个物理场景的开局 presentActorIds 完全由 actor.locationId === scene.id 派生
  for (const scene of draft.scenes) {
    if (validLocIds.has(scene.id)) {
      scene.presentActorIds = draft.actors.filter((a) => a.locationId === scene.id).map((a) => a.id);
    }
    scene.actions = scene.actions.filter((act) => scene.presentActorIds.includes(act.actorId));
    for (const aid of scene.presentActorIds) {
      if (!scene.actions.some((act) => act.actorId === aid)) {
        scene.actions.push(clone(findActorActionProfile(aid)));
      }
    }
    for (const act of scene.actions) {
      act.allowedTargetActorIds = draft.actors.map((a) => a.id).filter((x) => x !== act.actorId);
      act.allowedAttractorIds = draft.attractors.map((a) => a.id);
    }
  }
}

function findActorActionProfile(actorId) {
  for (const scene of draft.scenes) {
    const found = scene.actions.find((a) => a.actorId === actorId);
    if (found) return found;
  }
  return defaultActionFor(actorId, draft.actors, draft.attractors);
}

function applyActorActionProfile(actorId, nextAllowedEffectKinds) {
  for (const scene of draft.scenes) {
    let act = scene.actions.find((a) => a.actorId === actorId);
    if (!act && scene.presentActorIds.includes(actorId)) {
      act = defaultActionFor(actorId, draft.actors, draft.attractors);
      scene.actions.push(act);
    }
    if (act) {
      act.allowedEffectKinds = [...nextAllowedEffectKinds];
      act.allowedTargetActorIds = draft.actors.map((a) => a.id).filter((x) => x !== actorId);
      act.allowedAttractorIds = draft.attractors.map((a) => a.id);
    }
  }
}

function snapshot() {
  undoStack.push(clone(draft));
  if (undoStack.length > 60) undoStack.shift();
  redoStack = [];
  updateHistoryBtns();
  scheduleValidate();
}

function updateHistoryBtns() {
  $('btn-undo').disabled = undoStack.length === 0;
  $('btn-redo').disabled = redoStack.length === 0;
}

function scheduleValidate() {
  clearTimeout(validateTimer);
  validateTimer = setTimeout(async () => {
    syncLocationsAndActions();
    try {
      const res = await labApi('/api/kernel/validate', { spec: cleanSpecForSave(draft) });
      const badge = $('validate-badge');
      if (res.ok) {
        badge.className = 'validate-dot ok';
        badge.textContent = '✓ 结构合法';
        badge.title = '世界规格实时校验通过';
      } else {
        badge.className = 'validate-dot err';
        badge.textContent = '✗ 待修正';
        badge.title = res.error;
        setNotice(`结构提示：${res.error}`, 'err');
      }
    } catch (e) {
      $('validate-badge').className = 'validate-dot err';
      $('validate-badge').textContent = '✗ 校验异常';
    }
  }, 180);
}

function cleanSpecForSave(raw) {
  const copy = clone(raw);
  const cLabel = (copy.labels?.commitment ?? '').trim();
  const iLabel = (copy.labels?.inventory ?? '').trim();
  const labels = {};
  if (cLabel) labels.commitment = cLabel;
  if (iLabel) labels.inventory = iLabel;
  if (Object.keys(labels).length > 0) copy.labels = labels;
  else delete copy.labels;
  return copy;
}

function currentScene() {
  return draft.scenes.find((s) => s.id === activeSceneId) ?? draft.scenes[0] ?? null;
}

function renderHeaderAndMeta() {
  $('hdr-world-title').textContent = draft.meta?.title ? `《${draft.meta.title}》` : 'Narrative Kernel';
  const specSel = $('spec-select');
  specSel.innerHTML = specList.map((s) => `<option value="${esc(s.id)}"${s.id === draft.id ? ' selected' : ''}>${esc(s.title)}</option>`).join('');
  if (!specList.some((s) => s.id === draft.id)) {
    specSel.innerHTML += `<option value="${esc(draft.id)}" selected>* ${esc(draft.meta.title)}</option>`;
  }

  $('in-meta-title').value = draft.meta.title ?? '';
  $('in-meta-sub').value = draft.meta.subtitle ?? '';
  $('in-label-commit').value = draft.labels?.commitment ?? '';
  $('in-label-inv').value = draft.labels?.inventory ?? '';

  $('cnt-actors').textContent = draft.actors.length;
  $('cnt-scenes').textContent = draft.scenes.length;
  $('cnt-rules').textContent = draft.items.length + draft.attractors.length + Object.keys(draft.facts).length;
  if ($('cnt-storylets')) $('cnt-storylets').textContent = (draft.storylets ?? []).length;

  $('asset-list').innerHTML = assetNames.map((n) => `<option value="${esc(n)}"></option>`).join('');
}

function renderStagePane() {
  const scene = currentScene();
  if (!scene) return;
  activeSceneId = scene.id;

  const sceneSel = $('scene-select');
  sceneSel.innerHTML = draft.scenes.map((s) => {
    const isStart = draft.start?.playerSceneId === s.id ? ' · 出生点' : '';
    return `<option value="${esc(s.id)}"${s.id === scene.id ? ' selected' : ''}>${esc(s.name)}${isStart}</option>`;
  }).join('');

  const isStart = draft.start?.playerSceneId === scene.id;
  $('btn-set-start').textContent = isStart ? '★ 出生点' : '设为出生点';
  $('btn-set-start').disabled = isStart;
  $('btn-del-scene').disabled = draft.scenes.length <= 1;

  $('stage-bg-img').src = scene.background ? `/assets/${scene.background}` : '';
  $('stage-title-display').textContent = scene.name;
  $('stage-intro-display').textContent = scene.intro;
  $('in-scene-name').value = scene.name;
  $('in-scene-bg').value = scene.background;
  $('in-scene-intro').value = scene.intro;

  const actorBox = $('stage-actors');
  actorBox.innerHTML = '';
  const present = scene.presentActorIds.map((id) => draft.actors.find((a) => a.id === id)).filter(Boolean);
  const n = present.length;
  const hPct = n >= 5 ? 48 : n >= 4 ? 52 : n >= 3 ? 56 : 62;
  present.forEach((actor, idx) => {
    const el = document.createElement('div');
    el.className = 'st-actor';
    el.style.left = `${((idx + 0.5) * 100) / n}%`;
    el.style.height = `${hPct}%`;
    el.title = `点击编辑「${actor.name}」`;
    el.innerHTML = `
      <img src="/assets/${esc(actor.portrait)}" alt="${esc(actor.name)}">
      <span>${esc(actor.name)}</span>
    `;
    el.addEventListener('click', () => {
      selectedActorId = actor.id;
      activeTab = 'actors';
      syncTabButtons();
      renderEditorBody();
    });
    actorBox.appendChild(el);
  });

  const chips = $('present-chips');
  chips.innerHTML = '';
  for (const actor of draft.actors) {
    const on = actor.locationId === scene.id;
    const curLocName = draft.scenes.find((s) => s.id === actor.locationId)?.name ?? actor.locationId;
    const isHomeHere = (actor.homeLocationId ?? actor.locationId) === scene.id;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'p-chip' + (on ? ' on' : '');
    btn.title = on
      ? (isHomeHere ? `${actor.name} 当前在此（也是其常驻锚点）` : `点击让 ${actor.name} 回到常驻地`)
      : `点击将 ${actor.name} 的开局物理位置从「${curLocName}」移至本场景`;
    btn.innerHTML = `<img src="/assets/${esc(actor.portrait)}" alt=""><span>${on ? '✓ ' : ''}${esc(actor.name)}${isHomeHere ? ' 🏠' : (!on ? ` (@${esc(curLocName)})` : '')}</span>`;
    btn.addEventListener('click', () => {
      snapshot();
      if (!on) {
        actor.locationId = scene.id;
      } else if (actor.homeLocationId && actor.homeLocationId !== scene.id) {
        actor.locationId = actor.homeLocationId;
      } else {
        const otherScene = draft.scenes.find((s) => s.id !== scene.id);
        if (otherScene) actor.locationId = otherScene.id;
      }
      syncLocationsAndActions();
      renderStagePane();
      if (activeTab === 'actors' || activeTab === 'scenes') renderEditorBody();
    });
    chips.appendChild(btn);
  }
}

function syncTabButtons() {
  document.querySelectorAll('#ep-tabs button[data-tab]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tab === activeTab);
  });
}

function renderEditorBody() {
  const body = $('ep-body');
  if (activeTab === 'actors') renderActorsPanel(body);
  else if (activeTab === 'storylets') renderStoryletsPanel(body);
  else if (activeTab === 'items') renderRulesAndItemsPanel(body);
  else renderScenesOverviewPanel(body);
}

function renderActorsPanel(body) {
  if (!selectedActorId || !draft.actors.some((a) => a.id === selectedActorId)) {
    selectedActorId = draft.actors[0]?.id ?? null;
  }
  const actor = draft.actors.find((a) => a.id === selectedActorId) ?? null;

  let rosterHtml = `<div class="actor-Roster">`;
  for (const a of draft.actors) {
    rosterHtml += `
      <button type="button" class="roster-pill${a.id === selectedActorId ? ' active' : ''}" data-pick-actor="${esc(a.id)}">
        <img src="/assets/${esc(a.portrait)}" alt="">
        <span>${esc(a.name)}</span>
      </button>
    `;
  }
  rosterHtml += `<button type="button" class="roster-pill primary" id="btn-add-actor">+ 新角色</button></div>`;

  if (!actor) {
    body.innerHTML = rosterHtml + `<p style="color:var(--text-3)">点击上方「+ 新角色」创建角色。</p>`;
    bindRosterEvents();
    return;
  }

  actor.identity = actor.identity ?? { role: '', background: '', personality: '', speechStyle: '', customPrompt: '' };
  actor.initialMind = actor.initialMind ?? { goals: [], motivation: '', emotion: '', attitudes: [] };
  const actionProfile = findActorActionProfile(actor.id);
  const currentTpl = activeTemplateId(actionProfile.allowedEffectKinds);
  const allowedSet = new Set(actionProfile.allowedEffectKinds);

  body.innerHTML = rosterHtml + `
    <div class="holo-section">
      <h4>
        <span>身份与性格</span>
        ${draft.actors.length > 1 ? `<button type="button" id="btn-del-actor" class="mini-btn danger">删除角色</button>` : ''}
      </h4>
      <div class="portrait-box">
        <div class="portrait-avatar">
          <img src="/assets/${esc(actor.portrait)}" alt="${esc(actor.name)}">
        </div>
        <div style="flex:1" class="field-grid">
          <div class="f-item">
            <label>姓名</label>
            <input id="ac-name" type="text" value="${esc(actor.name)}">
          </div>
          <div class="f-item">
            <label>开局所在地点（物理位置真源）</label>
            <select id="ac-loc">
              ${draft.scenes.map((s) => `<option value="${esc(s.id)}"${s.id === actor.locationId ? ' selected' : ''}>📍 ${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="f-item">
            <label>日常常驻地锚点（$home 归位点）</label>
            <select id="ac-home-loc">
              ${draft.scenes.map((s) => `<option value="${esc(s.id)}"${s.id === (actor.homeLocationId ?? actor.locationId) ? ' selected' : ''}>🏠 ${esc(s.name)}</option>`).join('')}
            </select>
          </div>
          <div class="f-item">
            <label>身份头衔</label>
            <input id="ac-role" type="text" value="${esc(actor.identity.role)}" placeholder="如：客栈掌柜">
          </div>
          <div class="f-item">
            <label>立绘图片</label>
            <div class="input-with-btn">
              <input id="ac-portrait" type="text" list="asset-list" value="${esc(actor.portrait)}">
              <button type="button" id="btn-upload-portrait" class="mini-btn">上传</button>
            </div>
          </div>
        </div>
      </div>
      <div class="field-grid">
        <div class="f-item">
          <label>性格特点</label>
          <input id="ac-personality" type="text" value="${esc(actor.identity.personality)}" placeholder="如：谨慎精明，重信义">
        </div>
        <div class="f-item">
          <label>说话语气</label>
          <input id="ac-speech" type="text" value="${esc(actor.identity.speechStyle)}" placeholder="如：干脆利落，口语化">
        </div>
      </div>
      <div class="f-item">
        <label>角色背景与秘密</label>
        <textarea id="ac-bg" rows="2" placeholder="角色经历、秘密或立场…">${esc(actor.identity.background)}</textarea>
      </div>
      <details style="margin-top:8px">
        <summary style="cursor:pointer;font-size:12px;color:var(--text-2)">附加专属提示词（可选）</summary>
        <div class="f-item" style="margin-top:6px">
          <input id="ac-prompt" type="text" value="${esc(actor.identity.customPrompt)}" placeholder="特殊口头禅或绝对行为底线">
        </div>
      </details>
    </div>

    <div class="holo-section">
      <h4>开局内心状态</h4>
      <div class="field-grid">
        <div class="f-item">
          <label>初始情绪</label>
          <input id="ac-emotion" type="text" value="${esc(actor.initialMind.emotion ?? '')}" placeholder="如：表面平静，暗中戒备">
        </div>
        <div class="f-item">
          <label>核心动机</label>
          <input id="ac-motivation" type="text" value="${esc(actor.initialMind.motivation ?? '')}" placeholder="如：查清真相并保全名声">
        </div>
      </div>

      <div class="f-item" style="margin-bottom:10px">
        <label style="display:flex;justify-content:space-between;align-items:center">
          <span>初始目标</span>
          <button type="button" id="btn-add-goal" class="mini-btn">+ 添加</button>
        </label>
        <div id="ac-goals-list" style="margin-top:5px">
          ${(actor.initialMind.goals ?? []).map((g, gi) => `
            <div class="list-row">
              <input type="text" data-goal-idx="${gi}" value="${esc(g.text)}" placeholder="具体目标…">
              <button type="button" class="mini-btn danger" data-del-goal="${gi}">×</button>
            </div>
          `).join('') || '<div style="font-size:11.5px;color:var(--text-3)">暂无目标</div>'}
        </div>
      </div>

      <div class="f-item">
        <label style="display:flex;justify-content:space-between;align-items:center">
          <span>对其他角色的初始态度</span>
          <button type="button" id="btn-add-att" class="mini-btn">+ 添加</button>
        </label>
        <div id="ac-atts-list" style="margin-top:5px">
          ${(actor.initialMind.attitudes ?? []).map((att, ai) => `
            <div class="list-row">
              <select data-att-target="${ai}" style="max-width:140px">
                ${draft.actors.filter((x) => x.id !== actor.id).map((x) => `<option value="${esc(x.id)}"${x.id === att.targetActorId ? ' selected' : ''}>对 ${esc(x.name)}</option>`).join('')}
              </select>
              <input type="text" data-att-label="${ai}" value="${esc(att.label)}" placeholder="如：十分信任 / 心存疑虑">
              <button type="button" class="mini-btn danger" data-del-att="${ai}">×</button>
            </div>
          `).join('') || '<div style="font-size:11.5px;color:var(--text-3)">暂无预设态度</div>'}
        </div>
      </div>
    </div>

    <div class="holo-section">
      <h4>角色行为权限</h4>
      <div class="tpl-grid">
        ${BEHAVIOR_TEMPLATES.filter((t) => t.id !== 'custom').map((t) => `
          <button type="button" class="tpl-card${currentTpl === t.id ? ' active' : ''}" data-tpl="${esc(t.id)}">
            <strong>${esc(t.cn)}</strong>
            <span>${esc(t.note)}</span>
          </button>
        `).join('')}
        <button type="button" class="tpl-card" data-tpl="full">
          <strong>全能核心角色</strong>
          <span>可记线索、立诺、交接物品与推进节点。</span>
        </button>
      </div>

      <details style="margin-top:10px">
        <summary style="cursor:pointer;font-size:12px;color:var(--teal-text)">展开精细权限开关（已开启 ${allowedSet.size}/15 项）</summary>
        <div style="font-size:11.5px;color:var(--text-2);margin:8px 0 5px">自主内心演化：</div>
        <div class="check-pills" id="ac-mind-checks">
          ${MIND_EFFECTS.map(([kind, label]) => `
            <label class="c-pill">
              <input type="checkbox" data-mind-kind="${esc(kind)}" ${allowedSet.has(kind) ? 'checked' : ''}>
              <span>${esc(label)}</span>
            </label>
          `).join('')}
        </div>
        <div style="font-size:11.5px;color:var(--text-2);margin:10px 0 5px">全部原子动作授权：</div>
        <div class="check-pills" id="ac-all-checks">
          ${EFFECT_KINDS.map(([kind, label]) => `
            <label class="c-pill">
              <input type="checkbox" data-any-kind="${esc(kind)}" ${allowedSet.has(kind) ? 'checked' : ''}>
              <span>${esc(label)}</span>
            </label>
          `).join('')}
        </div>
      </details>
    </div>
  `;

  bindRosterEvents();
  bindHolisticActorEvents(actor, actionProfile);
}

function bindRosterEvents() {
  document.querySelectorAll('[data-pick-actor]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedActorId = btn.dataset.pickActor;
      renderEditorBody();
    });
  });
  $('btn-add-actor')?.addEventListener('click', () => {
    const id = genId('npc');
    const loc = activeSceneId ?? draft.scenes[0]?.id ?? '';
    snapshot();
    const portrait = assetNames.find((n) => n.startsWith('char-')) ?? (draft.actors[0]?.portrait || 'char-ming.png');
    draft.actors.push({
      id,
      name: '新角色',
      locationId: loc,
      portrait,
      identity: { role: '镇民', background: '', personality: '性格鲜明', speechStyle: '自然口语', customPrompt: '' },
      initialMind: { goals: [{ goalId: `goal.${id}.1`, text: '弄清眼前发生了什么' }], motivation: '保护自身利益', emotion: '好奇观望', attitudes: [] },
    });
    const sc = draft.scenes.find((s) => s.id === loc);
    if (sc && !sc.presentActorIds.includes(id)) sc.presentActorIds.push(id);
    syncLocationsAndActions();
    selectedActorId = id;
    renderAll();
    setNotice('已新增角色并放入当前场景。', 'ok');
  });
}

function bindHolisticActorEvents(actor, actionProfile) {
  $('btn-del-actor')?.addEventListener('click', () => {
    snapshot();
    draft.actors = draft.actors.filter((a) => a.id !== actor.id);
    for (const s of draft.scenes) {
      s.presentActorIds = s.presentActorIds.filter((id) => id !== actor.id);
      s.actions = s.actions.filter((act) => act.actorId !== actor.id);
    }
    for (const a of draft.actors) {
      if (a.initialMind?.attitudes) {
        a.initialMind.attitudes = a.initialMind.attitudes.filter((at) => at.targetActorId !== actor.id);
      }
    }
    draft.items = draft.items.filter((it) => !(it.ownerKind === 'actor' && it.ownerId === actor.id));
    syncLocationsAndActions();
    selectedActorId = draft.actors[0]?.id ?? null;
    renderAll();
  });

  $('ac-name').addEventListener('input', (e) => {
    if (!e.target.value.trim()) return;
    snapshot();
    actor.name = e.target.value.trim();
    renderHeaderAndMeta();
    renderStagePane();
    const pill = document.querySelector(`[data-pick-actor="${actor.id}"] span`);
    if (pill) pill.textContent = actor.name;
  });

  $('ac-loc').addEventListener('change', (e) => {
    snapshot();
    actor.locationId = e.target.value;
    syncLocationsAndActions();
    renderStagePane();
  });

  $('ac-home-loc')?.addEventListener('change', (e) => {
    snapshot();
    actor.homeLocationId = e.target.value;
    renderStagePane();
  });

  $('ac-portrait').addEventListener('change', (e) => {
    snapshot();
    actor.portrait = e.target.value.trim();
    renderAll();
  });

  $('btn-upload-portrait').addEventListener('click', () => {
    uploadTarget = { kind: 'actor-portrait', actorId: actor.id };
    $('file-upload').click();
  });

  const bindIdentity = (id, key) => {
    $(id)?.addEventListener('input', (e) => {
      snapshot();
      actor.identity[key] = e.target.value;
    });
  };
  bindIdentity('ac-role', 'role');
  bindIdentity('ac-personality', 'personality');
  bindIdentity('ac-speech', 'speechStyle');
  bindIdentity('ac-bg', 'background');
  bindIdentity('ac-prompt', 'customPrompt');

  $('ac-emotion').addEventListener('input', (e) => {
    snapshot();
    actor.initialMind.emotion = e.target.value;
  });
  $('ac-motivation').addEventListener('input', (e) => {
    snapshot();
    actor.initialMind.motivation = e.target.value;
  });

  $('btn-add-goal').addEventListener('click', () => {
    snapshot();
    actor.initialMind.goals = [
      ...(actor.initialMind.goals ?? []),
      { goalId: `goal.${actor.id}.${Date.now().toString(36)}`, text: '新目标' },
    ];
    renderEditorBody();
  });
  document.querySelectorAll('[data-goal-idx]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const idx = Number(inp.dataset.goalIdx);
      if (inp.value.trim()) {
        snapshot();
        actor.initialMind.goals[idx].text = inp.value;
      }
    });
  });
  document.querySelectorAll('[data-del-goal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      actor.initialMind.goals.splice(Number(btn.dataset.delGoal), 1);
      renderEditorBody();
    });
  });

  $('btn-add-att').addEventListener('click', () => {
    const other = draft.actors.find((x) => x.id !== actor.id);
    if (!other) {
      setNotice('至少需要两名角色才能添加关系态度。', 'err');
      return;
    }
    snapshot();
    actor.initialMind.attitudes = [
      ...(actor.initialMind.attitudes ?? []),
      { targetActorId: other.id, label: '保持观望' },
    ];
    renderEditorBody();
  });
  document.querySelectorAll('[data-att-target]').forEach((sel) => {
    sel.addEventListener('change', () => {
      snapshot();
      actor.initialMind.attitudes[Number(sel.dataset.attTarget)].targetActorId = sel.value;
    });
  });
  document.querySelectorAll('[data-att-label]').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!inp.value.trim()) return;
      snapshot();
      actor.initialMind.attitudes[Number(inp.dataset.attLabel)].label = inp.value;
    });
  });
  document.querySelectorAll('[data-del-att]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      actor.initialMind.attitudes.splice(Number(btn.dataset.delAtt), 1);
      renderEditorBody();
    });
  });

  document.querySelectorAll('[data-tpl]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tplId = btn.dataset.tpl;
      snapshot();
      if (tplId === 'full') {
        applyActorActionProfile(actor.id, EFFECT_KINDS.map(([k]) => k));
      } else {
        const tpl = BEHAVIOR_TEMPLATES.find((t) => t.id === tplId);
        if (tpl && tpl.effects !== null) {
          applyActorActionProfile(actor.id, applyTemplateEffects(actionProfile.allowedEffectKinds, tpl.effects));
        }
      }
      renderEditorBody();
    });
  });

  document.querySelectorAll('[data-mind-kind]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      const picked = [...document.querySelectorAll('[data-mind-kind]:checked')].map((x) => x.dataset.mindKind);
      applyActorActionProfile(actor.id, withMindEffects(actionProfile.allowedEffectKinds, picked));
      renderEditorBody();
    });
  });

  document.querySelectorAll('[data-any-kind]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      const picked = [...document.querySelectorAll('[data-any-kind]:checked')].map((x) => x.dataset.anyKind);
      applyActorActionProfile(actor.id, picked);
      renderEditorBody();
    });
  });
}

function renderStoryletsPanel(body) {
  const list = draft.storylets ?? [];
  body.innerHTML = `
    <div class="holo-section">
      <h4>
        <span>⚡ 条件触发式叙事节拍（Storylets · 主动推进世界与调度人物）</span>
        <button type="button" id="btn-add-storylet" class="mini-btn primary">+ 新增叙事节拍</button>
      </h4>
      <div style="font-size:12px;color:var(--text-2);margin-bottom:10px;line-height:1.5">
        每当玩家移动或完成对话，运行时画布上的「🌍 世界时钟与 Storylet 节拍器」会自动按顺序评估下列节拍。满足条件（When）时自动抛出环境事件、更新角色紧迫目标或执行跨场景人物调度（如散会各归 <code>$home</code> 常驻地、或敲钟召齐众人对质）。
      </div>

      ${list.map((st, idx) => {
        const when = st.when ?? {};
        const then = st.then ?? {};
        const reqAttrs = new Set(when.requiredAttractors ?? []);
        const relocs = then.relocateActors ?? [];
        const minds = then.actorMindUpdates ?? [];
        return `
          <div class="entity-card" style="margin-bottom:12px;opacity:${st.enabled === false ? '0.62' : '1'}">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:8px;flex-wrap:wrap">
              <div style="display:flex;align-items:center;gap:8px;flex:1;min-width:200px">
                <input type="checkbox" data-st-en="${idx}" ${st.enabled !== false ? 'checked' : ''} title="启用此叙事节拍">
                <input type="text" data-st-name="${idx}" value="${esc(st.name)}" style="font-weight:700;flex:1" placeholder="叙事节拍标题">
              </div>
              <div style="display:flex;align-items:center;gap:6px">
                <label style="font-size:11.5px;color:var(--text-2);display:inline-flex;align-items:center;gap:4px">
                  <input type="checkbox" data-st-rep="${idx}" ${st.repeatable ? 'checked' : ''}> 可重复触发
                </label>
                <button type="button" class="mini-btn danger" data-del-st="${idx}">删除</button>
              </div>
            </div>

            <div class="field-grid">
              <div class="f-item">
                <label>最早触发时刻 (minTick，留空=不限)</label>
                <input type="number" min="0" data-st-tick="${idx}" value="${when.minTick ?? ''}" placeholder="如：2 或 4">
              </div>
              <div class="f-item">
                <label>事件感知范围</label>
                <select data-st-vis="${idx}">
                  <option value="public"${(then.visibilityLocationId ?? 'public') === 'public' ? ' selected' : ''}>🌐 全世界公开事件（全员知晓）</option>
                  ${draft.scenes.map((s) => `<option value="${esc(s.id)}"${then.visibilityLocationId === s.id ? ' selected' : ''}>📍 仅「${esc(s.name)}」在场者可见</option>`).join('')}
                </select>
              </div>
            </div>

            <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px">触发所需已达成剧情节点（可多选，AND 关系）：</div>
            <div class="check-pills" style="margin-bottom:8px">
              ${draft.attractors.map((at) => `
                <label class="c-pill">
                  <input type="checkbox" data-st-attr="${idx}" value="${esc(at.id)}" ${reqAttrs.has(at.id) ? 'checked' : ''}>
                  <span>${esc(at.name)}</span>
                </label>
              `).join('') || '<span style="font-size:11px;color:var(--text-3)">暂无节点</span>'}
            </div>

            <div class="f-item" style="margin-bottom:8px">
              <label>自举确定性 JS 条件表达式（可选，如 <code>(ctx) => ctx.facts.chestEmpty === true</code>）</label>
              <textarea rows="2" data-st-code="${idx}" style="font-family:Consolas,monospace;font-size:12px" placeholder="(ctx) => true">${esc(when.conditionCode ?? '')}</textarea>
            </div>

            <div class="f-item" style="margin-bottom:8px">
              <label>触发后写入世界日志的叙事描写（Then Summary）</label>
              <textarea rows="2" data-st-sum="${idx}" placeholder="如：祈福灯台铜钟连鸣三响，众人闻声赶往灯台对质…">${esc(then.summary ?? '')}</textarea>
            </div>

            <div class="f-item" style="margin-bottom:8px">
              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>空间人物调度（召集或散场归位）</span>
                <button type="button" class="mini-btn" data-st-add-reloc="${idx}">+ 添加人物移动</button>
              </label>
              <div style="margin-top:5px">
                ${relocs.map((r, ri) => `
                  <div class="list-row">
                    <select data-st-reloc-actor="${idx}:${ri}" style="max-width:140px">
                      ${draft.actors.map((a) => `<option value="${esc(a.id)}"${a.id === r.actorId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
                    </select>
                    <span style="color:var(--text-2);font-size:12px">移往 →</span>
                    <select data-st-reloc-dest="${idx}:${ri}" style="flex:1">
                      <option value="$home"${r.toLocationId === '$home' ? ' selected' : ''}>🏠 各自日常常驻地 ($home)</option>
                      <option value="$player"${r.toLocationId === '$player' ? ' selected' : ''}>📍 玩家当前所在场景 ($player)</option>
                      ${draft.scenes.map((s) => `<option value="${esc(s.id)}"${s.id === r.toLocationId ? ' selected' : ''}>📍 ${esc(s.name)}</option>`).join('')}
                    </select>
                    <button type="button" class="mini-btn danger" data-st-del-reloc="${idx}:${ri}">×</button>
                  </div>
                `).join('') || '<div style="font-size:11.5px;color:var(--text-3)">不移动人物位置</div>'}
              </div>
            </div>

            <div class="f-item">
              <label style="display:flex;justify-content:space-between;align-items:center">
                <span>角色紧迫目标与情绪注入（驱动场外 NPC 自主行动！）</span>
                <button type="button" class="mini-btn" data-st-add-mind="${idx}">+ 添加角色目标推进</button>
              </label>
              <div style="margin-top:5px">
                ${minds.map((m, mi) => `
                  <div class="list-row" style="flex-wrap:wrap">
                    <select data-st-mind-actor="${idx}:${mi}" style="max-width:120px">
                      ${draft.actors.map((a) => `<option value="${esc(a.id)}"${a.id === m.actorId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}
                    </select>
                    <input type="text" data-st-mind-goal="${idx}:${mi}" value="${esc(m.addGoal?.text ?? '')}" placeholder="注入新紧迫目标（如：悄悄去客栈串供）" style="flex:1;min-width:160px">
                    <input type="text" data-st-mind-emo="${idx}:${mi}" value="${esc(m.emotion ?? '')}" placeholder="新情绪" style="max-width:130px">
                    <button type="button" class="mini-btn danger" data-st-del-mind="${idx}:${mi}">×</button>
                  </div>
                `).join('') || '<div style="font-size:11.5px;color:var(--text-3)">不额外注入新目标</div>'}
              </div>
            </div>
          </div>
        `;
      }).join('') || '<div style="font-size:12px;color:var(--text-3)">暂无叙事节拍，点击右上角「+ 新增叙事节拍」创建。</div>'}
    </div>
  `;

  $('btn-add-storylet').addEventListener('click', () => {
    snapshot();
    draft.storylets.push({
      id: genId('storylet'),
      name: '新叙事节拍',
      enabled: true,
      repeatable: false,
      when: { minTick: 2 },
      then: {
        summary: '远处传来异响，局势悄然发生变化。',
        visibilityLocationId: 'public',
        relocateActors: [],
        actorMindUpdates: [],
      },
    });
    renderHeaderAndMeta();
    renderEditorBody();
  });

  body.querySelectorAll('[data-st-en]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      draft.storylets[Number(cb.dataset.stEn)].enabled = cb.checked;
      renderEditorBody();
    });
  });
  body.querySelectorAll('[data-st-rep]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      draft.storylets[Number(cb.dataset.stRep)].repeatable = cb.checked;
    });
  });
  body.querySelectorAll('[data-st-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!inp.value.trim()) return;
      snapshot();
      draft.storylets[Number(inp.dataset.stName)].name = inp.value;
    });
  });
  body.querySelectorAll('[data-del-st]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      draft.storylets.splice(Number(btn.dataset.delSt), 1);
      renderHeaderAndMeta();
      renderEditorBody();
    });
  });
  body.querySelectorAll('[data-st-tick]').forEach((inp) => {
    inp.addEventListener('change', () => {
      snapshot();
      const st = draft.storylets[Number(inp.dataset.stTick)];
      st.when = st.when ?? {};
      if (inp.value.trim() === '') delete st.when.minTick;
      else st.when.minTick = Math.max(0, Number(inp.value));
    });
  });
  body.querySelectorAll('[data-st-vis]').forEach((sel) => {
    sel.addEventListener('change', () => {
      snapshot();
      const st = draft.storylets[Number(sel.dataset.stVis)];
      st.then = st.then ?? {};
      st.then.visibilityLocationId = sel.value;
    });
  });
  body.querySelectorAll('[data-st-attr]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      const idx = Number(cb.dataset.stAttr);
      const picked = [...body.querySelectorAll(`[data-st-attr="${idx}"]:checked`)].map((x) => x.value);
      draft.storylets[idx].when = { ...(draft.storylets[idx].when ?? {}), requiredAttractors: picked };
    });
  });
  body.querySelectorAll('[data-st-code]').forEach((ta) => {
    ta.addEventListener('change', () => {
      snapshot();
      const st = draft.storylets[Number(ta.dataset.stCode)];
      st.when = st.when ?? {};
      if (ta.value.trim()) st.when.conditionCode = ta.value.trim();
      else delete st.when.conditionCode;
    });
  });
  body.querySelectorAll('[data-st-sum]').forEach((ta) => {
    ta.addEventListener('input', () => {
      if (!ta.value.trim()) return;
      snapshot();
      draft.storylets[Number(ta.dataset.stSum)].then.summary = ta.value;
    });
  });

  body.querySelectorAll('[data-st-add-reloc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.stAddReloc);
      const firstActor = draft.actors[0]?.id;
      if (!firstActor) return;
      snapshot();
      const then = draft.storylets[idx].then;
      then.relocateActors = [...(then.relocateActors ?? []), { actorId: firstActor, toLocationId: '$home' }];
      renderEditorBody();
    });
  });
  body.querySelectorAll('[data-st-reloc-actor]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const [si, ri] = sel.dataset.stRelocActor.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.relocateActors[ri].actorId = sel.value;
    });
  });
  body.querySelectorAll('[data-st-reloc-dest]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const [si, ri] = sel.dataset.stRelocDest.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.relocateActors[ri].toLocationId = sel.value;
    });
  });
  body.querySelectorAll('[data-st-del-reloc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [si, ri] = btn.dataset.stDelReloc.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.relocateActors.splice(ri, 1);
      renderEditorBody();
    });
  });

  body.querySelectorAll('[data-st-add-mind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.stAddMind);
      const firstActor = draft.actors[0]?.id;
      if (!firstActor) return;
      snapshot();
      const then = draft.storylets[idx].then;
      then.actorMindUpdates = [
        ...(then.actorMindUpdates ?? []),
        {
          actorId: firstActor,
          addGoal: { goalId: `goal.st.${Date.now().toString(36)}`, text: '立刻采取行动应对变局' },
          emotion: '紧迫警觉',
        },
      ];
      renderEditorBody();
    });
  });
  body.querySelectorAll('[data-st-mind-actor]').forEach((sel) => {
    sel.addEventListener('change', () => {
      const [si, mi] = sel.dataset.stMindActor.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.actorMindUpdates[mi].actorId = sel.value;
    });
  });
  body.querySelectorAll('[data-st-mind-goal]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [si, mi] = inp.dataset.stMindGoal.split(':').map(Number);
      snapshot();
      const item = draft.storylets[si].then.actorMindUpdates[mi];
      if (inp.value.trim()) {
        item.addGoal = { goalId: item.addGoal?.goalId ?? `goal.st.${si}.${mi}`, text: inp.value };
      } else {
        delete item.addGoal;
      }
    });
  });
  body.querySelectorAll('[data-st-mind-emo]').forEach((inp) => {
    inp.addEventListener('input', () => {
      const [si, mi] = inp.dataset.stMindEmo.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.actorMindUpdates[mi].emotion = inp.value;
    });
  });
  body.querySelectorAll('[data-st-del-mind]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [si, mi] = btn.dataset.stDelMind.split(':').map(Number);
      snapshot();
      draft.storylets[si].then.actorMindUpdates.splice(mi, 1);
      renderEditorBody();
    });
  });
}

function renderRulesAndItemsPanel(body) {
  const factEntries = Object.entries(draft.facts ?? {});
  body.innerHTML = `
    <div class="holo-section">
      <h4>
        <span>实物与道具</span>
        <button type="button" id="btn-add-item" class="mini-btn primary">+ 新增物品</button>
      </h4>
      ${draft.items.map((it, idx) => `
        <div class="entity-card">
          <div class="field-grid" style="margin-bottom:0">
            <div class="f-item">
              <label>名称</label>
              <input type="text" data-it-name="${idx}" value="${esc(it.name)}">
            </div>
            <div class="f-item">
              <label>类别</label>
              <input type="text" data-it-type="${idx}" value="${esc(it.itemType)}" placeholder="如：evidence / key">
            </div>
            <div class="f-item">
              <label>初始归属</label>
              <select data-it-kind="${idx}">
                <option value="player"${it.ownerKind === 'player' ? ' selected' : ''}>玩家随身持有</option>
                <option value="actor"${it.ownerKind === 'actor' ? ' selected' : ''}>角色持有</option>
                <option value="location"${it.ownerKind === 'location' ? ' selected' : ''}>放在场景现场</option>
              </select>
            </div>
            <div class="f-item">
              <label style="display:flex;justify-content:space-between">
                <span>具体持有方</span>
                <button type="button" class="mini-btn danger" data-del-item="${idx}" style="padding:1px 7px">删除</button>
              </label>
              ${it.ownerKind === 'player'
                ? `<input type="text" value="玩家背包" disabled>`
                : it.ownerKind === 'actor'
                  ? `<select data-it-owner="${idx}">${draft.actors.map((a) => `<option value="${esc(a.id)}"${a.id === it.ownerId ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>`
                  : `<select data-it-owner="${idx}">${draft.scenes.map((s) => `<option value="${esc(s.id)}"${s.id === it.ownerId ? ' selected' : ''}>${esc(s.name)}</option>`).join('')}</select>`}
            </div>
          </div>
        </div>
      `).join('') || '<div style="font-size:12px;color:var(--text-3)">暂无物品。</div>'}
    </div>

    <div class="holo-section">
      <h4>
        <span>关键剧情节点（防止跳过前置条件）</span>
        <button type="button" id="btn-add-attr" class="mini-btn primary">+ 新增节点</button>
      </h4>
      ${draft.attractors.map((at, idx) => `
        <div class="entity-card">
          <div class="field-grid">
            <div class="f-item">
              <label>节点名称</label>
              <input type="text" data-at-name="${idx}" value="${esc(at.name)}">
            </div>
            <div class="f-item">
              <label style="display:flex;justify-content:space-between">
                <span>约束方式</span>
                <button type="button" class="mini-btn danger" data-del-attr="${idx}" style="padding:1px 7px">删除</button>
              </label>
              <select data-at-str="${idx}">
                <option value="hard"${at.strength === 'hard' ? ' selected' : ''}>强前置（未满足直接拦截）</option>
                <option value="elastic"${at.strength === 'elastic' ? ' selected' : ''}>弹性提示（放行但记录提醒）</option>
                <option value="free"${at.strength === 'free' ? ' selected' : ''}>自由里程碑（仅记录）</option>
              </select>
            </div>
          </div>
          <div style="font-size:11.5px;color:var(--text-2);margin-bottom:4px">前置依赖节点：</div>
          <div class="check-pills">
            ${draft.attractors.filter((other) => other.id !== at.id).map((other) => `
              <label class="c-pill">
                <input type="checkbox" data-at-pre="${idx}" value="${esc(other.id)}" ${at.prerequisiteIds.includes(other.id) ? 'checked' : ''}>
                <span>${esc(other.name)}</span>
              </label>
            `).join('') || '<span style="font-size:11px;color:var(--text-3)">无其他节点</span>'}
          </div>
        </div>
      `).join('') || '<div style="font-size:12px;color:var(--text-3)">暂无剧情节点。</div>'}
    </div>

    <div class="holo-section">
      <h4>
        <span>开局世界事实</span>
        <button type="button" id="btn-add-fact" class="mini-btn">+ 新增事实</button>
      </h4>
      ${factEntries.map(([k, v]) => `
        <div class="list-row">
          <input type="text" value="${esc(k)}" disabled style="max-width:170px;font-family:Consolas,monospace">
          <input type="text" data-fact-key="${esc(k)}" value="${esc(typeof v === 'string' ? v : JSON.stringify(v))}">
          <button type="button" class="mini-btn danger" data-del-fact="${esc(k)}">×</button>
        </div>
      `).join('') || '<div style="font-size:12px;color:var(--text-3)">暂无开局事实。</div>'}
    </div>
  `;

  $('btn-add-item').addEventListener('click', () => {
    snapshot();
    draft.items.push({ id: genId('item'), name: '新物品', itemType: 'evidence', ownerKind: 'player', ownerId: 'player' });
    renderHeaderAndMeta();
    renderEditorBody();
  });
  document.querySelectorAll('[data-it-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!inp.value.trim()) return;
      snapshot();
      draft.items[Number(inp.dataset.itName)].name = inp.value;
    });
  });
  document.querySelectorAll('[data-it-type]').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!inp.value.trim()) return;
      snapshot();
      draft.items[Number(inp.dataset.itType)].itemType = inp.value.trim();
    });
  });
  document.querySelectorAll('[data-it-kind]').forEach((sel) => {
    sel.addEventListener('change', () => {
      snapshot();
      const it = draft.items[Number(sel.dataset.itKind)];
      it.ownerKind = sel.value;
      it.ownerId = sel.value === 'player'
        ? 'player'
        : sel.value === 'actor'
          ? (draft.actors[0]?.id ?? '')
          : (draft.scenes[0]?.id ?? '');
      renderEditorBody();
    });
  });
  document.querySelectorAll('[data-it-owner]').forEach((sel) => {
    sel.addEventListener('change', () => {
      snapshot();
      draft.items[Number(sel.dataset.itOwner)].ownerId = sel.value;
    });
  });
  document.querySelectorAll('[data-del-item]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      draft.items.splice(Number(btn.dataset.delItem), 1);
      renderHeaderAndMeta();
      renderEditorBody();
    });
  });

  $('btn-add-attr').addEventListener('click', () => {
    snapshot();
    draft.attractors.push({ id: genId('node'), name: '新剧情节点', strength: 'hard', prerequisiteIds: [] });
    syncLocationsAndActions();
    renderHeaderAndMeta();
    renderEditorBody();
  });
  document.querySelectorAll('[data-at-name]').forEach((inp) => {
    inp.addEventListener('input', () => {
      if (!inp.value.trim()) return;
      snapshot();
      draft.attractors[Number(inp.dataset.atName)].name = inp.value;
    });
  });
  document.querySelectorAll('[data-at-str]').forEach((sel) => {
    sel.addEventListener('change', () => {
      snapshot();
      draft.attractors[Number(sel.dataset.atStr)].strength = sel.value;
    });
  });
  document.querySelectorAll('[data-at-pre]').forEach((cb) => {
    cb.addEventListener('change', () => {
      snapshot();
      const idx = Number(cb.dataset.atPre);
      const picked = [...document.querySelectorAll(`[data-at-pre="${idx}"]:checked`)].map((x) => x.value);
      draft.attractors[idx].prerequisiteIds = picked;
    });
  });
  document.querySelectorAll('[data-del-attr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      const removed = draft.attractors.splice(Number(btn.dataset.delAttr), 1)[0];
      if (removed) {
        for (const a of draft.attractors) {
          a.prerequisiteIds = a.prerequisiteIds.filter((id) => id !== removed.id);
        }
      }
      syncLocationsAndActions();
      renderHeaderAndMeta();
      renderEditorBody();
    });
  });

  $('btn-add-fact').addEventListener('click', () => {
    const key = window.prompt('输入事实英文键名（如 bridge_broken）：', `fact_${Object.keys(draft.facts).length + 1}`);
    if (!key || !key.trim()) return;
    snapshot();
    draft.facts = { ...draft.facts, [key.trim()]: true };
    renderHeaderAndMeta();
    renderEditorBody();
  });
  document.querySelectorAll('[data-fact-key]').forEach((inp) => {
    inp.addEventListener('change', () => {
      snapshot();
      const k = inp.dataset.factKey;
      const raw = inp.value.trim();
      let parsed = raw;
      if (raw === 'true') parsed = true;
      else if (raw === 'false') parsed = false;
      else if (raw !== '' && !Number.isNaN(Number(raw))) parsed = Number(raw);
      draft.facts = { ...draft.facts, [k]: parsed };
    });
  });
  document.querySelectorAll('[data-del-fact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      snapshot();
      const copy = { ...draft.facts };
      delete copy[btn.dataset.delFact];
      draft.facts = copy;
      renderHeaderAndMeta();
      renderEditorBody();
    });
  });
}

function renderScenesOverviewPanel(body) {
  body.innerHTML = `
    <div class="holo-section">
      <h4>
        <span>全部场景列表</span>
        <button type="button" id="btn-ov-add-scene" class="mini-btn primary">+ 新场景</button>
      </h4>
      ${draft.scenes.map((s) => {
        const isStart = draft.start?.playerSceneId === s.id;
        const names = s.presentActorIds.map((id) => draft.actors.find((a) => a.id === id)?.name ?? id).join('、') || '无人';
        return `
          <div class="entity-card">
            <div class="entity-head">
              <strong>${esc(s.name)} ${isStart ? '<span style="color:var(--gold-bright);font-size:11.5px">★ 出生点</span>' : ''}</strong>
              <button type="button" class="mini-btn" data-jump-scene="${esc(s.id)}">编辑此场景</button>
            </div>
            <div style="font-size:12px;color:var(--text-2)">在场角色：${esc(names)}</div>
            <div style="font-size:11.5px;color:var(--text-3);margin-top:3px">${esc(s.intro)}</div>
          </div>
        `;
      }).join('')}
    </div>
  `;

  $('btn-ov-add-scene').addEventListener('click', addNewScene);
  document.querySelectorAll('[data-jump-scene]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSceneId = btn.dataset.jumpScene;
      renderStagePane();
    });
  });
}

function addNewScene() {
  const id = genId('scene');
  snapshot();
  const bg = assetNames.find((n) => n.startsWith('scene-')) ?? (draft.scenes[0]?.background || '');
  draft.scenes.push({
    id,
    name: '新场景',
    background: bg,
    presentActorIds: [],
    intro: '等待写入环境描写。',
    actions: [],
  });
  syncLocationsAndActions();
  activeSceneId = id;
  renderAll();
  setNotice('已新建场景。', 'ok');
}

function renderAll() {
  syncLocationsAndActions();
  renderHeaderAndMeta();
  renderStagePane();
  syncTabButtons();
  renderEditorBody();
  updateHistoryBtns();
}

async function saveWorld(resetWorld = true) {
  syncLocationsAndActions();
  const payloadSpec = cleanSpecForSave(draft);
  try {
    const res = await labApi('/api/kernel/save-spec', { spec: payloadSpec, resetWorld });
    specList = await labApi('/api/kernel/specs');
    renderHeaderAndMeta();
    setNotice(
      resetWorld
        ? `已保存《${payloadSpec.meta.title}》并重置开局。`
        : `已热更新角色设定与权限（保留当前进度 r${res.revision}）。`,
      'ok',
    );
    return true;
  } catch (e) {
    setNotice(`保存未通过校验：${e.message}`, 'err');
    return false;
  }
}

function blankSpec() {
  const sid = 'courtyard';
  const aid = 'keeper';
  return {
    schemaVersion: 1,
    id: `world-${Date.now().toString(36)}`,
    meta: { title: '未命名世界', subtitle: '互动叙事原型' },
    locations: [{ id: sid, name: '前庭' }],
    actors: [{
      id: aid,
      name: '守门人',
      locationId: sid,
      portrait: assetNames.find((n) => n.startsWith('char-')) ?? 'char-ming.png',
      identity: { role: '看守', background: '看守前庭多年', personality: '严谨寡言', speechStyle: '简短直接', customPrompt: '' },
      initialMind: { goals: [{ goalId: 'goal.1', text: '核实来访者身份' }], motivation: '尽忠职守', emotion: '平静审视', attitudes: [] },
    }],
    attractors: [{ id: 'entry_cleared', name: '获准通行', strength: 'hard', prerequisiteIds: [] }],
    items: [],
    scenes: [{
      id: sid,
      name: '前庭',
      background: assetNames.find((n) => n.startsWith('scene-')) ?? 'scene-inn.jpg',
      presentActorIds: [aid],
      intro: '微风拂过前庭，守门人正打量着你。',
      actions: [],
    }],
    facts: {},
    start: { playerSceneId: sid },
  };
}

function bindGlobalEvents() {
  $('ep-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    activeTab = b.dataset.tab;
    syncTabButtons();
    renderEditorBody();
  });

  $('btn-world-meta').addEventListener('click', () => { $('meta-modal').hidden = false; });
  $('btn-close-meta').addEventListener('click', () => { $('meta-modal').hidden = true; });
  $('btn-done-meta').addEventListener('click', () => { $('meta-modal').hidden = true; });
  $('meta-modal').addEventListener('click', (e) => { if (e.target === $('meta-modal')) $('meta-modal').hidden = true; });

  $('scene-select').addEventListener('change', (e) => {
    activeSceneId = e.target.value;
    renderStagePane();
  });

  $('btn-set-start').addEventListener('click', () => {
    snapshot();
    draft.start = { playerSceneId: activeSceneId };
    renderStagePane();
  });

  $('btn-add-scene').addEventListener('click', addNewScene);

  $('btn-del-scene').addEventListener('click', () => {
    if (draft.scenes.length <= 1) return;
    snapshot();
    const delId = activeSceneId;
    draft.scenes = draft.scenes.filter((s) => s.id !== delId);
    draft.locations = draft.locations.filter((l) => l.id !== delId);
    activeSceneId = draft.scenes[0].id;
    for (const it of draft.items) {
      if (it.ownerKind === 'location' && it.ownerId === delId) it.ownerId = activeSceneId;
    }
    syncLocationsAndActions();
    renderAll();
  });

  $('in-scene-name').addEventListener('input', (e) => {
    const s = currentScene();
    if (!s || !e.target.value.trim()) return;
    snapshot();
    s.name = e.target.value;
    syncLocationsAndActions();
    $('stage-title-display').textContent = s.name;
    renderHeaderAndMeta();
    if (activeTab !== 'scenes') {
      const opt = $('scene-select').querySelector(`option[value="${CSS.escape(s.id)}"]`);
      if (opt) opt.textContent = s.name + (draft.start?.playerSceneId === s.id ? ' · 出生点' : '');
    }
  });

  $('in-scene-bg').addEventListener('change', (e) => {
    const s = currentScene();
    if (!s) return;
    snapshot();
    s.background = e.target.value.trim();
    $('stage-bg-img').src = s.background ? `/assets/${s.background}` : '';
  });

  $('in-scene-intro').addEventListener('input', (e) => {
    const s = currentScene();
    if (!s) return;
    snapshot();
    s.intro = e.target.value;
    $('stage-intro-display').textContent = s.intro;
  });

  $('btn-upload-bg').addEventListener('click', () => {
    uploadTarget = { kind: 'scene-bg' };
    $('file-upload').click();
  });

  $('in-meta-title').addEventListener('input', (e) => {
    if (e.target.value.trim()) {
      snapshot();
      draft.meta.title = e.target.value;
      $('hdr-world-title').textContent = `《${draft.meta.title}》`;
    }
  });
  $('in-meta-sub').addEventListener('input', (e) => { if (e.target.value.trim()) { snapshot(); draft.meta.subtitle = e.target.value; } });
  $('in-label-commit').addEventListener('input', (e) => { snapshot(); draft.labels = { ...draft.labels, commitment: e.target.value }; });
  $('in-label-inv').addEventListener('input', (e) => { snapshot(); draft.labels = { ...draft.labels, inventory: e.target.value }; });

  $('spec-select').addEventListener('change', async (e) => {
    const specId = e.target.value;
    try {
      await labApi('/api/kernel/load-spec', { specId });
      draft = clone(await labApi('/api/kernel/spec'));
      activeSceneId = draft.start.playerSceneId;
      selectedActorId = draft.actors[0]?.id ?? null;
      undoStack = []; redoStack = [];
      renderAll();
      setNotice(`已切换剧本：《${draft.meta.title}》`, 'ok');
    } catch (err) {
      setNotice(err.message, 'err');
    }
  });

  $('btn-new').addEventListener('click', () => {
    draft = blankSpec();
    syncLocationsAndActions();
    activeSceneId = draft.start.playerSceneId;
    selectedActorId = draft.actors[0]?.id ?? null;
    undoStack = []; redoStack = [];
    $('meta-modal').hidden = true;
    renderAll();
    scheduleValidate();
    setNotice('已新建空白世界草稿，修改后点击「保存世界」生效。');
  });

  $('btn-undo').addEventListener('click', () => {
    if (!undoStack.length) return;
    redoStack.push(clone(draft));
    draft = undoStack.pop();
    renderAll();
    scheduleValidate();
  });

  $('btn-redo').addEventListener('click', () => {
    if (!redoStack.length) return;
    undoStack.push(clone(draft));
    draft = redoStack.pop();
    renderAll();
    scheduleValidate();
  });

  $('btn-save').addEventListener('click', () => saveWorld(true));
  $('btn-hot-save').addEventListener('click', () => saveWorld(false));

  $('btn-export').addEventListener('click', () => {
    syncLocationsAndActions();
    const blob = new Blob([JSON.stringify(cleanSpecForSave(draft), null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${draft.id}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });

  $('btn-import').addEventListener('click', () => $('file-import').click());
  $('file-import').addEventListener('change', async () => {
    const f = $('file-import').files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      snapshot();
      draft = parsed;
      activeSceneId = draft.start?.playerSceneId ?? draft.scenes?.[0]?.id ?? null;
      selectedActorId = draft.actors?.[0]?.id ?? null;
      $('meta-modal').hidden = true;
      renderAll();
      scheduleValidate();
      setNotice('已导入世界 JSON，点击「保存世界」即可应用。', 'ok');
    } catch {
      setNotice('导入失败：JSON 格式不合法', 'err');
    }
    $('file-import').value = '';
  });

  $('file-upload').addEventListener('change', async () => {
    const f = $('file-upload').files[0];
    if (!f) return;
    const data = await new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.readAsDataURL(f);
    });
    const filename = f.name.replace(/[^\w.-]/g, '_');
    try {
      const r = await labApi('/api/assets', { filename, data });
      if (!assetNames.includes(r.filename)) assetNames.push(r.filename);
      if (uploadTarget?.kind === 'scene-bg') {
        const s = currentScene();
        if (s) { snapshot(); s.background = r.filename; }
      } else if (uploadTarget?.kind === 'actor-portrait') {
        const a = draft.actors.find((x) => x.id === uploadTarget.actorId);
        if (a) { snapshot(); a.portrait = r.filename; }
      }
      renderAll();
      setNotice(`已上传并绑定图片：${r.filename}`, 'ok');
    } catch (err) {
      setNotice(`上传失败：${err.message}`, 'err');
    }
    $('file-upload').value = '';
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) $('btn-redo').click();
      else $('btn-undo').click();
    }
  });
}

async function boot() {
  bindGlobalEvents();
  try {
    await subscribeLabSync();
    const [specs, assets, current] = await Promise.all([
      labApi('/api/kernel/specs'),
      labApi('/api/assets'),
      labApi('/api/kernel/spec'),
    ]);
    specList = specs;
    assetNames = assets;
    draft = clone(current);
    activeSceneId = draft.start?.playerSceneId ?? draft.scenes[0]?.id ?? null;
    selectedActorId = draft.actors[0]?.id ?? null;
    renderAll();
    scheduleValidate();
    setNotice('点击左侧人物立绘可直接切换并编辑该角色。', 'ok');
  } catch (err) {
    setNotice(`启动失败：${err.message}`, 'err');
  }
}

boot();
