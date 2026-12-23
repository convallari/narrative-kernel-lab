import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
process.env.NARRATIVE_LAB_DATA=await fs.mkdtemp(path.join(os.tmpdir(),'kernel-lab-review-'));
delete process.env.NARRATIVE_MODEL_KEY;
const {createLabServer}=await import('../src/lab/server.ts');
const {server}=await createLabServer();
const browser=await chromium.launch();
const errors=[];
try {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  for(const offline of [true,false]){
    const page=await browser.newPage({offline,viewport:{width:1366,height:820},deviceScaleFactor:1.5});
    page.setDefaultTimeout(30000);
    page.on('pageerror',e=>errors.push(e.message));
    if(offline)page.on('request',r=>{if(/^https?:/.test(r.url()))errors.push(r.url());});
    page.on('dialog',d=>d.accept());
    const $=s=>page.locator(s), click=s=>$(s).click(), fill=(s,v)=>$(s).fill(v);
    const wait=async n=>{await $('#verify[aria-busy=false]').waitFor();assert.equal(await $('#total').textContent(),n);};
    const capture=async (sel,name)=>{
      if(!offline&&process.argv.includes('--capture')){
        await page.mouse.move(2,2);await $(sel).screenshot({path:'output/workbench/'+name+'.png'});
      }
    };
    await page.goto(offline?new URL('../output/release/Kernel-Lab.html',import.meta.url).href:'http://127.0.0.1:'+server.address().port+'/designer');
    await fill('#statement','答辩改到图书馆三楼。');await fill('#follow','答辩在哪儿？');
    await click('#generate');await wait('3 / 4');
    await click('[data-value=shared]');await wait('1 / 4');
    await click('[data-value=speaker]');await wait('1 / 4');
    await click('#delta');await $('.results').waitFor();
    assert.match(await $('.review h3').innerText(),/修复 1 条，新增失败 1 条/);
    await capture('#dialog','swap');await click('#close');
    await click('[data-value=scoped]');await wait('3 / 4');
    await click('#recall');await wait('4 / 4');
    await click('#tests button:last-child');await click('#challenge');
    await click('#dialog .actions .plain');assert.ok(await $('#dialog input').inputValue());
    await fill('#dialog input','我该去几楼？');await click('#dialog .primary');
    await page.getByText('发现一条候选反例').waitFor();await click('#dialog .primary');await wait('4 / 5');
    await click('#pin');await fill('#dialog input','答辩');await click('#dialog .primary');await wait('5 / 5');
    await $('#limit').selectOption('1');await wait('5 / 5');
    await click('#save');await fill('#dialog input','上限 1 条');await click('#dialog .primary');
    await page.getByText('继续编辑',{exact:true}).click();
    await click('#edit');await click('#intervening summary');
    await fill('[name=messages]','答辩需要带学生证。');await capture('#dialog','edit');await click('#test-form .primary');
    await $('#dialog').waitFor({state:'hidden'});await wait('4 / 5');
    await click('#strip button:nth-of-type(2)');assert.match(await $('#strip').innerText(),/学生证/);
    assert.match(await $('#why').innerText(),/超出输出上限/);
    await capture('#detail','compete');await $('#limit').selectOption('2');await wait('5 / 5');
    await click('#manage');await page.getByText('与当前对比',{exact:true}).first().click();
    await $('.results').waitFor();assert.match(await $('.review h3').innerText(),/修复 1 条，新增失败 0 条/);
    await capture('#dialog','compare');
    await click('.actor-changes summary');
    assert.equal(await $('.actor-changes p').count(),3);
    assert.match(await $('.actor-changes').innerText(),/漏发 → 正确带入/);
    for(const width of [375,390,768,960,1280,1440]){
      await page.setViewportSize({width,height:840});
      assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#dialog').scrollWidth<=document.querySelector('#dialog').clientWidth+1),'overflow '+width);
    }
    const downloading=page.waitForEvent('download');
    await page.getByText('导出对比记录').click();
    const report=JSON.parse(await fs.readFile(await (await downloading).path(),'utf8'));
    assert.equal(report.cases[4].test.messages[0],'答辩需要带学生证。');
    assert.equal(report.before.stats.pass,4);assert.equal(report.after.stats.pass,5);
    await page.getByText('使用对照规则').click();await wait('4 / 5');
    await click('#undo');await wait('5 / 5');await page.close();
    console.log(offline?'offline':'full','comparison, intervention, history, data export and widths passed');
  }
  assert.deepEqual(errors,[]);
}finally{await browser.close();server.closeAllConnections();server.close();}
