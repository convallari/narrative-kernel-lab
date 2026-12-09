// 录屏能力冒烟测试：启动缓存 chromium，打开 monitor 画面，录制 3 秒验证整条链路
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const OUT = path.resolve(__dirname, '../output/smoke');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    recordVideo: { dir: OUT, size: { width: 1280, height: 720 } },
  });
  const pg = await ctx.newPage();
  await pg.goto('http://127.0.0.1:4317/cinema?clean=1&mode=free&embed=monitor', { waitUntil: 'networkidle' });
  await new Promise((r) => setTimeout(r, 3000));
  await ctx.close();
  const v = await pg.video().path();
  await browser.close();
  console.log('SMOKE_VIDEO', v, '存在=', fs.existsSync(v));
})().catch((e) => { console.error('SMOKE_FAIL', e); process.exit(1); });
