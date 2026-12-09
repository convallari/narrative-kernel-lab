// 全模块高清截图采集：独立 Playwright Chromium，1280x720，确保演示数据，输出到 output/captures
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = 'http://127.0.0.1:4317';
const OUT = path.resolve(__dirname, '../output/captures');
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function ensureDemo(page) {
  await page.evaluate(async () => {
    const init = await (await fetch('/api/bootstrap')).json();
    await fetch('/api/kernel/load-demo', {
      method: 'POST',
      headers: { 'X-Lab-Token': init.token },
    });
  });
}

// 截图前对所有 frame（含 director 内同源 iframe）内联隐藏内嵌字幕条，统一由 ASS 承载字幕
async function hideCaptions(page) {
  for (const frame of page.frames()) {
    try {
      await frame.evaluate(() => {
        document.querySelectorAll('.caption-bar').forEach(el =>
          el.style.setProperty('display', 'none', 'important'));
      });
    } catch (e) { /* 跨域或尚未就绪的 frame 忽略 */ }
  }
}

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);
  const shot = async (name, url, wait = 1800) => {
    await page.goto(url, { waitUntil: 'networkidle' });
    await sleep(wait);
    await hideCaptions(page);
    const p = path.join(OUT, `${name}.png`);
    await page.screenshot({ path: p });
    console.log('CAP', name);
  };

  // 1 Build 画布（不依赖内核数据）
  await shot('build-canvas', `${BASE}/canvas`, 2200);

  // 2 玩家视角各镜头
  await ensureDemo(page);
  const cinemaNames = ['cinema-0-establish', 'cinema-1-turn1', 'cinema-2-turn2', 'cinema-3-lure',
    'cinema-4-reject', 'cinema-5-turn3', 'cinema-6-turn4', 'cinema-7-turn5'];
  for (let i = 0; i < 8; i++) {
    await shot(cinemaNames[i], `${BASE}/cinema?clean=1&shot=${i}`, 1600);
  }

  // 3 Director：establish、lure（3次next）、红队
  await shot('director-establish', `${BASE}/director`, 2200);
  await page.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
  await sleep(2000);
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => document.querySelector('#btn-next').click());
    await sleep(1300);
  }
  await hideCaptions(page);
  await page.screenshot({ path: path.join(OUT, 'director-lure.png') });
  console.log('CAP director-lure');
  await page.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
  await sleep(2000);
  await page.evaluate(() => document.querySelector('#m-run-redteam').click());
  await sleep(4800);
  await hideCaptions(page);
  await page.screenshot({ path: path.join(OUT, 'director-redteam.png') });
  console.log('CAP director-redteam');

  // 4 Memory 全知视角
  await shot('memory-graph', `${BASE}/memory`, 2200);

  // 5 Timeline
  await shot('timeline', `${BASE}/timeline`, 2200);

  // 6 Contrast 对照 + 回放
  await shot('contrast', `${BASE}/contrast`, 2000);

  await browser.close();
  console.log('ALL_DONE', OUT);
})().catch(e => { console.error('CAP_FAIL', e); process.exit(1); });
