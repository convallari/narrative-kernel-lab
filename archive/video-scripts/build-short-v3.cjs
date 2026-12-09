// 短版画面：4 片段（带 xfade 预留 T=0.4），静态卡片 4K 运镜、视频从原始片段截取，xfade 输出 15s
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const CAP = path.resolve(__dirname, '../output/captures');
const SEGDIR = path.resolve(__dirname, '../output/v3/seg');
const SHORT = path.resolve(__dirname, '../output/v3/short');
const WORK = path.join(SHORT, 'work');
fs.mkdirSync(WORK, { recursive: true });
const T = 0.4;

// 净时长合计 15
const clips = [
  { kind: 'static', src: 'card-title.png', net: 3.5, dir: 'in' },
  { kind: 'video', src: 'w5.mp4', net: 4.0 },
  { kind: 'video', src: 'w10.mp4', net: 4.5 },
  { kind: 'static', src: 'card-logo.png', net: 3.0, dir: 'in' },
];

const files = [];
clips.forEach((c, i) => {
  const isLast = i === clips.length - 1;
  const srcDur = c.net + (isLast ? 0 : T);
  const out = path.join(WORK, `c${i + 1}.mp4`);
  if (c.kind === 'video') {
    execFileSync(FFMPEG, ['-y', '-i', path.join(SEGDIR, c.src), '-t', srcDur,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25',
      '-pix_fmt', 'yuv420p', '-an', out], { stdio: 'ignore' });
  } else {
    const frames = Math.round(srcDur * 25);
    const z = `min(1.02+on/${frames}*0.08,1.10)`;
    const vf =
      `scale=3840:2160:flags=lanczos,setsar=1,` +
      `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
      `d=${frames}:s=3840x2160:fps=25,scale=1280:720:flags=lanczos,format=yuv420p`;
    execFileSync(FFMPEG, ['-y', '-i', path.join(CAP, c.src), '-vf', vf, '-t', srcDur,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an', out], { stdio: 'ignore' });
  }
  files.push(out);
});

// xfade
function probe(file) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}
const durs = files.map(probe);
const parts = [];
let acc = durs[0];
let prev = '0:v';
for (let i = 1; i < files.length; i++) {
  const label = i === files.length - 1 ? 'outv' : `x${i}`;
  parts.push(`[${prev}][${i}:v]xfade=transition=fade:duration=${T}:offset=${(acc - T).toFixed(3)}[${label}]`);
  prev = label;
  acc += durs[i] - T;
}
const outVisual = path.join(SHORT, 'short-visual.mp4');
const args = ['-y'];
files.forEach(f => args.push('-i', f));
args.push('-filter_complex', parts.join(';'), '-map', '[outv]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25', '-an', outVisual);
execFileSync(FFMPEG, args, { stdio: 'ignore' });
console.log('SHORT_VISUAL_DONE sec=', acc.toFixed(2));