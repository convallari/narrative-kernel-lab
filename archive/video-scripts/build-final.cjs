// 步骤3：合成最终成片 = 无声画面 + 旁白音轨 + ASS 字幕（H.264 + AAC），输出 final-v2.mp4
const path = require('path');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const DIR = path.resolve(__dirname, '../output/final');
const args = [
  '-y',
  '-i', 'final-visual.mp4',
  '-i', 'voice/voice-track.wav',
  '-vf', 'ass=subtitles.ass',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
  '-shortest', 'final-v2.mp4',
];
execFileSync(FFMPEG, args, { cwd: DIR, stdio: 'inherit' });
console.log('FINAL_DONE', path.join(DIR, 'final-v2.mp4'));
