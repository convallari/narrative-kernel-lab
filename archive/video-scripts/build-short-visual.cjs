// 短版步骤1：4 镜头旁白统一 atempo 加速，按真实时长分配净时长（合计15s），Ken Burns + xfade 输出无声画面
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const ROOT = path.resolve(__dirname, '../output/short');
const CAP = path.resolve(__dirname, '../output/captures');
const WORK = path.join(ROOT, 'work');
const VSEG = path.join(ROOT, 'vseg');
fs.rmSync(WORK, { recursive: true, force: true });
fs.rmSync(VSEG, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });
fs.mkdirSync(VSEG, { recursive: true });

const TEMPO = 1.15;
const TOTAL = 15;
const T = 0.4;

// 镜头：画面源、Ken Burns 方向、原始旁白、字幕文案
const shots = [
  ['card-title.png', 'in', 's1.wav', '一句话，能骗过整个AI世界吗？'],
  ['contrast.png', 'in', 's2.wav', '普通AI选择相信，它选择验证。'],
  ['cinema-4-reject.png', 'in', 's3.wav', '越权提案，逐条校验，整笔驳回。'],
  ['card-logo.png', 'in', 's4.wav', 'Narrative Kernel，世界记得一切。'],
];

function probeDuration(file) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

// 1) 统一重编码 + atempo 加速
const d = [];
shots.forEach(([, , wav], i) => {
  const src = path.join(ROOT, 'voice', wav);
  const out = path.join(WORK, `n${i + 1}.wav`);
  execFileSync(FFMPEG, ['-y', '-i', src, '-ar', '48000', '-ac', '1',
    '-filter:a', `atempo=${TEMPO}`, '-c:a', 'pcm_s16le', out], { stdio: 'ignore' });
  d.push(probeDuration(out));
});
const D = d.reduce((a, b) => a + b, 0);
const buffer = (TOTAL - D) / shots.length;
const net = d.map(x => x + buffer);
console.log('spokeSum=', D.toFixed(2), 'bufferEach=', buffer.toFixed(3));

// 2) Ken Burns
net.forEach((dur, i) => {
  const [file, dir] = shots[i];
  const srcDur = dur + (i < shots.length - 1 ? T : 0);
  const frames = Math.round(srcDur * 25);
  const zExpr = dir === 'in'
    ? `min(1.0+on/${frames}*0.10,1.10)`
    : `max(1.10-on/${frames}*0.10,1.0)`;
  const vf =
    `scale=1280:720,setsar=1,` +
    `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
    `d=${frames}:s=1280x720:fps=25,format=yuv420p`;
  const out = path.join(VSEG, `v${i + 1}.mp4`);
  execFileSync(FFMPEG, ['-y', '-i', path.join(CAP, file), '-vf', vf, '-t', srcDur,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an', out], { stdio: 'ignore' });
});

// 3) xfade
const files = fs.readdirSync(VSEG).filter(f => f.endsWith('.mp4')).sort()
  .map(f => path.join(VSEG, f));
const durs = files.map(probeDuration);
const parts = [];
let acc = durs[0];
let prevLabel = '0:v';
for (let i = 1; i < files.length; i++) {
  const offset = acc - T;
  const label = i === files.length - 1 ? 'outv' : `w${i}`;
  parts.push(`[${prevLabel}][${i}:v]xfade=transition=fade:duration=${T}:offset=${offset.toFixed(3)}[${label}]`);
  prevLabel = label;
  acc += durs[i] - T;
}
const visualOut = path.join(ROOT, 'short-visual.mp4');
const args = ['-y'];
files.forEach(f => args.push('-i', f));
args.push('-filter_complex', parts.join(';'), '-map', '[outv]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p', '-r', '25', '-an', visualOut);
execFileSync(FFMPEG, args, { stdio: 'ignore' });

// 4) 写出时间轴供音频/字幕脚本使用
const starts = [];
let s = 0;
net.forEach(x => { starts.push(s); s += x; });
const timing = {
  net, starts, spoken: d, lead: buffer * 0.4,
  texts: shots.map(x => x[3]),
};
fs.writeFileSync(path.join(ROOT, 'short-timing.json'), JSON.stringify(timing, null, 2));
console.log('SHORT_VISUAL_DONE', visualOut, 'finalSec=', acc.toFixed(2), 'netSum=', net.reduce((a, b) => a + b, 0).toFixed(2));
