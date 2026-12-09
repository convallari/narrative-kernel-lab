// 完整音轨：5 段旁白按幕起始 adelay+amix，再与低音量 BGM（淡入淡出）混合，输出 final-v3-audio.wav
const path = require('path');
const fs = require('fs');
const { execFileSync } = require('child_process');
const FFMPEG = require('ffmpeg-static');

const V3 = path.resolve(__dirname, '../output/v3');
const VOICE = path.resolve(__dirname, '../output/v3/voice');
const BGM = path.resolve(__dirname, '../output/final/bgm.wav');
const OUT = path.join(V3, 'final-v3-audio.wav');
const WORK = path.join(V3, 'audio-work');
fs.mkdirSync(WORK, { recursive: true });

const LEAD = 0.3;
const BGM_VOL = 0.16;
// 各幕净起始（与片段净边界一致）
const actStart = [0, 9, 25.5, 55.5, 78];

// 1) 统一重编码旁白 48k mono
const norm = [];
for (let i = 1; i <= 5; i++) {
  const out = path.join(WORK, `n${i}.wav`);
  execFileSync(FFMPEG, ['-y', '-i', path.join(VOICE, `p${i}.wav`),
    '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', out], { stdio: 'ignore' });
  norm.push(out);
}

// 2) 滤镜
const fc = [];
const vLabels = [];
for (let i = 0; i < 5; i++) {
  const ms = Math.round((actStart[i] + LEAD) * 1000);
  fc.push(`[${i}:a]adelay=${ms}|${ms}[v${i}]`);
  vLabels.push(`[v${i}]`);
}
fc.push(`${vLabels.join('')}amix=inputs=5:normalize=0:duration=longest:dropout_transition=0[voice]`);
fc.push(`[5:a]aresample=48000,aformat=channel_layouts=mono,volume=${BGM_VOL},` +
  `afade=t=in:st=0:d=0.8,afade=t=out:st=88.4:d=1.6[bgm]`);
fc.push(`[voice][bgm]amix=inputs=2:normalize=0:duration=longest:dropout_transition=0[aout]`);

const args = ['-y'];
norm.forEach(f => args.push('-i', f));
args.push('-i', BGM);
args.push('-filter_complex', fc.join(';'), '-map', '[aout]',
  '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', OUT);
execFileSync(FFMPEG, args, { stdio: 'ignore' });
console.log('AUDIO_V3_DONE', OUT);