/* 世界构建器（World Builder）。
   维护一份可编辑的 ScenarioSpec 草稿：舞台展示位就地编辑，右侧面板管理
   地点/角色/场景/节点/物品/资产/规则，动作权限可精细编辑。所有提交性
   变更进入撤销栈，并防抖调用内核即时校验；保存/应用时再做完整结构校验。 */

const $ = (id) => document.getElementById(id);

/* ---------- 状态 ---------- */
let token = '';
let draft = null;
let specList = [];
let assetNames = [];
let activeSceneId = null;
let activeTab = 'locations';

let undoStack = [];
let redoStack = [];
let validateTimer = null;

import {
  EFFECT_KINDS, MIND_EFFECTS,
  BEHAVIOR_TEMPLATES, activeTemplateId, applyTemplateEffects,
  withMindEffects, defaultActionFor,
} from './build-templates.js';

/* ---------- 基础工具 ---------- */
function notice(text, kind = '') {
  const n = $('c-notice');
  n.textContent = text;
  n.className = kind;
}
async function apiGet(route) {
  const r = await fetch(route, { headers: { 'X-Lab-Token': token } });
  const v = await r.json();
  if (!r.ok) throw new Error(v.error || '请求失败');
  return v;
}
async function apiPost(route, body) {
  const r = await fetch(route, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Lab-Token': token },
    body: JSON.stringify(body),
  });
  const v = await r.json();
  if (!r.ok) { const e = new Error(v.error || '请求失败'); e.code = v.errorCode; throw e; }
  return v;
}
const clone = (v) => structuredClone(v);

function allIds() {
  return new Set([
    ...draft.locations.map((x) => x.id),
    ...draft.actors.map((x) => x.id),
    ...draft.scenes.map((x) => x.id),
    ...draft.attractors.map((x) => x.id),
    ...draft.items.map((x) => x.id),
  ]);
}
function genId(prefix) {
  const used = allIds();
  let id = '';
  do { id = `${prefix}_${Math.random().toString(36).slice(2, 8)}`; } while (used.has(id));
  return id;
}
const findScene = (id) => draft.scenes.find((s) => s.id === id) ?? null;

/* ---------- 撤销 / 重做 ---------- */
function snapshot() {
  undoStack.push(clone(draft));
  if (undoStack.length > 80) undoStack.shift();
  redoStack = [];
  updateHistoryButtons();
  scheduleValidate();
}
function undo() {
  if (!undoStack.length) return;
  redoStack.push(clone(draft));
  draft = undoStack.pop();
  if (!findScene(activeSceneId)) activeSceneId = draft.scenes[0]?.id ?? null;
  renderAll();
  scheduleValidate();
}
function redo() {
  if (!redoStack.length) return;
  undoStack.push(clone(draft));
  draft = redoStack.pop();
  renderAll();
  scheduleValidate();
}
function updateHistoryButtons() {
  $('btn-undo').disabled = !undoStack.length;
  $('btn-redo').disabled = !redoStack.length;
}

/* ---------- 即时校验 ---------- */
function scheduleValidate() {
  const bar = $('validate-bar');
  bar.className = 'validate-bar';
  bar.textContent = '校验中…';
  clearTimeout(validateTimer);
  validateTimer = setTimeout(runValidate, 450);
}
async function runValidate() {
  const bar = $('validate-bar');
  try {
    const r = await apiPost('/api/kernel/validate', { spec: draft });
    if (r.ok) { bar.className = 'validate-bar ok'; bar.textContent = '✓ 校验通过：当前规格可保存、可运行'; }
    else { bar.className = 'validate-bar bad'; bar.textContent = '✗ ' + r.error; }
  } catch (e) { bar.className = 'validate-bar bad'; bar.textContent = '✗ ' + e.message; }
}

/* ---------- 就地编辑 ---------- */
function makeEditable(el, { initial, multiline = false, onCommit }) {
  el.addEventListener('click', () => {
    if (el.classList.contains('editing')) return;
    el.classList.add('editing');
    const ctl = document.createElement(multiline ? 'textarea' : 'input');
    ctl.value = initial();
    el.textContent = '';
    el.appendChild(ctl);
    ctl.focus();
    if (!multiline) ctl.select();
    const finish = (save) => {
      if (save) onCommit(ctl.value);
      el.classList.remove('editing');
      el.textContent = initial();
    };
    ctl.addEventListener('blur', () => finish(true));
    ctl.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { ctl.value = initial(); ctl.blur(); }
      if (e.key === 'Enter' && !multiline) { e.preventDefault(); ctl.blur(); }
    });
  });
}
function inlineRename(el, initial, onCommit) {
  el.classList.add('editable');
  el.addEventListener('click', () => {
    if (el.classList.contains('editing')) return;
    el.classList.add('editing');
    const inp = document.createElement('input');
    inp.value = initial();
    el.textContent = '';
    el.appendChild(inp);
    inp.focus();
    inp.select();
    const finish = (save) => {
      if (save) onCommit(inp.value);
      el.classList.remove('editing');
      el.textContent = initial();
    };
    inp.addEventListener('blur', () => finish(true));
    inp.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); inp.blur(); }
      if (e.key === 'Escape') { inp.value = initial(); inp.blur(); }
    });
  });
}

/* ---------- 下拉选择 ---------- */
function optionList(select, rows, current) {
  const prev = select.value;
  select.innerHTML = '';
  for (const [value, label] of rows) {
    const o = document.createElement('option');
    o.value = value;
    o.textContent = label;
    if (value === current) o.selected = true;
    select.appendChild(o);
  }
  if (!current && prev) select.value = prev;
}
function renderSelects() {
  optionList($('scene-select'), draft.scenes.map((s) => [s.id, s.name]), activeSceneId);
  optionList($('in-start'), draft.scenes.map((s) => [s.id, s.name]), draft.start.playerSceneId);
  const sel = $('spec-select');
  const cur = sel.value;
  sel.innerHTML = '';
  for (const sp of specList) {
    const o = document.createElement('option');
    o.value = sp.id;
    o.textContent = (sp.builtin ? '★ ' : '') + sp.title;
    sel.appendChild(o);
  }
  sel.value = cur || draft.id;
}

/* ---------- 舞台渲染 ---------- */
function renderStage() {
  const scene = findScene(activeSceneId);
  if (!scene) return;
  $('stage-bg-img').src = scene.background ? '/assets/' + scene.background : '';
  $('ed-scene-name').textContent = scene.name;
  $('ed-scene-intro').textContent = scene.intro;
  $('in-bg').value = scene.background;

  const box = $('stage-actors');
  box.innerHTML = '';
  scene.presentActorIds.forEach((actorId) => {
    const actor = draft.actors.find((a) => a.id === actorId);
    if (!actor) return;
    const wrap = document.createElement('div');
    wrap.className = 'sa';
    const tag = document.createElement('span');
    tag.className = 'tag';
    tag.textContent = actor.name;
    const img = document.createElement('img');
    img.src = actor.portrait ? '/assets/' + actor.portrait : '';
    wrap.appendChild(img);
    wrap.appendChild(tag);
    box.appendChild(wrap);
  });
}

function renderPresentChips() {
  const scene = findScene(activeSceneId);
  const box = $('present-chips');
  box.innerHTML = '';
  if (!draft.actors.length) {
    box.innerHTML = '<span class="empty-note">还没有角色，先到右侧「角色」新增。</span>';
    return;
  }
  draft.actors.forEach((actor) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip' + (scene?.presentActorIds.includes(actor.id) ? ' on' : '');
    b.textContent = actor.name;
    b.addEventListener('click', () => togglePresent(scene, actor.id));
    box.appendChild(b);
  });
}
function togglePresent(scene, actorId) {
  if (!scene) return;
  snapshot();
  const has = scene.presentActorIds.includes(actorId);
  if (has) scene.presentActorIds = scene.presentActorIds.filter((x) => x !== actorId);
  else scene.presentActorIds = [...scene.presentActorIds, actorId];
  renderStage();
  renderPresentChips();
}

/* ---------- 默认动作补齐 ---------- */
function ensureDefaultActions(scene) {
  const present = new Set(scene.presentActorIds);
  const have = new Set(scene.actions.map((a) => a.actorId));
  const additions = [...present].filter((id) => !have.has(id))
    .map((id) => defaultActionFor(id, draft.actors, draft.attractors));
  scene.actions = [...scene.actions, ...additions];
  return additions.length;
}

/* ---------- 右侧实体面板 ---------- */
function renderPanel() {
  $('panel-tabs').querySelectorAll('button').forEach((b) =>
    b.classList.toggle('active', b.dataset.tab === activeTab));
  const body = $('panel-body');
  body.innerHTML = '';
  const renderers = {
    locations: renderLocations, actors: renderActors, scenes: renderScenes,
    attractors: renderAttractors, items: renderItems, assets: renderAssets, rules: renderRules,
  };
  renderers[activeTab](body);
}

function field(label, ctl, full = false) {
  const wrap = document.createElement('div');
  if (full) wrap.className = 'full';
  const l = document.createElement('label');
  l.textContent = label;
  wrap.appendChild(l);
  wrap.appendChild(ctl);
  return wrap;
}
function textInput(value, onCommit, placeholder = '', useList = false) {
  const i = document.createElement('input');
  i.type = 'text';
  i.value = value;
  i.placeholder = placeholder;
  if (useList) i.setAttribute('list', 'asset-list');
  i.addEventListener('change', () => onCommit(i.value));
  return i;
}
function selectInput(rows, value, onCommit) {
  const s = document.createElement('select');
  for (const [v, label] of rows) {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = label;
    if (v === value) o.selected = true;
    s.appendChild(o);
  }
  s.addEventListener('change', () => onCommit(s.value));
  return s;
}
function entityCard(title, id, grid, onRemove, onRename) {
  const card = document.createElement('div');
  card.className = 'entity';
  const head = document.createElement('div');
  head.className = 'e-head';
  const t = document.createElement('b');
  t.textContent = title;
  if (onRename) inlineRename(t, () => title, (v) => { if (v.trim()) onRename(v.trim()); });
  const eid = document.createElement('span');
  eid.className = 'e-id';
  eid.textContent = id;
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'danger';
  del.textContent = '删除';
  del.addEventListener('click', onRemove);
  head.append(t, eid, del);
  const g = document.createElement('div');
  g.className = 'e-grid';
  grid.forEach((node) => g.appendChild(node));
  card.append(head, g);
  return card;
}
function addBar(placeholder, onAdd) {
  const bar = document.createElement('div');
  bar.className = 'add-bar';
  const i = document.createElement('input');
  i.placeholder = placeholder;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'primary';
  b.textContent = '新增';
  const go = () => { if (i.value.trim()) { onAdd(i.value.trim()); i.value = ''; } };
  b.addEventListener('click', go);
  i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  bar.append(i, b);
  return bar;
}

function renderLocations(body) {
  draft.locations.forEach((loc) => {
    body.appendChild(entityCard(loc.name, loc.id, [],
      () => removeEntity('location', loc.id),
      (v) => { snapshot(); loc.name = v; renderAll(); }));
  });
  body.appendChild(addBar('新地点名称', (name) => {
    snapshot();
    draft.locations.push({ id: genId('loc'), name });
    renderAll();
  }));
}

/* 带标签的文本输入（单行/多行）。 */
function labeledText(labelText, value, onCommit, multiline = false, placeholder = '') {
  const wrap = document.createElement('div');
  wrap.className = 'mind-input';
  const lab = document.createElement('label');
  lab.textContent = labelText;
  const ctl = document.createElement(multiline ? 'textarea' : 'input');
  ctl.value = value;
  if (placeholder) ctl.placeholder = placeholder;
  ctl.addEventListener('change', () => onCommit(ctl.value));
  lab.appendChild(ctl);
  wrap.appendChild(lab);
  return wrap;
}

/* 身份卡编辑器：静态层，描述角色是谁。 */
function identityEditor(actor) {
  const box = document.createElement('div');
  box.className = 'identity-box';
  const title = document.createElement('h3');
  title.textContent = '身份卡（角色是谁，不随回合轻易变）';
  box.appendChild(title);

  if (!actor.identity) {
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '+ 添加身份卡';
    add.addEventListener('click', () => {
      snapshot();
      actor.identity = { role: '', background: '', personality: '', speechStyle: '', customPrompt: '' };
      renderPanel();
    });
    box.appendChild(add);
    return box;
  }

  const id = actor.identity;
  const set = (key) => (v) => { snapshot(); id[key] = v; };
  box.appendChild(labeledText('身份/职业', id.role, set('role'), false, '如：灯铺掌柜'));
  box.appendChild(labeledText('背景来历', id.background, set('background'), true));
  box.appendChild(labeledText('性格底色', id.personality, set('personality'), true));
  box.appendChild(labeledText('说话方式', id.speechStyle, set('speechStyle'), true));
  box.appendChild(labeledText('专属提示词（高级，可空）', id.customPrompt, set('customPrompt'), true));

  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'danger';
  remove.textContent = '移除身份卡';
  remove.addEventListener('click', () => {
    snapshot();
    delete actor.identity;
    renderPanel();
  });
  box.appendChild(remove);
  return box;
}

/* 初始心理编辑器：演化层的开局值。 */
function mindEditor(actor) {
  const box = document.createElement('div');
  box.className = 'mind-box';
  const title = document.createElement('h3');
  title.textContent = '初始心理（开局内心，之后随事件演化）';
  box.appendChild(title);

  if (!actor.initialMind) {
    const add = document.createElement('button');
    add.type = 'button';
    add.textContent = '+ 设置初始心理';
    add.addEventListener('click', () => {
      snapshot();
      actor.initialMind = { goals: [], motivation: '', emotion: '', attitudes: [] };
      renderPanel();
    });
    box.appendChild(add);
    return box;
  }

  const mind = actor.initialMind;

  const goalsTitle = document.createElement('div');
  goalsTitle.className = 'mind-sub';
  goalsTitle.textContent = '当前目标';
  box.appendChild(goalsTitle);
  mind.goals.forEach((goal, idx) => {
    const row = document.createElement('div');
    row.className = 'mind-row';
    const text = document.createElement('input');
    text.value = goal.text;
    text.placeholder = '目标内容';
    text.addEventListener('change', () => { snapshot(); goal.text = text.value; });
    const status = document.createElement('select');
    [['active', '进行中'], ['achieved', '已达成'], ['abandoned', '已放弃']].forEach(([v, l]) => {
      const o = document.createElement('option');
      o.value = v; o.textContent = l;
      if (goal.status === v || (goal.status === undefined && v === 'active')) o.selected = true;
      status.appendChild(o);
    });
    status.addEventListener('change', () => { snapshot(); goal.status = status.value; });
    const del = document.createElement('button');
    del.type = 'button'; del.textContent = '删'; del.className = 'danger';
    del.addEventListener('click', () => { snapshot(); mind.goals = mind.goals.filter((_, i) => i !== idx); renderPanel(); });
    row.append(text, status, del);
    box.appendChild(row);
  });
  const addGoal = document.createElement('button');
  addGoal.type = 'button'; addGoal.textContent = '+ 添加目标';
  addGoal.addEventListener('click', () => { snapshot(); mind.goals.push({ text: '' }); renderPanel(); });
  box.appendChild(addGoal);

  box.appendChild(labeledText('当下动机', mind.motivation ?? '', (v) => { snapshot(); mind.motivation = v; }));
  box.appendChild(labeledText('情绪心境', mind.emotion ?? '', (v) => { snapshot(); mind.emotion = v; }));

  const attTitle = document.createElement('div');
  attTitle.className = 'mind-sub';
  attTitle.textContent = '对他人的关系态度';
  box.appendChild(attTitle);
  mind.attitudes.forEach((att, idx) => {
    const row = document.createElement('div');
    row.className = 'mind-row';
    const target = document.createElement('select');
    draft.actors.filter((a) => a.id !== actor.id).forEach((a) => {
      const o = document.createElement('option');
      o.value = a.id; o.textContent = a.name;
      if (a.id === att.targetActorId) o.selected = true;
      target.appendChild(o);
    });
    target.addEventListener('change', () => { snapshot(); att.targetActorId = target.value; });
    const label = document.createElement('input');
    label.value = att.label;
    label.placeholder = '如：心存戒备';
    label.addEventListener('change', () => { snapshot(); att.label = label.value; });
    const del = document.createElement('button');
    del.type = 'button'; del.textContent = '删'; del.className = 'danger';
    del.addEventListener('click', () => { snapshot(); mind.attitudes = mind.attitudes.filter((_, i) => i !== idx); renderPanel(); });
    row.append(target, label, del);
    box.appendChild(row);
  });
  const addAtt = document.createElement('button');
  addAtt.type = 'button'; addAtt.textContent = '+ 添加态度';
  addAtt.addEventListener('click', () => {
    const others = draft.actors.filter((a) => a.id !== actor.id);
    if (!others.length) { notice('需要先有另一个角色才能建立关系态度。', 'err'); return; }
    snapshot();
    mind.attitudes.push({ targetActorId: others[0].id, label: '' });
    renderPanel();
  });
  box.appendChild(addAtt);
  return box;
}

function renderActors(body) {
  const locRows = draft.locations.map((l) => [l.id, l.name]);
  draft.actors.forEach((actor) => {
    body.appendChild(entityCard(actor.name, actor.id, [
      field('初始位置', selectInput(locRows, actor.locationId, (v) => {
        snapshot(); actor.locationId = v; renderAll();
      })),
      field('立绘文件名', textInput(actor.portrait, (v) => {
        snapshot(); actor.portrait = v; renderStage();
      }, 'char-xxx.png', true), true),
      identityEditor(actor),
      mindEditor(actor),
    ], () => removeEntity('actor', actor.id),
    (v) => { snapshot(); actor.name = v; renderAll(); }));
  });
  body.appendChild(addBar('新角色名称', (name) => {
    if (!draft.locations.length) { notice('请先创建至少一个地点。', 'err'); return; }
    snapshot();
    draft.actors.push({
      id: genId('actor'), name,
      locationId: draft.locations[0].id,
      portrait: draft.actors[0]?.portrait ?? '',
    });
    renderAll();
  }));
}

function renderScenes(body) {
  draft.scenes.forEach((scene) => {
    const multi = multiCheck(
      draft.actors.map((a) => [a.id, a.name]),
      scene.presentActorIds,
      (ids) => { snapshot(); scene.presentActorIds = ids; renderStage(); renderPresentChips(); },
    );
    const card = entityCard(scene.name, scene.id, [
      field('背景文件', textInput(scene.background, (v) => {
        snapshot(); scene.background = v; renderStage();
      }, 'scene-xxx.jpg', true)),
      field('在场角色', multi, true),
      field('引导文案', textInput(scene.intro, (v) => {
        snapshot(); scene.intro = v; renderStage();
      }), true),
      renderActionsEditor(scene),
    ], () => removeEntity('scene', scene.id),
    (v) => { snapshot(); scene.name = v; renderAll(); });

    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = '在舞台打开';
    open.addEventListener('click', () => { activeSceneId = scene.id; renderAll(); });
    const fill = document.createElement('button');
    fill.type = 'button';
    fill.textContent = '补齐默认动作';
    fill.addEventListener('click', () => {
      snapshot();
      const n = ensureDefaultActions(scene);
      notice(n ? `已为 ${n} 个角色补齐默认动作。` : '所有在场角色都已有动作。', 'ok');
      renderPanel();
    });
    card.querySelector('.e-head').prepend(open, fill);
    body.appendChild(card);
  });
  body.appendChild(addBar('新场景名称', (name) => {
    const id = genId('scene');
    snapshot();
    draft.scenes.push({
      id, name, background: draft.scenes[0]?.background ?? '',
      presentActorIds: [], intro: '（待填写引导文案）', actions: [],
    });
    activeSceneId = id;
    renderAll();
  }));
}

function multiCheck(rows, checked, onChange) {
  const box = document.createElement('div');
  box.className = 'multi';
  const state = new Set(checked);
  rows.forEach(([v, label]) => {
    const l = document.createElement('label');
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = state.has(v);
    c.addEventListener('change', () => {
      if (c.checked) state.add(v); else state.delete(v);
      onChange([...state]);
    });
    l.append(c, document.createTextNode(label));
    box.appendChild(l);
  });
  return box;
}

/* ---------- actions 精细编辑器 ---------- */
function checkGroup(label, rows, checked, onChange) {
  const wrap = document.createElement('div');
  wrap.className = 'check-group';
  const l = document.createElement('label');
  l.className = 'cg-label';
  l.textContent = label;
  const items = document.createElement('div');
  items.className = 'cg-items';
  const state = new Set(checked);
  rows.forEach(([v, name]) => {
    const lab = document.createElement('label');
    lab.className = 'cg-item';
    const c = document.createElement('input');
    c.type = 'checkbox';
    c.checked = state.has(v);
    c.addEventListener('change', () => {
      if (c.checked) state.add(v); else state.delete(v);
      onChange([...state]);
    });
    lab.append(c, document.createTextNode(name));
    items.appendChild(lab);
  });
  wrap.append(l, items);
  return wrap;
}

function renderActionsEditor(scene) {
  const wrap = document.createElement('div');
  wrap.className = 'action-editor full';
  const head = document.createElement('div');
  head.className = 'ae-head';
  const title = document.createElement('label');
  title.textContent = '动作权限（内核据此裁决模型提案，可精细编辑）';
  const addBox = document.createElement('div');
  addBox.className = 'ae-add';
  const actorSelect = document.createElement('select');
  scene.presentActorIds.forEach((id) => {
    const a = draft.actors.find((x) => x.id === id);
    const o = document.createElement('option');
    o.value = id;
    o.textContent = a ? a.name : id;
    actorSelect.appendChild(o);
  });
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.textContent = '新增动作';
  addBtn.addEventListener('click', () => {
    if (!actorSelect.value) { notice('该场景暂无在场角色。', 'err'); return; }
    snapshot();
    const actorId = actorSelect.value;
    scene.actions.push({
      actionId: `${actorId}_act_${Math.random().toString(36).slice(2, 6)}`,
      actorId, allowedEffectKinds: [], allowedTargetActorIds: [], allowedAttractorIds: [],
    });
    renderPanel();
  });
  addBox.append(actorSelect, addBtn);
  head.append(title, addBox);
  wrap.appendChild(head);
  scene.actions.forEach((action) => wrap.appendChild(renderActionCard(scene, action)));
  return wrap;
}

function renderActionCard(scene, action) {
  const card = document.createElement('div');
  card.className = 'action-card';
  const top = document.createElement('div');
  top.className = 'ac-top';
  const actorName = draft.actors.find((a) => a.id === action.actorId)?.name ?? action.actorId;
  const who = document.createElement('b');
  who.textContent = actorName;
  const idInput = document.createElement('input');
  idInput.value = action.actionId;
  idInput.addEventListener('change', () => { snapshot(); action.actionId = idInput.value; });
  const delBtn = document.createElement('button');
  delBtn.type = 'button';
  delBtn.className = 'danger';
  delBtn.textContent = '删除动作';
  delBtn.addEventListener('click', () => {
    snapshot();
    scene.actions = scene.actions.filter((a) => a !== action);
    renderPanel();
  });
  top.append(who, idInput, delBtn);
  card.appendChild(top);

  // 行为模板：用创作者语言描述这个角色能做什么
  const tplBox = document.createElement('div');
  tplBox.className = 'tpl-box';
  const tplLabel = document.createElement('div');
  tplLabel.className = 'tpl-label';
  tplLabel.textContent = '这个角色能做什么（选一个行为模板）';
  tplBox.appendChild(tplLabel);
  const tplRow = document.createElement('div');
  tplRow.className = 'tpl-row';
  const currentTpl = activeTemplateId(action.allowedEffectKinds);
  BEHAVIOR_TEMPLATES.forEach((t) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'tpl-btn' + (currentTpl === t.id ? ' active' : '');
    b.textContent = t.cn;
    b.title = t.note;
    b.addEventListener('click', () => {
      if (t.effects === null) {
        const adv = card.querySelector('details.advanced');
        if (adv) adv.open = true;
        return;
      }
      snapshot();
      action.allowedEffectKinds = applyTemplateEffects(action.allowedEffectKinds, t.effects);
      renderPanel();
      notice(`已套用「${t.cn}」：${t.note}`, 'ok');
    });
    tplRow.appendChild(b);
  });
  tplBox.appendChild(tplRow);
  const activeTpl = BEHAVIOR_TEMPLATES.find((t) => t.id === currentTpl);
  const tplNote = document.createElement('p');
  tplNote.className = 'tpl-note';
  tplNote.textContent = activeTpl ? activeTpl.note : '当前为自定义授权，可在下方高级矩阵中调整。';
  tplBox.appendChild(tplNote);
  card.appendChild(tplBox);

  // 内心变化：强 ownership，只能改自己的心理
  card.appendChild(checkGroup('内心变化（只能改自己的内心）', MIND_EFFECTS, action.allowedEffectKinds,
    (ids) => {
      snapshot();
      action.allowedEffectKinds = withMindEffects(action.allowedEffectKinds, ids);
      renderPanel();
    }));

  // 高级：完整矩阵下钻
  const adv = document.createElement('details');
  adv.className = 'advanced';
  const advSum = document.createElement('summary');
  advSum.textContent = '高级：完整权限矩阵（15 类 effect / 目标角色 / 节点）';
  adv.appendChild(advSum);
  adv.appendChild(checkGroup('允许的 effect 种类（全部 15 类）', EFFECT_KINDS, action.allowedEffectKinds,
    (ids) => { snapshot(); action.allowedEffectKinds = ids; renderPanel(); }));
  adv.appendChild(checkGroup('可作用的目标角色',
    draft.actors.map((a) => [a.id, a.name]), action.allowedTargetActorIds,
    (ids) => { snapshot(); action.allowedTargetActorIds = ids; }));
  adv.appendChild(checkGroup('可影响的节点',
    draft.attractors.map((a) => [a.id, a.name]), action.allowedAttractorIds,
    (ids) => { snapshot(); action.allowedAttractorIds = ids; }));
  card.appendChild(adv);
  return card;
}

function renderAttractors(body) {
  draft.attractors.forEach((node) => {
    const preRows = draft.attractors.filter((a) => a.id !== node.id).map((a) => [a.id, a.name]);
    body.appendChild(entityCard(node.name, node.id, [
      field('强度', selectInput([
        ['hard', 'hard（硬约束）'], ['elastic', 'elastic（弹性）'], ['free', 'free（自由）'],
      ], node.strength, (v) => { snapshot(); node.strength = v; })),
      field('前置节点', multiCheck(preRows, node.prerequisiteIds, (ids) => {
        snapshot(); node.prerequisiteIds = ids;
      }), true),
    ], () => removeEntity('attractor', node.id),
    (v) => { snapshot(); node.name = v; renderAll(); }));
  });
  body.appendChild(addBar('新节点名称', (name) => {
    snapshot();
    draft.attractors.push({ id: genId('node'), name, strength: 'hard', prerequisiteIds: [] });
    renderAll();
  }));
}

function renderItems(body) {
  draft.items.forEach((item) => {
    const ownerSelect = selectInput(ownerRows(item.ownerKind), item.ownerId,
      (v) => { snapshot(); item.ownerId = v; });
    const kindSelect = selectInput([
      ['player', 'player（玩家）'], ['actor', 'actor（角色）'], ['location', 'location（地点）'],
    ], item.ownerKind, (v) => {
      snapshot();
      item.ownerKind = v;
      item.ownerId = v === 'player' ? 'player'
        : v === 'actor' ? (draft.actors[0]?.id ?? '')
          : (draft.locations[0]?.id ?? '');
      renderPanel();
    });
    body.appendChild(entityCard(item.name, item.id, [
      field('类型', textInput(item.itemType, (v) => { snapshot(); item.itemType = v; }, 'evidence/document…')),
      field('归属类型', kindSelect),
      field('归属对象', ownerSelect),
    ], () => removeEntity('item', item.id),
    (v) => { snapshot(); item.name = v; renderAll(); }));
  });
  body.appendChild(addBar('新物品名称', (name) => {
    snapshot();
    draft.items.push({ id: genId('item'), name, itemType: 'evidence', ownerKind: 'player', ownerId: 'player' });
    renderAll();
  }));
}
function ownerRows(kind) {
  if (kind === 'player') return [['player', 'player']];
  if (kind === 'actor') return draft.actors.map((a) => [a.id, a.name]);
  return draft.locations.map((l) => [l.id, l.name]);
}

/* ---------- 资产 tab ---------- */
async function renderAssets(body) {
  assetNames = await apiGet('/api/assets');
  fillDatalist();

  const bar = document.createElement('div');
  bar.className = 'add-bar';
  const nameInput = document.createElement('input');
  nameInput.placeholder = '上传后文件名（如 char-x.png），留空用原名';
  const upBtn = document.createElement('button');
  upBtn.type = 'button';
  upBtn.className = 'primary';
  upBtn.textContent = '选择并上传';
  upBtn.addEventListener('click', () => {
    window.__uploadName = nameInput.value.trim();
    $('file-upload').click();
  });
  bar.append(nameInput, upBtn);
  body.appendChild(bar);

  const grid = document.createElement('div');
  grid.className = 'asset-grid';
  if (!assetNames.length) grid.innerHTML = '<span class="empty-note">assets 目录为空。</span>';
  assetNames.forEach((n) => {
    const cell = document.createElement('div');
    cell.className = 'asset-cell';
    const img = document.createElement('img');
    img.src = '/assets/' + n;
    img.loading = 'lazy';
    const nm = document.createElement('span');
    nm.textContent = n;
    cell.append(img, nm);
    cell.addEventListener('click', () => {
      if (navigator.clipboard) navigator.clipboard.writeText(n);
      notice('已复制文件名：' + n, 'ok');
    });
    grid.appendChild(cell);
  });
  body.appendChild(grid);
}
function fillDatalist() {
  const dl = $('asset-list');
  dl.innerHTML = '';
  assetNames.forEach((n) => { const o = document.createElement('option'); o.value = n; dl.appendChild(o); });
}

/* ---------- 规则 tab ---------- */
function renderRules(body) {
  const meta = document.createElement('div');
  meta.className = 'entity';
  meta.innerHTML = '<div class="e-head"><b></b></div>';
  const metaTitleEl = meta.querySelector('.e-head b');
  metaTitleEl.textContent = draft.meta.title;
  inlineRename(metaTitleEl, () => draft.meta.title, (v) => {
    snapshot(); draft.meta.title = v; renderAll();
  });
  const mg = document.createElement('div');
  mg.className = 'e-grid';
  mg.appendChild(field('规格 id', textInput(draft.id, (v) => {
    snapshot(); draft.id = v; renderSelects();
  }), true));
  mg.appendChild(field('副标题', textInput(draft.meta.subtitle, (v) => {
    snapshot(); draft.meta.subtitle = v;
  })));
  mg.appendChild(field('承诺区名称', textInput(draft.labels?.commitment ?? '', (v) => {
    snapshot(); draft.labels = { ...draft.labels, commitment: v };
  }, '可空，默认“承诺”')));
  mg.appendChild(field('物品区名称', textInput(draft.labels?.inventory ?? '', (v) => {
    snapshot(); draft.labels = { ...draft.labels, inventory: v };
  }, '可空，默认“物品”')));
  meta.appendChild(mg);
  body.appendChild(meta);

  const factsCard = document.createElement('div');
  factsCard.className = 'entity';
  factsCard.innerHTML = '<div class="e-head"><b>初始事实 facts</b></div>';
  Object.entries(draft.facts).forEach(([k, val]) => {
    const row = document.createElement('div');
    row.className = 'kv-row';
    const ki = document.createElement('input');
    ki.value = k;
    const vi = document.createElement('input');
    vi.value = typeof val === 'string' ? val : JSON.stringify(val);
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'danger';
    del.textContent = '删';
    const save = () => {
      snapshot();
      delete draft.facts[k];
      let parsed = vi.value;
      if (vi.value === 'true') parsed = true;
      else if (vi.value === 'false') parsed = false;
      else if (/^-?\d+(\.\d+)?$/.test(vi.value)) parsed = Number(vi.value);
      draft.facts[ki.value] = parsed;
    };
    ki.addEventListener('change', save);
    vi.addEventListener('change', save);
    del.addEventListener('click', () => { snapshot(); delete draft.facts[k]; renderPanel(); });
    row.append(ki, vi, del);
    factsCard.appendChild(row);
  });
  const addFact = document.createElement('button');
  addFact.type = 'button';
  addFact.textContent = '新增事实';
  addFact.addEventListener('click', () => {
    snapshot();
    let k = 'newFact';
    let n = 1;
    while (k in draft.facts) k = 'newFact' + n++;
    draft.facts[k] = '';
    renderPanel();
  });
  factsCard.appendChild(addFact);
  body.appendChild(factsCard);

  const ver = document.createElement('p');
  ver.className = 'hint-inline';
  ver.textContent = `schemaVersion=${draft.schemaVersion}；即时校验与保存均由内核执行同一套结构规则。`;
  body.appendChild(ver);
}

/* ---------- 删除（级联清理引用） ---------- */
function removeEntity(kind, id) {
  if (!window.confirm('确认删除？相关引用会被一并清理。')) return;
  snapshot();
  if (kind === 'location') {
    if (draft.locations.length <= 1) { notice('至少保留一个地点。', 'err'); return; }
    const fallback = draft.locations.find((l) => l.id !== id).id;
    draft.actors.forEach((a) => { if (a.locationId === id) a.locationId = fallback; });
    draft.items.forEach((it) => { if (it.ownerKind === 'location' && it.ownerId === id) it.ownerId = fallback; });
    draft.locations = draft.locations.filter((l) => l.id !== id);
  }
  if (kind === 'actor') {
    draft.scenes.forEach((s) => {
      s.presentActorIds = s.presentActorIds.filter((x) => x !== id);
      s.actions = s.actions.filter((a) => a.actorId !== id);
    });
    draft.items = draft.items.filter((it) => !(it.ownerKind === 'actor' && it.ownerId === id));
    draft.actors = draft.actors.filter((a) => a.id !== id);
  }
  if (kind === 'scene') {
    if (draft.scenes.length <= 1) { notice('至少保留一个场景。', 'err'); return; }
    draft.scenes = draft.scenes.filter((s) => s.id !== id);
    if (activeSceneId === id) activeSceneId = draft.scenes[0].id;
    if (draft.start.playerSceneId === id) draft.start.playerSceneId = draft.scenes[0].id;
  }
  if (kind === 'attractor') {
    draft.attractors = draft.attractors.filter((a) => a.id !== id);
    draft.attractors.forEach((a) => {
      a.prerequisiteIds = a.prerequisiteIds.filter((x) => x !== id);
    });
  }
  if (kind === 'item') draft.items = draft.items.filter((it) => it.id !== id);
  renderAll();
}

/* ---------- 导入 / 导出 ---------- */
function exportJson() {
  const blob = new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = (draft.id || 'scenario') + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* ---------- 顶部操作 ---------- */
function blankSpec() {
  const locId = genId('loc');
  const sceneId = genId('scene');
  return {
    schemaVersion: 1,
    id: genId('my-game'),
    meta: { title: '我的世界', subtitle: '有状态世界运行时' },
    labels: {},
    locations: [{ id: locId, name: '起始地点' }],
    actors: [], attractors: [], items: [],
    scenes: [{ id: sceneId, name: '起始场景', background: '', presentActorIds: [], intro: '（待填写引导文案）', actions: [] }],
    facts: {},
    start: { playerSceneId: sceneId },
  };
}

async function loadDraftFrom(specId) {
  const all = await apiGet('/api/kernel/specs');
  await apiPost('/api/kernel/load-spec', { specId });
  draft = clone(await apiGet('/api/kernel/spec'));
  activeSceneId = draft.start.playerSceneId;
  specList = all;
  undoStack = []; redoStack = [];
}

async function saveCurrent(resetWorld = true) {
  try {
    const res = await apiPost('/api/kernel/save-spec', { spec: draft, resetWorld });
    specList = await apiGet('/api/kernel/specs');
    notice(
      resetWorld
        ? `已保存并重开新局：${res.specId}（r${res.revision}）`
        : `已热更新身份卡与动作权限到当前对局（保留进度 r${res.revision}）`,
      'ok',
    );
    renderAll();
  } catch (e) { notice('保存被内核拒绝：' + e.message, 'err'); }
}

/* ---------- 总渲染 ---------- */
function renderAll() {
  if (!draft.scenes.find((s) => s.id === activeSceneId)) {
    activeSceneId = draft.scenes[0]?.id ?? null;
  }
  renderSelects();
  renderStage();
  renderPresentChips();
  $('in-start').value = draft.start.playerSceneId;
  $('in-label-commit').value = draft.labels?.commitment ?? '';
  $('in-label-inv').value = draft.labels?.inventory ?? '';
  renderPanel();
  updateHistoryButtons();
}

/* ---------- 事件绑定 ---------- */
function bind() {
  $('panel-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-tab]');
    if (!b) return;
    activeTab = b.dataset.tab;
    renderPanel();
  });
  $('scene-select').addEventListener('change', () => {
    activeSceneId = $('scene-select').value;
    renderStage();
    renderPresentChips();
  });
  $('spec-select').addEventListener('change', async () => {
    const id = $('spec-select').value;
    if (!window.confirm('切换将丢弃当前未保存的改动，继续？')) { renderSelects(); return; }
    try {
      await loadDraftFrom(id);
      renderAll();
      scheduleValidate();
      notice(`已载入规格：${id}`);
    } catch (e) { notice(e.message, 'err'); }
  });
  $('btn-add-scene').addEventListener('click', () => {
    const id = genId('scene');
    snapshot();
    draft.scenes.push({
      id, name: '新场景', background: draft.scenes[0]?.background ?? '',
      presentActorIds: [], intro: '（待填写引导文案）', actions: [],
    });
    activeSceneId = id;
    renderAll();
  });
  $('btn-del-scene').addEventListener('click', () => removeEntity('scene', activeSceneId));

  $('in-bg').addEventListener('change', () => {
    snapshot();
    findScene(activeSceneId).background = $('in-bg').value;
    renderStage();
  });
  $('in-start').addEventListener('change', () => {
    snapshot();
    draft.start.playerSceneId = $('in-start').value;
  });
  $('in-label-commit').addEventListener('change', () => {
    snapshot();
    draft.labels = { ...draft.labels, commitment: $('in-label-commit').value };
  });
  $('in-label-inv').addEventListener('change', () => {
    snapshot();
    draft.labels = { ...draft.labels, inventory: $('in-label-inv').value };
  });

  $('btn-new').addEventListener('click', () => {
    if (!window.confirm('新建将清空当前草稿（不会删除已保存文件），继续？')) return;
    draft = blankSpec();
    activeSceneId = draft.start.playerSceneId;
    undoStack = []; redoStack = [];
    renderAll();
    scheduleValidate();
    notice('已创建空白草稿，编辑后记得保存。');
  });
  $('btn-save').addEventListener('click', () => saveCurrent(true));
  $('btn-hot-save')?.addEventListener('click', () => saveCurrent(false));
  $('btn-save-as').addEventListener('click', async () => {
    const newId = window.prompt('输入新的规格 id（英文/数字/下划线/连字符）', draft.id + '-copy');
    if (!newId) return;
    const copy = clone(draft);
    copy.id = newId.trim();
    try {
      const res = await apiPost('/api/kernel/save-spec', { spec: copy });
      specList = await apiGet('/api/kernel/specs');
      draft = copy;
      renderAll();
      notice(`已另存为：${res.specId}`, 'ok');
    } catch (e) { notice('另存被拒绝：' + e.message, 'err'); }
  });
  $('btn-apply').addEventListener('click', async () => {
    try {
      await apiPost('/api/kernel/load-spec', { spec: draft });
      window.location.href = '/cinema';
    } catch (e) { notice('应用被内核拒绝：' + e.message, 'err'); }
  });

  $('btn-undo').addEventListener('click', undo);
  $('btn-redo').addEventListener('click', redo);
  $('btn-export').addEventListener('click', exportJson);
  $('btn-import').addEventListener('click', () => $('file-import').click());

  $('file-import').addEventListener('change', async () => {
    const f = $('file-import').files[0];
    if (!f) return;
    try {
      const parsed = JSON.parse(await f.text());
      snapshot();
      draft = parsed;
      activeSceneId = draft.start?.playerSceneId ?? draft.scenes?.[0]?.id ?? null;
      renderAll();
      scheduleValidate();
      notice('已导入，已自动校验，可继续编辑。');
    } catch (e) { notice('导入失败：JSON 解析错误', 'err'); }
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
    let filename = window.__uploadName || f.name;
    filename = filename.replace(/[^\w.-]/g, '_');
    try {
      const r = await apiPost('/api/assets', { filename, data });
      notice('已上传：' + r.filename, 'ok');
      renderPanel();
    } catch (e) { notice('上传失败：' + e.message, 'err'); }
    $('file-upload').value = '';
  });

  document.addEventListener('keydown', (e) => {
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea') return; // 输入框内保留原生撤销
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) redo(); else undo();
    }
  });

  makeEditable($('ed-scene-name'), {
    initial: () => findScene(activeSceneId)?.name ?? '',
    onCommit: (v) => {
      const scene = findScene(activeSceneId);
      if (v.trim()) { snapshot(); scene.name = v.trim(); renderSelects(); }
    },
  });
  makeEditable($('ed-scene-intro'), {
    multiline: true,
    initial: () => findScene(activeSceneId)?.intro ?? '',
    onCommit: (v) => { snapshot(); findScene(activeSceneId).intro = v; },
  });
}

/* ---------- 启动 ---------- */
async function boot() {
  try {
    const init = await fetch('/api/bootstrap').then((r) => r.json());
    token = init.token;
    specList = await apiGet('/api/kernel/specs');
    assetNames = await apiGet('/api/assets');
    fillDatalist();
    draft = clone(await apiGet('/api/kernel/spec'));
    activeSceneId = draft.start.playerSceneId;
    bind();
    renderAll();
    scheduleValidate();
    notice('已载入草稿，点击舞台名称/文案或用右侧面板即可编辑。');
  } catch (e) { notice('启动失败：' + e.message, 'err'); }
}
boot();
