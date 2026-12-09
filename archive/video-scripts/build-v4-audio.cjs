// V4 构建（音频阶段）：配音按镜头对齐 + BGM 循环压低 + 驳回低频咚，混合输出完整音频
// 固定总时长 80.84（音频节奏不变）；配音复用已认可录音，不重新生成。
const { execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const ff = require('ffmpeg-static');
const ROOT = path.resolve(__dirname, '../output/v4');
const WORK = path.join(ROOT, 'build');
const TOTAL = 80.84;
const LEAD = 0.15;
const BGM_VOL = 0.18;

const timeline = JSON.parse(fs.readFileSync(path.join(WORK, 'timeline.json'), 'utf8'));

// 健壮时长探测：解析 00:MM:SS.s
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

// 1) 合成驳回“咚”音效（低频 70Hz，带快速衰减）
const thump = path.join(WORK, 'thump.wav');
execFileSync(ff, [
  '-y', '-f', 'lavfi', '-i', 'sine=frequency=70:duration=0.55',
  '-af', 'afade=t=in:st=0:d=0.02,afade=t=out:st=0.06:d=0.49,volume=0.55',
  '-c:a', 'pcm_s16le', thump,
], { stdio: ['ignore', 'ignore', 'pipe'] });

// 2) 驳回“咚”：镜5 内 m5b 开始处（镜5 start + m5a 标准化源实际时长）
const shot5 = timeline.find((t) => t.shot === 5);
const m5aDur = duration(path.join(WORK, 'src-m5a-free.mp4'));
const thumpAt = shot5.start + m5aDur;

// 3) 组装 filter_complex
const inputs = [];
const labels = [];
timeline.forEach((t, i) => {
  const voiceFile = path.join(ROOT, 'voice', `m${t.shot}.wav`);
  inputs.push('-i', voiceFile);
  const ms = Math.round((t.start + LEAD) * 1000);
  labels.push(`[${i}:a]adelay=${ms}|${ms},volume=1.0[vi${i}]`);
});
// BGM（循环输入，固定 TOTAL）
const bgm = path.join(ROOT, 'bgm', 'bgm.wav');
inputs.push('-stream_loop', '-1', '-i', bgm);
const bgIdx = timeline.length;
labels.push(
  `[${bgIdx}:a]atrim=0:${TOTAL},asetpts=PTS-STARTPTS,volume=${BGM_VOL},` +
  `afade=t=in:st=0:d=1.5,afade=t=out:st=${(TOTAL - 2).toFixed(2)}:d=2.0[bg]`,
);
// 咚（最后一个输入）
inputs.push('-i', thump);
const thIdx = bgIdx + 1;
const thMs = Math.round(thumpAt * 1000);
labels.push(`[${thIdx}:a]adelay=${thMs}|${thMs},volume=0.9[th]`);

const mixIn = [...timeline.map((_, i) => `[vi${i}]`), '[bg]', '[th]'].join('');
labels.push(`${mixIn}amix=inputs=${timeline.length + 2}:normalize=0:duration=longest[mix]`);
labels.push(`[mix]atrim=0:${TOTAL},asetpts=PTS-STARTPTS[out]`);

const audioOut = path.join(ROOT, 'audio-mix.wav');
execFileSync(ff, [
  '-y', ...inputs,
  '-filter_complex', labels.join(';'),
  '-map', '[out]', '-c:a', 'pcm_s16le', audioOut,
], { stdio: ['ignore', 'ignore', 'pipe'] });

console.log('音频混合完成: 固定总时长', TOTAL, 's | 咚位置:', thumpAt.toFixed(2), 's (m5a dur=' + m5aDur.toFixed(2) + ')');
console.log(audioOut);
