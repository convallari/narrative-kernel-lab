import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { chromium } from 'playwright';

// The real app, an empty save directory, and a loopback-only model stub.
process.env.NARRATIVE_LAB_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'kernel-stage-'));
delete process.env.NARRATIVE_MODEL_KEY;
const { createLabServer } = await import('../src/lab/server.ts');
const { server } = await createLabServer();
let calls = 0;
let fail = true;
const model = createServer(async (req, res) => {
  calls++;
  let data = '';
  for await (const chunk of req) data += chunk;
  if (fail) {
    await new Promise(resolve => setTimeout(resolve, 1250));
    res.writeHead(401).end('invalid api key');
    return;
  }
  const content = JSON.stringify({
    primaryActor: 'ming', kind: 'dialogue', summary: '请到桥边查一查。',
    isPublic: false, audience: ['player'], witnesses: [], effects: [],
  });
  if (JSON.parse(data).stream) {
    res.setHeader('Content-Type', 'text/event-stream');
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n');
  } else {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content } }] }));
  }
});
const browser = await chromium.launch({ headless: true });
try {
  for (const app of [server, model]) {
    app.listen(0, '127.0.0.1');
    await once(app, 'listening');
  }
  const context = await browser.newContext({viewport: { width:375, height:812 }});
  const page=await context.newPage();
  page.setDefaultTimeout(5500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const input = page.locator('#player-input');
  const status = page.locator('#s-notice');
  const log = page.locator('#dialogue');
  const send = async text => {
    await input.fill(text);
    await input.press('Enter');
    await page.waitForSelector('#btn-send:enabled');
  };
  await page.goto('http://127.0.0.1:' + server.address().port+'/?examples');
  await page.click('#play-now');
  await page.waitForSelector('#btn-send:enabled');
  assert.equal(await page.inputValue('#turn-mode'), 'local');
  assert.match(await input.inputValue(), /阿橹/);
  assert.equal(await log.isVisible(), false);
  await send('这不是预设问题');
  assert.match(await status.innerText(), /预设无法回答/);
  assert.equal(await input.inputValue(), '这不是预设问题');
  await page.locator('#suggestions button').first().click();
  await page.click('#btn-send');
  await log.getByText('昨夜子时', { exact: false }).waitFor();
  await page.waitForSelector('#btn-send:enabled');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const memoryUrl = await status.locator('a').getAttribute('href');
  assert.match(memoryUrl, /^\/\?current&event=/);
  await send('你愿意作证吗？');
  const reader = await page.context().newPage();
  try {
    await reader.goto(new URL(memoryUrl, page.url()).href);
    await reader.locator('#quote').waitFor({ timeout: 5000 });
    assert.match(await reader.innerText('#quote'), /昨夜子时/);
    await reader.goto(new URL('/?examples', page.url()).href);
    await reader.locator('#play-now').waitFor({ timeout: 5000 });
    assert.match(await reader.innerText('#play-now'), /继续试玩/);
    await reader.click('#inspect-story');
    await reader.locator('#quote').waitFor({ timeout: 5000 });
    assert.match(await reader.innerText('#quote'), /作证|当众/);
  } finally {
    await reader.close();
  }
  assert.match(await page.innerText('#rack-lamps'), /阿橹.*作证/);
  await send('直接结案吧');
  assert.match(await status.innerText(), /行动未通过/);
  await page.click('#btn-rewind-step');
  await log.waitFor({state:'hidden'});
  await page.setViewportSize({width:1366,height:768});
  await page.click('#btn-open-key');
  await page.fill('#gs-in-endpoint','http://127.0.0.1:' + model.address().port + '/chat/completions');
  await page.fill('#gs-in-model','stub-model');
  await page.fill('#gs-in-key','stub-key');
  await page.click('#gs-save-settings');
  await page.waitForFunction(() => document.getElementById('turn-mode').value === 'ai');
  await page.click('#gs-cancel-settings');
  await input.fill('去哪里查？');
  await input.dispatchEvent('keydown',{key:'Enter',isComposing:true});
  assert.equal(await input.inputValue(),'去哪里查？');
  await input.press('Enter');
  await page.locator('#s-notice.pending').waitFor();
  assert.match(await log.innerText(),/去哪里查/);
  await input.fill('第二句话');
  await input.press('Enter');
  await page.locator('#s-notice.err').waitFor();
  assert.match(await status.innerText(), /认证失败/);
  assert.equal(await input.inputValue(), '第二句话');
  assert.equal(calls, 1);
  await send('明婆婆，请给条线索。');
  assert.equal(await input.inputValue(), '明婆婆，请给条线索。');
  fail = false;
  await input.press('Enter');
  await page.waitForSelector('#btn-send:enabled');
  assert.match(await log.innerText(), /请到桥边查一查/, await status.innerText());
  await page.click('#btn-mode-debug');
  await page.route('**/api/kernel/turn', route => route.fulfill({json:{
    status:'accepted', turns:[{status:'accepted',proposal:{event:{kind:'dialogue',primaryActorId:'ming',summary:'仅自己知道',audienceIds:['ming']}}}],
  }}));
  await send('后续');
  assert.match(await status.innerText(), /没有人向你回应/);
  assert.doesNotMatch(await log.innerText(), /仅自己知道/);
  assert.doesNotMatch(await page.innerText('#caption-text'), /请到桥边查一查/);
  await page.unroute('**/api/kernel/turn');
  await page.goto('http://127.0.0.1:'+server.address().port+'/');
  await page.waitForSelector('#send:enabled');
  await page.selectOption('#mode','ai');
  await page.selectOption('#scope','ming');
  const previousCalls=calls;
  await page.fill('#input','明婆婆，请给条线索。');
  await page.click('#send');
  await page.waitForSelector('#send:enabled');
  assert.ok(calls>previousCalls);
  assert.match(await page.innerText('#line'),/请到桥边查一查/,await page.innerText('#status'));
  assert.match(await page.innerText('#drawer'),/AI 提案/);
  await page.click('#next-beat');assert.match(await page.innerText('#line'),/散去/);await page.click('#next-beat');
  assert.ok(await page.locator('#network button.hot').count()>=2);
  if(process.argv.includes('--capture')){
    await fs.mkdir('output/runtime-review',{recursive:true});
    await page.waitForTimeout(400);
    await page.screenshot({path:'output/runtime-review/model.png',animations:'disabled'});
  }
  assert.deepEqual(errors, []);
  console.log('PASS: local play, rule rejection, undo, IME, pending, error recovery, model responses, private events');
} finally {
  await browser.close();
  for (const app of [server, model]) {
    app.closeAllConnections();
    app.close();
  }
}
