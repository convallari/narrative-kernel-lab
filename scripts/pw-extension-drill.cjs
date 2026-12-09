// 扩展下钻浏览器实测：inspector 下钻按钮 / 代码 modal / 参考实现 / 保存为自定义扩展 / 重新打开回显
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
  await page.evaluate(async (token) => {
    await fetch('/api/kernel/reset', { method: 'POST', headers: { 'X-Lab-Token': token } });
  }, boot.token);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.k-node');

  // 1. validate 节点 inspector 出现下钻按钮
  await page.click('.k-node[data-id="n.validate"]');
  await page.waitForSelector('#inspector .ext-drill-btn');
  check('validate inspector 有下钻按钮', await page.locator('#inspector .ext-drill-btn').count() === 1);

  // 2. 打开 modal，加载 validate 参考实现
  await page.click('#inspector .ext-drill-btn');
  await page.waitForSelector('#ext-overlay:not([hidden])');
  const pointLabel = await page.locator('#ext-point').textContent();
  const editorValue = await page.locator('#ext-editor').inputValue();
  check('modal 标注扩展点 validate', /validate/.test(pointLabel));
  check('编辑器加载参考实现', /violations/.test(editorValue));
  check('默认 id 与名称已预填', (await page.locator('#ext-id').inputValue()).length > 0);
  await page.screenshot({ path: path.join(outDir, '07-drill-reference.png') });

  // 3. 改写为会返回违规的自定义规则并保存
  const customSource = '(input) => [{ code: "custom.rule.x", message: "自定义规则命中" }]';
  await page.fill('#ext-id', 'custom.validate.rule');
  await page.fill('#ext-name', '自定义校验规则');
  await page.fill('#ext-editor', customSource);
  await page.click('#ext-save');
  await page.waitForSelector('#ext-overlay', { state: 'hidden' });
  const notice = await page.locator('#kl-notice').textContent();
  check('保存后 modal 关闭且提示成功', /已保存扩展/.test(notice));

  // 4. 重新打开，确认回显已存扩展
  await page.click('#inspector .ext-drill-btn');
  await page.waitForSelector('#ext-overlay:not([hidden])');
  const reloaded = await page.locator('#ext-editor').inputValue();
  check('重新打开回显已存扩展', /custom\.rule\.x/.test(reloaded));
  await page.screenshot({ path: path.join(outDir, '08-drill-saved.png') });
  await page.click('#ext-cancel');

  // 5. context 节点下钻映射到 project 点
  await page.click('.k-node[data-id="n.context"]');
  await page.click('#inspector .ext-drill-btn');
  await page.waitForSelector('#ext-overlay:not([hidden])');
  const ctxPoint = await page.locator('#ext-point').textContent();
  check('context 下钻映射到 project', /project/.test(ctxPoint));
  await page.click('#ext-cancel');

  // 6. input 节点下钻：无逻辑，modal 不打开并给出提示
  await page.click('.k-node[data-id="n.input"]');
  await page.click('#inspector .ext-drill-btn');
  const inputModalHidden = await page.locator('#ext-overlay').isHidden();
  const inputNotice = await page.locator('#kl-notice').textContent();
  check('input 下钻不打开 modal 并提示', inputModalHidden && /数据源/.test(inputNotice));

  await browser.close();
  if (failures.length) { console.error('EXT_DRILL_FAIL', failures); process.exit(1); }
  console.log('EXT_DRILL_OK');
})().catch((e) => { console.error('EXT_DRILL_ERROR', e); process.exit(1); });
