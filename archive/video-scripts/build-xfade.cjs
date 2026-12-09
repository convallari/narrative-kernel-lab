// 步骤2：用 xfade 把 16 个 Ken Burns 片段交叉淡化，输出精确 90s 无声画面
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const VSEG = path.resolve(__dirname, '../output/final/vseg');
const OUT = path.resolve(__dirname, '../output/final/final-visual.mp4');
const T = 0.5;

function probeDuration(video) {
  let out = '';
  try { execFileSync(FFMPEG, ['-i', video], { stdio: ['ignore', 'ignore', 'pipe'] }); }
  catch (e) { out = e.stderr.toString(); }
  const m = out.match(/Duration: (\d+):(\d+):([\d.]+)/);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

const files = fs.readdirSync(VSEG).filter(f => f.endsWith('.mp4')).sort()
  .map(f => path.join(VSEG, f));
const durs = files.map(probeDuration);

// 构建 xfade 链与 offset
const parts = [];
let acc = durs[0];
let prevLabel = '0:v';
for (let i = 1; i < files.length; i++) {
  const offset = acc - T;
  const label = i === files.length - 1 ? 'outv' : `w${i}`;
  parts.push(
    `[${prevLabel}][${i}:v]xfade=transition=fade:duration=${T}:offset=${offset.toFixed(3)}[${label}]`
  );
  prevLabel = label;
  acc += durs[i] - T;
}

const args = ['-y'];
files.forEach(f => args.push('-i', f));
args.push('-filter_complex', parts.join(';'), '-map', '[outv]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25', '-an', OUT);
execFileSync(FFMPEG, args, { stdio: 'ignore' });

console.log('XFADE_DONE', OUT, 'finalSec=', acc.toFixed(2));
