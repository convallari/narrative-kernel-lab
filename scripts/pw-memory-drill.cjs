// 角色记忆与感知面板浏览器实测：
// 打开面板 / 角色列表 / 记忆内容与可知原因 / 被遮蔽边界 / 编辑感知策略并保存回显
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:4317';
const outDir = path.resolve(__dirname, '../output/kernel-lab');
fs.mkdirSync(outDir, { recursive: true });

(async () => {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1500, height: 950 } });
  page.on('pageerror', (e) => console.log('PAGE_ERROR:', e.message));
  const failures = [];
  const check = (name, cond) => {
    console.log(`${cond ? 'PASS' : 'FAIL'} - ${name}`);
    if (!cond) failures.push(name);
  };

  await page.goto(BASE + '/kernel-lab', { waitUntil: 'networkidle' });
  const boot = await page.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()));
  // 载入有丰富记忆的确定性 demo world（不依赖 LLM）
  await page.evaluate(async (token) => {
    await fetch('/api/kernel/load-demo', { method: 'POST', headers: { 'X-Lab-Token': token } });
  }, boot.token);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.k-node');

  // 1. 打开角色记忆与感知面板
  await page.click('#open-memory');
  await page.waitForSelector('#mem-overlay:not([hidden])');
  const actorBtns = page.locator('.mem-actor-btn');
  check('左侧列出 5 个角色', await actorBtns.count() === 5);
  check('默认选中第一个角色', await page.locator('.mem-actor-btn.active').count() === 1);
  check('感知策略有三个编辑框', await page.locator('#mem-detail textarea[data-key]').count() === 3);
  check('详情含记忆分区标题', await page.locator('.mem-section-title').count() >= 4);

  // 2. 切换到 shen：知识带可知原因、承诺、亲历事件
  await page.locator('.mem-actor-btn', { hasText: '沈砚' }).click();
  await page.waitForSelector('.mem-actor-btn.active');
  const knowSubs = await page.locator('.mem-detail-inner .mem-row .mem-row-sub').allTextContents();
  const hasReason = knowSubs.some((s) => s.includes('执行者'));
  check('知识标注来源事件与可知原因（执行者）', hasReason);
  check('shen 显示承诺区块内容', knowSubs.some((s) => s.includes('状态：')));
  check('shen 显示亲历事件', knowSubs.some((s) => /^r\d+/.test(s.trim()) || /r\d+/.test(s)));
  await page.screenshot({ path: path.join(outDir, '09-memory-panel.png') });

  // 3. 被遮蔽边界：默认空策略，应列出其他角色内心不可见
  const hiddenRows = page.locator('.mem-row.hidden .mem-row-sub', { hasText: '不可见' });
  check('显式展示被遮蔽内容（不可见）', await hiddenRows.count() > 0);
  await page.screenshot({ path: path.join(outDir, '10-memory-hidden.png') });

  // 4. 编辑感知策略：选阿橹，放行读取金万贯内心，保存
  await page.locator('.mem-actor-btn', { hasText: '阿橹' }).click();
  await page.fill('textarea[data-key="observableActorIds"]', 'jin');
  await page.click('.mem-save-btn');
  await page.waitForFunction(() =>
    /已保存.*感知策略/.test(document.querySelector('#kl-notice')?.textContent ?? ''));
  const notice = await page.locator('#kl-notice').textContent();
  check('保存后提示成功并开启新局', /已保存.*感知策略/.test(notice));
  // 保存后重建为 floating spec r0，回显阿橹的感知策略
  const obsValue = await page.locator('textarea[data-key="observableActorIds"]').inputValue();
  check('保存后回显 observableActorIds=jin', obsValue.trim() === 'jin');
  await page.screenshot({ path: path.join(outDir, '11-memory-saved.png') });

  // 5. 关闭面板
  await page.click('#mem-close');
  check('关闭按钮隐藏面板', await page.locator('#mem-overlay').isHidden());

  await browser.close();
  if (failures.length) { console.error('MEM_DRILL_FAIL', failures); process.exit(1); }
  console.log('MEM_DRILL_OK');
})().catch((e) => { console.error('MEM_DRILL_ERROR', e); process.exit(1); });
