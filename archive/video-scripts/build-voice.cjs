// 构建旁白音轨：逐句 adelay 定位到对应镜头起始，amix 混合，严格对齐、不累积偏差
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const VOICE = path.resolve(__dirname, '../output/final/voice');
const WORK = path.resolve(__dirname, '../output/final/voice-work');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

const SR = 48000;
const LEAD = 0.15; // 镜头起始后多久起播

// 镜头净时长（与 build-visual 一致，合计 90）
const shotDur = [5.0, 6.2, 4.2, 5.5, 6.3, 5.9, 5.7, 5.8, 6.8, 6.1, 5.3, 7.7, 6.3, 5.1, 4.9, 3.2];

const texts = [
  'AI游戏里，你能靠一句话，骗过整个世界吗？',
  '普通的AI选择相信，因果链直接断裂；而它，选择验证。',
  '这是Narrative Kernel，一套从构建到裁决的叙事系统。',
  '用节点画布，像搭积木一样编排每个NPC的记忆与规则。',
  '现在进入故事：师父急病，这包药，必须在日落前送进城。',
  '守门人老周说，信是信，牌是牌，没有通行证，谁也不能进。',
  '商人钱多多把你拉到一旁，说两块银元，就带你走侧门。',
  '但开发者视图里看得清楚：这句私语，老周根本听不见。',
  '你谎称有通行证想骗开门，内核冻结提案、逐条校验、整笔驳回、原样回滚。',
  '世界记得每一件真正发生过的事，每条知识都有来源。',
  '每次原子提交生成一个修订节点，全程可追溯。',
  '老周为你作保，一个承诺被建立、被履行，门才真正打开。',
  '越权、失忆、违约，八种攻击全部拦下，错误码分毫不差。',
  '同样的选择，无论运行多少次，都通向同一个结果。',
  '构建、试玩、观察、记忆、溯源、对照，一个内核，全部闭环。',
  'The world remembers. Narrative Kernel.',
];

function probeDuration(video) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', video], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// 统一重编码每句
const norm = [];
for (let i = 1; i <= 16; i++) {
  const src = path.join(VOICE, `vo${String(i).padStart(2, '0')}.wav`);
  const out = path.join(WORK, `n${String(i).padStart(2, '0')}.wav`);
  execFileSync(FFMPEG, ['-y', '-i', src, '-ar', SR, '-ac', '1', '-c:a', 'pcm_s16le', out], { stdio: 'ignore' });
  norm.push(out);
}

// 计算每个镜头起始
const shotStart = [];
let acc = 0;
for (let i = 0; i < 16; i++) { shotStart.push(acc); acc += shotDur[i]; }

// 构建 adelay + amix 滤镜，同时生成字幕 cue
const delayFilters = [];
const mixLabels = [];
const cues = [];
for (let i = 0; i < 16; i++) {
  const d = probeDuration(norm[i]);
  const start = shotStart[i] + LEAD;
  const delayMs = Math.round(start * 1000);
  delayFilters.push(`[${i}:a]adelay=${delayMs}|${delayMs}[a${i}]`);
  mixLabels.push(`[a${i}]`);
  cues.push({ index: i + 1, start, end: start + d, text: texts[i] });
}
const filter = delayFilters.join(';') + ';' +
  `${mixLabels.join('')}amix=inputs=16:normalize=0:duration=longest:dropout_transition=0[aout]`;

const args = ['-y'];
norm.forEach(f => args.push('-i', f));
args.push('-filter_complex', filter, '-map', '[aout]', '-ar', SR, '-ac', '1',
  '-c:a', 'pcm_s16le', path.join(VOICE, 'voice-track.wav'));
execFileSync(FFMPEG, args, { stdio: 'ignore' });

fs.writeFileSync(path.resolve(__dirname, '../output/final/subtitles.json'), JSON.stringify(cues, null, 2));
console.log('VOICE_DONE trackSec=', probeDuration(path.join(VOICE, 'voice-track.wav')).toFixed(2), 'cues=', cues.length);
