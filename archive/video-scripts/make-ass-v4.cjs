// V4 生成 ASS 字幕：模块标题（金色顶部）+ 旁白逐句（底部，按字数比例分配时间）
// 镜头起始时间从画面时间轴读取（不再硬编码）；旁白窗口跟随真实配音时长。
const path = require('path');
const fs = require('fs');

const ROOT = path.resolve(__dirname, '../output/v4');
const WORK = path.join(ROOT, 'build');
const LEAD = 0.15;

const timeline = JSON.parse(fs.readFileSync(path.join(WORK, 'timeline.json'), 'utf8'));
const startOf = Object.fromEntries(timeline.map((t) => [t.shot, t.start]));

// 镜头：配音时长、模块标题、旁白短句
const meta = [
  { shot: 1, v: 9.00, title: '封条完好 · 银匣已空', lines: [
    '水乡浮灯驿，修桥的灯银当众封进银匣。',
    '动工前夜，封条完好——匣子却空了。'] },
  { shot: 2, v: 7.00, title: '灯银罗生门', lines: [
    '五人各执一词，心灯都偏向自己。',
    '这样的罗生门，靠会失忆、会改口的聊天模型，破不了。'] },
  { shot: 3, v: 9.80, title: 'Build · 给世界立法', lines: [
    '它需要一个真正算数的世界。',
    '浮灯驿的地点、角色、物品、场景与规则，由创作者像立法一样定义，每处改动即时校验。'] },
  { shot: 4, v: 10.10, title: 'Kernel Lab · 用画布构建内核', lines: [
    '而承载破案的内核，在 Kernel Lab 被画成一张图：',
    '投影、提示词、模型、解析、八条校验逐节点可调，唯独原子提交焊死不可关。'] },
  { shot: 5, v: 9.30, title: '自由在输入 · 可靠在因果', lines: [
    '你是公断人。',
    '私下套话，旁人听不见；拿出碎银、残片当面对质、点灯核对承诺。',
    '空口指控被内核当场驳回，合法证据才原子提交。'] },
  { shot: 6, v: 6.18, title: 'Director · 可审计 · 可复现', lines: [
    '每一步都可审计：真实修订号、世界事实、承诺与事件，',
    '全程只读、可复现、可回归。'] },
  { shot: 7, v: 8.38, title: 'Memory · 结构化记忆 · 视角隔离', lines: [
    '每个角色带着自己的记忆活着：',
    '切到他的视角，只看得到他真正经历、听来的事，每条都能追溯到来源事件。'] },
  { shot: 8, v: 8.60, title: 'Timeline · 修订节点 · 全链路可回看', lines: [
    '整个世界有一条确定的时间线：',
    '每次原子提交生成一个修订节点，承诺卡片、世界事实，每笔变更都可展开、可回看。'] },
  { shot: 9, v: 8.80, title: 'The world remembers. And it counts.', lines: [
    '真相不是一个贼，而是善意、私心与误会的连锁——结局由你的证据链决定。',
    '让 NPC 活过，让世界算数。'] },
];

function tcs(sec) {
  sec = Math.max(0, sec);
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.floor((sec - Math.floor(sec)) * 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Narration, Microsoft YaHei, 40, &H00FFFFFF, &H000000FF, &H00101010, &H64000000, 0, 0, 0, 0, 100, 100, 0, 0, 1, 2.4, 1, 2, 90, 90, 52, 1
Style: Module, Microsoft YaHei, 46, &H0074C6F0, &H000000FF, &H00101010, &H00000000, 1, 0, 0, 0, 100, 100, 1, 0, 1, 2, 0, 8, 80, 60, 1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

const events = [];
const lastShot = meta[meta.length - 1].shot;
for (const m of meta) {
  const start = startOf[m.shot];
  const vStart = start + LEAD;
  const vEnd = vStart + m.v;
  // 模块标题：镜头前 2.6s；末镜原生卡片已含品牌英文，跳过避免重复
  if (m.shot !== lastShot) {
    const titleEnd = start + 2.6;
    events.push(`Dialogue: 1,${tcs(start + 0.12)},${tcs(titleEnd)},Module,,0,0,0,,{\\fad(250,250)}${m.title}`);
  }
  // 旁白按字数比例分配
  const weights = m.lines.map((l) => Math.max(1, l.replace(/[，。：；、——\s]/g, '').length));
  const wsum = weights.reduce((a, b) => a + b, 0);
  let cur = vStart;
  m.lines.forEach((line, i) => {
    const dur = (m.v * weights[i]) / wsum;
    let end = cur + dur;
    if (i === m.lines.length - 1) end = vEnd;
    events.push(`Dialogue: 0,${tcs(cur)},${tcs(end - 0.03)},Narration,,0,0,0,,${line}`);
    cur = end;
  });
}

const ass = header + events.join('\n') + '\n';
fs.writeFileSync(path.join(ROOT, 'subtitles-v4.ass'), ass);
console.log('ASS 生成:', events.length, '条事件 ->', path.join(ROOT, 'subtitles-v4.ass'));
