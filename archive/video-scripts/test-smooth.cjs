// 平滑运镜验证：对比旧 720p 直接 zoompan（抖）vs 4K 超分 zoompan 再缩回 720p（平滑）
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const CAP = path.resolve(__dirname, '../output/captures');
const OUT = path.resolve(__dirname, '../output/test-smooth');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });

const input = path.join(CAP, 'build-canvas.png');
const frames = 125; // 5s @25

// 旧：720p 直接 zoompan
const oldVf =
  `scale=1280:720,setsar=1,zoompan=z='min(1.0+on/${frames}*0.12,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
  `d=${frames}:s=1280x720:fps=25,format=yuv420p`;
execFileSync(FFMPEG, ['-y', '-i', input, '-vf', oldVf, '-t', '5',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an',
  path.join(OUT, 'old.mp4')], { stdio: 'ignore' });

// 新：先放大到 4K，在 4K 上 zoompan，再缩回 720p
const newVf =
  `scale=3840:2160:flags=lanczos,setsar=1,` +
  `zoompan=z='min(1.0+on/${frames}*0.12,1.12)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
  `d=${frames}:s=3840x2160:fps=25,scale=1280:720:flags=lanczos,format=yuv420p`;
execFileSync(FFMPEG, ['-y', '-i', input, '-vf', newVf, '-t', '5',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an',
  path.join(OUT, 'new.mp4')], { stdio: 'ignore' });

// 各抽连续 3 帧（第 40/41/42 帧）便于对比稳定性
for (const name of ['old', 'new']) {
  for (const fr of [40, 41, 42]) {
    execFileSync(FFMPEG, ['-y', '-i', path.join(OUT, `${name}.mp4`),
      '-vf', `select=eq(n\\,${fr})`, '-frames:v', '1',
      path.join(OUT, `${name}-f${fr}.png`)], { stdio: 'ignore' });
  }
}
console.log('SMOOTH_TEST_DONE', OUT);
