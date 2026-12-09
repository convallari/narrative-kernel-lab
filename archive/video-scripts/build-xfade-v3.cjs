// xfade 把 16 个带预留片段交叉淡化，输出精确 90s 无声画面 final-v3-visual.mp4
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const USE = path.resolve(__dirname, '../output/v3/use');
const OUT = path.resolve(__dirname, '../output/v3/final-v3-visual.mp4');
const T = 0.4;

function probeDuration(file) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const files = fs.readdirSync(USE).filter(f => f.endsWith('.mp4')).sort()
  .map(f => path.join(USE, f));
const durs = files.map(probeDuration);

const parts = [];
let acc = durs[0];
let prev = '0:v';
for (let i = 1; i < files.length; i++) {
  const offset = acc - T;
  const label = i === files.length - 1 ? 'outv' : `w${i}`;
  parts.push(`[${prev}][${i}:v]xfade=transition=fade:duration=${T}:offset=${offset.toFixed(3)}[${label}]`);
  prev = label;
  acc += durs[i] - T;
}
const args = ['-y'];
files.forEach(f => args.push('-i', f));
args.push('-filter_complex', parts.join(';'), '-map', '[outv]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25', '-an', OUT);
execFileSync(FFMPEG, args, { stdio: 'ignore' });
console.log('XFADE_V3_DONE finalSec=', acc.toFixed(2));