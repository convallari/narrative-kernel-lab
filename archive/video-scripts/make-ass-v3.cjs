// 生成 V3 的 ASS 字幕：16 条，按片段净边界，文案与该画面旁白一致
const path = require('path');
const fs = require('fs');

const V3 = path.resolve(__dirname, '../output/v3');
const meta = JSON.parse(fs.readFileSync(path.join(V3, 'seg-meta.json'), 'utf8'));

const texts = [
  '如果游戏里的每个角色，都真的记得发生过的一切，这个世界，会有多不一样？',
  '一切，从这块节点画布开始。',
  '像搭积木一样，定义每个 NPC 是谁、知道什么、守什么规则。',
  '记忆、规则、承诺，全在一张图里，由你编排。',
  '进入你亲手搭好的世界：师父急病，这包药，要在日落前送进城。',
  '守门人老周只认一条：信是信，牌是牌，没有通行证，谁也不能进。',
  '商人钱多多把你拉到一旁：两块银元，带你走侧门。',
  '但在世界底层，这句私语，老周根本听不见。',
  '每件真正发生过的事都被记下，每条知识，都有来路。',
  '你谎称有通行证？内核冻结提案、逐条校验、整笔驳回、原样回滚。',
  '越权、失忆、违约，八种攻击全部拦下，错误码分毫不差。',
  '老周为你作保，一个承诺被建立、被履行，门才真正打开。',
  '每次原子提交，生成一个修订节点，全程可追溯。',
  '同样的选择，无论运行多少次，都是同一个结果。',
  '构建、试玩、观察、记忆、溯源、对照，一个内核，全部闭环。',
  'The world remembers. Narrative Kernel.',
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
Style: Default,Microsoft YaHei,36,&H00FFFFFF,&H000000FF,&H0010151C,&H9010151C,0,0,0,0,100,100,0,0,1,2.2,1.2,2,56,56,38,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text`;

const lines = meta.map((m, i) =>
  `Dialogue: 0,${assTime(m.netStart)},${assTime(m.netStart + m.net)},Default,,0,0,0,,${texts[i]}`);

fs.writeFileSync(path.join(V3, 'subtitles-v3.ass'), [header, ...lines].join('\n'));
console.log('ASS_V3_DONE', lines.length);