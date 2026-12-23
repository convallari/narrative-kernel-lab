import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { chromium } from 'playwright';

process.env.NARRATIVE_LAB_DATA = await fs.mkdtemp(path.join(os.tmpdir(), 'kernel-guide-'));
delete process.env.NARRATIVE_MODEL_KEY;
const { createLabServer } = await import('../src/lab/server.ts');
const { server } = await createLabServer();
const browser = await chromium.launch({ headless: true });
const errors = [];
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const offline of [false, true]) {
    const page = await browser.newPage({ offline, viewport: { width: offline ? 375 : 1366, height: 812 } });
    page.setDefaultTimeout(5000);
    page.on('pageerror', err => errors.push(err.message));
    if (offline) page.on('request', req => {
      if (/^https?:/.test(req.url())) errors.push('Unexpected network request ' + req.url());
    });
    await page.goto(offline ? new URL('../output/Kernel-Lab-Demo.html', import.meta.url).href : origin+'/?examples');
    if (!offline) {
      await page.locator('#play-now').waitFor();
      assert.equal(await page.locator('#welcome').isVisible(), false);
      assert.match(await page.innerText('#story-hint'), /阿橹/);
      await page.click('#examples');
      await page.click('#back-home');
      await page.click('#examples');
    }
    const expected = ['案件已结束', '案件仍在调查', '小萤能看到证词', '小萤看不到证词',
      '小萤能看到证词', '承诺仍待履行', '承诺仍待履行', '金万贯已违约'];
    for (const [i, text] of expected.entries()) {
      await page.locator('#change:enabled').waitFor();
      assert.equal(await page.locator('#outcome strong').innerText(), text);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
      await page.locator('#portrait').evaluate(img => img.decode());
      await page.click('#behind summary');
      assert.ok(await page.locator('#proof li').count() > 0);
      if (offline || i < expected.length - 1) await page.click('#change');
    }
    if (offline) assert.equal(await page.locator('#outcome strong').innerText(), expected[0]);
    else {
      await page.click('#again');
      await page.click('[data-case=secret]');
      await page.click('#change');
      await page.click('#behind summary');
      await page.click('#see-actors');
      await page.locator('#rows summary').first().waitFor();
      assert.equal(await page.locator('#rows summary').count(), 5);
      await page.click('[data-mode=later]');
      await page.click('#recall');
      await page.locator('#count').filter({ hasText: '2 / 5' }).waitFor();
      await page.click('#compare');
      await page.locator('#ab-summary').filter({ hasText: 'A 带入' }).waitFor();
      await page.goto(origin + '/?current');
      await page.locator('#empty').waitFor();
    }
    await page.close();
  }
  assert.deepEqual(errors, []);
  console.log('PASS: three interactive examples, inspector, comparison and offline replay');
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
