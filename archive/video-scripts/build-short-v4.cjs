// V4 短版（15s）：5 段快切，纯字幕无旁白，BGM 铺底，静音可看
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ff = require('ffmpeg-static');
const ROOT = path.resolve(__dirname, '../output/v4');
const B = path.join(ROOT, 'build');
const OUT = path.join(ROOT, 'short');
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const FPS = 25;

function dur(file) {
  let t = '';
  try { t = execFileSync(ff, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }).toString(); }
  catch (e) { t = e.stderr.toString(); }
  return parseFloat((/Duration: 00:00:(\d+\.\d+)/.exec(t) || [])[1] || 0);
}
function run(args, cwd) { return execFileSync(ff, args, { stdio: ['ignore', 'ignore', 'pipe'], cwd }); }

// 取源前 need 秒；不足则末帧克隆补足，输出 target 秒
function clip(src, target, out) {
  const d = dur(src);
  if (d >= target) {
    run(['-y', '-i', src, '-t', String(target), '-c:v', 'libx264', '-preset', 'medium',
      '-crf', '18', '-pix_fmt', 'yuv420p', '-an', out]);
    return;
  }
  const last = out.replace(/\.mp4$/, '-last.png');
  run(['-y', '-sseof', '-0.1', '-i', src, '-frames:v', '1', '-update', '1', last]);
  const tail = out.replace(/\.mp4$/, '-tail.mp4');
  run(['-y', '-loop', '1', '-i', last, '-t', (target - d).toFixed(2), '-r', String(FPS),
    '-vf', 'scale=1920:1080,format=yuv420p', '-c:v', 'libx264', '-preset', 'medium',
    '-crf', '18', '-pix_fmt', 'yuv420p', '-an', tail]);
  const head = out.replace(/\.mp4$/, '-head.mp4');
  run(['-y', '-i', src, '-c:v', 'libx264', '-preset', 'medium', '-crf', '18',
    '-pix_fmt', 'yuv420p', '-an', head]);
  const list = out.replace(/\.mp4$/, '-list.txt');
  fs.writeFileSync(list, `file '${path.basename(head)}'\nfile '${path.basename(tail)}'\n`);
  run(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c:v', 'libx264', '-preset',
    'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-an', out]);
}

const m1 = path.join(B, 'src-m1-hook.mp4');
const m5a = path.join(B, 'src-m5a-free.mp4');
const m4 = path.join(B, 'src-m4-kernel-lab.mp4');
const m5b = path.join(B, 'src-m5b-reject.mp4');
const m9 = path.join(B, 'src-m9-ending.mp4');

// 5 段，各 3s
const c1 = path.join(OUT, 's1.mp4'); clip(m1, 3, c1);
const c2a = path.join(OUT, 's2a.mp4'); clip(m5a, 1.5, c2a);
const c2b = path.join(OUT, 's2b.mp4'); clip(m4, 1.5, c2b);
const c2 = path.join(OUT, 's2.mp4');
run(['-y', '-i', c2a, '-i', c2b, '-filter_complex',
  '[0:v][1:v]concat=n=2:v=1:a=0[v]', '-map', '[v]', '-c:v', 'libx264',
  '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', c2]);
const c3 = path.join(OUT, 's3.mp4'); clip(m5b, 3, c3);
const c4 = path.join(OUT, 's4.mp4'); clip(m1, 3, c4);
const c5 = path.join(OUT, 's5.mp4'); clip(m9, 3, c5);

// 拼接 15s 视频
const list = path.join(OUT, 'list.txt');
fs.writeFileSync(list, [c1, c2, c3, c4, c5].map((f) => `file '${path.basename(f)}'`).join('\n'));
const visual = path.join(OUT, 'short-visual.mp4');
run(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', visual]);

// 短版 ASS 字幕（金色大字居中）
// S5（12-15s）直接用 m9 原生标题卡，不再叠加字幕，避免与画面自带文字重叠
const subs = [
  [0, 3, '封条完好 · 银匣已空'],
  [3, 6, '自由调查 · 画布构建内核'],
  [6, 9, '越界即驳回'],
  [9, 12, '真相由你定'],
];
function tcs(sec) {
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60), cs = Math.floor((sec % 1) * 100);
  return `0:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}
const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Big, Microsoft YaHei, 52, &H0074C6F0, &H000000FF, &H00101010, &H00000000, 1, 0, 0, 0, 100, 100, 1, 0, 1, 2.2, 0, 5, 60, 60, 0, 1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${subs.map(([a, b, t]) => `Dialogue: 0,${tcs(a + 0.25)},${tcs(b - 0.2)},Big,,0,0,0,,{\\fad(200,200)}${t}`).join('\n')}
`;
const assFile = path.join(OUT, 'short-subtitles.ass');
fs.writeFileSync(assFile, ass);

// BGM 循环 15s
const bgmOut = path.join(OUT, 'short-bgm.wav');
run(['-y', '-stream_loop', '-1', '-i', path.join(ROOT, 'bgm', 'bgm.wav'), '-t', '15',
  '-af', 'volume=0.2,afade=t=in:st=0:d=1,afade=t=out:st=13:d=2',
  '-c:a', 'pcm_s16le', bgmOut]);

// 最终合成
const final = path.join(ROOT, 'short-v4.mp4');
run(['-y', '-i', visual, '-i', bgmOut, '-vf', `subtitles=${path.basename(assFile)}`,
  '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', final], OUT);

console.log('短版完成:', dur(visual).toFixed(2), 's ->', final);
