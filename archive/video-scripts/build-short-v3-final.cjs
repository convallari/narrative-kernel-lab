// 短版最终合成：加速旁白 + 裁剪 BGM + 4 条 ASS 字幕，输出 short-v3.mp4
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const SHORT = path.resolve(__dirname, '../output/v3/short');
const BGM = path.resolve(__dirname, '../output/final/bgm.wav');

// 4 条字幕与净片段边界
const netStart = [0, 3.5, 7.5, 12];
const netEnd = [3.5, 7.5, 12, 15];
const capTexts = [
  '一句话，能骗过这个会记忆的世界吗？',
  '普通 AI 选择相信，它选择验证。',
  '越权提案，整笔驳回，原样回滚。',
  'Narrative Kernel，The world remembers.',
];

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
Style: Default,Microsoft YaHei,38,&H00FFFFFF,&H000000FF,&H0010151C,&H9010151C,0,0,0,0,100,100,0,0,1,2.2,1.2,2,56,56,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;
const lines = capTexts.map((t, i) =>
  `Dialogue: 0,${assTime(netStart[i])},${assTime(netEnd[i])},Default,,0,0,0,,${t}`);
fs.writeFileSync(path.join(SHORT, 'short-subtitles.ass'), [header, ...lines].join('\n'));

// 音频：旁白(输入1) atempo 1.08 + lead 0.2；BGM(输入2) 裁剪 15s、低音量、淡入淡出
const fc =
  `[1:a]atempo=1.08,aresample=48000,aformat=channel_layouts=mono,adelay=200|200[voice];` +
  `[2:a]atrim=0:15,aresample=48000,aformat=channel_layouts=mono,volume=0.16,` +
  `afade=t=in:st=0:d=0.5,afade=t=out:st=13.5:d=1.5[bgm];` +
  `[voice][bgm]amix=inputs=2:normalize=0:duration=longest:dropout_transition=0[aout]`;

const args = [
  '-y',
  '-i', 'short-visual.mp4',
  '-i', 'short-voice.wav',
  '-i', BGM,
  '-filter_complex', fc,
  '-map', '0:v', '-map', '[aout]',
  '-vf', 'ass=short-subtitles.ass',
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
  '-pix_fmt', 'yuv420p', '-r', '25',
  '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '1',
  '-shortest', 'short-v3.mp4',
];
execFileSync(FFMPEG, args, { cwd: SHORT, stdio: 'inherit' });
console.log('SHORT_FINAL_DONE', path.join(SHORT, 'short-v3.mp4'));