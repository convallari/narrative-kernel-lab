// 逐镜静态截图：验证 cinema 真实渲染（站位连贯性 / 角色绑定气泡 / 字幕）
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = 'http://127.0.0.1:4317';
const OUT = path.resolve(__dirname, '../output/cinema-preview');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.setDefaultTimeout(30000);
  for (let i = 0; i < 7; i++) {
    await page.goto(`${BASE}/cinema?clean=1&shot=${i}`, { waitUntil: 'networkidle' });
    await sleep(1800); // 等立绘入场与气泡（气泡有 .6s 延迟）
    const file = path.join(OUT, `shot-${String(i + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: file });
    console.log('SHOT', i + 1, file);
  }
  await browser.close();
  console.log('CINEMA_PREVIEW_DONE', OUT);
})().catch(e => { console.error('CINEMA_PREVIEW_FAIL', e); process.exit(1); });
