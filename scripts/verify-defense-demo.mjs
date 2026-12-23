// Build the portable page with node scripts/build-designer.mjs before running.
// Optionally pass another portable HTML path as the first argument.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { testDesign } from '../src/experiments/memory-design.ts';

const portable = process.argv[2] ? pathToFileURL(process.argv[2]) : new URL('../output/release/Kernel-Lab.html', import.meta.url);
const output = new URL('../output/delivery/Kernel-Lab-Example.json', import.meta.url);
const base = { audience:'scoped', window:2, recall:false, pins:[], limit:3 };
const recall = { ...base, recall:true };
const pin = { ...recall, pins:['答辩'] };
const final = { ...pin, limit:1 };
const name = '答辩通知 V1';
const scene = {
  line:'答辩改到图书馆三楼。', query:'答辩在哪儿？', scope:'scene', gap:0,
  names:['甲','乙','丙'], present:[true,true,true], expected:['required','required','required']
};
const probes = [
  { ...scene, title:'私聊', scope:'private', expected:['required','forbidden','forbidden'] },
  { ...scene, title:'公开通知' },
  { ...scene, title:'有人缺席', present:[true,true,false], expected:['required','required','forbidden'] },
  { ...scene, title:'隔轮追问', gap:6 },
  { ...scene, title:'隔轮追问 · 换一种追问', gap:6, query:'我该去几楼？' }
];

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ offline:true, reducedMotion:'reduce' });
  const errors = [];
  const stats = [];
  page.setDefaultTimeout(8000);
  page.on('pageerror', err=>errors.push(err.message));
  page.on('request', req=>{ if (/^https?:/.test(req.url())) errors.push(req.url()); });
  page.on('dialog', dialog=>dialog.accept());
  const $ = selector=>page.locator(selector);
  const click = selector=>$(selector).click();
  const idle = ()=>$('#verify[aria-busy="false"]').waitFor();

  // Treat the Node kernel as the reference and check the entire input field of
  // every actor, even on failed cases and cases other than the selected tab.
  async function check(step, policy, count, expected) {
    const { cases } = testDesign(probes.slice(0,count), policy, name);
    const rows = cases.flatMap(c=>c.result.rows);
    assert.equal(rows.length, count * 3);
    const pass = cases.filter(c=>c.result.status==='pass').length;
    const leak = rows.filter(r=>r.issues.includes('误收')).length;
    const miss = rows.filter(r=>r.issues.includes('漏发')).length;
    const entries = rows.reduce((n,r)=>n + r.entryCount, 0);
    const average = (entries / rows.length).toFixed(1);
    assert.deepEqual([pass,leak,miss,entries], expected, step);
    await idle();
    assert.deepEqual(await Promise.all(['total','leak','miss','size'].map(id=>$('#'+id).textContent())),
      [pass+' / '+count,leak+' 人次',miss+' 人次',average],step);
    for (const [i,c] of cases.entries()) {
      const tab = $('#tests button').nth(i);
      assert.equal(await tab.getAttribute('aria-label'),c.title+'，'+(c.result.status==='pass'?'通过':'失败'));
      await tab.click();
      for (const [j,row] of c.result.rows.entries()) {
        assert.equal(row.written,row.recorded);
        assert.equal(row.uncertain,false);
        const actor = $('#actors button').nth(j);
        await actor.click();
        const cells = await actor.locator(':scope > *').allTextContents();
        assert.deepEqual(cells,[scene.names[j],probes[i].expected[j]==='required'?'必须收到':'禁止收到',
          row.recorded?'已写入':'未写入',row.included?'有原话':'无原话',row.issues[0]??'通过']);
        const [reason,,...raw] = (await $('#actual').textContent()).split('\n');
        assert.equal(reason,'筛选依据　'+row.reason);
        assert.deepEqual(JSON.parse(raw.join('\n')),row.entries);
      }
    }
    stats.push({step,passed:pass+'/'+count,leak,miss,entries,actors:rows.length,average});
  }

  await page.goto(portable.href);
  await idle();
  await $('#statement').fill(scene.line);
  await $('#follow').fill(scene.query);
  await click('#generate');
  await idle();
  await click('#compare');
  await click('[aria-label="采用所有人"]');
  await check('所有人',{...base,audience:'shared'},4,[1,3,3,15]);
  await click('[data-value="speaker"]');
  await check('只给答话人',{...base,audience:'speaker'},4,[1,0,6,5]);
  await click('[data-value="scoped"]');
  await check('按在场与私聊',base,4,[3,0,3,12]);
  await click('#recall');
  await check('按提问召回',recall,4,[4,0,0,15]);
  await click('#challenge');
  await $('#dialog input').fill(probes[4].query);
  await click('#dialog .primary');
  await page.getByText('发现一条候选反例').waitFor();
  await click('#dialog .primary');
  await check('换问法并加入测试',recall,5,[4,0,3,21]);
  await click('#pin');
  await $('#dialog input').fill(pin.pins[0]);
  await click('#dialog .primary');
  await check('常驻词「答辩」',pin,5,[5,0,0,24]);
  await click('#suggest');
  await page.getByText('下一轮建议').waitFor();
  await click('#dialog .primary');
  await check('输出上限 1 条',final,5,[5,0,0,12]);

  await click('#save');
  await $('#dialog input').fill(name);
  await click('#dialog .primary');
  const download = page.waitForEvent('download');
  await page.getByText('导出方案与测试',{exact:true}).click();
  const exported = await fs.readFile(await (await download).path(),'utf8');
  const data = JSON.parse(exported);
  assert.deepEqual(data,{version:1,name,policy:final,tests:probes});
  await fs.mkdir(new URL('./',output),{recursive:true});
  try { await fs.writeFile(output,exported,{flag:'wx'}); }
  catch (error) {
    if (error.code !== 'EEXIST') throw error;
    assert.deepEqual(JSON.parse(await fs.readFile(output,'utf8')),data,'Existing example differs. Left it unchanged.');
  }
  await click('#close');
  await click('#new');
  await page.getByText('空白方案',{exact:true}).click();
  await idle();
  await click('#manage');
  await $('input[type=file]').setInputFiles(fileURLToPath(output));
  await $('#dialog').waitFor({state:'hidden'});
  await check('重新导入',final,5,[5,0,0,12]);
  assert.equal(await $('#name').textContent(),name);
  assert.deepEqual(errors,[]);
  console.table(stats);
} finally {
  await browser.close();
}
