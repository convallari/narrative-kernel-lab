/** Export the three guided examples with built-in fixture data only. No local project or API settings. */
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { buildContrast } from '../src/kernel/contrast.ts';
import { buildCinema } from '../src/kernel/cinema.ts';
import { buildHearingDemo } from '../src/kernel/hearing-demo.ts';
import { builtinCases } from '../src/experiments/dialogue-suite.ts';
import { strategies, preset, runSuite } from '../src/experiments/dialogue-regression.ts';
import { checkMemory, sampleWorld } from '../src/kernel/memory-check.ts';
import { floatingLanternSpec } from '../src/kernel/floating-lantern-spec.ts';
import { defaultArchitectureBlueprint } from '../src/core/self-hosted-arch.ts';

const app = new URL('../apps/lab-web/', import.meta.url);
const read = name => fs.readFile(new URL(name, app), 'utf8');
const [html, code, theme, css] = await Promise.all(['check.html','check.js','nav.css','check.css'].map(read));
const reports = {
  '/api/kernel/contrast': buildContrast(),
  '/api/kernel/cinema': buildCinema(),
};
for (const mode of ['private','public','witness']) {
  const report = checkMemory(sampleWorld(mode), floatingLanternSpec, defaultArchitectureBlueprint(), 'event.check', '你还记得那天的事吗？');
  reports['/api/arch/memory-check?sample=' + mode] = { ...report, sample: mode };
}
const files = ['char-ming.png', 'char-alu.png', 'char-ying.png', 'char-jin.png', 'char-shen.png', 'scene-lantern-altar.jpg', 'scene-bridge.jpg'];
const assets = {};
for (const name of files) {
  const bytes = await fs.readFile(new URL('assets/' + name, app));
  assets[name] = 'data:image/' + (name.endsWith('.jpg') ? 'jpeg' : 'png') + ';base64,' + bytes.toString('base64');
}
const json = obj => JSON.stringify(obj).replaceAll('<', '\\u003c');
const guide = code.slice(code.indexOf('const $ ='),code.indexOf('const route ='))
  + code.slice(code.indexOf('function runGuide('),code.indexOf('let sample ='));
const body = html.slice(html.indexOf('<body>'),html.indexOf('</main>'))
  .replace(/<nav class="app-nav".*?<\/nav>/,'')
  .replace('<div class="header-actions"></div>', '<div class="header-actions">离线互动演示</div>')
  .replace('id="welcome" hidden', 'id="welcome"')
  .replace(/ src="\/assets\/[^"]+"/g,'')
  .replace(/<a id="back-home".*?<\/a>/,'')
  .replace('互动示例 · 不影响试玩进度','互动示例 · 无需联网')
  .replace('结果由本地规则计算。本次演示不会改动你的对局。','结果取自默认规则的运行记录。离线版仅供体验。');
if (!guide.includes('function runGuide') || !body.includes('id="change"')) throw new Error('Guide entry missing');
const content = `<!DOCTYPE html><html lang="zh-CN" data-theme="dark"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:">
<title>Kernel Lab · AI 剧情实验室</title>
<style>${theme}\n${css.replaceAll("url('/assets/scene-lantern-altar.jpg')","none")}
.k-header .header-actions {color:var(--text-2);font-size:13px}
.offline-note {margin-top:24px;border-top:1px solid var(--line);padding-top:18px}
</style></head>${body}
<p class="offline-note">这三个例子展示了游戏如何检查剧情顺序、区分角色知道的事、追踪承诺。台词为预设示意。要编辑自己的故事，请在电脑上的 narrative-kernel-lab 文件夹内双击 Start-Kernel-Lab.cmd。</p>
</main>
<script>
${guide}
const reports = ${json(reports)};
const assets = ${json(assets)};
runGuide(async path => reports[path], name => assets[name], true);
</script></body></html>`;
const out = new URL('../output/Kernel-Lab-Demo.html',import.meta.url);
await fs.mkdir(new URL('.',out),{recursive:true});
await fs.writeFile(out,content);
console.log(fileURLToPath(out), content.length);

// Build the public walkthrough from the fixtures, without embedding the live session.
const main = html.slice(html.indexOf('  <main id="home"'),html.indexOf('    <section class="current-run"'))
  .replace('href="/regression?suite=all"','href="#regression"')
  .replace('运行 16 条回归测试','查看 16 条回归测试')
  .replace('id="home" hidden','id="home"')
  .replace('href="/?guide"','href="#welcome"')
  .replace('切换场合不会改变试玩进度。','离线回放默认规则的运行结果，无需联网。') + '</main>';
const demo = code.slice(code.indexOf('function showHearingDemo('),code.indexOf('let scanVersion'));
if (!demo.includes('function showHearingDemo') || !main.includes('id="cast"') || main.includes('current-run')) {
  throw new Error('Showcase entry missing');
}
const [regPage,regStyle,regJs]=await Promise.all(['regression.html','regression.css','regression.js'].map(read));
const tests=runSuite(builtinCases(),strategies.map(v=>({...v,arch:preset(v.id)})));
if(tests.cases.length!==16||tests.cases.some(c=>c.results[2].status!=="pass"))throw new Error("Unexpected default results");
const area=regPage.slice(regPage.indexOf('<main id="regression"'),regPage.indexOf('</main>')+7)
  .replace(/<a class="online".*?<\/a>/,'<a href="#home">↑ 回到角色记忆对照</a>')
  .replace(/<div class="bottom-links online">.*?<\/div>/,'<span id="open-arch" hidden></span>')
  .replace('离线规则测试 · 重放','离线回放 · 构建时重放');
const runCode=regJs.slice(regJs.indexOf('const $ ='))
  .replace('const offline = null;',()=> 'const offline = '+json(tests)+';')
  .replace("offline||await labApi('/api/regression/options')","offline")
  .replace("else report=await labApi('/api/regression/run',params);","else throw new Error('缺少离线结果');")
  .replace("$('open-arch').href='/kernel-lab?tab=ab';",'');
if(!area.includes('id="plans"')||runCode.includes('labApi('))throw new Error('Missing offline test page');
const showcase = content
  .replace('</style>',()=>regStyle+'\n#regression {scroll-margin-top:12px;border-top:1px solid var(--line)} </style>')
  .replace('</script></body>',()=>'</script><script>\n(()=>{\n'+runCode+'\n})();\n</script></body>')
  .replace('</style>', '#welcome {scroll-margin-top:12px; border-top:1px solid var(--line);padding-top:24px} .k-header {grid-template-columns:1fr auto} </style>')
  .replace('<main id="welcome"', () => main+'\n'+area+'\n  <main id="welcome"')
  .replace('<h1>互动示例</h1>','<h1>更多互动案例</h1>')
  .replace('<div class="welcome-head">','<a id="back-home" href="#home">↑ 回到角色记忆对照</a><div class="welcome-head">')
  .replace(/<a href="\/\?memory=private".*?<\/a>/,'<span id="see-actors" hidden></span>')
  .replace(/<p class="offline-note">.*?<\/p>/,'<p class="offline-note">在完整测试台中，策划可以直接试玩，按回合检查谁听过哪句话，导出检查结果。开发者可以对照角色的输入，排查记忆写入和检索规则。</p>')
  .replace('runGuide(async path', () => demo+'\nshowHearingDemo('+json(buildHearingDemo())+', name => assets[name]);\n'+
    "const header = document.querySelector('.k-header');\n"+
    "new ResizeObserver(() => document.documentElement.style.setProperty('--lab-header-height',header.offsetHeight+'px')).observe(header);\n"+
    'runGuide(async path');
if (/sk-(?:ws|sp)-|127\.0\.0\.1|private\/lab|session-v1|\/api\/kernel\/state/.test(showcase)) throw new Error('Unexpected live data');
const share = new URL('Kernel-Lab-Showcase.html',out);
await fs.writeFile(share,showcase);
console.log(fileURLToPath(share),showcase.length);
