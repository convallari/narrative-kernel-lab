// Build 创作者语言浏览器实测：身份卡 / 初始心理 / 行为模板 / 心理 effect 后端校验
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:4317';
const outDir = path.resolve(__dirname, '../output/build');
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

  await page.goto(BASE + '/build', { waitUntil: 'networkidle' });
  // 初始规格（浮灯驿）校验通过
  await page.waitForFunction(() => {
    const b = document.getElementById('validate-bar');
    return b.className.includes('ok') || b.className.includes('bad');
  });
  const initialBar = await page.locator('#validate-bar').getAttribute('class');
  check('浮灯驿初始规格校验通过', initialBar.includes('ok'));

  // 1. 角色 tab：身份卡 + 初始心理
  await page.click('#panel-tabs button[data-tab="actors"]');
  await page.waitForSelector('.identity-box');
  const idCount = await page.locator('.identity-box').count();
  const mindCount = await page.locator('.mind-box').count();
  check('5 个角色各渲染身份卡', idCount === 5);
  check('5 个角色各渲染初始心理', mindCount === 5);
  const idTitle = await page.locator('.identity-box h3').first().textContent();
  check('身份卡标题正确', /身份卡/.test(idTitle));
  const mindTitle = await page.locator('.mind-box h3').first().textContent();
  check('初始心理标题正确', /初始心理/.test(mindTitle));
  // 身份卡内有可编辑字段（textarea）
  const taCount = await page.locator('.identity-box').first().locator('textarea').count();
  check('身份卡含多个文本字段', taCount >= 4);
  // 初始心理含目标/动机/情绪等
  const goalRows = await page.locator('.mind-box').first().locator('.mind-row').count();
  check('初始心理渲染目标/态度行', goalRows >= 1);
  await page.screenshot({ path: path.join(outDir, '01-actors.png') });

  // 2. 场景 tab：动作卡片 + 行为模板
  await page.click('#panel-tabs button[data-tab="scenes"]');
  await page.waitForSelector('.action-card');
  const cardCount = await page.locator('.action-card').count();
  check('场景中渲染动作卡片', cardCount >= 1);
  const firstCard = page.locator('.action-card').first();
  const tplCount = await firstCard.locator('.tpl-btn').count();
  check('每张卡片渲染 6 个行为模板按钮', tplCount === 6);

  // 点「证人」模板
  await firstCard.getByRole('button', { name: '证人' }).click();
  await page.waitForTimeout(200);
  const witnessActive = await firstCard.locator('.tpl-btn', { hasText: '证人' }).evaluate(
    (el) => el.classList.contains('active'));
  check('点击后「证人」模板处于 active', witnessActive);
  // 高级矩阵中 add_knowledge（effect 矩阵第 2 项）被勾选
  const adv = firstCard.locator('details.advanced');
  await adv.evaluate((el) => { el.open = true; });
  const addKnowledgeCb = adv.locator('.check-group').first().locator('input[type=checkbox]').nth(1);
  check('套用证人后授权 add_knowledge', await addKnowledgeCb.isChecked());
  await page.screenshot({ path: path.join(outDir, '02-template.png') });

  // 3. 内心变化分组勾选 set_emotion，验证后端 14 类校验
  const mindGroup = firstCard.locator('.check-group', { hasText: '内心变化' });
  const emotionCb = mindGroup.locator('input[type=checkbox]').nth(2); // set_emotion
  await emotionCb.check();
  await page.waitForFunction(() => {
    const b = document.getElementById('validate-bar');
    return b.className.includes('ok') && /通过/.test(b.textContent);
  }, { timeout: 8000 });
  const barText = await page.locator('#validate-bar').textContent();
  check('含心理 effect 的规格校验通过（后端 14 类修复）', /通过/.test(barText));
  // 心理 effect 已写入授权
  const emotionAdvCb = adv.locator('.check-group').first().locator('input[type=checkbox]').nth(12);
  check('授权矩阵含 set_emotion', await emotionAdvCb.isChecked());
  await page.screenshot({ path: path.join(outDir, '03-mind.png') });

  // 4. 高级矩阵结构
  const advSummary = await firstCard.locator('details.advanced summary').textContent();
  check('高级矩阵 summary 正确', /完整权限矩阵/.test(advSummary));
  const matrixCbCount = await adv.locator('.check-group').first().locator('input[type=checkbox]').count();
  check('高级矩阵含全部 15 类 effect', matrixCbCount === 15);

  await browser.close();
  console.log(`\n结果：${failures.length === 0 ? '全部通过' : failures.length + ' 项失败'}`);
  if (failures.length) { console.log(failures); process.exit(1); }
})();
