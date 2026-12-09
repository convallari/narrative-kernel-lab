// 调试 reject 镜头：等待回放列表就绪后再 goto，检查 attack 类
const { chromium } = require('playwright');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  const pg = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  await pg.goto('http://127.0.0.1:4317/cinema?mode=replay', { waitUntil: 'networkidle' });
  // 等待 playlist 真正加载
  await pg.waitForFunction(() => window.__cinema && window.__cinema.playlist.length > 0, null, { timeout: 15000 });
  const keys = await pg.evaluate(() => window.__cinema.playlist.map((v) => v.key));
  console.log('playlist keys:', keys.join(','));
  const idx = await pg.evaluate(() => window.__cinema.goto('reject'));
  console.log('goto reject 返回 index:', idx);
  await pg.waitForFunction(() => document.getElementById('cinema-frame').classList.contains('attack'));
  await sleep(1500);
  const attack = await pg.evaluate(() => document.getElementById('cinema-frame').classList.contains('attack'));
  const caption = await pg.evaluate(() => document.getElementById('caption-text').textContent);
  const fcHidden = await pg.evaluate(() => document.getElementById('free-controls').hidden);
  console.log('attack 类:', attack, '| 字幕:', caption, '| free-controls hidden:', fcHidden);
  await pg.screenshot({ path: 'output/v4/check/debug-reject.png' });
  await browser.close();
})().catch((e) => { console.error('DEBUG_FAIL', e); process.exit(1); });
