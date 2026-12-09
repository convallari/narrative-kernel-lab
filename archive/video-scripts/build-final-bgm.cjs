// 主片带 BGM 合成：画面 + ASS 字幕；旁白 + 低音量背景音乐（淡入淡出）混合，输出 final-v3.mp4
const path = require('path');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const DIR = path.resolve(__dirname, '../output/final');
const BGM_VOL = 0.16;

const filter =
  "[0:v]ass=subtitles.ass[vout];" +
  "[1:a]aresample=48000,aformat=channel_layouts=mono[voice];" +
  "[2:a]aresample=48000,aformat=channel_layouts=mono,volume=" + BGM_VOL +
  ",afade=t=in:st=0:d=0.8,afade=t=out:st=88.4:d=1.6[bgm];" +
  "[voice][bgm]amix=inputs=2:normalize=0:duration=first:dropout_transition=0[aout]";

const args = [
  '-y',
  '-i', 'final-visual.mp4',
  '-i', 'voice/voice-track.wav',
  '-i', 'bgm.wav',
  '-filter_complex', filter,
  '-map', '[vout]', '-map', '[aout]',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
  '-shortest', 'final-v3.mp4',
];
execFileSync(FFMPEG, args, { cwd: DIR, stdio: 'inherit' });
console.log('FINAL_BGM_DONE', path.join(DIR, 'final-v3.mp4'));
