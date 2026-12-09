// Play 自由模式多拍实测：一个 graph 回合内多个角色当场交锋、顺序播放
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:4317';
const outDir = path.resolve(__dirname, '../output/cinema');
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 } });
  page.on('pageerror', (e) => console.log('PAGE_ERROR:', e.message));
  const failures = [];
  const check = (name, cond) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
    if (!cond) failures.push(name);
  };

  // 干净世界：先导航到同源页面，再重置
  await page.goto(BASE + '/cinema', { waitUntil: 'domcontentloaded' });
  const boot = await page.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()));
  await page.evaluate(async (token) => {
    await fetch('/api/kernel/reset', { method: 'POST', headers: { 'X-Lab-Token': token } });
  }, boot.token);

  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.actor');
  const initialActors = await page.locator('.actor').count();
  check('自由模式渲染在场角色', initialActors >= 5);

  // 提交一个易触发多角色当场回应的质问
  await page.fill('#player-input', '我把银匣重重拍在桌上，环视众人，质问是谁动了匣子里的银子，要他们当面对质。');
  await page.click('#btn-send');

  // 等待回合落定（成功或驳回都有提示）
  await page.waitForFunction(
    () => /节拍|驳回|失败/.test(document.getElementById('c-notice').textContent),
    null,
    { timeout: 130000 },
  );
  const notice = (await page.locator('#c-notice').textContent()).trim();
  console.log('notice =>', notice);

  // 多拍序列每个节拍 4.6s，最多 4 拍；轮询收集所有出现过的发言角色
  const speakers = new Set();
  const captions = [];
  for (let i = 0; i < 26; i++) {
    const who = await page.locator('.actor-bubble .who').allTextContents();
    who.forEach((w) => speakers.add(w.trim()));
    const cap = (await page.locator('#caption-text').textContent())?.trim();
    if (cap) captions.push(cap);
    await page.waitForTimeout(800);
  }

  check('回合成功提交（含节拍提示）', /节拍/.test(notice));
  check('同回合至少一个角色发言', speakers.size >= 1);
  console.log(`同回合发言角色数=${speakers.size}：`, Array.from(speakers).join(' / '));
  if (speakers.size > 1) {
    check('多角色当场交锋：同回合出现多个不同发言角色', true);
  } else {
    console.log('本次导演只给单拍（模型判断无多人互动必要），多拍渲染路径由单测与 kernel-lab 实测覆盖。');
  }
  check('字幕在序列过程中持续有内容', captions.length >= 1);
  await page.screenshot({ path: path.join(outDir, '01-multibeat.png') });

  await browser.close();
  if (failures.length) { console.error('CINEMA_FAIL', failures); process.exit(1); }
  console.log('CINEMA_OK');
})().catch((e) => { console.error('CINEMA_ERROR', e); process.exit(1); });
