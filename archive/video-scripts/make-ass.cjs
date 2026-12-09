// 把 subtitles.json 转为带样式的 ASS 字幕
const path = require('path');
const fs = require('fs');

const OUT = path.resolve(__dirname, '../output/final');
const cues = JSON.parse(fs.readFileSync(path.join(OUT, 'subtitles.json'), 'utf8'));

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
Style: Default,Microsoft YaHei,38,&H00FFFFFF,&H000000FF,&H0010151C,&H9010151C,0,0,0,0,100,100,0,0,1,2.2,1.2,2,60,60,40,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

const lines = cues.map(c =>
  `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${c.text}`);

const ass = [header, ...lines].join('\n');
fs.writeFileSync(path.join(OUT, 'subtitles.ass'), ass);
console.log('ASS_DONE', cues.length, 'cues');
