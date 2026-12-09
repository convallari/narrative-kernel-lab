// 最终合成 V3：画面 + 音轨 + ASS 字幕，输出 final-v3.mp4
const path = require('path');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const V3 = path.resolve(__dirname, '../output/v3');
const args = [
  '-y',
  '-i', 'final-v3-visual.mp4',
  '-i', 'final-v3-audio.wav',
  '-vf', 'ass=subtitles-v3.ass',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
  '-shortest', 'final-v3.mp4',
];
execFileSync(FFMPEG, args, { cwd: V3, stdio: 'inherit' });
console.log('FINAL_V3_DONE', path.join(V3, 'final-v3.mp4'));