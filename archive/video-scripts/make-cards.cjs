// 生成标题卡 / 能力总览 / Logo 三张 HTML 卡片（1280x720 PNG）
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const OUT = path.resolve(__dirname, '../output/captures');
fs.mkdirSync(OUT, { recursive: true });

const baseStyles = `
  *{box-sizing:border-box;}
  body{height:720px;width:1280px;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;
    background:radial-gradient(120% 120% at 50% 0%,#1d2c40 0%,#0d141f 70%);
    font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#e8eef6;text-align:center;padding:0 70px;}
  .kicker{font-size:15px;letter-spacing:.34em;color:#8aa3c2;text-transform:uppercase;}
  .rule{width:84px;height:3px;background:linear-gradient(90deg,#f0c674,#caa04d);border-radius:2px;margin:18px 0;}
  h1{font-size:46px;line-height:1.25;margin:0;color:#f3c969;text-shadow:0 2px 24px rgba(240,198,116,.35);}
  .sub{font-size:19px;color:#c6d2e0;margin-top:18px;}
`;

const cards = [
  {
    file: 'card-title.png',
    body: `<div class="kicker">NARRATIVE KERNEL</div><div class="rule"></div>
      <h1>你能靠一句话，骗过整个世界吗？</h1>`,
  },
  {
    file: 'card-logo.png',
    body: `<div class="kicker">THE WORLD REMEMBERS</div><div class="rule"></div>
      <h1>Narrative Kernel</h1><div class="sub">事务式世界演化 · 结构化记忆内核</div>`,
  },
  {
    file: 'card-overview.png',
    body: ``,
    overview: true,
  },
];

const overviewHtml = `
<style>
  *{box-sizing:border-box;}
  body{height:720px;width:1280px;margin:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:42px;
    background:radial-gradient(120% 120% at 50% 0%,#1d2c40 0%,#0d141f 70%);
    font-family:'Segoe UI','Microsoft YaHei',sans-serif;color:#e8eef6;}
  .ov-title{font-size:24px;color:#f3c969;letter-spacing:.08em;}
  .grid{display:grid;grid-template-columns:repeat(6,1fr);gap:22px;width:1120px;}
  .cell{display:flex;flex-direction:column;align-items:center;gap:14px;padding:26px 10px;border-radius:14px;
    background:rgba(255,255,255,.04);border:1px solid rgba(240,198,116,.22);}
  .ico{width:46px;height:46px;border-radius:12px;display:flex;align-items:center;justify-content:center;
    font-size:22px;background:linear-gradient(135deg,#f0c674,#caa04d);color:#1d2c40;font-weight:700;}
  .nm{font-size:16px;color:#dbe5f0;}
  .en{font-size:11px;color:#7e93ac;letter-spacing:.12em;}
</style>
<div class="ov-title">一个确定性内核 · 六大模块全部闭环</div>
<div class="grid">
  <div class="cell"><div class="ico">构</div><div class="nm">构建</div><div class="en">BUILD</div></div>
  <div class="cell"><div class="ico">玩</div><div class="nm">试玩</div><div class="en">PLAY</div></div>
  <div class="cell"><div class="ico">察</div><div class="nm">观察</div><div class="en">DIRECTOR</div></div>
  <div class="cell"><div class="ico">忆</div><div class="nm">记忆</div><div class="en">MEMORY</div></div>
  <div class="cell"><div class="ico">溯</div><div class="nm">溯源</div><div class="en">TIMELINE</div></div>
  <div class="cell"><div class="ico">照</div><div class="nm">对照</div><div class="en">CONTRAST</div></div>
</div>`;

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  for (const c of cards) {
    if (c.overview) {
      await page.setContent(overviewHtml);
    } else {
      await page.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${baseStyles}</style></head>
        <body>${c.body}</body></html>`);
    }
    await page.screenshot({ path: path.join(OUT, c.file) });
    console.log('CARD', c.file);
  }
  await browser.close();
})().catch(e => { console.error('CARD_FAIL', e); process.exit(1); });
