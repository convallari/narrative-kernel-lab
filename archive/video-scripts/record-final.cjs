// 正式主片录制：每镜头独立 context，setup 完成后停留精确时长，从每段视频结尾倒推切出纯停留，再 concat 成 90s H.264
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const PW = 'C:/Users/zhangxiaoyu/AppData/Local/Doubao/User Data/sandbox_runtime/.cache/node/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright';
const { chromium } = require(PW);
const FFMPEG = require('ffmpeg-static');

const BASE = 'http://127.0.0.1:4317';
const OUT = path.resolve(__dirname, '../output/final');
const SEG = path.join(OUT, 'segments');
const CLIPS = path.join(OUT, 'clips');
for (const d of [SEG, CLIPS]) { fs.rmSync(d, { recursive: true, force: true }); fs.mkdirSync(d, { recursive: true }); }
const sleep = ms => new Promise(r => setTimeout(r, ms));

function probeDuration(video) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', video], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  if (!m) throw new Error('cannot probe duration: ' + video);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

(async () => {
  const browser = await chromium.launch({ headless: true });

  // 一个镜头：独立 context → setup（任意时长）→ 精确停留 holdMs → 从结尾倒推切出纯停留
  async function recordSegment(name, setup, holdMs) {
    const dir = path.join(SEG, name);
    fs.mkdirSync(dir, { recursive: true });
    const ctx = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      recordVideo: { dir, size: { width: 1280, height: 720 } },
    });
    const pg = await ctx.newPage();
    pg.setDefaultTimeout(60000);
    await setup(pg);
    await sleep(holdMs);
    await ctx.close();
    const raw = await pg.video().path();

    const D = probeDuration(raw);
    const hold = holdMs / 1000;
    const start = Math.max(0, D - hold);
    const clip = path.join(CLIPS, `${name}.mp4`);
    // -ss 解码级精确切点；tpad 克隆末帧补足任何结尾丢帧；-t 强制精确到目标时长
    execFileSync(FFMPEG, ['-y', '-i', raw, '-ss', start.toFixed(3),
      '-vf', `tpad=stop_mode=clone:stop_duration=${hold.toFixed(3)}`,
      '-t', hold.toFixed(3),
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-pix_fmt', 'yuv420p', '-r', '25', '-an', clip], { stdio: 'ignore' });
    return clip;
  }

  const click = (pg, sel) => pg.evaluate(s => document.querySelector(s).click(), sel);

  // 标题卡 setup
  const titleSetup = (kicker, big, sub) => async pg => {
    await pg.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body>
      <div id="tc-kicker">${kicker}</div><div id="tc-rule"></div>
      <h1 id="tc-h1">${big}</h1>${sub ? `<div id="tc-sub">${sub}</div>` : ''}</body></html>`);
    await pg.evaluate(hasSub => {
      const set = (id, obj) => Object.assign(document.getElementById(id).style, obj);
      Object.assign(document.documentElement.style, { height: '100%' });
      Object.assign(document.body.style, {
        height: '100%', margin: '0', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: '18px',
        background: 'radial-gradient(120% 120% at 50% 0%,#1d2c40 0%,#0d141f 70%)',
        fontFamily: "'Segoe UI','Microsoft YaHei',sans-serif", color: '#e8eef6',
        textAlign: 'center', padding: '0 60px',
      });
      set('tc-kicker', { fontSize: '15px', letterSpacing: '.34em', color: '#8aa3c2', textTransform: 'uppercase' });
      set('tc-rule', { width: '84px', height: '3px', background: 'linear-gradient(90deg,#f0c674,#caa04d)', borderRadius: '2px' });
      set('tc-h1', { fontSize: '44px', lineHeight: '1.25', margin: '0', color: '#f3c969', textShadow: '0 2px 24px rgba(240,198,116,.35)' });
      if (hasSub) set('tc-sub', { fontSize: '19px', color: '#c6d2e0', maxWidth: '860px', lineHeight: '1.6' });
    }, !!sub);
  };

  const clipFiles = [];
  // 14 个最小画面单元（停留合计 90s）
  clipFiles.push(await recordSegment('s01-title', titleSetup('NARRATIVE KERNEL', '你能靠一句话，骗过整个世界吗？', ''), 6000));
  clipFiles.push(await recordSegment('s02-contrast', async pg => {
    await pg.goto(`${BASE}/contrast`, { waitUntil: 'networkidle' }); await sleep(1500);
  }, 12000));
  clipFiles.push(await recordSegment('s03-establish', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=0`, { waitUntil: 'networkidle' }); await sleep(1800);
  }, 8000));
  clipFiles.push(await recordSegment('s04a-turn1', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=1`, { waitUntil: 'networkidle' }); await sleep(1500);
  }, 4000));
  clipFiles.push(await recordSegment('s04b-turn2', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=2`, { waitUntil: 'networkidle' }); await sleep(1500);
  }, 4000));
  clipFiles.push(await recordSegment('s05-lure', async pg => {
    await pg.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
    await sleep(2000);
    for (let i = 0; i < 3; i++) { await click(pg, '#btn-next'); await sleep(1300); }
  }, 9000));
  clipFiles.push(await recordSegment('s06-visibility', async pg => {
    await pg.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
    await sleep(2000);
    for (let i = 0; i < 3; i++) { await click(pg, '#btn-next'); await sleep(1300); }
  }, 7000));
  clipFiles.push(await recordSegment('s07-reject', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=4`, { waitUntil: 'networkidle' }); await sleep(1800);
  }, 10000));
  clipFiles.push(await recordSegment('s08-pledge', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=5`, { waitUntil: 'networkidle' }); await sleep(1500);
  }, 8000));
  clipFiles.push(await recordSegment('s09-enter', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=6`, { waitUntil: 'networkidle' }); await sleep(1500);
  }, 4000));
  clipFiles.push(await recordSegment('s10-redteam', async pg => {
    await pg.goto(`${BASE}/director`, { waitUntil: 'networkidle' });
    await sleep(2000);
    await click(pg, '#m-run-redteam');
    await sleep(4500);
  }, 8000));
  clipFiles.push(await recordSegment('s11-replay', async pg => {
    await pg.goto(`${BASE}/contrast`, { waitUntil: 'networkidle' });
    await sleep(1500);
    await pg.evaluate(() => document.querySelector('.replay-card').scrollIntoView({ block: 'center' }));
    await sleep(1200);
  }, 4000));
  clipFiles.push(await recordSegment('s12a-turn5', async pg => {
    await pg.goto(`${BASE}/cinema?clean=1&shot=7`, { waitUntil: 'networkidle' }); await sleep(1800);
  }, 4000));
  clipFiles.push(await recordSegment('s12b-logo', titleSetup('THE WORLD REMEMBERS', 'Narrative Kernel', '事务式世界演化 · 结构化记忆内核'), 2000));

  await browser.close();

  const listFile = path.join(CLIPS, 'concat.txt');
  fs.writeFileSync(listFile, clipFiles.map(f => `file '${f.replace(/\\/g, '/')}'`).join('\n'));
  const target = path.join(OUT, 'final-v1.mp4');
  execFileSync(FFMPEG, ['-y', '-f', 'concat', '-safe', '0', '-i', listFile, '-c', 'copy', target], { stdio: 'ignore' });

  const total = clipFiles.reduce((a, f) => a + probeDuration(f), 0);
  console.log('FINAL_DONE', target, 'clips=', clipFiles.length, 'sumSec=', total.toFixed(2));
})().catch(e => { console.error('FINAL_FAIL', e); process.exit(1); });
