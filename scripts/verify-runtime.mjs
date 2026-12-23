import {chromium} from 'playwright';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const capture=process.argv.includes('--capture'),output=path.resolve('output/runtime-review');
const data=await fs.mkdtemp(path.join(os.tmpdir(),'kernel-rt-'));
process.env.NARRATIVE_LAB_DATA=data;
delete process.env.NARRATIVE_MODEL_KEY;
const {createLabServer}=await import('../src/lab/server.ts');
const {server}=await createLabServer();
await new Promise(r=>server.listen(0,'127.0.0.1',r));
const b=await chromium.launch();
try{
  const page=await b.newPage({baseURL:'http://127.0.0.1:'+server.address().port,viewport:{width:1440,height:900}});
  const errors=[];
  page.on('pageerror',e=>{console.error(e);errors.push(e.message);});
  page.on('dialog',d=>d.accept());
  page.on('response',r=>{if(r.status()>=400)console.log(r.url().split('?')[0],r.status());});
  page.setDefaultTimeout(5500);
  const $=s=>page.locator(s),click=s=>$(s).click(),tab=t=>click(`[data-tab="${t}"]`),wait=()=>$('#send:enabled').waitFor();
  const shot=async name=>{
    if(!capture)return;
    await fs.mkdir(output,{recursive:true});await page.waitForTimeout(450);
    await page.screenshot({path:path.join(output,name+'.png'),animations:'disabled'});
    for(const [key,selector] of Object.entries({fork:'#modal',play6:'#scene',play13:'#scene',commit:'#graph',studio:'#scene',actor6:'.inspector',end:'.inspector'})){
      if(name===key)await $(selector).screenshot({path:path.join(output,name+'-detail.png'),animations:'disabled'});
    }
  };
  await page.goto('/');await wait();await shot('studio');
  console.log(await $('#choices').innerText(),await $('#drawer').innerText());
  assert.equal(await $('#revision').textContent(),'r0');
  assert.ok(await $('#network button').count()>3);
  await page.setViewportSize({width:1366,height:768});await shot('small');
  await page.setViewportSize({width:390,height:850});await shot('phone');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390);
  await page.setViewportSize({width:1440,height:900});
  await click('#fork');await click('#run-pair');
  await $('#apply-a').waitFor();await shot('fork');
  assert.match(await $('#branches').innerText(),/ITEM_NOT_HELD/);
  assert.equal(await $('#revision').textContent(),'r0');
  const second=$('#branches article').last();
  await second.locator('summary').first().click();
  await second.locator('select').first().selectOption('shen');
  await second.locator('.rewrite').click();
  assert.equal(await $('#apply-a').count(),0);
  await click('#run-pair');await $('#apply-b').waitFor();
  await $('#input-a').evaluate(e=>{e.value='{}';e.dispatchEvent(new Event('input'));});
  assert.equal(await $('#apply-a').count(),0);
  await click('#close');await click('#fork');await click('#run-pair');await click('#apply-a');await wait();await shot('commit');
  assert.equal(await $('#revision').textContent(),'r1');
  await tab('world');await shot('inventory');
  await tab('history');await page.getByText('回到 r0',{exact:true}).click();await wait();
  assert.equal(await $('#revision').textContent(),'r0');
  await $('#input').fill('直接结案吧');await click('#send');await wait();await shot('reject');
  assert.match(await $('#drawer').innerText(),/未通过/);
  assert.equal(await $('#revision').textContent(),'r0');
  await $('#network button').first().click();await shot('node');
  await tab('world');await $('#actor-list button').first().click();await shot('actor');
  await $('#drawer button').filter({hasText:'私聊'}).first().click();
  await $('#input').fill('你好');await click('#send');await wait();await shot('private');
  assert.equal(await $('#revision').textContent(),'r1');
  await tab('history');await page.getByText('回到 r0',{exact:true}).click();await wait();
  for(let i=1;i<=13;i++){
    const action=$('[data-action="scene"]').first();
    console.log(i,await action.textContent(),await $('#revision').textContent());
    await action.click();await wait();
    if([2,6,9,13].includes(i)){await tab('world');await shot('play'+i);}
    if(i===6){await click('.person');await shot('actor6');}
    if(i===13)await shot('end');
  }
  assert.match(await $('#drawer').innerText(),/7\s*\/\s*7/);
  if(capture)for(const name of ['world','kernel-lab','stage']){
    await page.goto('/'+name);await page.waitForTimeout(850);await shot(name);
  }
  assert.deepEqual(errors,[]);
  console.log('Verified runtime studio, branching, private turn, restore and 7/7 plot.');
}finally{
  await b.close();server.closeAllConnections();server.close();await fs.rm(data,{recursive:true,force:true});
}
