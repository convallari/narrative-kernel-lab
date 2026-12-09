/**
 * 全站轻量共享导航、深浅双主题持久化切换与跨页 SSE 实时同步。
 */

const THEME_STORAGE_KEY = 'nkl-theme';

const WORKSPACES = [
  { href: '/world', match: ['/world', '/world.html', '/build', '/build.html'], icon: '🗺️', label: '世界与角色' },
  { href: '/kernel-lab', match: ['/', '/kernel-lab', '/kernel-lab.html', '/kernel'], icon: '🕸️', label: '记忆与运行时' },
  { href: '/stage', match: ['/stage', '/stage.html', '/cinema', '/play'], icon: '🎭', label: '进入游戏' },
];

let cachedBoot = null;
let sseSource = null;
const listeners = new Set();

export function getCurrentTheme() {
  const saved = localStorage.getItem(THEME_STORAGE_KEY);
  if (saved === 'light' || saved === 'dark') return saved;
  return document.documentElement.dataset.theme === 'light' ? 'light' : 'dark';
}

export function applyTheme(theme) {
  const next = theme === 'light' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  localStorage.setItem(THEME_STORAGE_KEY, next);
  syncThemeButtonUI(next);
}

export function toggleTheme() {
  applyTheme(getCurrentTheme() === 'dark' ? 'light' : 'dark');
}

function syncThemeButtonUI(theme = getCurrentTheme()) {
  const btn = document.getElementById('gs-theme-toggle');
  if (!btn) return;
  const isLight = theme === 'light';
  btn.innerHTML = isLight
    ? '<span aria-hidden="true">🌙</span><span>深色</span>'
    : '<span aria-hidden="true">☀️</span><span>浅色</span>';
  btn.title = isLight ? '切换为深色主题' : '切换为浅色主题';
}

// 模块加载即刻同步主题，避免闪烁
applyTheme(getCurrentTheme());
window.addEventListener('storage', (ev) => {
  if (ev.key === THEME_STORAGE_KEY && (ev.newValue === 'light' || ev.newValue === 'dark')) {
    document.documentElement.dataset.theme = ev.newValue;
    syncThemeButtonUI(ev.newValue);
  }
});

function mountNavLinks() {
  const nav = document.querySelector('.app-nav');
  if (!nav) return;
  const path = location.pathname;
  nav.innerHTML = WORKSPACES.map((item) => {
    const active = item.match.includes(path) ? ' active' : '';
    return `<a class="app-nav-link${active}" href="${item.href}"><span aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`;
  }).join('');
}

function mountHeaderStatus(boot) {
  const header = document.querySelector('header');
  if (!header) return;
  const actions = header.querySelector('.header-actions') ?? header;
  let bar = header.querySelector('.global-status-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.className = 'global-status-bar';
    actions.appendChild(bar);
  }
  const hasKey = !!boot?.settings?.hasKey;
  const modelName = boot?.settings?.model || '模型设置';
  bar.innerHTML = `
    <button type="button" class="gs-pill" id="gs-open-settings" title="配置 AI 模型接口与 API Key">
      <span class="gs-dot ${hasKey ? 'ok' : ''}" id="gs-key-dot"></span>
      <span id="gs-model-label">${hasKey ? modelName : '模型 Key'}</span>
    </button>
    <button type="button" class="gs-pill gs-theme-btn" id="gs-theme-toggle" aria-label="切换浅色或深色主题"></button>
  `;
  bar.querySelector('#gs-open-settings')?.addEventListener('click', openSettingsModal);
  bar.querySelector('#gs-theme-toggle')?.addEventListener('click', toggleTheme);
  syncThemeButtonUI();
}

function updateHeaderStatus(info) {
  if (typeof info.hasKey === 'boolean') {
    const dot = document.getElementById('gs-key-dot');
    if (dot) dot.classList.toggle('ok', info.hasKey);
    if (cachedBoot?.settings) cachedBoot.settings.hasKey = info.hasKey;
    const label = document.getElementById('gs-model-label');
    if (label && cachedBoot?.settings) {
      label.textContent = info.hasKey ? (cachedBoot.settings.model || '模型已就绪') : '模型 Key';
    }
  }
}

function ensureSettingsModal() {
  let backdrop = document.getElementById('gs-settings-backdrop');
  if (backdrop) return backdrop;
  backdrop = document.createElement('div');
  backdrop.id = 'gs-settings-backdrop';
  backdrop.className = 'gs-modal-backdrop';
  backdrop.hidden = true;
  backdrop.innerHTML = `
    <div class="gs-modal" role="dialog" aria-modal="true" aria-labelledby="gs-modal-title">
      <h3 id="gs-modal-title">AI 模型接口设置</h3>
      <p class="gs-sub">支持任意 OpenAI 兼容接口（如 DeepSeek）。密钥仅驻留本机内存，不写入文件。</p>
      <div class="gs-field">
        <label for="gs-in-endpoint">接口地址 (Endpoint)</label>
        <input id="gs-in-endpoint" type="url" placeholder="https://api.deepseek.com/chat/completions">
      </div>
      <div class="gs-field">
        <label for="gs-in-model">模型名称 (Model)</label>
        <input id="gs-in-model" type="text" placeholder="deepseek-chat">
      </div>
      <div class="gs-field">
        <label for="gs-in-key">API Key（留空保持原密钥不变）</label>
        <input id="gs-in-key" type="password" autocomplete="off" placeholder="sk-...">
      </div>
      <div class="gs-msg" id="gs-settings-msg"></div>
      <div class="gs-actions">
        <button type="button" class="gs-btn danger" id="gs-clear-key">清除密钥</button>
        <div class="gs-actions-right">
          <button type="button" class="gs-btn" id="gs-cancel-settings">关闭</button>
          <button type="button" class="gs-btn primary" id="gs-save-settings">保存</button>
        </div>
      </div>
    </div>
  `;
  document.body.appendChild(backdrop);
  backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.hidden = true; });
  backdrop.querySelector('#gs-cancel-settings').addEventListener('click', () => { backdrop.hidden = true; });
  backdrop.querySelector('#gs-save-settings').addEventListener('click', () => saveSettings(false));
  backdrop.querySelector('#gs-clear-key').addEventListener('click', () => saveSettings(true));
  return backdrop;
}

export async function openSettingsModal() {
  const boot = await getBootstrap(true);
  const backdrop = ensureSettingsModal();
  document.getElementById('gs-in-endpoint').value = boot.settings?.endpoint ?? '';
  document.getElementById('gs-in-model').value = boot.settings?.model ?? '';
  document.getElementById('gs-in-key').value = '';
  const msg = document.getElementById('gs-settings-msg');
  msg.className = 'gs-msg';
  msg.textContent = boot.settings?.hasKey ? '当前已配置有效密钥' : '当前未配置 API Key';
  backdrop.hidden = false;
}

async function saveSettings(clearKey) {
  const boot = await getBootstrap();
  const endpoint = document.getElementById('gs-in-endpoint').value.trim();
  const model = document.getElementById('gs-in-model').value.trim();
  const apiKey = document.getElementById('gs-in-key').value.trim();
  const msg = document.getElementById('gs-settings-msg');
  try {
    const res = await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Lab-Token': boot.token },
      body: JSON.stringify({ endpoint, model, apiKey, clearKey }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || '保存失败');
    cachedBoot.settings = data;
    updateHeaderStatus({ hasKey: data.hasKey });
    document.getElementById('gs-in-key').value = '';
    msg.className = 'gs-msg';
    msg.textContent = clearKey ? '已清除密钥' : '已保存并立即生效';
    for (const fn of listeners) fn({ type: 'settings_updated', hasKey: data.hasKey });
  } catch (err) {
    msg.className = 'gs-msg err';
    msg.textContent = err.message;
  }
}

export async function getBootstrap(force = false) {
  if (!cachedBoot || force) {
    cachedBoot = await fetch('/api/bootstrap').then((r) => r.json());
  }
  return cachedBoot;
}

export async function labApi(route, payload, method) {
  const boot = await getBootstrap();
  const actualMethod = method ?? (payload !== undefined ? 'POST' : 'GET');
  const headers = { 'X-Lab-Token': boot.token };
  const opts = { method: actualMethod, headers };
  if (payload !== undefined) {
    headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(payload);
  }
  const res = await fetch(route, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（${res.status}）`);
  return data;
}

export async function subscribeLabSync(onSync) {
  mountNavLinks();
  const boot = await getBootstrap();
  mountHeaderStatus(boot);
  if (typeof onSync === 'function') listeners.add(onSync);

  if (!sseSource) {
    sseSource = new EventSource(`/api/kernel/events?token=${encodeURIComponent(boot.token)}`);
    sseSource.addEventListener('sync', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        updateHeaderStatus(data);
        if (data.type !== 'connected') {
          for (const fn of listeners) fn(data);
        }
      } catch {
        /* ignore */
      }
    });
  }
  return boot;
}

mountNavLinks();
mountHeaderStatus(null);
getBootstrap().then(mountHeaderStatus).catch(() => {});
