// 粗剪录制：现有真实界面按分镜节奏采集，每镜头总时长精确，输出 webm
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = 'http://127.0.0.1:4317';
const OUT_DIR = path.resolve(__dirname, '../output/rough-cut');
const TMP_DIR = path.join(OUT_DIR, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: TMP_DIR, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);

  // 标题卡（暖阳深底 + 暖金标题）。样式走 CSSOM，规避带 CSP 页面导航后 setContent 内联样式被拦截。
  async function titleCard(kicker, big, sub, totalMs) {
    const start = Date.now();
    await page.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
      <div id="tc-kicker">${kicker}</div>
      <div id="tc-rule"></div>
      <h1 id="tc-h1">${big}</h1>
      ${sub ? `<div id="tc-sub">${sub}</div>` : ''}
    </body></html>`);
    await page.evaluate((hasSub) => {
      const set = (id, obj) => Object.assign(document.getElementById(id).style, obj);
      Object.assign(document.documentElement.style, { height: '100%' });
      Object.assign(document.body.style, {
        height: '100%', margin: '0', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: '18px',
        background: 'radial-gradient(120% 120% at 50% 0%,#1d2c40 0%,#0d141f 70%)',
        fontFamily: "'Segoe UI','Microsoft YaHei',sans-serif", color: '#e8eef6',
        textAlign: 'center', padding: '0 60px',
      });
      set('tc-kicker', { fontSize: '15px', letterSpacing: '.34em', color: '#8aa3c2', textTransform: 'uppercase' });
      set('tc-rule', { width: '84px', height: '3px', background: 'linear-gradient(90deg,#f0c674,#caa04d)', borderRadius: '2px' });
      set('tc-h1', { fontSize: '46px', lineHeight: '1.25', margin: '0', color: '#f3c969', textShadow: '0 2px 24px rgba(240,198,116,.35)' });
      if (hasSub) set('tc-sub', { fontSize: '20px', color: '#c6d2e0', maxWidth: '880px', lineHeight: '1.6' });
    }, !!sub);
    const remain = totalMs - (Date.now() - start);
    if (remain > 0) await sleep(remain);
  }

  // 字幕 CSSOM 注入（规避 CSP style-src）
  async function injectCaption(html) {
    await page.evaluate((text) => {
      let el = document.getElementById('rc-caption');
      if (!el) { el = document.createElement('div'); el.id = 'rc-caption'; document.body.appendChild(el); }
      const s = el.style;
      s.position = 'fixed'; s.left = '0'; s.right = '0'; s.bottom = '0'; s.zIndex = '99999';
      s.padding = '14px 28px';
      s.background = 'linear-gradient(180deg,rgba(15,23,34,0),rgba(12,18,28,.92))';
      s.color = '#f3f6fb'; s.fontSize = '19px'; s.lineHeight = '1.5'; s.letterSpacing = '.01em';
      s.fontFamily = "'Segoe UI','Microsoft YaHei',sans-serif";
      s.textShadow = '0 1px 8px rgba(0,0,0,.6)';
      el.innerHTML = text;
      el.querySelectorAll('b').forEach((b) => { b.style.color = '#f0c674'; b.style.fontWeight = '700'; });
    }, html);
  }

  // 真实页面：导航/字幕/操作统一计入 totalMs，末尾补足，保证镜头总时长精确
  async function shot(route, caption, totalMs, actions) {
    const start = Date.now();
    await page.goto(BASE + route, { waitUntil: 'networkidle' });
    await injectCaption(caption);
    if (actions) await actions(page);
    const remain = totalMs - (Date.now() - start);
    if (remain > 0) await sleep(remain);
  }

  const click = (sel) => page.evaluate((s) => document.querySelector(s).click(), sel);

  // ===== 镜头序列（目标含导航总计约 90s）=====
  await titleCard('NARRATIVE KERNEL', '你能靠一句话，骗过整个世界吗？', '', 5000);

  // 载入完整演示世界
  await shot('/kernel', '这是一个由<b>确定性内核</b>裁决的游戏世界。', 2500, async () => { await click('#load-demo'); await sleep(1000); });

  // C2 / S3 暖阳城门
  await shot('/kernel', '师父急病，这包药，得在日落前送进<b>青阳城</b>。', 5500);

  // C3 / S4 真实对话提交（accepted）
  await shot('/kernel', '模型只负责<b>提案</b>，内核负责验证并原子提交。', 10000, async (p) => {
    await p.evaluate(() => {
      document.getElementById('player-input').value = '我要进城送救命药，需要什么手续？';
      document.getElementById('composer').requestSubmit();
    });
    await sleep(7000);
  });

  // C4 / S5 记忆隔离：商人视角，不可观察节点变灰
  await shot('/memory', '不在场的人，<b>不会知道</b>你的秘密。', 7000, async () => { await click('.view-switch button[data-view="merchant"]'); await sleep(1200); });

  // C5 / S6 知识溯源：回全知，点节点看来源
  await shot('/memory', '他知道的每件事，<b>都有来路</b>。', 7000, async () => {
    await click('.view-switch button[data-view="all"]'); await sleep(800);
    await page.evaluate(() => document.querySelector('#graph .node').dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await sleep(1200);
  });

  // C6 / S7 高潮：reset 到 r0，确定性越权驳回
  await shot('/kernel', '<b>一句话，骗不开这扇门。</b>', 12000, async () => {
    await click('#reset-world'); await sleep(1200);
    await click('#scripted-reject'); await sleep(8500);
  });

  // 重新载入演示世界
  await shot('/kernel', '驳回后，世界<b>原样不动</b>。', 2500, async () => { await click('#load-demo'); await sleep(1000); });

  // C7 / S8 承诺卡片
  await shot('/timeline', '答应过的事，系统<b>替你记着</b>。', 6000);

  // C8 / S9 时间线：展开 r2 看真实变更
  await shot('/timeline', '世界只承认<b>真正发生过</b>的事。', 7000, async () => { await click('.tl-node[data-event="event.demo.2"] .tl-card-head'); await sleep(1500); });

  // C9 / S10 红队 8 连击
  await shot('/kernel', '越权、失忆、违约……它<b>都拦得住</b>。', 11000, async () => { await click('#run-redteam'); await sleep(8000); });

  // C10 / S2 相信 vs 验证
  await titleCard('BELIEVE VS VERIFY', '左边，它选择相信；<br/>右边，它选择验证。', '（左右分屏为待补视图，先立节奏）', 6000);

  // C11 / S11 确定性回放
  await titleCard('DETERMINISTIC REPLAY', '同样的选择，<br/>永远通向同一个结果。', '（回放对比视图待补）', 5000);

  // C12 / S12 收尾
  await titleCard('THE WORLD REMEMBERS', 'The world remembers.', 'Narrative Kernel · 事务式世界演化 · 结构化记忆内核', 8000);

  await context.close();
  const webm = await page.video().path();
  await browser.close();

  const target = path.join(OUT_DIR, 'rough-cut-v1.webm');
  fs.copyFileSync(webm, target);
  console.log('ROUGH_CUT_DONE', target);
})().catch((e) => { console.error('ROUGH_CUT_FAIL', e); process.exit(1); });
