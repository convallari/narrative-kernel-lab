// 技术验证：单页自动播放录制 cinema 完整故事段（8 镜头，约 54s），确认连续切换/动画/时长
const path = require('path');
const fs = require('fs');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

const BASE = 'http://127.0.0.1:4317';
const OUT = path.resolve(__dirname, '../output/cinema-auto');
const TMP = path.join(OUT, 'tmp');
fs.mkdirSync(TMP, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const AUTO_MS = 54000; // 8 镜头 duration 之和

(async () => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: TMP, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  page.setDefaultTimeout(60000);

  await page.goto(`${BASE}/cinema?clean=1&auto=1`, { waitUntil: 'networkidle' });
  // 等自动播放走完 8 个镜头，再加 2.5s 让最后一镜停留完整
  await sleep(AUTO_MS + 2500);

  await context.close();
  const webm = await page.video().path();
  await browser.close();

  const target = path.join(OUT, 'cinema-auto-v1.webm');
  fs.copyFileSync(webm, target);
  console.log('CINEMA_AUTO_DONE', target);
})().catch(e => { console.error('CINEMA_AUTO_FAIL', e); process.exit(1); });
