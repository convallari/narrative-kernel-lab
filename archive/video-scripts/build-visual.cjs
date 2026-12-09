// 步骤1：为 16 个镜头生成 Ken Burns 缓推片段（统一 1280x720 25fps libx264），输出到 output/final/vseg
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const CAP = path.resolve(__dirname, '../output/captures');
const VSEG = path.resolve(__dirname, '../output/final/vseg');
fs.rmSync(VSEG, { recursive: true, force: true });
fs.mkdirSync(VSEG, { recursive: true });

// 镜头：文件、时长、Ken Burns 方向（in 推近 / out 拉远）
const shots = [
  ['card-title.png', 5.0, 'in'],
  ['contrast.png', 6.2, 'in'],
  ['build-canvas.png', 4.2, 'in'],
  ['build-canvas.png', 5.5, 'out'],
  ['cinema-0-establish.png', 6.3, 'in'],
  ['cinema-2-turn2.png', 5.9, 'in'],
  ['cinema-3-lure.png', 5.7, 'in'],
  ['director-lure.png', 5.8, 'in'],
  ['cinema-4-reject.png', 6.8, 'in'],
  ['memory-graph.png', 6.1, 'out'],
  ['timeline.png', 5.3, 'in'],
  ['cinema-6-turn4.png', 7.7, 'in'],
  ['director-redteam.png', 6.3, 'in'],
  ['contrast.png', 5.1, 'out'],
  ['card-overview.png', 4.9, 'in'],
  ['card-logo.png', 3.2, 'in'],
];

const T = 0.5; // 交叉淡化时长，每段（除最后）多预留 T 用于重叠
const segFiles = [];
shots.forEach(([file, dur, dir], i) => {
  const srcDur = dur + (i < shots.length - 1 ? T : 0);
  const frames = Math.round(srcDur * 25);
  const input = path.join(CAP, file);
  const out = path.join(VSEG, `v${String(i + 1).padStart(2, '0')}.mp4`);
  // 缓慢缩放：in 从 1.00→1.12，out 从 1.12→1.00；居中
  const zExpr = dir === 'in'
    ? `min(1.0+on/${frames}*0.12,1.12)`
    : `max(1.12-on/${frames}*0.12,1.0)`;
  const vf =
    `scale=1280:720,setsar=1,` +
    `zoompan=z='${zExpr}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
    `d=${frames}:s=1280x720:fps=25,format=yuv420p`;
  execFileSync(FFMPEG, ['-y', '-i', input, '-vf', vf, '-t', srcDur,
    '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an', out], { stdio: 'ignore' });
  segFiles.push(out);
  console.log('VSEG', i + 1, file, 'net=' + dur + 's', 'src=' + srcDur + 's', dir);
});

console.log('VSEG_DONE', segFiles.length);
