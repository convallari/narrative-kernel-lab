// Director 并排视图截图：验证玩家画面 + 内核监控同步，且监控不遮挡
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
  const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
  page.setDefaultTimeout(30000);
  await page.goto(BASE + '/director', { waitUntil: 'networkidle' });
  await sleep(3000); // 等 iframe 载入与首次同步

  await page.screenshot({ path: path.join(OUT, 'director-01-establish.png') });
  console.log('D1 establish');

  // 点 3 次下一镜到 reject（index 3）
  for (let i = 0; i < 3; i++) { await page.click('#btn-next'); await sleep(2000); }
  await page.screenshot({ path: path.join(OUT, 'director-02-reject.png') });
  console.log('D2 reject');

  // 再点 3 次到最终 turn-5（index 6）
  for (let i = 0; i < 3; i++) { await page.click('#btn-next'); await sleep(2000); }
  await page.screenshot({ path: path.join(OUT, 'director-03-fulfilled.png') });
  console.log('D3 fulfilled');

  await browser.close();
  console.log('DIRECTOR_SHOTS_DONE');
})().catch(e => { console.error('DIRECTOR_SHOTS_FAIL', e); process.exit(1); });
