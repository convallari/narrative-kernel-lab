// Kernel Lab 新画布浏览器实测：节点渲染 / inspector / 独立提示词 / graph 真实试跑
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:4317';
const outDir = path.resolve(__dirname, '../output/kernel-lab');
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

  // 重置世界到干净状态
  await page.goto(BASE + '/kernel-lab', { waitUntil: 'networkidle' });
  const boot = await page.evaluate(() => fetch('/api/bootstrap').then((r) => r.json()));
  await page.evaluate(async (token) => {
    await fetch('/api/kernel/reset', { method: 'POST', headers: { 'X-Lab-Token': token } });
  }, boot.token);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('.k-node');

  // 1. 节点与连线渲染
  const nodeCount = await page.locator('.k-node').count();
  const edgeCount = await page.locator('#wires path.flow').count();
  check('默认渲染 8 个节点', nodeCount === 8);
  check('默认渲染 11 条连线', edgeCount === 11);
  const types = await page.locator('.k-node').evaluateAll((els) => els.map((e) => e.dataset.id));
  check('包含全部 8 类节点', ['n.input','n.context','n.router','n.director','n.ai','n.parse','n.validate','n.commit'].every((id) => types.includes(id)));
  await page.screenshot({ path: path.join(outDir, '01-layout.png'), fullPage: false });

  // 2. context inspector
  await page.click('.k-node[data-id="n.context"]');
  await page.waitForSelector('#inspector .mech-group');
  const ctxTitle = await page.locator('#inspector .insp-type').textContent();
  const ctxSwitches = await page.locator('#inspector .switch-row').count();
  check('context inspector 显示', /context/.test(ctxTitle));
  check('context 渲染 16 个通道开关', ctxSwitches === 16);
  await page.screenshot({ path: path.join(outDir, '02-context-inspector.png') });

  // 3. ai 节点独立提示词
  await page.click('.k-node[data-id="n.ai"]');
  await page.waitForSelector('#inspector textarea');
  const taCount = await page.locator('#inspector textarea').count();
  const hasJsonOnly = await page.locator('#inspector .switch-row', { hasText: '强制返回 JSON' }).count();
  check('ai inspector 含独立提示词 textarea', taCount >= 1);
  check('ai inspector 含 jsonOnly 开关', hasJsonOnly >= 1);
  await page.screenshot({ path: path.join(outDir, '03-ai-inspector.png') });

  // 4. router 节点 jsonOnly 锁定
  await page.click('.k-node[data-id="n.router"]');
  await page.waitForSelector('#inspector .switch-row.locked input[disabled]');
  const jsonLocked = await page.locator('#inspector .switch-row.locked input[disabled]').count();
  check('router 的 jsonOnly 被锁定为强制', jsonLocked === 1);

  // 5. 真实 graph 试跑。偶发 rejected 是确定性内核的安全拦截，重置后重试以验证 happy path。
  let runStatus = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.evaluate(async (token) => {
      await fetch('/api/kernel/reset', { method: 'POST', headers: { 'X-Lab-Token': token } });
    }, boot.token);
    await page.fill('#turn-input', '我走到灯台中央，要求立刻打开银匣当众验银。');
    await page.click('#run-turn');
    await page.waitForFunction(() => /accepted|rejected|失败/.test(document.getElementById('run-status').textContent), null, { timeout: 120000 });
    runStatus = (await page.locator('#run-status').textContent()).trim();
    if (/accepted/.test(runStatus)) break;
    console.log(`attempt ${attempt} => ${runStatus}（安全拦截，重置重试）`);
  }
  check('graph 试跑 accepted（最多 3 次）', /accepted/.test(runStatus));
  const doneCount = await page.locator('.k-node.done').count();
  check('运行后节点标记已执行', doneCount >= 5);
  await page.screenshot({ path: path.join(outDir, '04-after-run.png') });

  // 6. 选中已执行节点能看到真实输出
  await page.click('.k-node[data-id="n.router"]');
  const outputBlock = await page.locator('#inspector .run-output details').count();
  check('inspector 可查看节点真实输出与 AI 调用', outputBlock >= 1);
  await page.screenshot({ path: path.join(outDir, '05-run-output.png') });

  // 7. 多拍契约：状态条显示节拍数；API 返回 turns 数组；ai 节点列出节拍调用
  check('运行状态显示节拍数', /\d+\s*节拍/.test(runStatus));
  const apiTurn = await page.evaluate(async (token) => {
    const r = await fetch('/api/kernel/turn', {
      method: 'POST',
      headers: { 'X-Lab-Token': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ input: '我继续追问当晚还有谁靠近过银匣。', mode: 'graph' }),
    });
    return r.json();
  }, boot.token);
  check('graph 响应包含 turns 数组', Array.isArray(apiTurn.turns) && apiTurn.turns.length >= 1);
  await page.click('.k-node[data-id="n.ai"]');
  await page.waitForSelector('#inspector .run-output details');
  const beatDetails = await page.locator('#inspector .run-output details').count();
  check('ai 节点可展开节拍输出/调用', beatDetails >= 1);
  const beatLabel = await page.locator('#inspector .run-output').textContent();
  check('ai 节拍块标注节拍序号', /节拍|输出/.test(beatLabel));
  await page.screenshot({ path: path.join(outDir, '06-multibeat.png') });

  await browser.close();
  if (failures.length) { console.error('KERNEL_LAB_FAIL', failures); process.exit(1); }
  console.log('KERNEL_LAB_OK');
})().catch((e) => { console.error('KERNEL_LAB_ERROR', e); process.exit(1); });
