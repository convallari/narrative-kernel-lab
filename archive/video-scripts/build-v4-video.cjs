// V4 构建（画面阶段）：webm 剔白帧 → 标准化 1080p25 → 多源拼接 → 对齐固定镜头时长（长则截断、短则补末帧）
// 镜头目标时长由配音决定（总 80.84，音频节奏不变）；画面在此时长内点全同层级按钮。
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ff = require('ffmpeg-static');
const ROOT = path.resolve(__dirname, '../output/v4');
const SEG = path.join(ROOT, 'segments');
const WORK = path.join(ROOT, 'build');
fs.rmSync(WORK, { recursive: true, force: true });
fs.mkdirSync(WORK, { recursive: true });

const WHITE = 0.7;   // webm 起始白帧
const TAIL = 0.4;    // 每镜尾部留白
const FPS = 25;

// 配音时长（决定镜头目标时长）
const voice = { m1: 9.00, m2: 7.00, m3: 9.80, m4: 10.10, m5: 9.30, m6: 6.18, m7: 8.38, m8: 8.60, m9: 8.80 };
// 镜头 -> 画面源（webm 目录名，按播放顺序）
const shots = [
  { id: 1, src: ['m1-hook'] },
  { id: 2, src: ['m2-rashomon'] },
  { id: 3, src: ['m3-build'] },
  { id: 4, src: ['m4-kernel-lab'] },
  { id: 5, src: ['m5a-free', 'm5b-reject'] },
  { id: 6, src: ['m6-director'] },
  { id: 7, src: ['m7-memory'] },
  { id: 8, src: ['m8-timeline'] },
  { id: 9, src: ['m9-ending'] },
];

function webmPath(dir) {
  const f = fs.readdirSync(path.join(SEG, dir)).find((x) => x.endsWith('.webm'));
  return path.join(SEG, dir, f);
}
function run(args) {
  return execFileSync(ff, args, { stdio: ['ignore', 'ignore', 'pipe'] });
}

// 先把每个画面源转成标准 mp4（剔白帧，不延长）
const srcClips = {};
for (const s of shots) {
  for (const dir of s.src) {
    if (srcClips[dir]) continue;
    const inp = webmPath(dir);
    const out = path.join(WORK, `src-${dir}.mp4`);
    run(['-y', '-ss', String(WHITE), '-i', inp,
      '-vf', `fps=${FPS},scale=1920:1080:flags=lanczos,format=yuv420p`,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-an', out]);
    srcClips[dir] = out;
  }
}

// 健壮时长探测：解析 00:MM:SS.s（支持跨分钟）
function duration(file) {
  let txt = '';
  try {
    txt = execFileSync(ff, ['-i', file], { stdio: ['ignore', 'ignore', 'pipe'] }).toString();
  } catch (e) {
    txt = (e.stderr || Buffer.alloc(0)).toString();
  }
  const m = /Duration: 00:(\d+):(\d+\.\d+)/.exec(txt);
  return m ? parseInt(m[1], 10) * 60 + parseFloat(m[2]) : 0;
}

const x264 = ['-c:v', 'libx264', '-preset', 'medium', '-crf', '18', '-pix_fmt', 'yuv420p', '-an'];

// 每个镜头：多源先 concat，再对齐固定目标时长
const shotFiles = [];
const timeline = [];
let cursor = 0;
for (const s of shots) {
  const key = `m${s.id}`;
  const target = voice[key] + TAIL;
  let joined;
  if (s.src.length === 1) {
    joined = srcClips[s.src[0]];
  } else {
    const list = path.join(WORK, `list-${s.id}.txt`);
    fs.writeFileSync(list, s.src.map((d) => `file '${path.basename(srcClips[d])}'`).join('\n'));
    joined = path.join(WORK, `join-${s.id}.mp4`);
    run(['-y', '-f', 'concat', '-safe', '0', '-i', list, '-c', 'copy', joined]);
  }

  const out = path.join(WORK, `shot-${s.id}.mp4`);
  const cur = duration(joined);
  if (cur >= target) {
    // 素材更长：截断到目标时长（画面加快后应很少触发）
    run(['-y', '-i', joined, '-t', target.toFixed(2), ...x264, out]);
  } else {
    // 素材更短：克隆末帧补足
    const last = path.join(WORK, `last-${s.id}.png`);
    run(['-y', '-sseof', '-0.1', '-i', joined, '-frames:v', '1', '-update', '1', last]);
    const tail = path.join(WORK, `tail-${s.id}.mp4`);
    run(['-y', '-loop', '1', '-i', last, '-t', (target - cur).toFixed(2), '-r', String(FPS),
      '-vf', 'scale=1920:1080,format=yuv420p', ...x264, tail]);
    const cl = path.join(WORK, `ext-list-${s.id}.txt`);
    fs.writeFileSync(cl, `file '${path.basename(joined)}'\nfile '${path.basename(tail)}\n`);
    run(['-y', '-f', 'concat', '-safe', '0', '-i', cl,
      '-vf', 'fps=25,format=yuv420p', ...x264, out]);
  }

  shotFiles.push(out);
  timeline.push({ shot: s.id, start: cursor, dur: duration(out), target });
  cursor += duration(out);
}

// 拼接全部镜头
const finalList = path.join(WORK, 'all-list.txt');
fs.writeFileSync(finalList, shotFiles.map((f) => `file '${path.basename(f)}'`).join('\n'));
const videoOnly = path.join(ROOT, 'video-only.mp4');
run(['-y', '-f', 'concat', '-safe', '0', '-i', finalList, '-c', 'copy', videoOnly]);

const total = duration(videoOnly);
console.log('镜头时间轴:');
for (const t of timeline) console.log(`  镜${t.shot}  start=${t.start.toFixed(2)}  dur=${t.dur.toFixed(2)}  target=${t.target.toFixed(2)}`);
console.log('视频轨总时长:', total.toFixed(2), 's ->', videoOnly);
fs.writeFileSync(path.join(WORK, 'timeline.json'), JSON.stringify(timeline, null, 2));
