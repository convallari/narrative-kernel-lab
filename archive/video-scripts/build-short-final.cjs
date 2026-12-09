// 短版步骤2：加速旁白 adelay 定位 + amix，生成 ASS，合成 15s 社媒短版 short-v1.mp4
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const ROOT = path.resolve(__dirname, '../output/short');
const WORK = path.join(ROOT, 'work');
const tm = JSON.parse(fs.readFileSync(path.join(ROOT, 'short-timing.json'), 'utf8'));
const { starts, spoken, texts, lead } = tm;

// 1) 音轨：逐句 adelay + amix
const delayFilters = [];
const labels = [];
for (let i = 0; i < 4; i++) {
  const delayMs = Math.round((starts[i] + lead) * 1000);
  delayFilters.push(`[${i}:a]adelay=${delayMs}|${delayMs}[a${i}]`);
  labels.push(`[a${i}]`);
}
const filter = delayFilters.join(';') + ';' +
  `${labels.join('')}amix=inputs=4:normalize=0:duration=longest:dropout_transition=0[aout]`;
const voiceArgs = ['-y'];
for (let i = 1; i <= 4; i++) voiceArgs.push('-i', path.join(WORK, `n${i}.wav`));
const voiceOut = path.join(ROOT, 'short-voice.wav');
voiceArgs.push('-filter_complex', filter, '-map', '[aout]', '-ar', '48000', '-ac', '1',
  '-c:a', 'pcm_s16le', voiceOut);
execFileSync(FFMPEG, voiceArgs, { stdio: 'ignore' });

// 2) ASS 字幕
const pad = (n, w = 2) => String(n).padStart(w, '0');
function assTime(sec) {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = Math.floor(sec % 60);
  const cs = Math.round((sec - Math.floor(sec)) * 100);
  return `${h}:${pad(m)}:${pad(s)}.${pad(cs)}`;
}
const header = `[Script Info]
ScriptType: v4.00+
PlayResX: 1280
PlayResY: 720
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Microsoft YaHei,40,&H00FFFFFF,&H000000FF,&H0010151C,&H9010151C,0,0,0,0,100,100,0,0,1,2.2,1.2,2,60,60,42,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
const lines = texts.map((t, i) => {
  const st = starts[i] + lead;
  return `Dialogue: 0,${assTime(st)},${assTime(st + spoken[i])},Default,,0,0,0,,${t}`;
});
const assPath = path.join(ROOT, 'short-subtitles.ass');
fs.writeFileSync(assPath, [header, ...lines].join('\n'));

// 3) 合成
const finalArgs = ['-y',
  '-i', 'short-visual.mp4',
  '-i', 'short-voice.wav',
  '-vf', 'ass=short-subtitles.ass',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
  '-shortest', 'short-v1.mp4'];
execFileSync(FFMPEG, finalArgs, { cwd: ROOT, stdio: 'ignore' });
console.log('SHORT_FINAL_DONE', path.join(ROOT, 'short-v1.mp4'));
