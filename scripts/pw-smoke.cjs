// 最小录制验证：确认 Playwright 能驱动缓存 chromium 并产出 webm
const path = require('path');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);

(async () => {
  const outDir = path.resolve(__dirname, '../output/rough-cut/clips');
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: outDir, size: { width: 1280, height: 720 } },
  });
  const page = await context.newPage();
  await page.goto('http://127.0.0.1:4317/director', { waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  await context.close();
  await browser.close();
  console.log('SMOKE_OK');
})().catch((e) => { console.error('SMOKE_FAIL', e); process.exit(1); });
