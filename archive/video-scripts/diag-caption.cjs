const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
(async () => {
  const b = await chromium.launch({ headless: true });
  const ctx = await b.newContext({ viewport: { width: 1280, height: 720 } });
  await ctx.addInitScript(`
    window.addEventListener('DOMContentLoaded', function () {
      var s = document.createElement('style');
      s.id = 'hide-cap';
      s.textContent = '.caption-bar{display:none !important;}';
      document.head.appendChild(s);
    });
  `);
  const pg = await ctx.newPage();
  await pg.goto('http://127.0.0.1:4317/cinema?clean=1&shot=4', { waitUntil: 'networkidle' });
  await new Promise(r => setTimeout(r, 1500));
  const res = await pg.evaluate(() => {
    const all = document.querySelectorAll('.caption-bar');
    const el = document.getElementById('caption-bar');
    const sameDoc = el && el.ownerDocument === document;
    const before = getComputedStyle(el).display;
    el.style.setProperty('display', 'none', 'important');
    const afterInline = getComputedStyle(el).display;
    return {
      matchCount: all.length,
      sameDoc,
      tag: el.tagName, cls: el.className,
      displayBefore: before,
      displayAfterInline: afterInline,
      headChildren: document.head.children.length,
    };
  });
  console.log(JSON.stringify(res, null, 2));
  await b.close();
})();
