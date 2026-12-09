// 验证增量渲染：同场景/同角色切换时复用元素，不重新加载；场景变化时才重建
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  await page.goto('http://127.0.0.1:4317/cinema?clean=1&shot=1', { waitUntil: 'networkidle' });
  await sleep(1200);

  // 给当前背景和角色元素打标记
  await page.evaluate(() => {
    document.getElementById('scene-img').dataset.mark = 'bg';
    document.querySelectorAll('.actor').forEach((el, i) => { el.dataset.mark = 'actor' + i; });
  });

  const clickNext = () => page.evaluate(() => document.getElementById('btn-next').click());

  // 同场景切换 turn-1 -> turn-2（gate-medium，角色相同）
  await clickNext();
  await sleep(800);
  const sameBg1 = await page.evaluate(() => document.getElementById('scene-img').dataset.mark === 'bg');
  const sameActors1 = await page.evaluate(() =>
    [...document.querySelectorAll('.actor')].every(el => el.dataset.mark.startsWith('actor')));
  console.log('同场景切换: 背景复用=' + sameBg1 + ' 角色复用=' + sameActors1);

  // turn-2 -> reject（仍 gate-medium）
  await clickNext();
  await sleep(800);
  const sameBg2 = await page.evaluate(() => document.getElementById('scene-img').dataset.mark === 'bg');
  console.log('驳回镜头: 背景复用=' + sameBg2);

  // reject -> turn-3（场景变为 gate-wide）
  await clickNext();
  await sleep(800);
  const switched = await page.evaluate(() =>
    document.getElementById('scene-img').src.includes('scene-gate-wide'));
  console.log('场景切换: src 已切换到 gate-wide=' + switched);

  await browser.close();
})().catch(e => { console.error('FAIL', e); process.exit(1); });
