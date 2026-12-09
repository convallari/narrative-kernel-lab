// 生成 V3 全部片段（含 xfade 预留 T），静态用 4K 超分运镜，视频用 tpad 延长；输出 output/v3/use/segXX.mp4
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const CAP = path.resolve(__dirname, '../output/captures');
const SEGDIR = path.resolve(__dirname, '../output/v3/seg');
const USE = path.resolve(__dirname, '../output/v3/use');
fs.mkdirSync(USE, { recursive: true });

const T = 0.4; // xfade 重叠量，每个非末段多预留 T

// 净时长（合计 90）与画面来源
const clips = [
  { src: 'card-title.png', kind: 'static', dur: 9.0, dir: 'in' },
  { src: 'build-canvas.png', kind: 'static', dur: 5.5, dir: 'in' },
  { src: 'build-canvas.png', kind: 'static', dur: 5.5, dir: 'in' },
  { src: 'build-canvas.png', kind: 'static', dur: 5.5, dir: 'out' },
  { src: 'w5.mp4', kind: 'video', dur: 5.0 },
  { src: 'w6.mp4', kind: 'video', dur: 5.0 },
  { src: 'w7.mp4', kind: 'video', dur: 5.0 },
  { src: 'director-lure.png', kind: 'static', dur: 7.5, dir: 'in' },
  { src: 'memory-graph.png', kind: 'static', dur: 7.5, dir: 'in' },
  { src: 'w10.mp4', kind: 'video', dur: 5.0 },
  { src: 'director-redteam.png', kind: 'static', dur: 4.5, dir: 'in' },
  { src: 'w12.mp4', kind: 'video', dur: 5.0 },
  { src: 'timeline.png', kind: 'static', dur: 4.0, dir: 'in' },
  { src: 'contrast.png', kind: 'static', dur: 4.0, dir: 'out' },
  { src: 'card-overview.png', kind: 'static', dur: 6.0, dir: 'in' },
  { src: 'card-logo.png', kind: 'static', dur: 6.0, dir: 'in' },
];

const two = n => String(n).padStart(2, '0');
const meta = [];
let netAcc = 0;
clips.forEach((c, i) => {
  const isLast = i === clips.length - 1;
  const srcDur = c.dur + (isLast ? 0 : T);
  const out = path.join(USE, `seg${two(i + 1)}.mp4`);

  if (c.kind === 'video') {
    // tpad 在末尾克隆末帧延长 T（最后一段不延长）
    const vf = isLast ? null : `tpad=stop_mode=clone:stop_duration=${T}`;
    const args = ['-y', '-i', path.join(SEGDIR, c.src)];
    if (vf) args.push('-vf', vf);
    args.push('-c:v', 'libx264', '-preset', 'medium', '-crf', '20',
      '-r', '25', '-pix_fmt', 'yuv420p', '-an', out);
    execFileSync(FFMPEG, args, { stdio: 'ignore' });
  } else {
    const frames = Math.round(srcDur * 25);
    const z = c.dir === 'out'
      ? `max(1.10-on/${frames}*0.08,1.02)`
      : `min(1.02+on/${frames}*0.08,1.10)`;
    const vf =
      `scale=3840:2160:flags=lanczos,setsar=1,` +
      `zoompan=z='${z}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':` +
      `d=${frames}:s=3840x2160:fps=25,scale=1280:720:flags=lanczos,format=yuv420p`;
    execFileSync(FFMPEG, ['-y', '-i', path.join(CAP, c.src), '-vf', vf, '-t', srcDur,
      '-c:v', 'libx264', '-preset', 'medium', '-crf', '20', '-r', '25', '-an', out], { stdio: 'ignore' });
  }
  meta.push({ seg: i + 1, file: c.src, net: c.dur, srcDur, netStart: netAcc, kind: c.kind });
  netAcc += c.dur;
  console.log('SEG', two(i + 1), c.src, 'net=' + c.dur, 'src=' + srcDur.toFixed(1));
});

fs.writeFileSync(path.resolve(__dirname, '../output/v3/seg-meta.json'), JSON.stringify(meta, null, 2));
console.log('UI_V3_DONE netSum=', netAcc.toFixed(2), 'srcSum=', meta.reduce((a, b) => a + b.srcDur, 0).toFixed(2));