// V4 分镜素材采集：1920x1080，每镜独立 context，录制真实操作，输出 webm 到 output/v4/segments
// 用法：node scripts/record-v4.cjs              全量录制（先清空 segments）
//       node scripts/record-v4.cjs m5b-reject   只重录指定单元（保留其余素材）
// 节奏：同层级按钮按顺序点全不跳点；点击节奏经校准，让最后一次点击+完整停留落在镜头目标时长内。
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const ROOT = path.resolve(__dirname, '../output/v4');
const SEG = path.join(ROOT, 'segments');
const only = process.argv.slice(2);
if (only.length === 0) fs.rmSync(SEG, { recursive: true, force: true });
fs.mkdirSync(SEG, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const W = 1920, H = 1080;
const BASE = 'http://127.0.0.1:4317';

// 通过页面内 fetch 调用内核 POST（自动带 token），用于显式准备世界状态
async function postApi(pg, route) {
  await pg.evaluate(async (r) => {
    const boot = await (await fetch('/api/bootstrap')).json();
    const res = await fetch(r, {
      method: 'POST',
      headers: { 'X-Lab-Token': boot.token, 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) throw new Error(`POST ${r} 失败: ${res.status}`);
  }, route);
}

// 按顺序逐个点击元素：pre 点击前短停顿，hold 点击后停留
async function clickThrough(pg, elements, { pre = 120, hold = 1000 } = {}) {
  for (const el of elements) {
    await sleep(pre);
    await el.click();
    await sleep(hold);
  }
}

const units = [
  // 镜1 钩子：全屏纯画面灯台暖光（r0 初始局面，剪辑叠加标题）
  { name: 'm1-hook', hold: 1800, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/reset');
    await pg.goto(`${BASE}/cinema?clean=1&embed=monitor`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#scene-img');
    await sleep(1000);
  } },

  // 镜2 罗生门：侧栏 7 个地点按顺序点全（setup 约 6.35s，目标 7.4）
  { name: 'm2-rashomon', hold: 700, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/reset');
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#scene-nav button');
    await sleep(400);
    const btns = await pg.$$('#scene-nav button');
    await clickThrough(pg, btns, { pre: 100, hold: 750 });
  } },

  // 镜3 Build：7 个实体 tab 按顺序点全（setup 约 8.34s，目标 10.2）
  { name: 'm3-build', hold: 800, setup: async (pg) => {
    await pg.goto(`${BASE}/build`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#panel-tabs button[data-tab]');
    await sleep(500);
    const tabs = await pg.$$('#panel-tabs button[data-tab]');
    await clickThrough(pg, tabs, { pre: 120, hold: 1000 });
  } },

  // 镜4 Kernel Lab：6 个节点按顺序点全（setup 约 8.5s，目标 10.5）
  { name: 'm4-kernel-lab', hold: 800, setup: async (pg) => {
    await pg.goto(`${BASE}/kernel-lab`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('.k-node');
    await sleep(600);
    const nodes = await pg.$$('.k-node');
    await clickThrough(pg, nodes, { pre: 120, hold: 1200 });
  } },

  // 镜5a Play 自由调查：输入框打字 + 一个地点移动（不发送，稳定）
  { name: 'm5a-free', hold: 700, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/reset');
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#player-input');
    await sleep(700);
    await pg.click('#player-input');
    await pg.type('#player-input', '我想先问问阿橹，那晚你到底看见了什么。', { delay: 45 });
    await sleep(600);
    const nav = await pg.$$('#scene-nav button');
    if (nav[2]) { await sleep(120); await nav[2].click(); await sleep(900); }
  } },

  // 镜5b 驳回：等回放列表就绪，固定回放 UI，goto reject，等 attack 与字幕
  { name: 'm5b-reject', hold: 1000, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema?mode=replay`, { waitUntil: 'networkidle' });
    await pg.waitForFunction(
      () => window.__cinema && window.__cinema.playlist.length > 0,
      null, { timeout: 15000 },
    );
    await pg.evaluate(() => {
      document.getElementById('free-controls').hidden = true;
      document.getElementById('mode-replay').classList.add('active');
      document.getElementById('mode-free').classList.remove('active');
      window.__cinema.goto('reject');
    });
    await pg.waitForFunction(
      () => document.getElementById('cinema-frame').classList.contains('attack'),
      null, { timeout: 10000 },
    );
    await sleep(1300);
  } },

  // 镜6 Director：r17 丰富局面，左右同步监控（只读，静态，补帧到目标）
  { name: 'm6-director', hold: 1500, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/load-demo');
    await pg.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#player-view');
    await pg.waitForFunction(
      () => {
        const f = document.getElementById('player-view');
        return f && f.contentDocument && f.contentDocument.querySelector('#scene-img');
      },
      null, { timeout: 15000 },
    );
    await sleep(1300);
  } },

  // 镜7 Memory：6 个视角按顺序点全（setup 约 6.8s，目标 8.78）
  { name: 'm7-memory', hold: 800, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/load-demo');
    await pg.goto(`${BASE}/memory`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('#graph g[data-id]');
    await sleep(500);
    const views = await pg.$$('.view-switch button');
    await clickThrough(pg, views, { pre: 100, hold: 950 });
  } },

  // 镜8 Timeline：快速滚动展示全貌 + 按 revision 顺序展开 5 个关键节点（setup 约 7.2s，目标 9）
  { name: 'm8-timeline', hold: 800, setup: async (pg) => {
    await pg.goto(`${BASE}/cinema`, { waitUntil: 'domcontentloaded' });
    await postApi(pg, '/api/kernel/load-demo');
    await pg.goto(`${BASE}/timeline`, { waitUntil: 'networkidle' });
    await pg.waitForSelector('.tl-card-head');
    await sleep(400);

    // 1) 快速滚动 .tl-layout 展示完整时间线全貌
    await pg.evaluate(() => { document.querySelector('.tl-layout').scrollTop = 0; });
    await sleep(250);
    const max = await pg.evaluate(() => {
      const el = document.querySelector('.tl-layout');
      return el.scrollHeight - el.clientHeight;
    });
    const SCROLL_STEPS = 6;
    for (let i = 1; i <= SCROLL_STEPS; i += 1) {
      await pg.evaluate((pos) => {
        document.querySelector('.tl-layout').scrollTop = pos;
      }, (max * i) / SCROLL_STEPS);
      await sleep(180);
    }
    await sleep(300);
    await pg.evaluate(() => { document.querySelector('.tl-layout').scrollTop = 0; });
    await sleep(350);

    // 2) 按 revision 顺序展开关键节点（.tl-card-head 索引 0=r0，1=r1 … 17=r17）
    const heads = await pg.$$('.tl-card-head');
    const keyRevs = [1, 4, 8, 16, 17]; // 立案 / 案发 / 走访目击 / 违约 / 结案
    for (const idx of keyRevs) {
      const h = heads[idx];
      if (!h) continue;
      await sleep(100);
      await h.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await sleep(120);
      await h.click();
      await sleep(800);
    }
  } },

  // 镜9 收口：标题卡（setContent 生成，暖光 logo）
  { name: 'm9-ending', hold: 2200, setup: async (pg) => {
    await pg.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
      <div id="kicker">THE WORLD REMEMBERS</div><div id="rule"></div>
      <h1 id="h1">Narrative Kernel</h1>
      <div id="sub">The world remembers. And it counts.</div></body></html>`);
    await pg.evaluate(() => {
      const set = (id, obj) => Object.assign(document.getElementById(id).style, obj);
      Object.assign(document.documentElement.style, { height: '100%' });
      Object.assign(document.body.style, {
        height: '100%', margin: '0', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: '18px',
        background: 'radial-gradient(120% 120% at 50% 0%,#1d2c40 0%,#0d141f 70%)',
        fontFamily: "'Segoe UI','Microsoft YaHei',sans-serif", textAlign: 'center',
      });
      set('kicker', { fontSize: '15px', letterSpacing: '.34em', color: '#8aa3c2', textTransform: 'uppercase' });
      set('rule', { width: '84px', height: '3px', background: 'linear-gradient(90deg,#f0c674,#caa04d)', borderRadius: '2px' });
      set('h1', { fontSize: '60px', margin: '0', color: '#f3c969', textShadow: '0 2px 24px rgba(240,198,116,.35)' });
      set('sub', { fontSize: '26px', color: '#e8eef6' });
    });
  } },
];

(async () => {
  const browser = await chromium.launch({ headless: true });
  const files = [];
  async function rec(name, setup, holdMs) {
    const dir = path.join(SEG, name);
    fs.rmSync(dir, { recursive: true, force: true });
    fs.mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext({
      viewport: { width: W, height: H },
      recordVideo: { dir, size: { width: W, height: H } },
    });
    const pg = await ctx.newPage();
    pg.setDefaultTimeout(60000);
    try {
      await setup(pg, ctx);
      await sleep(holdMs);
    } finally {
      await ctx.close();
    }
    const v = await pg.video().path();
    files.push(v);
    console.log('REC', name, path.basename(v));
  }

  const selected = only.length ? units.filter((u) => only.includes(u.name)) : units;
  for (const u of selected) await rec(u.name, u.setup, u.hold);

  await browser.close();
  console.log('DONE', selected.length, '单元:', selected.map((u) => u.name).join(','));
})().catch((e) => { console.error('RECORD_FAIL', e); process.exit(1); });
