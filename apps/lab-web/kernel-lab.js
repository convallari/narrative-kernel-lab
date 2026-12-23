import { labApi, subscribeLabSync, openSettingsModal } from './shared-nav.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clone = (v) => structuredClone(v);

const NODE_WIDTH = 240;

/* ---------------- 可自由添加到画布的节点模板库 ---------------- */

const MEMORY_TEMPLATES = [
  {
    title: '🔥 心理压力与动摇阈值机',
    desc: '定义开放动作 add_stress / calm_down；压力 >= 80 时自动向 Context 注入心理防线动摇提示。',
    create: (pos) => ({
      id: `stress_${Math.random().toString(36).slice(2, 6)}`,
      name: '心理压力与防线',
      icon: '🔥',
      color: '#e56b60',
      description: '追踪对话中的心理压力值与防线状态。',
      enabled: true,
      position: pos,
      handledActions: ['add_stress', 'calm_down'],
      initCode: `(ctx) => ({\n  stress: 20,\n  brokenOnce: false,\n  triggers: [],\n})`,
      retrieveCode: `(ctx) => {\n  const s = ctx.moduleState || { stress: 20, brokenOnce: false, triggers: [] };\n  const band = s.stress >= 80 ? "防线濒临崩溃：说话易露破绽或急躁失言" : s.stress >= 50 ? "明显紧张：开始回避尖锐问题" : "神态自若";\n  return {\n    data: { stress: s.stress, mentalBand: band, recentTriggers: (s.triggers || []).slice(-3) },\n    items: [\n      { id: "st_lvl", label: \`当前压力：\${s.stress}/100（\${band}）\`, included: true, reason: "实时心理负荷" },\n      ...(s.triggers || []).map((t, i) => ({\n        id: \`tr_\${i}\`,\n        label: \`压力诱因：\${t}\`,\n        included: i >= Math.max(0, s.triggers.length - 3),\n        reason: i >= Math.max(0, s.triggers.length - 3) ? "近期触发源" : "早期诱因已衰减",\n      })),\n    ],\n  };\n}`,
      applyActionCode: `(ctx) => {\n  const act = ctx.action;\n  const cur = ctx.moduleState || { stress: 20, brokenOnce: false, triggers: [] };\n  if (act.type === "add_stress") {\n    const amount = Number(act.amount ?? 15);\n    if (!Number.isFinite(amount) || amount <= 0 || amount > 50) {\n      return { ok: false, code: "INVALID_STRESS_AMOUNT", message: "add_stress.amount 需在 1~50 之间" };\n    }\n    const next = Math.min(100, (cur.stress ?? 20) + amount);\n    const trig = act.trigger ? [...(cur.triggers || []), String(act.trigger)] : (cur.triggers || []);\n    return { ok: true, nextState: { stress: next, brokenOnce: cur.brokenOnce || next >= 80, triggers: trig } };\n  }\n  if (act.type === "calm_down") {\n    const amount = Math.max(1, Math.min(30, Number(act.amount ?? 10)));\n    return { ok: true, nextState: { ...cur, stress: Math.max(0, (cur.stress ?? 20) - amount) } };\n  }\n  return { ok: true, nextState: cur };\n}`,
      promptFragment: `- 【心理压力模块】：根据 mentalBand 演绎神态语气。若被对方证据击中要害，在 effects 输出 {"type":"add_stress","amount":15,"trigger":"被追问痛处"}。`,
    }),
  },
  {
    title: '🧩 证言与时间线核对表',
    desc: '定义开放动作 record_alibi，按人物结构化沉淀已听取的不在场证明。',
    create: (pos) => ({
      id: `alibi_${Math.random().toString(36).slice(2, 6)}`,
      name: '证言与时间线核对表',
      icon: '🧩',
      color: '#6fd3c8',
      description: '结构化记录已听取的不在场证明与口供。',
      enabled: true,
      position: pos,
      handledActions: ['record_alibi'],
      initCode: `(ctx) => ({ records: {} })`,
      retrieveCode: `(ctx) => {\n  const records = ctx.moduleState?.records || {};\n  return {\n    data: records,\n    items: Object.entries(records).map(([who, claim]) => ({\n      id: \`al_\${who}\`,\n      label: \`[\${who}] 证言：\${claim}\`,\n      included: true,\n      reason: "已记录口供",\n    })),\n  };\n}`,
      applyActionCode: `(ctx) => {\n  if (ctx.action.type === "record_alibi") {\n    const subject = String(ctx.action.subject || "").trim();\n    const claim = String(ctx.action.claim || "").trim();\n    if (!subject || !claim) return { ok: false, code: "INVALID_ALIBI", message: "需提供 subject 与 claim" };\n    const prev = ctx.moduleState?.records || {};\n    return { ok: true, nextState: { records: { ...prev, [subject]: claim } } };\n  }\n  return { ok: true, nextState: ctx.moduleState };\n}`,
      promptFragment: `- 【证言核对表】：确认某人行踪口供时，可在 effects 输出 {"type":"record_alibi","subject":"人物","claim":"行踪陈述"}。`,
    }),
  },
  {
    title: '🏷️ 直觉印象滑窗池',
    desc: '定义开放动作 tag_impression，保留最近 4 条印象标签，超窗自动淘汰旧印象。',
    create: (pos) => ({
      id: `impressions_${Math.random().toString(36).slice(2, 6)}`,
      name: '直觉印象滑窗池',
      icon: '🏷️',
      color: '#f3d48e',
      description: '保留最近 4 条直觉印象。',
      enabled: true,
      position: pos,
      handledActions: ['tag_impression'],
      initCode: `(ctx) => ({ maxTags: 4, tags: [] })`,
      retrieveCode: `(ctx) => {\n  const max = ctx.moduleState?.maxTags ?? 4;\n  const all = Array.isArray(ctx.moduleState?.tags) ? ctx.moduleState.tags : [];\n  return {\n    data: all.slice(-max),\n    items: all.map((t, i) => ({\n      id: \`tg_\${i}\`,\n      label: t,\n      included: i >= all.length - max,\n      reason: i >= all.length - max ? \`滑窗保留 (近 \${max} 条)\` : "超出容量已遗忘",\n    })),\n  };\n}`,
      applyActionCode: `(ctx) => {\n  if (ctx.action.type === "tag_impression") {\n    const tag = String(ctx.action.tag || "").trim();\n    if (!tag) return { ok: false, code: "EMPTY_TAG", message: "tag 不能为空" };\n    const cur = ctx.moduleState || { maxTags: 4, tags: [] };\n    return { ok: true, nextState: { ...cur, tags: [...(cur.tags || []), tag] } };\n  }\n  return { ok: true, nextState: ctx.moduleState };\n}`,
      promptFragment: `- 【直觉印象池】：产生新印象时可在 effects 输出 {"type":"tag_impression","tag":"简短印象词"}。`,
    }),
  },
  {
    title: '⚡ 空白自举记忆模块',
    desc: '四合一干净骨架（init / retrieve / applyAction / prompt），从零自由设计任意状态与动作。',
    create: (pos) => ({
      id: `mod_${Math.random().toString(36).slice(2, 6)}`,
      name: '自定义状态模块',
      icon: '⚡',
      color: '#7fc8c0',
      description: '完全自举的自定义状态、检索与开放动作模块。',
      enabled: true,
      position: pos,
      handledActions: ['my_open_action'],
      initCode: `(ctx) => ({\n  counter: 0,\n  notes: [],\n})`,
      retrieveCode: `(ctx) => {\n  const s = ctx.moduleState || { counter: 0, notes: [] };\n  return {\n    data: s,\n    items: [{ id: "c", label: \`counter = \${s.counter}\`, included: true, reason: "自定义状态" }],\n  };\n}`,
      applyActionCode: `(ctx) => {\n  if (ctx.action.type === "my_open_action") {\n    const cur = ctx.moduleState || { counter: 0, notes: [] };\n    return { ok: true, nextState: { counter: cur.counter + 1, notes: [...cur.notes, String(ctx.action.note || "ok")] } };\n  }\n  return { ok: true, nextState: ctx.moduleState };\n}`,
      promptFragment: `- 【自定义状态模块】：触发时输出 {"type":"my_open_action","note":"说明"}。`,
    }),
  },
];

const PIPELINE_TEMPLATES = [
  {
    role: 'js_processor',
    title: '🔧 自定义 JS 数据处理节点',
    desc: '可插在任意连线中间：对上游流入的数据做纯函数过滤、压缩、评分或注入派生字段。',
    create: (pos) => ({
      id: `node.js_${Math.random().toString(36).slice(2, 6)}`,
      role: 'js_processor',
      category: 'context_stage',
      name: 'JS 数据加工器',
      icon: '🔧',
      description: '在 V8 确定性沙盒中对上游连线流入的数据做二次加工，输出沿连线传给下游。',
      enabled: true,
      position: pos,
      scriptCode: `(ctx) => {\n  // ctx = { state, actorId, playerInput, presentActors, world, inputs, env }\n  // ctx.inputs 包含所有连入本节点的上游节点输出！\n  // 若返回包含 memory 与 revision 的对象，将直接替换下游的 world；否则注入 user.upstream[nodeId]。\n  return {\n    note: "来自 JS 加工节点的派生上下文",\n    inputKeys: Object.keys(ctx.inputs || {}),\n    queryLength: (ctx.playerInput || "").length,\n  };\n}`,
    }),
  },
  {
    role: 'custom_llm',
    title: '🤖 自定义 AI 推理节点',
    desc: '自由定义任意前置或辅助 AI 节点（如潜台词探测器、谎言分析器），结果沿连线注入下游角色演绎！',
    create: (pos) => ({
      id: `node.llm_${Math.random().toString(36).slice(2, 6)}`,
      role: 'custom_llm',
      category: 'llm_stage',
      name: '潜台词与意图分析 AI',
      icon: '🤖',
      description: '自定义 AI 推理节点：先分析玩家话语背后的真实意图，再经连线喂给下游角色演绎节点。',
      enabled: true,
      position: pos,
      temperature: 0.25,
      maxOutputTokens: 500,
      prompt: `你是角色心理与潜台词分析器。当前场景：{{sceneName}}，目标角色：{{selectedActor}}。\n请分析玩家这句话背后的试探意图与风险等级，只输出合法 JSON：\n{"intent":"<玩家真实意图>","riskLevel":"low|medium|high","replyAdvice":"<给角色的应对建议>"}`,
      scriptCode: `(ctx) => {\n  // 解析本 AI 节点的输出，返回值将顺着输出连线自动进入下游节点的 user.upstream！\n  return JSON.parse(ctx.normalizedRaw);\n}`,
    }),
  },
  {
    role: 'validator',
    title: '🛡️ 自定义规则护栏节点',
    desc: '串联在演绎节点与提交器之间，编写专属世界禁令（返回非空 violations 即整回合原子回滚）。',
    create: (pos) => ({
      id: `node.guard_${Math.random().toString(36).slice(2, 6)}`,
      role: 'validator',
      category: 'guard_stage',
      name: '附加世界法则护栏',
      icon: '🛡️',
      description: '自定义确定性校验节点，可与主护栏串联组合。',
      enabled: true,
      position: pos,
      scriptCode: `(ctx) => {\n  // ctx = { state, actorId, draft, coreEffects, openActions, presentActors, env }\n  const violations = [];\n  // 示例：禁止台词超过 300 字\n  if ((ctx.draft.summary || "").length > 300) {\n    violations.push({ code: "SUMMARY_TOO_LONG", message: "单拍台词不得超过 300 字" });\n  }\n  return { violations };\n}`,
    }),
  },
];

/* ---------------- 全局状态 ---------------- */

let draftArch = null;
let factoryData = null;
let savedSnapshots = [];
let spec = null;
let worldState = null;
let historyItems = [];
let dryRunReport = null;
let hasKey = false;

let studioMode = 'ide';            // 'ide' | 'ab' | 'raw'
let selection = { type: 'node', id: 'episodic_events' }; // { type: 'node', id } | { type: 'edge', id }
let activeFileTab = 'retrieveCode';
let showDiffMode = false;
let activeDataTab = 'live';
let simDraftCache = '';
let simOutputHtml = '';

// 画布相机（无限平移 + 滚轮缩放）
let camX = 18;
let camY = 14;
let camScale = 1;
let pendingSpawnPos = null;

// 撤销 / 重做历史栈
let undoStack = [];
let redoStack = [];

let unsavedChanges = false;
let dryRunTimer = null;
let toastTimer = null;

function showToast(msg, isErr = false) {
  const el = $('toast');
  el.textContent = msg;
  el.className = 'toast' + (isErr ? ' err' : '');
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
}

/* ---------------- 图拓扑与撤销/重做辅助 ---------------- */

function ensureEdgesArray() {
  if (!draftArch) return;
  if (!Array.isArray(draftArch.edges)) {
    draftArch.edges = dryRunReport?.edges ? clone(dryRunReport.edges) : [];
  }
}

function pushUndo() {
  if (!draftArch) return;
  undoStack.push(clone(draftArch));
  if (undoStack.length > 50) undoStack.shift();
  redoStack = [];
  syncUndoButtons();
}

function syncUndoButtons() {
  $('btn-undo').disabled = undoStack.length === 0;
  $('btn-redo').disabled = redoStack.length === 0;
}

function performUndo() {
  if (!undoStack.length) return;
  redoStack.push(clone(draftArch));
  draftArch = undoStack.pop();
  syncUndoButtons();
  ensureValidSelection();
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
}

function performRedo() {
  if (!redoStack.length) return;
  undoStack.push(clone(draftArch));
  draftArch = redoStack.pop();
  syncUndoButtons();
  ensureValidSelection();
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
}

function getEntityById(id) {
  if (!draftArch) return null;
  const mod = draftArch.memoryModules.find((m) => m.id === id);
  if (mod) return { kind: 'module', item: mod };
  const node = draftArch.pipelineNodes.find((n) => n.id === id);
  if (node) return { kind: 'node', item: node };
  return null;
}

function ensureValidSelection() {
  if (!draftArch) return;
  ensureEdgesArray();
  if (selection.type === 'edge') {
    if (draftArch.edges.some((e) => e.id === selection.id)) return;
  } else if (getEntityById(selection.id)) {
    return;
  }
  const fallbackId = draftArch.memoryModules[0]?.id ?? draftArch.pipelineNodes[0]?.id ?? '';
  selection = { type: 'node', id: fallbackId };
}

function canDeleteNode(ent) {
  if (!ent || !draftArch) return false;
  if (ent.kind === 'module') return true;
  if (ent.item.role === 'actor_turn') {
    return draftArch.pipelineNodes.filter((n) => n.role === 'actor_turn').length > 1;
  }
  if (ent.item.role === 'committer') {
    return draftArch.pipelineNodes.filter((n) => n.role === 'committer').length > 1;
  }
  return true;
}

function wouldCreateCycle(edges, fromId, toId) {
  if (fromId === toId) return true;
  const adj = new Map();
  for (const e of edges) {
    adj.set(e.from, [...(adj.get(e.from) ?? []), e.to]);
  }
  adj.set(fromId, [...(adj.get(fromId) ?? []), toId]);

  const visited = new Set([toId]);
  const q = [toId];
  while (q.length > 0) {
    const cur = q.shift();
    if (cur === fromId) return true;
    for (const nxt of adj.get(cur) ?? []) {
      if (!visited.has(nxt)) {
        visited.add(nxt);
        q.push(nxt);
      }
    }
  }
  return false;
}

function connectNodes(fromId, toId) {
  ensureEdgesArray();
  if (fromId === toId) return false;
  const fromEnt = getEntityById(fromId);
  const toEnt = getEntityById(toId);
  if (!fromEnt || !toEnt) return false;

  if (toEnt.kind === 'module') {
    showToast('记忆模块是状态源，请连向右侧的组装器或推理节点输入端口', true);
    return false;
  }
  if (draftArch.edges.some((e) => e.from === fromId && e.to === toId)) {
    showToast('该连线已存在');
    return false;
  }
  if (wouldCreateCycle(draftArch.edges, fromId, toId)) {
    showToast('禁止创建循环回路连线（DAG 拓扑保护）', true);
    return false;
  }

  pushUndo();
  const edgeId = `e:${fromId}->${toId}`;
  draftArch.edges.push({ id: edgeId, from: fromId, to: toId });
  unsavedChanges = true;
  renderCanvas();
  runLiveDryRun();
  showToast(`已连接：${fromEnt.item.name} ──▶ ${toEnt.item.name}`);
  return true;
}

function deleteEdgeById(edgeId) {
  ensureEdgesArray();
  const edge = draftArch.edges.find((e) => e.id === edgeId);
  if (!edge) return;
  pushUndo();
  draftArch.edges = draftArch.edges.filter((e) => e.id !== edgeId);
  unsavedChanges = true;
  if (selection.type === 'edge' && selection.id === edgeId) {
    selection = { type: 'node', id: edge.from };
  }
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
  showToast('已断开连线');
}

function deleteNodeById(nodeId, bridgeNeighbors = true) {
  const ent = getEntityById(nodeId);
  if (!ent) return;
  if (!canDeleteNode(ent)) {
    showToast(`管线至少需要保留一个「${ent.item.name}」核心节点`, true);
    return;
  }
  ensureEdgesArray();
  pushUndo();

  const incoming = draftArch.edges.filter((e) => e.to === nodeId).map((e) => e.from);
  const outgoing = draftArch.edges.filter((e) => e.from === nodeId).map((e) => e.to);
  draftArch.edges = draftArch.edges.filter((e) => e.from !== nodeId && e.to !== nodeId);

  // 删除中间管线节点时自动桥接上下游（如删去「导演」后自动把「选角」直连到「角色演绎」）
  if (bridgeNeighbors && ent.kind === 'node' && incoming.length > 0 && outgoing.length > 0) {
    for (const src of incoming) {
      const srcEnt = getEntityById(src);
      if (srcEnt?.kind === 'module') continue; // 记忆模块不自动跨级桥接到护栏
      for (const dst of outgoing) {
        if (src !== dst && !draftArch.edges.some((e) => e.from === src && e.to === dst) && !wouldCreateCycle(draftArch.edges, src, dst)) {
          draftArch.edges.push({ id: `e:${src}->${dst}`, from: src, to: dst });
        }
      }
    }
  }

  if (ent.kind === 'module') {
    draftArch.memoryModules = draftArch.memoryModules.filter((m) => m.id !== nodeId);
  } else {
    draftArch.pipelineNodes = draftArch.pipelineNodes.filter((n) => n.id !== nodeId);
  }

  unsavedChanges = true;
  ensureValidSelection();
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
  showToast(`已移除节点「${ent.item.name}」`);
}

function duplicateNodeById(nodeId) {
  const ent = getEntityById(nodeId);
  if (!ent) return;
  ensureEdgesArray();
  pushUndo();

  const copy = clone(ent.item);
  const suffix = Math.random().toString(36).slice(2, 6);
  copy.id = `${ent.kind === 'module' ? 'mod' : 'node'}_${suffix}`;
  delete copy.factoryId;
  copy.name = `${ent.item.name} (副本)`;
  copy.position = { x: ent.item.position.x + 28, y: ent.item.position.y + 42 };

  if (ent.kind === 'module') {
    draftArch.memoryModules.push(copy);
    // 复制该模块原有的输出连线目标
    for (const e of draftArch.edges.filter((x) => x.from === nodeId)) {
      draftArch.edges.push({ id: `e:${copy.id}->${e.to}`, from: copy.id, to: e.to });
    }
  } else {
    if (copy.role === 'committer' || copy.role === 'actor_turn') {
      showToast('已生成节点副本，请按需拖拽连线接入拓扑');
    }
    draftArch.pipelineNodes.push(copy);
  }

  selection = { type: 'node', id: copy.id };
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
}

function spliceNodeOnEdge(edgeId, tplRole) {
  ensureEdgesArray();
  const edge = draftArch.edges.find((e) => e.id === edgeId);
  if (!edge) return;
  const fromEnt = getEntityById(edge.from);
  const toEnt = getEntityById(edge.to);
  if (!fromEnt || !toEnt) return;

  const tpl = PIPELINE_TEMPLATES.find((t) => t.role === tplRole);
  if (!tpl) return;

  pushUndo();
  const midPos = {
    x: Math.round((fromEnt.item.position.x + toEnt.item.position.x) / 2),
    y: Math.round((fromEnt.item.position.y + toEnt.item.position.y) / 2),
  };
  const newNode = tpl.create(midPos);
  draftArch.pipelineNodes.push(newNode);
  draftArch.edges = draftArch.edges.filter((e) => e.id !== edgeId);
  draftArch.edges.push(
    { id: `e:${edge.from}->${newNode.id}`, from: edge.from, to: newNode.id },
    { id: `e:${newNode.id}->${edge.to}`, from: newNode.id, to: edge.to },
  );

  selection = { type: 'node', id: newNode.id };
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
  showToast(`已在线中插入「${newNode.name}」`);
}

function findFactoryEntity(ent) {
  if (!factoryData || !ent) return null;
  if (ent.kind === 'module') {
    const fid = ent.item.factoryId || ent.item.id;
    return factoryData.modules.find((m) => m.id === fid) || null;
  }
  const fid = ent.item.factoryId || ent.item.id;
  for (const presetName of ['dramatic', 'reflective', 'minimal']) {
    const found = factoryData.presets?.[presetName]?.pipelineNodes?.find((n) => n.id === fid);
    if (found) return found;
  }
  return null;
}

function isEntityModified(ent) {
  const fac = findFactoryEntity(ent);
  if (!fac) return false;
  if (ent.kind === 'module') {
    const m = ent.item;
    return (
      m.initCode !== fac.initCode ||
      m.retrieveCode !== fac.retrieveCode ||
      m.applyActionCode !== fac.applyActionCode ||
      m.promptFragment !== fac.promptFragment
    );
  }
  const n = ent.item;
  return (n.prompt ?? '') !== (fac.prompt ?? '') || n.scriptCode !== fac.scriptCode;
}

function validFileTabsFor(ent) {
  if (ent.kind === 'module') {
    return [
      ['retrieveCode', 'retrieve.js (检索筛选)'],
      ['applyActionCode', 'applyAction.js (开放动作与演化)'],
      ['initCode', 'init.js (初始状态)'],
      ['promptFragment', 'prompt.md (动作契约)'],
    ];
  }
  const hasPrompt =
    ent.item.category === 'llm_stage' ||
    ['offscreen_agent', 'world_director'].includes(ent.item.role) ||
    typeof ent.item.prompt === 'string';
  return hasPrompt
    ? [
        ['prompt', 'prompt.md (完整运行提示词)'],
        ['scriptCode', 'script.js (选人/调度与解析源码)'],
      ]
    : [['scriptCode', 'script.js (完整运行源码)']];
}

function ensureValidFileTab(ent) {
  if (!ent) return;
  const tabs = validFileTabsFor(ent);
  if (!tabs.some(([k]) => k === activeFileTab)) {
    activeFileTab = tabs[0][0];
  }
}

/* ---------------- 画布相机控制（平移 + 滚轮缩放 + 适应视图） ---------------- */

function applyCamera() {
  const world = $('canvas-world');
  if (!world) return;
  world.style.transform = `translate(${Math.round(camX)}px, ${Math.round(camY)}px) scale(${camScale})`;
  $('zoom-readout').textContent = `${Math.round(camScale * 100)}%`;
}

function screenToWorld(clientX, clientY) {
  const rect = $('canvas-viewport').getBoundingClientRect();
  return {
    x: (clientX - rect.left - camX) / camScale,
    y: (clientY - rect.top - camY) / camScale,
  };
}

function fitCanvasToNodes() {
  if (!draftArch) return;
  const all = [...draftArch.memoryModules, ...draftArch.pipelineNodes];
  if (all.length === 0) return;
  const vp = $('canvas-viewport').getBoundingClientRect();
  if (vp.width < 50 || vp.height < 50) return;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const n of all) {
    minX = Math.min(minX, n.position.x);
    minY = Math.min(minY, n.position.y);
    maxX = Math.max(maxX, n.position.x + NODE_WIDTH);
    maxY = Math.max(maxY, n.position.y + 96);
  }
  const contentW = Math.max(200, maxX - minX);
  const contentH = Math.max(160, maxY - minY);
  const padX = 48, padY = 54;
  const scaleX = (vp.width - padX * 2) / contentW;
  const scaleY = (vp.height - padY * 2) / contentH;
  camScale = Math.min(1.12, Math.max(0.5, Number(Math.min(scaleX, scaleY).toFixed(3))));
  camX = (vp.width - contentW * camScale) / 2 - minX * camScale;
  camY = Math.max(38, (vp.height - contentH * camScale) / 2) - minY * camScale;
  applyCamera();
}

/* ---------------- <100ms 实时联动干跑引擎 ---------------- */

function scheduleDryRun(delayMs = 60) {
  clearTimeout(dryRunTimer);
  dryRunTimer = setTimeout(runLiveDryRun, delayMs);
}

async function runLiveDryRun() {
  if (!draftArch) return;
  const t0 = performance.now();
  try {
    const actorId = $('lens-actor')?.value || '';
    const playerInput = $('lens-query')?.value ?? '';
    dryRunReport = await labApi('/api/arch/dry-run', {
      arch: draftArch,
      actorId,
      playerInput,
    });
    if (!Array.isArray(draftArch.edges)) {
      draftArch.edges = clone(dryRunReport.edges ?? []);
    }
    const elapsed = Math.max(1, Math.round(performance.now() - t0));
    $('dryrun-latency').textContent = `⚡ ${elapsed}ms 实时重算`;
    renderCanvasMetricsAndWiresOnly();
    renderContextMeter();
    renderDataPane();
  } catch {
    $('dryrun-latency').textContent = `✗ 校验异常`;
  }
}

/* ---------------- 顶栏与观测透镜 ---------------- */

function renderLensSelectors() {
  if (!spec || !worldState) return;
  $('hdr-arch-name').textContent = draftArch?.name || '自举架构';
  $('lens-rev').textContent = String(worldState.revision);
  if ($('lens-tick')) $('lens-tick').textContent = String(worldState.tick ?? 0);

  const scSel = $('lens-scene');
  scSel.innerHTML = spec.scenes.map((s) => `<option value="${esc(s.id)}"${s.id === worldState.playerLocationId ? ' selected' : ''}>📍 ${esc(s.name)}</option>`).join('');

  const acSel = $('lens-actor');
  const prevActor = acSel.value;
  const present = worldState.activeScene?.presentActorIds ?? [];
  acSel.innerHTML = spec.actors.map((a) => {
    const tag = present.includes(a.id) ? ' · 在场' : ' · 场外';
    return `<option value="${esc(a.id)}">${esc(a.name)}${tag}</option>`;
  }).join('');
  if (prevActor && spec.actors.some((a) => a.id === prevActor)) {
    acSel.value = prevActor;
  } else if (present[0]) {
    acSel.value = present[0];
  }

  $('ed-unsaved-tip').hidden = !unsavedChanges;
}

/* ---------------- 上半屏：真实有向图画布（节点拖拽 + 端口拉线 + 点击连线） ---------------- */

function renderCanvas() {
  if (!draftArch) return;
  ensureEdgesArray();
  const box = $('canvas-nodes');
  box.innerHTML = '';

  const allEntities = [
    ...draftArch.memoryModules.map((m) => ({ kind: 'module', item: m })),
    ...draftArch.pipelineNodes.map((n) => ({ kind: 'node', item: n })),
  ];

  for (const ent of allEntities) {
    const it = ent.item;
    const isSel = selection.type === 'node' && selection.id === it.id;
    const el = document.createElement('div');
    el.className = `c-node${isSel ? ' selected' : ''}${it.enabled ? '' : ' off'}`;
    el.dataset.nid = it.id;
    el.style.left = `${it.position.x}px`;
    el.style.top = `${it.position.y}px`;
    if (ent.kind === 'module') {
      el.style.borderLeft = `3.5px solid ${it.color || '#4ea8de'}`;
    } else if (it.category === 'world_stage') {
      el.style.borderLeft = '3.5px solid #48b89f';
    }

    const hasInPort = ent.kind === 'node';
    const hasOutPort = true;
    const canToggle = !(ent.kind === 'node' && ['actor_turn', 'committer'].includes(it.role));
    const canDel = canDeleteNode(ent);

    el.innerHTML = `
      ${hasInPort ? `<span class="port in" data-port="in" data-nid="${esc(it.id)}" title="输入端口（可拖入连线，双击断开全部入线）"></span>` : ''}
      <div class="cn-head">
        <div class="cn-title">
          <span>${esc(it.icon)}</span>
          <span class="txt">${esc(it.name)}</span>
        </div>
        <div class="cn-head-btns">
          ${canToggle ? `
            <label class="toggle" title="启用或旁路此节点">
              <input type="checkbox" ${it.enabled ? 'checked' : ''}>
              <span class="toggle-track"></span>
            </label>
          ` : ''}
          ${canDel ? `<button type="button" class="cn-x" title="删除此节点 (Delete)">×</button>` : ''}
        </div>
      </div>
      <div class="cn-role">${esc(ent.kind === 'module' ? `memory/${it.id}.js` : `pipeline/${it.role}.js`)}</div>
      <div class="cn-metrics" data-metrics="${esc(it.id)}"></div>
      ${hasOutPort ? `<span class="port out" data-port="out" data-nid="${esc(it.id)}" title="输出端口（按住拖拽至下游节点即可连线，双击断开出线）"></span>` : ''}
    `;

    const cb = el.querySelector('input[type="checkbox"]');
    if (cb) {
      cb.addEventListener('pointerdown', (e) => e.stopPropagation());
      cb.addEventListener('click', (e) => e.stopPropagation());
      cb.addEventListener('change', () => {
        pushUndo();
        it.enabled = cb.checked;
        el.classList.toggle('off', !it.enabled);
        markDirtyAndRefresh();
      });
    }

    const delBtn = el.querySelector('.cn-x');
    if (delBtn) {
      delBtn.addEventListener('pointerdown', (e) => e.stopPropagation());
      delBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        deleteNodeById(it.id, true);
      });
    }

    el.querySelectorAll('.port').forEach((portEl) => {
      bindPortWiring(portEl, ent);
    });

    el.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      selectNode(it.id);
      openContextMenu(e.clientX, e.clientY, { kind: 'node', id: it.id });
    });

    bindNodeDragAndSelect(el, ent);
    box.appendChild(el);
  }

  applyCamera();
  renderCanvasMetricsAndWiresOnly();
}

function bindPortWiring(portEl, ent) {
  const dir = portEl.dataset.port; // 'out' | 'in'
  const startNodeId = ent.item.id;

  // 双击端口快速断开其上的连线
  portEl.addEventListener('dblclick', (e) => {
    e.stopPropagation();
    ensureEdgesArray();
    const related = draftArch.edges.filter((ed) => (dir === 'out' ? ed.from === startNodeId : ed.to === startNodeId));
    if (!related.length) return;
    pushUndo();
    draftArch.edges = draftArch.edges.filter((ed) => (dir === 'out' ? ed.from !== startNodeId : ed.to !== startNodeId));
    unsavedChanges = true;
    renderCanvasMetricsAndWiresOnly();
    runLiveDryRun();
    showToast(`已断开端口上的 ${related.length} 条连线`);
  });

  portEl.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();

    const viewport = $('canvas-viewport');
    const preview = $('wire-preview');
    viewport.classList.add('wiring');
    portEl.setPointerCapture(e.pointerId);

    const anchor = getPortWorldCoords(startNodeId, dir);
    let hoverTargetId = null;

    const clearHighlights = () => {
      document.querySelectorAll('.c-node.drop-target').forEach((x) => x.classList.remove('drop-target'));
      document.querySelectorAll('.port.hot').forEach((x) => x.classList.remove('hot'));
    };

    const onMove = (ev) => {
      const cur = screenToWorld(ev.clientX, ev.clientY);
      const d = dir === 'out'
        ? bezier(anchor.x, anchor.y, cur.x, cur.y)
        : bezier(cur.x, cur.y, anchor.x, anchor.y);
      preview.setAttribute('d', d);
      preview.hidden = false;

      clearHighlights();
      hoverTargetId = null;

      const hit = document.elementFromPoint(ev.clientX, ev.clientY);
      const hitNodeEl = hit?.closest?.('.c-node');
      if (hitNodeEl && hitNodeEl.dataset.nid !== startNodeId) {
        const candidateId = hitNodeEl.dataset.nid;
        const candEnt = getEntityById(candidateId);
        const valid = dir === 'out'
          ? (candEnt && candEnt.kind === 'node')
          : Boolean(candEnt);
        if (valid) {
          hoverTargetId = candidateId;
          hitNodeEl.classList.add('drop-target');
          const targetPort = hitNodeEl.querySelector(dir === 'out' ? '.port.in' : '.port.out');
          if (targetPort) targetPort.classList.add('hot');
        }
      }
    };

    const onUp = (ev) => {
      portEl.releasePointerCapture(ev.pointerId);
      portEl.removeEventListener('pointermove', onMove);
      portEl.removeEventListener('pointerup', onUp);
      viewport.classList.remove('wiring');
      preview.hidden = true;
      clearHighlights();

      if (hoverTargetId) {
        if (dir === 'out') connectNodes(startNodeId, hoverTargetId);
        else connectNodes(hoverTargetId, startNodeId);
      }
    };

    portEl.addEventListener('pointermove', onMove);
    portEl.addEventListener('pointerup', onUp);
  });
}

function bindNodeDragAndSelect(el, ent) {
  let startX = 0, startY = 0, origX = 0, origY = 0, moved = false, snapshotTaken = false;

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    hideContextMenu();
    startX = e.clientX;
    startY = e.clientY;
    origX = ent.item.position.x;
    origY = ent.item.position.y;
    moved = false;
    snapshotTaken = false;
    el.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const dx = (ev.clientX - startX) / camScale;
      const dy = (ev.clientY - startY) / camScale;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) moved = true;
      if (!moved) return;
      if (!snapshotTaken) {
        pushUndo();
        snapshotTaken = true;
      }
      const nx = Math.max(12, Math.min(3700, Math.round(origX + dx)));
      const ny = Math.max(12, Math.min(2800, Math.round(origY + dy)));
      ent.item.position = { x: nx, y: ny };
      el.style.left = `${nx}px`;
      el.style.top = `${ny}px`;
      drawCanvasWires();
    };

    const onUp = (ev) => {
      el.releasePointerCapture(ev.pointerId);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      if (moved) {
        unsavedChanges = true;
        $('ed-unsaved-tip').hidden = false;
      } else {
        selectNode(ent.item.id);
      }
    };

    el.addEventListener('pointermove', onMove);
    el.addEventListener('pointerup', onUp);
  });
}

function selectNode(id) {
  selection = { type: 'node', id };
  showDiffMode = false;
  simDraftCache = '';
  simOutputHtml = '';
  document.querySelectorAll('.c-node').forEach((n) => {
    n.classList.toggle('selected', n.dataset.nid === id);
  });
  const ent = getEntityById(id);
  ensureValidFileTab(ent);
  drawCanvasWires();
  renderEditorPane();
  renderDataPane();
}

function selectEdge(edgeId) {
  selection = { type: 'edge', id: edgeId };
  document.querySelectorAll('.c-node').forEach((n) => n.classList.remove('selected'));
  drawCanvasWires();
  renderEditorPane();
  renderDataPane();
}

function getPortWorldCoords(nodeId, side) {
  const ent = getEntityById(nodeId);
  const domEl = document.querySelector(`.c-node[data-nid="${CSS.escape(nodeId)}"]`);
  const h = domEl?.offsetHeight || 86;
  const x = ent ? ent.item.position.x : 0;
  const y = ent ? ent.item.position.y : 0;
  return {
    x: side === 'out' ? x + NODE_WIDTH : x,
    y: y + h / 2,
  };
}

function renderCanvasMetricsAndWiresOnly() {
  if (!draftArch) return;
  const modRepMap = new Map((dryRunReport?.modules ?? []).map((m) => [m.moduleId, m]));
  const connectedSet = new Set(dryRunReport?.connectedNodeIds ?? []);

  for (const mod of draftArch.memoryModules) {
    const card = document.querySelector(`.c-node[data-nid="${CSS.escape(mod.id)}"]`);
    const holder = document.querySelector(`[data-metrics="${CSS.escape(mod.id)}"]`);
    if (!holder) continue;
    const rep = modRepMap.get(mod.id);
    const connected = rep ? rep.connected : true;
    if (card) card.classList.toggle('orphan', Boolean(mod.enabled && !connected));

    const pills = [];
    if (rep?.error) {
      pills.push(`<span class="cn-pill err">⚠ 代码错误</span>`);
    } else if (!mod.enabled) {
      pills.push(`<span class="cn-pill">已旁路关闭</span>`);
    } else if (!connected) {
      pills.push(`<span class="cn-pill warn">⚠ 未连线接入管线</span>`);
    } else if (rep) {
      pills.push(`<span class="cn-pill ok">✓ ${rep.includedCount} 筛入 / ${rep.excludedCount} 剔除</span>`);
      pills.push(`<span class="cn-pill">${rep.tokens}t</span>`);
    }
    for (const act of (mod.handledActions ?? []).slice(0, 2)) {
      pills.push(`<span class="cn-pill act">⚡${esc(act)}</span>`);
    }
    if (isEntityModified({ kind: 'module', item: mod })) {
      pills.push(`<span class="cn-pill dirty">● 已改源码</span>`);
    }
    holder.innerHTML = pills.join('');
  }

  for (const node of draftArch.pipelineNodes) {
    const card = document.querySelector(`.c-node[data-nid="${CSS.escape(node.id)}"]`);
    const holder = document.querySelector(`[data-metrics="${CSS.escape(node.id)}"]`);
    if (!holder) continue;
    const connected = dryRunReport ? connectedSet.has(node.id) : true;
    if (card) card.classList.toggle('orphan', Boolean(node.enabled && !connected));

    const pills = [];
    if (!connected && node.enabled) {
      pills.push(`<span class="cn-pill warn">⚠ 未连入主干</span>`);
    } else if (node.role === 'context_assembler') {
      pills.push(`<span class="cn-pill ok">汇入 ~${dryRunReport?.totalTokens ?? 0}t</span>`);
    } else if (node.role === 'js_processor') {
      pills.push(`<span class="cn-pill ok">${node.enabled ? 'V8 纯函数变换' : '已旁路'}</span>`);
    } else if (node.role === 'custom_llm') {
      pills.push(`<span class="cn-pill act">${node.enabled ? `自定义 AI · T=${node.temperature ?? 0.25}` : '已旁路'}</span>`);
    } else if (node.role === 'router') {
      pills.push(`<span class="cn-pill">${node.enabled ? 'AI 选角' : '↷ 0-LLM 点名直连'}</span>`);
    } else if (node.role === 'director') {
      pills.push(`<span class="cn-pill">${node.enabled ? `最多 ${node.maxBeats ?? 3} 拍` : '↷ 单拍直通'}</span>`);
    } else if (node.role === 'actor_turn') {
      pills.push(`<span class="cn-pill ok">T=${node.temperature ?? 0.35} · 开放动作</span>`);
    } else if (node.role === 'reflector') {
      pills.push(`<span class="cn-pill">${node.enabled ? '回合后自动复盘' : '已旁路'}</span>`);
    } else if (node.role === 'validator') {
      pills.push(`<span class="cn-pill ok">${node.enabled ? '确定性裁决' : '已旁路'}</span>`);
    } else if (node.role === 'committer') {
      pills.push(`<span class="cn-pill ok">快照 r${worldState?.revision ?? 0}</span>`);
    } else if (node.role === 'world_pulse') {
      const fired = worldState?.triggeredStorylets?.length ?? 0;
      const totalSt = spec?.storylets?.length ?? 0;
      pills.push(`<span class="cn-pill ok">⏱ 第 ${worldState?.tick ?? 0} 刻</span>`);
      pills.push(`<span class="cn-pill">⚡ ${fired}/${totalSt} Storylet</span>`);
    } else if (node.role === 'offscreen_agent') {
      const offCount = (worldState?.actors ?? []).filter((a) => a.locationId !== worldState?.playerLocationId).length;
      pills.push(`<span class="cn-pill ${node.enabled ? 'act' : ''}">${node.enabled ? `场外 ${offCount} 人 · 至多唤醒 1` : '已旁路'}</span>`);
    } else if (node.role === 'world_director') {
      pills.push(`<span class="cn-pill ${node.enabled ? 'act' : ''}">${node.enabled ? '动态控场已开启' : '待命 · 可随时开启'}</span>`);
    }
    if (isEntityModified({ kind: 'node', item: node })) {
      pills.push(`<span class="cn-pill dirty">● 已改源码</span>`);
    }
    holder.innerHTML = pills.join('');
  }

  drawCanvasWires();
}

function bezier(x1, y1, x2, y2) {
  const dx = Math.max(48, Math.abs(x2 - x1) * 0.46);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

function drawCanvasWires() {
  const layer = $('wires-layer');
  if (!layer || !draftArch) return;
  ensureEdgesArray();

  const wirePayloads = dryRunReport?.wirePayloads ?? {};
  let svgHtml = '';

  for (const edge of draftArch.edges) {
    const fromEnt = getEntityById(edge.from);
    const toEnt = getEntityById(edge.to);
    if (!fromEnt || !toEnt) continue;

    const p1 = getPortWorldCoords(edge.from, 'out');
    const p2 = getPortWorldCoords(edge.to, 'in');
    const pathD = bezier(p1.x, p1.y, p2.x, p2.y);

    const isEdgeSel = selection.type === 'edge' && selection.id === edge.id;
    const isNodeRel = selection.type === 'node' && (selection.id === edge.from || selection.id === edge.to);
    const wp = wirePayloads[edge.id];
    const isActive = wp ? wp.active : (fromEnt.item.enabled && toEnt.item.enabled);

    const groupCls = isEdgeSel ? 'selected' : !isActive ? 'off' : isNodeRel ? 'selected' : 'active';
    const marker = (isEdgeSel || isNodeRel) ? 'url(#wire-arrow-sel)' : 'url(#wire-arrow)';

    const mx = Math.round((p1.x + p2.x) / 2);
    const my = Math.round((p1.y + p2.y) / 2);
    const tokLabel = isActive && wp?.tokens > 0 ? `${wp.tokens}t` : (isEdgeSel ? '已选中' : '');

    svgHtml += `
      <g class="edge-group ${groupCls}" data-eid="${esc(edge.id)}">
        <path class="wire-hit" d="${pathD}"></path>
        <path class="wire-path" d="${pathD}" marker-end="${marker}"></path>
        ${tokLabel ? `
          <rect class="wire-pill-bg" x="${mx - 20}" y="${my - 9}" width="40" height="16"></rect>
          <text class="wire-label" x="${mx}" y="${my + 3}" text-anchor="middle">${esc(tokLabel)}</text>
        ` : ''}
      </g>
    `;
  }

  // 闭环反馈示意弧（提交器 -> 记忆模块群）
  const committer = draftArch.pipelineNodes.find((n) => n.role === 'committer');
  if (committer && draftArch.memoryModules.length > 0) {
    const cx = committer.position.x + NODE_WIDTH / 2;
    const cy = committer.position.y + 88;
    const bottomMod = [...draftArch.memoryModules].sort((a, b) => b.position.y - a.position.y)[0];
    const mx = bottomMod.position.x + NODE_WIDTH / 2;
    const my = bottomMod.position.y + 88;
    const lowY = Math.max(cy, my) + 62;
    svgHtml += `<path class="wire-feedback" d="M ${cx} ${cy} C ${cx} ${lowY}, ${mx} ${lowY}, ${mx} ${my}"></path>`;
    svgHtml += `<text class="wire-label" x="${Math.round((cx + mx) / 2)}" y="${lowY - 8}" text-anchor="middle">↻ 开放动作状态原子写回闭环 (rN → rN+1)</text>`;
  }

  layer.innerHTML = svgHtml;

  layer.querySelectorAll('.edge-group').forEach((g) => {
    g.addEventListener('pointerdown', (e) => e.stopPropagation());
    g.addEventListener('click', (e) => {
      e.stopPropagation();
      hideContextMenu();
      selectEdge(g.dataset.eid);
    });
    g.addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      selectEdge(g.dataset.eid);
      openContextMenu(e.clientX, e.clientY, { kind: 'edge', id: g.dataset.eid });
    });
  });
}

function autoLayoutCanvas() {
  pushUndo();
  draftArch.memoryModules.forEach((m, i) => {
    m.position = { x: 40, y: 32 + i * 114 };
  });

  // 按节点角色分层排布
  const colX = {
    context_assembler: 355,
    js_processor: 505,
    router: 660,
    director: 660,
    custom_llm: 660,
    actor_turn: 660,
    reflector: 660,
    validator: 965,
    committer: 965,
    world_pulse: 1270,
    offscreen_agent: 1270,
    world_director: 1270,
  };
  const colCounts = new Map();
  for (const n of draftArch.pipelineNodes) {
    const x = colX[n.role] ?? 660;
    const idx = colCounts.get(x) ?? 0;
    colCounts.set(x, idx + 1);
    n.position = { x, y: 46 + idx * 118 };
  }

  unsavedChanges = true;
  renderCanvas();
  fitCanvasToNodes();
  $('ed-unsaved-tip').hidden = false;
}

/* ---------------- 画布空白平移、滚轮缩放、分屏拖拽与右键菜单 ---------------- */

function bindCanvasViewportInteractions() {
  const vp = $('canvas-viewport');

  // 滚轮围绕鼠标位置平滑缩放
  vp.addEventListener('wheel', (e) => {
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const wx = (mx - camX) / camScale;
    const wy = (my - camY) / camScale;
    const factor = e.deltaY < 0 ? 1.09 : 0.91;
    const nextScale = Math.min(1.65, Math.max(0.42, Number((camScale * factor).toFixed(3))));
    camX = mx - wx * nextScale;
    camY = my - wy * nextScale;
    camScale = nextScale;
    applyCamera();
  }, { passive: false });

  // 拖拽空白画布或按中键无限平移
  vp.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 && e.button !== 1) return;
    hideContextMenu();
    const startX = e.clientX;
    const startY = e.clientY;
    const origCamX = camX;
    const origCamY = camY;
    vp.classList.add('panning');
    vp.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      camX = origCamX + (ev.clientX - startX);
      camY = origCamY + (ev.clientY - startY);
      applyCamera();
    };
    const onUp = (ev) => {
      vp.releasePointerCapture(ev.pointerId);
      vp.classList.remove('panning');
      vp.removeEventListener('pointermove', onMove);
      vp.removeEventListener('pointerup', onUp);
    };
    vp.addEventListener('pointermove', onMove);
    vp.addEventListener('pointerup', onUp);
  });

  // 空白画布右键菜单：直接在鼠标所在世界坐标新建任意节点！
  vp.addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const worldPos = screenToWorld(e.clientX, e.clientY);
    openContextMenu(e.clientX, e.clientY, {
      kind: 'canvas',
      pos: { x: Math.max(16, Math.round(worldPos.x - 110)), y: Math.max(16, Math.round(worldPos.y - 36)) },
    });
  });

  // 上下拖拽调节画布与下方代码工作台分屏比例
  const resizer = $('canvas-resizer');
  const stage = $('canvas-stage');
  resizer.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    stage.classList.remove('maximized');
    $('btn-canvas-max').textContent = '最大化画布';
    const startY = e.clientY;
    const startH = stage.getBoundingClientRect().height;
    resizer.classList.add('dragging');
    resizer.setPointerCapture(e.pointerId);

    const onMove = (ev) => {
      const nextH = Math.max(150, Math.min(window.innerHeight - 210, Math.round(startH + (ev.clientY - startY))));
      stage.style.height = `${nextH}px`;
    };
    const onUp = (ev) => {
      resizer.releasePointerCapture(ev.pointerId);
      resizer.classList.remove('dragging');
      resizer.removeEventListener('pointermove', onMove);
      resizer.removeEventListener('pointerup', onUp);
    };
    resizer.addEventListener('pointermove', onMove);
    resizer.addEventListener('pointerup', onUp);
  });
}

function hideContextMenu() {
  $('canvas-ctx-menu').hidden = true;
}

function openContextMenu(clientX, clientY, target) {
  const menu = $('canvas-ctx-menu');
  let itemsHtml = '';

  if (target.kind === 'canvas') {
    pendingSpawnPos = target.pos;
    itemsHtml = `
      <button type="button" class="ctx-item" data-cact="add_modal"><span>+ 在此位置添加节点…</span></button>
      <button type="button" class="ctx-item" data-cact="quick_mod"><span>⚡ 在此新建空白记忆模块</span></button>
      <button type="button" class="ctx-item" data-cact="quick_js"><span>🔧 在此新建 JS 数据处理节点</span></button>
      <button type="button" class="ctx-item" data-cact="quick_llm"><span>🤖 在此新建自定义 AI 节点</span></button>
      <div class="ctx-sep"></div>
      <button type="button" class="ctx-item" data-cact="layout"><span>自动整理画布排版</span></button>
      <button type="button" class="ctx-item" data-cact="fit"><span>居中适应全部节点</span></button>
    `;
  } else if (target.kind === 'node') {
    const ent = getEntityById(target.id);
    const fac = findFactoryEntity(ent);
    const canDel = canDeleteNode(ent);
    itemsHtml = `
      <button type="button" class="ctx-item" data-cact="dup_node"><span>复制节点</span><span class="ctx-kbd">Ctrl+D</span></button>
      <button type="button" class="ctx-item" data-cact="unwire_node"><span>断开此节点全部连线</span></button>
      ${fac && isEntityModified(ent) ? `<button type="button" class="ctx-item" data-cact="reset_fac"><span>↺ 恢复此节点出厂源码</span></button>` : ''}
      ${canDel ? `<div class="ctx-sep"></div><button type="button" class="ctx-item danger" data-cact="del_node"><span>删除节点</span><span class="ctx-kbd">Delete</span></button>` : ''}
    `;
  } else if (target.kind === 'edge') {
    itemsHtml = `
      <button type="button" class="ctx-item" data-cact="splice_js"><span>🔧 在此连线中间插入 JS 节点</span></button>
      <button type="button" class="ctx-item" data-cact="splice_llm"><span>🤖 在此连线中间插入自定义 AI 节点</span></button>
      <div class="ctx-sep"></div>
      <button type="button" class="ctx-item danger" data-cact="del_edge"><span>✂ 断开此连线</span><span class="ctx-kbd">Delete</span></button>
    `;
  }

  menu.innerHTML = itemsHtml;
  menu.hidden = false;
  const x = Math.min(window.innerWidth - 225, clientX);
  const y = Math.min(window.innerHeight - 230, clientY);
  menu.style.left = `${x}px`;
  menu.style.top = `${y}px`;

  menu.querySelectorAll('[data-cact]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const act = btn.dataset.cact;
      hideContextMenu();
      if (act === 'add_modal') openAddNodeModal(pendingSpawnPos);
      else if (act === 'quick_mod') spawnMemoryModule(MEMORY_TEMPLATES[3].create(pendingSpawnPos));
      else if (act === 'quick_js') spawnPipelineNode(PIPELINE_TEMPLATES[0].create(pendingSpawnPos));
      else if (act === 'quick_llm') spawnPipelineNode(PIPELINE_TEMPLATES[1].create(pendingSpawnPos));
      else if (act === 'layout') autoLayoutCanvas();
      else if (act === 'fit') fitCanvasToNodes();
      else if (act === 'dup_node') duplicateNodeById(target.id);
      else if (act === 'unwire_node') {
        ensureEdgesArray();
        pushUndo();
        draftArch.edges = draftArch.edges.filter((e) => e.from !== target.id && e.to !== target.id);
        unsavedChanges = true;
        renderCanvasMetricsAndWiresOnly();
        runLiveDryRun();
      } else if (act === 'reset_fac') $('btn-reset-factory').click();
      else if (act === 'del_node') deleteNodeById(target.id, true);
      else if (act === 'splice_js') spliceNodeOnEdge(target.id, 'js_processor');
      else if (act === 'splice_llm') spliceNodeOnEdge(target.id, 'custom_llm');
      else if (act === 'del_edge') deleteEdgeById(target.id);
    });
  });
}

/* ---------------- 中部：可视化 Context Window 预算构成条 ---------------- */

function renderContextMeter() {
  if (!dryRunReport) return;
  $('cm-total').textContent = `${dryRunReport.totalChars} 字 · ~${dryRunReport.totalTokens} Tokens`;
  const segs = dryRunReport.contextSegments ?? [];

  $('cm-track').innerHTML = segs.map((s) => `
    <div class="cm-seg" data-jump-node="${esc(s.id)}" style="width:${Math.max(2, s.pct)}%;background:${esc(s.color)}" title="${esc(s.label)}：${s.tokens} Tokens (${s.pct}%)"></div>
  `).join('');

  $('cm-legend').innerHTML = segs.map((s) => `
    <span class="cm-leg-item" data-jump-node="${esc(s.id)}" title="点击定位到该节点源码">
      <span class="cm-dot" style="background:${esc(s.color)}"></span>
      <span>${esc(s.label)} <b>${s.pct}%</b> (${s.tokens}t)</span>
    </span>
  `).join('');

  document.querySelectorAll('[data-jump-node]').forEach((el) => {
    el.addEventListener('click', () => selectNode(el.dataset.jumpNode));
  });
}

/* ---------------- 左下：真源码就地编辑器 / 连线拓扑手术台 ---------------- */

function computeSimpleLineDiff(oldStr, newStr) {
  const oldLines = String(oldStr ?? '').split('\n');
  const newLines = String(newStr ?? '').split('\n');
  const oldSet = new Set(oldLines);
  const newSet = new Set(newLines);
  const html = [];
  for (const l of oldLines) {
    if (!newSet.has(l)) html.push(`<span class="diff-del">- ${esc(l)}</span>`);
  }
  for (const l of newLines) {
    if (!oldSet.has(l)) html.push(`<span class="diff-add">+ ${esc(l)}</span>`);
    else html.push(`<span class="diff-ctx">  ${esc(l)}</span>`);
  }
  return html.join('');
}

function renderEditorPane() {
  ensureValidSelection();
  const editor = $('live-code-editor');
  const diffPre = $('factory-diff-view');
  const edgePanel = $('edge-inspector-left');
  const fileBar = $('wb-filebar');

  // 选中连线时：展示连线拓扑操作与在线中插节点面板
  if (selection.type === 'edge') {
    const edge = draftArch.edges.find((e) => e.id === selection.id);
    if (!edge) return;
    const fromEnt = getEntityById(edge.from);
    const toEnt = getEntityById(edge.to);

    $('ed-node-icon').textContent = '🔗';
    $('ed-node-name').value = `${fromEnt?.item.name ?? edge.from} ──▶ ${toEnt?.item.name ?? edge.to}`;
    $('ed-node-name').disabled = true;
    $('ed-node-id').textContent = edge.id;
    $('ed-dirty-badge').hidden = true;
    $('btn-dup-node').hidden = true;
    $('btn-show-diff').hidden = true;
    $('btn-reset-factory').hidden = true;
    $('btn-delete-entity').hidden = false;
    $('btn-delete-entity').textContent = '✂ 断开连线';

    fileBar.hidden = true;
    editor.hidden = true;
    diffPre.hidden = true;
    edgePanel.hidden = false;

    edgePanel.innerHTML = `
      <div class="data-box">
        <h4>有向数据流连线拓扑</h4>
        <div style="font-size:13px;color:var(--text-1);margin-bottom:8px">
          上游输出：<b>${esc(fromEnt?.item.icon ?? '')} ${esc(fromEnt?.item.name ?? edge.from)}</b>
          &nbsp;──▶&nbsp;
          下游输入：<b>${esc(toEnt?.item.icon ?? '')} ${esc(toEnt?.item.name ?? edge.to)}</b>
        </div>
        <div style="font-size:12px;color:var(--muted)">
          在右侧面板可实时查看此刻正在这根连线上流转的真实 JSON 数据包。断开此连线后，上游数据将立即停止流入下游节点。
        </div>
      </div>

      <div class="data-box">
        <h4>在此连线中间插入处理/推理节点（自动重连上下游）</h4>
        <div class="splice-grid">
          <button type="button" class="tpl-item" id="btn-splice-js">
            <strong>🔧 在线中插入 JS 数据处理节点</strong>
            <span>自动拆分为「上游 → JS 加工器 → 下游」，实时用代码过滤或改造数据</span>
          </button>
          <button type="button" class="tpl-item" id="btn-splice-llm">
            <strong>🤖 在线中插入自定义 AI 推理节点</strong>
            <span>自动拆分为「上游 → 自定义 AI → 下游」，适合插入潜台词分析或前置推理</span>
          </button>
        </div>
      </div>

      <div style="display:flex;gap:8px">
        <button type="button" class="mini-pill" id="btn-jump-from">定位上游节点源码</button>
        <button type="button" class="mini-pill" id="btn-jump-to">定位下游节点源码</button>
        <button type="button" class="danger" id="btn-cut-wire-inline" style="margin-left:auto">✂ 断开此连线 (Delete)</button>
      </div>
    `;

    $('btn-splice-js').addEventListener('click', () => spliceNodeOnEdge(edge.id, 'js_processor'));
    $('btn-splice-llm').addEventListener('click', () => spliceNodeOnEdge(edge.id, 'custom_llm'));
    $('btn-jump-from').addEventListener('click', () => selectNode(edge.from));
    $('btn-jump-to').addEventListener('click', () => selectNode(edge.to));
    $('btn-cut-wire-inline').addEventListener('click', () => deleteEdgeById(edge.id));
    return;
  }

  // 选中节点时：展示自举真源码就地编辑器
  const ent = getEntityById(selection.id);
  if (!ent) return;
  ensureValidFileTab(ent);
  fileBar.hidden = false;
  edgePanel.hidden = true;
  $('ed-node-name').disabled = false;

  const it = ent.item;
  const fac = findFactoryEntity(ent);
  const modified = isEntityModified(ent);
  const canDel = canDeleteNode(ent);

  $('ed-node-icon').textContent = it.icon || '🧩';
  $('ed-node-name').value = it.name;
  $('ed-node-id').textContent = ent.kind === 'module' ? `domain: arch.${it.id}` : `role: ${it.role}`;
  $('ed-dirty-badge').hidden = !modified;
  $('btn-dup-node').hidden = false;
  $('btn-show-diff').hidden = !modified;
  $('btn-show-diff').textContent = showDiffMode ? '返回编辑源码' : '对比出厂 Diff';
  $('btn-reset-factory').hidden = !modified;
  $('btn-delete-entity').hidden = !canDel;
  $('btn-delete-entity').textContent = '删除节点';

  const tabs = validFileTabsFor(ent);
  $('ed-file-tabs').innerHTML = tabs.map(([key, label]) => `
    <button type="button" class="f-tab${activeFileTab === key ? ' active' : ''}" data-ftab="${key}">${esc(label)}</button>
  `).join('');

  $('ed-file-tabs').querySelectorAll('[data-ftab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFileTab = btn.dataset.ftab;
      showDiffMode = false;
      renderEditorPane();
    });
  });

  const paramsBox = $('ed-node-params');
  if (ent.kind === 'module') {
    paramsBox.innerHTML = `
      <label title="声明本模块响应的开放动作名（逗号分隔）">
        开放动作标记:
        <input id="in-mod-actions" type="text" style="width:170px" value="${esc((it.handledActions ?? []).join(', '))}" placeholder="如: shift_trust, add_tag">
      </label>
    `;
    $('in-mod-actions').addEventListener('input', (e) => {
      it.handledActions = e.target.value.split(',').map((s) => s.trim()).filter(Boolean);
      markDirtyAndRefresh();
    });
  } else if (it.category === 'llm_stage' || ['offscreen_agent', 'world_director'].includes(it.role)) {
    paramsBox.innerHTML = `
      <label>温度 <input id="in-nd-temp" type="number" step="0.05" min="0" max="2" value="${it.temperature ?? 0.35}"></label>
      <label>MaxTokens <input id="in-nd-tok" type="number" step="100" min="128" max="8192" value="${it.maxOutputTokens ?? 1200}"></label>
      ${it.role === 'director' ? `<label>最多拍数 <input id="in-nd-beats" type="number" min="1" max="4" value="${it.maxBeats ?? 3}"></label>` : ''}
      ${it.role === 'actor_turn' ? `<label>纠错重试 <input id="in-nd-retry" type="number" min="0" max="3" value="${it.maxRetries ?? 1}"></label>` : ''}
    `;
    $('in-nd-temp').addEventListener('change', (e) => { it.temperature = Number(e.target.value); markDirtyAndRefresh(); });
    $('in-nd-tok').addEventListener('change', (e) => { it.maxOutputTokens = Number(e.target.value); markDirtyAndRefresh(); });
    $('in-nd-beats')?.addEventListener('change', (e) => { it.maxBeats = Number(e.target.value); markDirtyAndRefresh(); });
    $('in-nd-retry')?.addEventListener('change', (e) => { it.maxRetries = Number(e.target.value); markDirtyAndRefresh(); });
  } else {
    paramsBox.innerHTML = `<span>确定性 V8 沙盒节点</span>`;
  }

  const currentCode = String(it[activeFileTab] ?? '');
  if (showDiffMode && fac) {
    editor.hidden = true;
    diffPre.hidden = false;
    diffPre.innerHTML = computeSimpleLineDiff(fac[activeFileTab] ?? '', currentCode);
  } else {
    editor.hidden = false;
    diffPre.hidden = true;
    if (editor.value !== currentCode) editor.value = currentCode;
  }
}

function updateHeaderDirtyOnly() {
  if (selection.type !== 'node') return;
  const ent = getEntityById(selection.id);
  if (!ent) return;
  const modified = isEntityModified(ent);
  $('ed-dirty-badge').hidden = !modified;
  $('btn-show-diff').hidden = !modified;
  $('btn-reset-factory').hidden = !modified;
  $('ed-unsaved-tip').hidden = !unsavedChanges;
}

function markDirtyAndRefresh() {
  unsavedChanges = true;
  updateHeaderDirtyOnly();
  scheduleDryRun(60);
}

/* ---------------- 右下：<100ms 实时数据流透视（支持节点与连线数据包双透视） ---------------- */

function buildSampleOpenDraft(ent) {
  const actor = $('lens-actor')?.value || worldState?.actors?.[0]?.actorId || 'ming';
  let sampleEffect = { type: 'shift_trust', delta: 20, reason: '出示关键线索' };

  if (ent?.kind === 'module') {
    const firstAct = ent.item.handledActions?.[0];
    if (firstAct === 'add_knowledge') {
      sampleEffect = { type: 'add_knowledge', actor, statement: '查明银匣封条在子时曾被替换' };
    } else if (firstAct === 'create_commitment') {
      sampleEffect = { type: 'create_commitment', issuer: actor, recipient: 'player', summary: '天亮前交出账册核对' };
    } else if (firstAct === 'add_stress') {
      sampleEffect = { type: 'add_stress', amount: 30, trigger: '被当众指出证词漏洞' };
    } else if (firstAct === 'record_alibi') {
      sampleEffect = { type: 'record_alibi', subject: 'jin', claim: '自称子时在商号算账' };
    } else if (firstAct === 'tag_impression') {
      sampleEffect = { type: 'tag_impression', tag: '追问犀利' };
    } else if (firstAct && firstAct !== 'shift_trust') {
      sampleEffect = { type: firstAct, note: '测试自定义开放动作载荷' };
    }
  }

  return JSON.stringify(
    {
      primaryActor: actor,
      kind: 'dialogue',
      summary: '（架构开放动作干跑测试提案）',
      isPublic: false,
      audience: ['player'],
      witnesses: [],
      effects: [sampleEffect],
    },
    null,
    2,
  );
}

function renderDataPane() {
  ensureValidSelection();
  const tabsBar = $('data-view-tabs');
  const body = $('data-pane-body');

  // 选中连线时：直接透视该连线上正在流转的真实 JSON 数据包！
  if (selection.type === 'edge') {
    tabsBar.innerHTML = `<button type="button" class="f-tab active">📡 连线实时传输数据包</button>`;
    const wp = dryRunReport?.wirePayloads?.[selection.id];
    if (!wp) {
      body.innerHTML = `<div style="color:var(--muted)">正在计算连线数据流…</div>`;
      return;
    }
    body.innerHTML = `
      <div class="audit-summary">
        <span>状态：<b style="color:${wp.active ? 'var(--pass)' : 'var(--gold)'}">${wp.active ? '● 实时连通流转中' : '○ 旁路/未激活'}</b></span>
        <span>载荷：<b>${wp.chars} chars (~${wp.tokens} Tokens)</b></span>
      </div>
      <div class="data-box">
        <h4>
          <span>连线实时 JSON 载荷 (${esc(wp.from)} ──▶ ${esc(wp.to)})</span>
          <span>${esc(wp.summary)}</span>
        </h4>
        <pre class="json-pre" style="max-height:420px">${esc(wp.preview !== undefined && wp.preview !== null ? JSON.stringify(wp.preview, null, 2) : '（该控制流连线仅传递执行时序或推理期动态生成结果）')}</pre>
      </div>
    `;
    return;
  }

  const ent = getEntityById(selection.id);
  if (!ent) return;

  if (ent.kind === 'module') {
    if (!['live', 'sim'].includes(activeDataTab)) activeDataTab = 'live';
    tabsBar.innerHTML = `
      <button type="button" class="f-tab${activeDataTab === 'live' ? ' active' : ''}" data-dview="live">🔍 实时筛入 / 剔除透视</button>
      <button type="button" class="f-tab${activeDataTab === 'sim' ? ' active' : ''}" data-dview="sim">🧪 开放动作干跑单测</button>
    `;
  } else {
    if (!['live', 'prompt', 'sim'].includes(activeDataTab)) activeDataTab = 'live';
    tabsBar.innerHTML = `
      <button type="button" class="f-tab${activeDataTab === 'live' ? ' active' : ''}" data-dview="live">📦 节点输出与拓扑连线</button>
      <button type="button" class="f-tab${activeDataTab === 'prompt' ? ' active' : ''}" data-dview="prompt">📡 最终 System Prompt</button>
      <button type="button" class="f-tab${activeDataTab === 'sim' ? ' active' : ''}" data-dview="sim">🧪 规则与演化干跑单测</button>
    `;
  }

  tabsBar.querySelectorAll('[data-dview]').forEach((b) => {
    b.addEventListener('click', () => {
      activeDataTab = b.dataset.dview;
      renderDataPane();
    });
  });

  if (activeDataTab === 'sim') {
    if (!simDraftCache) simDraftCache = buildSampleOpenDraft(ent);
    body.innerHTML = `
      <div style="font-size:11.5px;color:var(--text-2)">
        纯粹测试当前架构的 <code>applyAction.js</code> 与 <code>validator.js</code>（<b>干跑模式：绝不人为污染对局记忆</b>）：
      </div>
      <textarea id="sim-open-textarea" class="live-code-editor" style="min-height:165px;border:1px solid var(--line-strong);border-radius:8px;flex:none" spellcheck="false">${esc(simDraftCache)}</textarea>
      <div style="display:flex;gap:8px;align-items:center">
        <button type="button" class="primary" id="btn-run-open-dry">⚡ 干跑验证此开放动作 (不改存档)</button>
        <button type="button" class="mini-pill" id="btn-reset-sim-tpl">重置示例载荷</button>
      </div>
      <div id="sim-open-out">${simOutputHtml}</div>
    `;

    $('sim-open-textarea').addEventListener('input', (e) => { simDraftCache = e.target.value; });
    $('btn-reset-sim-tpl').addEventListener('click', () => {
      simDraftCache = buildSampleOpenDraft(ent);
      simOutputHtml = '';
      renderDataPane();
    });
    $('btn-run-open-dry').addEventListener('click', async () => {
      try {
        const parsed = JSON.parse(simDraftCache);
        const out = await labApi('/api/arch/simulate-open', {
          arch: draftArch,
          draft: parsed,
          commit: false,
        });
        if (out.status === 'accepted') {
          simOutputHtml = `
            <div class="data-box" style="border-color:var(--pass)">
              <h4 style="color:var(--pass-text)">✓ 校验放行（开放动作 ${out.openActions?.length ?? 0} 项 · 内置动作 ${out.coreEffects?.length ?? 0} 项）</h4>
              <div style="font-size:12px;color:var(--text-1)">
                ${(out.diff ?? []).map((d) => `<div>Δ [${esc(d.category)}] ${esc(d.summary)}</div>`).join('') || '动作合法，状态无结构跳变。'}
              </div>
            </div>
          `;
        } else {
          simOutputHtml = `<div class="err-banner">✗ 架构护栏成功拦截 [${esc(out.errorCode)}]<br>${esc(out.message)}</div>`;
        }
      } catch (e) {
        simOutputHtml = `<div class="err-banner">执行异常：${esc(e.message)}</div>`;
      }
      renderDataPane();
    });
    return;
  }

  if (activeDataTab === 'prompt') {
    body.innerHTML = `
      <div class="data-box">
        <h4>
          <span>此刻实际注入给「${esc(dryRunReport?.selectedActor ?? '')}」的完整 System Prompt</span>
          <span>${dryRunReport?.systemPrompt?.length ?? 0} 字</span>
        </h4>
        <pre class="json-pre" style="max-height:420px">${esc(dryRunReport?.systemPrompt ?? '')}</pre>
      </div>
    `;
    return;
  }

  // activeDataTab === 'live'
  if (ent.kind === 'module') {
    const rep = (dryRunReport?.modules ?? []).find((m) => m.moduleId === ent.item.id);
    if (!rep) {
      body.innerHTML = `<div style="color:var(--muted)">等待干跑计算…</div>`;
      return;
    }
    if (rep.error) {
      body.innerHTML = `<div class="err-banner">${esc(rep.error)}</div>`;
      return;
    }

    const orphanBanner = rep.enabled && !rep.connected
      ? `<div class="warn-banner">⚠ 此模块当前没有任何连线接入下游组装器或推理节点，因此不计入 Context 预算。从画布上该模块右侧的 <b>● 端口</b> 拖一条线连入「上下文组装器」即可立即接入！</div>`
      : '';

    const items = rep.auditItems ?? [];
    body.innerHTML = `
      ${orphanBanner}
      <div class="audit-summary">
        <span>视角：<b>${esc(spec?.actors?.find((a) => a.id === dryRunReport.selectedActor)?.name ?? dryRunReport.selectedActor)}</b> (r${dryRunReport.revision})</span>
        <span><b style="color:var(--pass-text)">✓ 筛入 ${rep.includedCount}</b> · <b style="color:var(--text-3)">✗ 剔除/隔离 ${rep.excludedCount}</b> · Context 计入 <b>${rep.tokens}t</b></span>
      </div>

      <div class="audit-list">
        ${items.length > 0 ? items.map((it) => `
          <div class="audit-row ${it.included ? 'in' : 'out'}">
            <span class="ar-label">${it.included ? '✓ ' : '✗ '}${esc(it.label)}</span>
            <span class="ar-reason">${esc(it.reason)}</span>
          </div>
        `).join('') : '<div style="font-size:12px;color:var(--muted)">当前进度下尚无候选记忆条目（点右上「载入多轮测试局」可立即观察多轮筛选效果）。</div>'}
      </div>

      <div class="data-box">
        <h4>
          <span>模块检索输出 JSON (retrieve.js 返回值)</span>
          <span>${JSON.stringify(rep.projectedData)?.length ?? 0} chars</span>
        </h4>
        <pre class="json-pre">${esc(JSON.stringify(rep.projectedData, null, 2))}</pre>
      </div>

      <div class="data-box">
        <h4>
          <span>角色底层模块状态 (由对局自动演化 · 只读不篡改)</span>
          <span>arch.${esc(rep.moduleId)}</span>
        </h4>
        <pre class="json-pre">${esc(JSON.stringify(rep.liveModuleState, null, 2))}</pre>
      </div>
    `;
    return;
  }

  // Pipeline Node live data + incoming/outgoing wire overview
  ensureEdgesArray();
  const inEdges = draftArch.edges.filter((e) => e.to === ent.item.id);
  const outEdges = draftArch.edges.filter((e) => e.from === ent.item.id);
  const nodeOwnOut = dryRunReport?.nodeOutputs?.[ent.item.id];
  const isWorldNode = ['world_pulse', 'offscreen_agent', 'world_director'].includes(ent.item.role);
  const worldOrchestrationPreview = isWorldNode
    ? {
        worldTick: worldState?.tick ?? 0,
        playerLocationId: worldState?.playerLocationId,
        actorSpatialDistribution: (worldState?.actors ?? []).map((a) => ({
          actorId: a.actorId,
          name: spec?.actors?.find((sa) => sa.id === a.actorId)?.name ?? a.actorId,
          currentLocation: a.locationId,
          homeLocation: a.homeLocationId ?? a.locationId,
          isOffscreen: a.locationId !== worldState?.playerLocationId,
          emotion: a.mind?.emotion,
          activeGoals: (a.mind?.goals ?? []).filter((g) => g.status === 'active').map((g) => g.text),
          activeCommitments: (a.commitments ?? []).filter((c) => c.status === 'active').length,
        })),
        storylets: (spec?.storylets ?? []).map((st) => ({
          id: st.id,
          name: st.name,
          enabled: st.enabled,
          triggered: (worldState?.triggeredStorylets ?? []).includes(st.id),
        })),
      }
    : null;
  const displayJson = isWorldNode
    ? worldOrchestrationPreview
    : ent.item.role === 'js_processor' && nodeOwnOut !== undefined
      ? nodeOwnOut
      : (dryRunReport?.userPayload ?? dryRunReport?.assembledWorld ?? {});

  body.innerHTML = `
    ${dryRunReport?.contextError ? `<div class="err-banner">${esc(dryRunReport.contextError)}</div>` : ''}
    <div class="data-box">
      <h4>当前节点拓扑连接（点击连线标签可直接检查/断开）</h4>
      <div style="font-size:12px;color:var(--text-2);display:flex;flex-direction:column;gap:5px">
        <div>入线 (${inEdges.length})：${inEdges.map((e) => `<button type="button" class="mini-pill" data-pick-edge="${esc(e.id)}">${esc(getEntityById(e.from)?.item.name ?? e.from)} ──▶</button>`).join(' ') || '<span style="color:var(--muted)">无上游入线</span>'}</div>
        <div>出线 (${outEdges.length})：${outEdges.map((e) => `<button type="button" class="mini-pill" data-pick-edge="${esc(e.id)}">──▶ ${esc(getEntityById(e.to)?.item.name ?? e.to)}</button>`).join(' ') || '<span style="color:var(--muted)">终端节点</span>'}</div>
      </div>
    </div>
    <div class="data-box">
      <h4>
        <span>${isWorldNode ? '🌍 实时世界空间分布与 Storylets 节拍状态' : ent.item.role === 'js_processor' ? '本 JS 节点实时计算输出' : '实时组装请求包 (user payload)'}</span>
        <span>${isWorldNode ? `⏱ 第 ${worldState?.tick ?? 0} 刻` : `总计 ~${dryRunReport?.totalTokens ?? 0} Tokens`}</span>
      </h4>
      <pre class="json-pre" style="max-height:360px">${esc(JSON.stringify(displayJson, null, 2))}</pre>
    </div>
  `;

  body.querySelectorAll('[data-pick-edge]').forEach((b) => {
    b.addEventListener('click', () => selectEdge(b.dataset.pickEdge));
  });
}

/* ---------------- 添加任意节点弹窗与生成逻辑 ---------------- */

function defaultSpawnPosition(isModule) {
  if (pendingSpawnPos) {
    const p = { ...pendingSpawnPos };
    pendingSpawnPos = null;
    return p;
  }
  if (isModule) {
    return { x: 40, y: 36 + (draftArch?.memoryModules?.length ?? 0) * 112 };
  }
  return { x: 520, y: 80 + (draftArch?.pipelineNodes?.length ?? 0) * 45 };
}

function spawnMemoryModule(mod) {
  ensureEdgesArray();
  pushUndo();
  draftArch.memoryModules.push(mod);
  const ctxNode = draftArch.pipelineNodes.find((n) => n.role === 'context_assembler')
    ?? draftArch.pipelineNodes.find((n) => n.role === 'actor_turn');
  if (ctxNode) {
    draftArch.edges.push({ id: `e:${mod.id}->${ctxNode.id}`, from: mod.id, to: ctxNode.id });
  }
  selection = { type: 'node', id: mod.id };
  activeFileTab = 'retrieveCode';
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
  showToast(`已添加记忆模块「${mod.name}」并自动连入上下文组装器`);
}

function spawnPipelineNode(node) {
  ensureEdgesArray();
  pushUndo();
  draftArch.pipelineNodes.push(node);

  // 智能接入默认连线（也可随时手动改连线）
  const ctx = draftArch.pipelineNodes.find((n) => n.id !== node.id && n.role === 'context_assembler');
  const actor = draftArch.pipelineNodes.find((n) => n.id !== node.id && n.role === 'actor_turn');
  const committer = draftArch.pipelineNodes.find((n) => n.id !== node.id && n.role === 'committer');

  if (['router', 'director', 'custom_llm', 'js_processor'].includes(node.role) && ctx && actor) {
    draftArch.edges.push(
      { id: `e:${ctx.id}->${node.id}`, from: ctx.id, to: node.id },
      { id: `e:${node.id}->${actor.id}`, from: node.id, to: actor.id },
    );
  } else if (['reflector', 'validator'].includes(node.role) && actor && committer) {
    draftArch.edges.push(
      { id: `e:${actor.id}->${node.id}`, from: actor.id, to: node.id },
      { id: `e:${node.id}->${committer.id}`, from: node.id, to: committer.id },
    );
  } else if (['world_pulse', 'offscreen_agent', 'world_director'].includes(node.role)) {
    const tail =
      draftArch.pipelineNodes.find((n) => n.id !== node.id && n.role === 'offscreen_agent') ??
      draftArch.pipelineNodes.find((n) => n.id !== node.id && n.role === 'world_pulse') ??
      committer ??
      actor;
    if (tail) {
      draftArch.edges.push({ id: `e:${tail.id}->${node.id}`, from: tail.id, to: node.id });
    }
  }

  selection = { type: 'node', id: node.id };
  activeFileTab = (node.category === 'llm_stage' || typeof node.prompt === 'string') ? 'prompt' : 'scriptCode';
  unsavedChanges = true;
  renderCanvas();
  renderEditorPane();
  runLiveDryRun();
  showToast(`已添加管线节点「${node.name}」`);
}

function openAddNodeModal(pos = null) {
  pendingSpawnPos = pos;
  const catalog = $('new-node-catalog');

  // 找出已被删除的出厂标准节点，允许一键重新摆回画布
  const missingFactoryMods = (factoryData?.modules ?? []).filter(
    (fm) => !draftArch.memoryModules.some((m) => m.id === fm.id || m.factoryId === fm.id),
  );
  const allStandardNodes = [
    ...(factoryData?.presets?.dramatic?.pipelineNodes ?? []),
    ...(factoryData?.presets?.reflective?.pipelineNodes ?? []),
  ];
  const seenRole = new Set();
  const missingStandardNodes = [];
  for (const fn of allStandardNodes) {
    if (seenRole.has(fn.role)) continue;
    seenRole.add(fn.role);
    if (!draftArch.pipelineNodes.some((n) => n.role === fn.role)) {
      missingStandardNodes.push(fn);
    }
  }

  catalog.innerHTML = `
    <div class="cat-heading">一、管线推理与数据处理节点（拖线串联在任意位置）</div>
    <div class="tpl-cards-grid">
      ${PIPELINE_TEMPLATES.map((t, i) => `
        <button type="button" class="tpl-item" data-add-pipe="${i}">
          <strong>${esc(t.title)}</strong>
          <span>${esc(t.desc)}</span>
        </button>
      `).join('')}
      ${missingStandardNodes.map((fn, i) => `
        <button type="button" class="tpl-item" data-restore-pipe="${i}">
          <strong>${esc(fn.icon)} 恢复标准节点：${esc(fn.name)}</strong>
          <span>${esc(fn.description)}</span>
        </button>
      `).join('')}
    </div>

    <div class="cat-heading">二、自举记忆与开放状态模块（独立定义状态、检索筛选与开放动作）</div>
    <div class="tpl-cards-grid">
      ${MEMORY_TEMPLATES.map((t, i) => `
        <button type="button" class="tpl-item" data-add-mem="${i}">
          <strong>${esc(t.title)}</strong>
          <span>${esc(t.desc)}</span>
        </button>
      `).join('')}
      ${missingFactoryMods.map((fm, i) => `
        <button type="button" class="tpl-item" data-restore-mem="${i}">
          <strong>${esc(fm.icon)} 恢复出厂模块：${esc(fm.name)}</strong>
          <span>${esc(fm.description)}</span>
        </button>
      `).join('')}
    </div>
  `;

  catalog.querySelectorAll('[data-add-pipe]').forEach((b) => {
    b.addEventListener('click', () => {
      $('new-node-backdrop').hidden = true;
      const node = PIPELINE_TEMPLATES[Number(b.dataset.addPipe)].create(defaultSpawnPosition(false));
      spawnPipelineNode(node);
    });
  });

  catalog.querySelectorAll('[data-restore-pipe]').forEach((b) => {
    b.addEventListener('click', () => {
      $('new-node-backdrop').hidden = true;
      const fn = clone(missingStandardNodes[Number(b.dataset.restorePipe)]);
      fn.position = defaultSpawnPosition(false);
      fn.enabled = true;
      spawnPipelineNode(fn);
    });
  });

  catalog.querySelectorAll('[data-add-mem]').forEach((b) => {
    b.addEventListener('click', () => {
      $('new-node-backdrop').hidden = true;
      const mod = MEMORY_TEMPLATES[Number(b.dataset.addMem)].create(defaultSpawnPosition(true));
      spawnMemoryModule(mod);
    });
  });

  catalog.querySelectorAll('[data-restore-mem]').forEach((b) => {
    b.addEventListener('click', () => {
      $('new-node-backdrop').hidden = true;
      const fm = clone(missingFactoryMods[Number(b.dataset.restoreMem)]);
      fm.position = defaultSpawnPosition(true);
      fm.enabled = true;
      spawnMemoryModule(fm);
    });
  });

  $('new-node-backdrop').hidden = false;
}

/* ---------------- 模式 2：时光分叉 A/B 平行对照实验台 ---------------- */

let samples = {};
let sampleActors = [];
let abRequest = 0;
let initialComparison = new URLSearchParams(location.search);
let focusRevision = initialComparison.get('eventRevision');
let regressionFocus = null;

function renderAbActors(preferred) {
  const rev = $('ab-rev-select').value;
  const sample = Object.hasOwn(samples, rev);
  const actors = rev==='__test__' ? regressionFocus.cast : sample ? sampleActors : spec.actors;
  $('btn-ab-live').hidden=rev==='__test__';
  const first = sample ? (['witness','later'].includes(rev) ? 'ying' : 'alu') : worldState.activeScene?.presentActorIds?.[0];
  const selected = actors.some(a => a.id === preferred) ? preferred : first;
  $('ab-actor-select').replaceChildren(...actors.map(a => new Option(a.name, a.id, false, a.id === selected)));
}

function renderAbControls() {
  if (!spec || !worldState) return;
  const revSel = $('ab-rev-select');
  const old = revSel.value;
  const preferred = initialComparison.get('actor') || $('ab-actor-select').value;
  const hist = [...historyItems].sort((a, b) => b.revision - a.revision);
  revSel.replaceChildren(
    ...(regressionFocus?[new Option('回归测试 · '+regressionFocus.title,'__test__')]:[]),
    ...hist.map(h => new Option('r' + h.revision + ' · ' + (h.event?.summary.slice(0,26) || '初始开局'), h.revision)),
    ...Object.entries(samples).map(([k,v]) => new Option('独立示例 · ' + v, k)),
  );
  const requested = initialComparison.has('test') && regressionFocus ? '__test__' : initialComparison.get('sample') || initialComparison.get('revision') || old;
  revSel.value = [...revSel.options].some(o => o.value === requested) ? requested : String(worldState.revision);
  renderAbActors(preferred);
  if (initialComparison.get('tab') === 'ab') {
    $('ab-player-input').value = regressionFocus?.query || sessionStorage.getItem('nkl-check-input') || $('ab-player-input').value;
    sessionStorage.removeItem('nkl-check-input');
  }
  initialComparison = new URLSearchParams();
  const episode = draftArch.memoryModules.find(m => m.id === 'episodic_events');
  for (const key of ['ab-arch-a','ab-arch-b']) {
    const select = $(key);
    const previous = select.value;
    select.replaceChildren(
      ...(regressionFocus?regressionFocus.plans.map((p,i)=>new Option('回归 · '+p.label,'test:'+i)):[]),
      new Option('当前画布 · ' + draftArch.name, '__draft__'),
      ...(episode ? [new Option('当前画布 · ' + (episode.enabled ? '关闭' : '开启') + '亲历事件', '__toggle__')] : []),
      ...savedSnapshots.filter(s => !Object.values(factoryData.presets).some(p => JSON.stringify(p) === JSON.stringify(s.blueprint))).map(s => new Option('快照 · ' + s.label, s.snapshotId)),
      ...Object.entries(factoryData.presets).map(([k, p]) => new Option('预设 · ' + p.name, 'preset:' + k)),
    );
    if ([...select.options].some(o => o.value === previous)) select.value = previous;
    else if(regressionFocus) select.value=key==='ab-arch-b'?'test:1':'test:0';
    else if (key === 'ab-arch-b') select.value = episode ? '__toggle__' : 'preset:minimal';
  }
}

function resolveAbArchChoice(val) {
  if(val.startsWith('test:'))return regressionFocus.plans[Number(val.slice(5))].arch;
  if (val === '__draft__') return draftArch;
  if (val === '__toggle__') {
    const copy = clone(draftArch);
    const episode = copy.memoryModules.find(m => m.id === 'episodic_events');
    episode.enabled = !episode.enabled;
    copy.name = (episode.enabled ? '开启' : '关闭') + '亲历事件 · 其他设置同当前画布';
    return copy;
  }
  if (val.startsWith('preset:')) return factoryData.presets[val.slice(7)];
  return savedSnapshots.find(s => s.snapshotId === val)?.blueprint;
}

function compareInputs(rep) {
  const a = rep.branchA.preview;
  const b = rep.branchB.preview;
  const diff = b.totalTokens - a.totalTokens;
  const errors = [a,b].flatMap(p => [p.contextError, ...p.modules.map(m => m.error)]).filter(Boolean);
  if (errors.length) return '预览有错误，请先检查架构。' + errors.join(' / ');
  const same = a.systemPrompt === b.systemPrompt && JSON.stringify(a.userPayload) === JSON.stringify(b.userPayload);
  const lines = [same ? '两边的预览输入相同。' : '两边的预览输入不同。'];
  const episode = p => p.assembledWorld.memory?.episodic_events ?? [];
  const left = episode(a);
  const right = episode(b);
  if (Array.isArray(left) && Array.isArray(right)) {
    if (focusRevision !== null) {
      const match = group => group.some(e => e?.revision === Number(focusRevision)) ? '带入' : '未带入';
      lines.unshift('所查事件 r' + Number(focusRevision) + '，A ' + match(left) + '，B ' + match(right) + '。');
    }
    const only = (one, other) => one.filter(e => typeof e?.summary === 'string' &&
      !other.some(o => o?.revision === e.revision && o?.summary === e.summary));
    for (const [label, group] of [['仅 A', only(left,right)], ['仅 B', only(right,left)]]) {
      if (group.length) lines.push(label + ' 带入 ' + group.length + ' 条独有事件，如「' + group[0].summary.slice(0,80).replace(/[。！？]$/, '') + '」。');
    }
    if (!left.length && !right.length) lines.push('双方都没有带入亲历事件，可切换到「独立示例」或更换角色。');
  }
  lines.push(diff === 0 ? '估算输入长度相同。' : 'B 比 A 约' + (diff > 0 ? '多 ' : '少 ') + Math.abs(diff) + ' tokens。');
  lines.push(rep.dryRunOnly ? '仅预览输入，未调用模型。' : '本次调用不写入对局，单次回答不能证明方案优劣。');
  return lines.join(' ');
}

function renderAbBranchColumn(tag, branch) {
  const p = branch.preview;
  const run = branch.run;
  const activeMods = p.modules.filter((m) => m.enabled && m.connected);

  return `
    <div class="ab-col">
      <h3>
        <span>${esc(tag)}：${esc(branch.archName)}</span>
        <span class="latency-pill">Context ~${p.totalTokens} Tokens</span>
      </h3>

      <div class="cm-track" style="flex:none">
        ${p.contextSegments.map((s) => `<div class="cm-seg" style="width:${Math.max(2, s.pct)}%;background:${esc(s.color)}" title="${esc(s.label)}: ${s.tokens}t (${s.pct}%)"></div>`).join('')}
      </div>

      <div class="data-box">
        <h4>已连线记忆模块筛入概览 (基准 r${p.revision})</h4>
        ${activeMods.map((m) => `
          <div style="font-size:12px;padding:4px 0;border-bottom:1px dashed var(--line)">
            <b>${esc(m.icon)} ${esc(m.name)}</b>：筛入 <b style="color:var(--pass-text)">${m.includedCount}</b> / 剔除 ${m.excludedCount}（${m.tokens}t）
          </div>
        `).join('') || '<div style="font-size:12px;color:var(--muted)">无连线接入的记忆模块</div>'}
      </div>

      ${run ? `
        <div class="data-box" style="border-color:${run.status === 'accepted' ? 'var(--pass)' : 'var(--fail)'}">
          <h4>
            <span>AI 平行分叉实测结果 (${run.status === 'accepted' ? '✓ 通过护栏' : `✗ 拦截 ${esc(run.errorCode)}`})</span>
            <span>${run.llmCalls} 次调用 · ${run.durationMs}ms</span>
          </h4>
          ${(run.beats ?? []).map((b) => `
            <div class="ab-beat-card">
              <b>${esc(b.actorId)}：</b>${esc(b.summary)}
              ${b.openActions?.length ? `<div style="margin-top:4px;font-size:11px;color:var(--purple-text)">触发开放动作：${esc(JSON.stringify(b.openActions))}</div>` : ''}
            </div>
          `).join('')}
          ${(run.totalDiff ?? []).length > 0
            ? `<div style="font-size:11.5px;color:var(--gold-bright)">${run.totalDiff.map((d) => `Δ ${esc(d.summary)}`).join('<br>')}</div>`
            : '<div style="font-size:11.5px;color:var(--muted)">无结构化状态跳变</div>'}
        </div>
      ` : `
        <div style="font-size:11.5px;color:var(--muted)">可展开下方数据，核对组装后的世界信息。</div>
      `}

      <details>
        <summary style="cursor:pointer;font-size:12px;color:var(--teal)">展开查看该分支组装的完整 user.world JSON</summary>
        <pre class="json-pre" style="margin-top:6px">${esc(JSON.stringify(p.assembledWorld, null, 2))}</pre>
      </details>
    </div>
  `;
}

async function executeAbFork(dryRunOnly) {
  if (!dryRunOnly && !hasKey) {
    showToast('请在模型设置中配置密钥后再比较回答', true);
    openSettingsModal();
    return;
  }
  const seq = ++abRequest;
  $('ab-summary').textContent = '';
  const box = $('ab-results');
  box.innerHTML = `<div style="color:var(--muted)">正在冻结历史快照上平行推演两套架构…</div>`;
  try {
    const source = $('ab-rev-select').value;
    const actorId = $('ab-actor-select').value;
    const playerInput = $('ab-player-input').value.trim();
    const archA = resolveAbArchChoice($('ab-arch-a').value);
    const archB = resolveAbArchChoice($('ab-arch-b').value);

    if (!playerInput) throw new Error('请填写要比较的玩家提问');
    const signature = arch => JSON.stringify([arch.memoryModules, arch.pipelineNodes, arch.edges]);
    if (signature(archA) === signature(archB)) {
      box.textContent = '';
      $('ab-summary').textContent = '两边的架构配置相同，请更换其中一项后再比较。';
      return;
    }
    const rep = await labApi('/api/arch/ab-fork', {
      ...(source==='__test__' ? {regressionId:regressionFocus.id} : Object.hasOwn(samples, source) ? { sample: source } : { revision: Number(source) }),
      actorId,
      playerInput,
      archA,
      archB,
      dryRunOnly,
    });

    if (seq !== abRequest) return;
    $('ab-summary').textContent = compareInputs(rep);
    box.innerHTML =
      renderAbBranchColumn('方案 A', rep.branchA) +
      renderAbBranchColumn('方案 B', rep.branchB);
  } catch (err) {
    if (seq !== abRequest) return;
    box.innerHTML = `<div class="err-banner">对比失败：${esc(err.message)}</div>`;
  }
}

/* ---------------- 模式切换与持久化 ---------------- */

function switchMode(next) {
  studioMode = next;
  document.querySelector('.studio-toolbar').dataset.mode = next;
  abRequest++;
  hideContextMenu();
  $('tab-ide').classList.toggle('active', next === 'ide');
  $('tab-ab').classList.toggle('active', next === 'ab');
  $('tab-raw').classList.toggle('active', next === 'raw');
  $('mode-ide').hidden = next !== 'ide';
  $('mode-ab').hidden = next !== 'ab';
  $('mode-raw').hidden = next !== 'raw';

  if (next === 'ab') {
    renderAbControls();
    executeAbFork(true);
  } else if (next === 'raw') {
    $('raw-json-editor').value = JSON.stringify(draftArch, null, 2);
  } else {
    renderCanvas();
    renderEditorPane();
    runLiveDryRun();
  }
}

async function saveCurrentArchitecture() {
  try {
    const res = await labApi('/api/arch', { arch: draftArch, resetWorld: false });
    draftArch = clone(res.arch);
    unsavedChanges = false;
    $('ed-unsaved-tip').hidden = true;
    showToast(`已保存架构「${draftArch.name}」并同步至游戏舞台`);
    renderLensSelectors();
    await runLiveDryRun();
  } catch (err) {
    showToast(`保存失败：${err.message}`, true);
  }
}

async function refreshAllServerState(keepDraft = false) {
  const [archWrap, st, sp, histWrap] = await Promise.all([
    labApi('/api/arch'),
    labApi('/api/kernel/state'),
    labApi('/api/kernel/spec'),
    labApi('/api/kernel/history'),
  ]);
  const firstBoot = !draftArch;
  if (!keepDraft || !draftArch) {
    draftArch = clone(archWrap.arch);
    unsavedChanges = false;
  }
  factoryData = archWrap.factory;
  samples = archWrap.samples;
  sampleActors = archWrap.sampleActors;
  savedSnapshots = archWrap.snapshots ?? [];
  if (firstBoot && initialComparison.has('design')) {
    const design = savedSnapshots.find(s => s.snapshotId === initialComparison.get('design'));
    if (!design) showToast('找不到该快照，已打开当前架构。', true);
    else {
      draftArch = clone(design.blueprint);
      unsavedChanges = true;
      $('ed-unsaved-tip').hidden = false;
      showToast('已载入「'+design.label+'」草稿。保存架构后才会用于试玩。');
    }
  }
  worldState = st;
  spec = sp;
  historyItems = histWrap.history ?? [];

  renderLensSelectors();
  if (studioMode === 'ide') {
    renderCanvas();
    if (firstBoot) requestAnimationFrame(fitCanvasToNodes);
    renderEditorPane();
    await runLiveDryRun();
  } else if (studioMode === 'ab') {
    renderAbControls();
    executeAbFork(true);
  }
}

function bindEvents() {
  bindCanvasViewportInteractions();
  document.addEventListener('click', () => hideContextMenu());

  $('tab-ide').addEventListener('click', () => switchMode('ide'));
  $('tab-ab').addEventListener('click', () => switchMode('ab'));
  $('tab-raw').addEventListener('click', () => switchMode('raw'));

  $('btn-save-arch').addEventListener('click', saveCurrentArchitecture);

  $('btn-save-snap').addEventListener('click', async () => {
    const label = window.prompt('为当前架构版本命名（用于 A/B 分叉对照）：', `${draftArch.name} · 实验版`);
    if (!label || !label.trim()) return;
    try {
      const res = await labApi('/api/arch/snapshots', { op: 'save', label: label.trim(), arch: draftArch });
      savedSnapshots = res.snapshots;
      if (studioMode === 'ab') renderAbControls();
      showToast(`已保存架构快照「${label.trim()}」`);
    } catch (e) {
      showToast(e.message, true);
    }
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      pushUndo();
      const res = await labApi('/api/arch/preset', { preset: btn.dataset.preset, resetWorld: false });
      draftArch = clone(res.arch);
      unsavedChanges = false;
      ensureValidSelection();
      renderLensSelectors();
      renderCanvas();
      fitCanvasToNodes();
      renderEditorPane();
      await runLiveDryRun();
      showToast(`已切换至「${draftArch.name}」`);
    });
  });

  // Live Lens events
  $('lens-scene').addEventListener('change', async (e) => {
    await labApi('/api/kernel/move', { sceneId: e.target.value });
    worldState = await labApi('/api/kernel/state');
    renderLensSelectors();
    await runLiveDryRun();
  });
  $('lens-actor').addEventListener('change', () => runLiveDryRun());
  $('lens-query').addEventListener('input', () => scheduleDryRun(55));

  $('btn-step-world-tick')?.addEventListener('click', async () => {
    const btn = $('btn-step-world-tick');
    btn.disabled = true;
    btn.textContent = '演化中…';
    try {
      if (unsavedChanges) await saveCurrentArchitecture();
      const res = await labApi('/api/world/pulse', { allowLlm: hasKey });
      await refreshAllServerState(true);
      const stNames = (res.triggeredStorylets ?? []).map((x) => x.name).join('、');
      showToast(
        stNames
          ? `⏱ 已推进至第 ${res.tick} 刻 · 触发 Storylet：${stNames}`
          : `⏱ 已推进至第 ${res.tick} 刻（当前 r${res.revision}）`,
      );
    } catch (e) {
      showToast(`世界步进失败：${e.message}`, true);
    } finally {
      btn.disabled = false;
      btn.textContent = '⏩ +1 刻演化';
    }
  });

  $('btn-load-demo-world').addEventListener('click', async () => {
    if (!confirm('载入演示将替换当前对局和回退历史。继续载入？')) return;
    await labApi('/api/kernel/load-demo', {});
    await refreshAllServerState(true);
    showToast('已载入多轮调查进度，可前往记忆检查查看当前对局。');
  });

  // Canvas HUD buttons
  $('btn-add-node').addEventListener('click', () => openAddNodeModal(null));
  $('btn-close-new-node').addEventListener('click', () => { $('new-node-backdrop').hidden = true; });
  $('new-node-backdrop').addEventListener('click', (e) => { if (e.target === $('new-node-backdrop')) $('new-node-backdrop').hidden = true; });

  $('btn-undo').addEventListener('click', performUndo);
  $('btn-redo').addEventListener('click', performRedo);
  $('btn-auto-layout').addEventListener('click', autoLayoutCanvas);

  $('btn-zoom-in').addEventListener('click', () => {
    camScale = Math.min(1.65, Number((camScale * 1.15).toFixed(3)));
    applyCamera();
  });
  $('btn-zoom-out').addEventListener('click', () => {
    camScale = Math.max(0.42, Number((camScale / 1.15).toFixed(3)));
    applyCamera();
  });
  $('btn-zoom-fit').addEventListener('click', fitCanvasToNodes);
  $('btn-canvas-max').addEventListener('click', () => {
    const stage = $('canvas-stage');
    const isMax = stage.classList.toggle('maximized');
    $('btn-canvas-max').textContent = isMax ? '恢复标准分屏' : '最大化画布';
    requestAnimationFrame(fitCanvasToNodes);
  });

  // Live code editor events
  $('live-code-editor').addEventListener('input', (e) => {
    if (selection.type !== 'node') return;
    const ent = getEntityById(selection.id);
    if (!ent) return;
    ent.item[activeFileTab] = e.target.value;
    markDirtyAndRefresh();
  });

  $('ed-node-name').addEventListener('input', (e) => {
    if (selection.type !== 'node') return;
    const ent = getEntityById(selection.id);
    if (!ent || !e.target.value.trim()) return;
    ent.item.name = e.target.value.trim();
    const titleEl = document.querySelector(`.c-node[data-nid="${CSS.escape(ent.item.id)}"] .cn-title .txt`);
    if (titleEl) titleEl.textContent = ent.item.name;
    markDirtyAndRefresh();
  });

  $('btn-dup-node').addEventListener('click', () => {
    if (selection.type === 'node') duplicateNodeById(selection.id);
  });

  $('btn-show-diff').addEventListener('click', () => {
    showDiffMode = !showDiffMode;
    renderEditorPane();
  });

  $('btn-reset-factory').addEventListener('click', () => {
    if (selection.type !== 'node') return;
    const ent = getEntityById(selection.id);
    const fac = findFactoryEntity(ent);
    if (!ent || !fac) return;
    pushUndo();
    if (ent.kind === 'module') {
      ent.item.initCode = fac.initCode;
      ent.item.retrieveCode = fac.retrieveCode;
      ent.item.applyActionCode = fac.applyActionCode;
      ent.item.promptFragment = fac.promptFragment;
      ent.item.handledActions = [...fac.handledActions];
    } else {
      ent.item.prompt = fac.prompt;
      ent.item.scriptCode = fac.scriptCode;
    }
    showDiffMode = false;
    unsavedChanges = true;
    renderEditorPane();
    runLiveDryRun();
    showToast(`已将「${ent.item.name}」恢复为出厂源码`);
  });

  $('btn-delete-entity').addEventListener('click', () => {
    if (selection.type === 'edge') deleteEdgeById(selection.id);
    else deleteNodeById(selection.id, true);
  });

  // A/B Arena events
  $('btn-ab-dry').addEventListener('click', () => executeAbFork(true));
  $('btn-ab-live').addEventListener('click', () => executeAbFork(false));
  $('ab-rev-select').addEventListener('change', () => { focusRevision = null; renderAbActors(); executeAbFork(true); });
  $('ab-player-input').addEventListener('input', () => {
    abRequest++;
    $('ab-summary').textContent = '问题已修改，请重新比较。';
    $('ab-results').textContent = '';
  });
  $('ab-arch-a').addEventListener('change', () => executeAbFork(true));
  $('ab-arch-b').addEventListener('change', () => executeAbFork(true));
  $('ab-actor-select').addEventListener('change', () => executeAbFork(true));

  // Raw JSON events
  $('btn-raw-format').addEventListener('click', () => {
    try {
      $('raw-json-editor').value = JSON.stringify(JSON.parse($('raw-json-editor').value), null, 2);
    } catch (e) {
      showToast(`JSON 格式错误：${e.message}`, true);
    }
  });
  $('btn-raw-apply').addEventListener('click', async () => {
    try {
      pushUndo();
      draftArch = JSON.parse($('raw-json-editor').value);
      await saveCurrentArchitecture();
    } catch (e) {
      showToast(`解析或保存失败：${e.message}`, true);
    }
  });
  $('btn-raw-export').addEventListener('click', () => {
    const blob = new Blob([JSON.stringify(draftArch, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${draftArch.id || 'architecture'}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
  });
  $('btn-raw-import').addEventListener('click', () => $('raw-import-file').click());
  $('raw-import-file').addEventListener('change', async () => {
    const f = $('raw-import-file').files[0];
    if (!f) return;
    try {
      pushUndo();
      draftArch = JSON.parse(await f.text());
      $('raw-json-editor').value = JSON.stringify(draftArch, null, 2);
      await saveCurrentArchitecture();
    } catch (e) {
      showToast(`导入失败：${e.message}`, true);
    }
    $('raw-import-file').value = '';
  });

  // Global Keyboard Shortcuts (Delete / Undo / Redo / Duplicate / Save)
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    const inText = tag === 'input' || tag === 'textarea' || tag === 'select';

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (studioMode === 'raw') $('btn-raw-apply').click();
      else saveCurrentArchitecture();
      return;
    }

    if (inText || studioMode !== 'ide') return;

    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      if (selection.type === 'edge') deleteEdgeById(selection.id);
      else deleteNodeById(selection.id, true);
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
      e.preventDefault();
      if (e.shiftKey) performRedo();
      else performUndo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
      e.preventDefault();
      performRedo();
    } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
      e.preventDefault();
      if (selection.type === 'node') duplicateNodeById(selection.id);
    }
  });
}

async function boot() {
  if(initialComparison.has('test')){
    try {
      regressionFocus=await labApi('/api/regression/focus',{id:initialComparison.get('test'),a:initialComparison.get('a'),b:initialComparison.get('b')});
      const back=$('return-to-tests');
      back.href='/regression?'+new URLSearchParams({focus:regressionFocus.id,suite:initialComparison.get('suite'),a:initialComparison.get('a'),b:initialComparison.get('b'),filter:initialComparison.get('filter')||'0',actor:initialComparison.get('actor')||''});
      back.textContent='返回回归报告';
    } catch(error) {
      window.alert('未能载入回归测试。'+error.message);
      initialComparison=new URLSearchParams();
    }
  }
  bindEvents();
  const init = await subscribeLabSync(async (ev) => {
    if (ev.type === 'settings_updated') {
      hasKey = !!ev.hasKey;
      return;
    }
    if (ev.type === 'arch_updated' && !unsavedChanges) {
      await refreshAllServerState(false);
      return;
    }
    if (['turn_completed', 'world_pulsed', 'state_rewound', 'state_reset', 'demo_loaded', 'player_moved', 'spec_loaded', 'spec_saved'].includes(ev.type)) {
      await refreshAllServerState(true);
    }
  });
  hasKey = !!init.settings?.hasKey;
  await refreshAllServerState(false);
  const focus = new URLSearchParams(location.search).get('node');
  if (focus && draftArch && [...draftArch.memoryModules,...draftArch.pipelineNodes].some(n=>n.id===focus)) {
    selectNode(focus);
  }
  if (initialComparison.get('tab') === 'ab') switchMode('ab');
}

boot();
