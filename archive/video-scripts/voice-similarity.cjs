// 检测相邻配音段的实际音频相似度（归一化互相关 NCC）
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ff = require('ffmpeg-static');
const dir = path.resolve(__dirname, '../output/v4/voice');
const names = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((i) => `m${i}.wav`);

function pcm(file) {
  const buf = execFileSync(ff, [
    '-i', file, '-ac', '1', '-ar', '8000', '-f', 's16le', '-',
  ], { maxBuffer: 1024 * 1024 * 64 });
  return new Int16Array(buf.buffer, buf.byteOffset, buf.length / 2);
}

function ncc(a, b) {
  const n = Math.min(a.length, b.length);
  let sa = 0, sb = 0;
  for (let i = 0; i < n; i++) { sa += a[i]; sb += b[i]; }
  const ma = sa / n, mb = sb / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) {
    const x = a[i] - ma, y = b[i] - mb;
    num += x * y; da += x * x; db += y * y;
  }
  return num / Math.sqrt(da * db);
}

const sigs = names.map((f) => pcm(path.join(dir, f)));
console.log('相邻段 NCC（>0.8 高度相似，>0.9 基本同内容）:');
for (let i = 0; i < sigs.length - 1; i++) {
  const r = ncc(sigs[i], sigs[i + 1]);
  console.log(`${names[i]} vs ${names[i + 1]}  ${r.toFixed(3)}`);
}
