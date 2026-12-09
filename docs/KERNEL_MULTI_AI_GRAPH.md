# Kernel Lab 多 AI 编排 + Build 可读性重构

日期：2026-12-02（劣势修复更新于 2026-12-03；受控开放扩展点更新于 2026-12-04）
状态：**A/B/C/D 阶段已落地，劣势 2/3 已修复，受控开放扩展点 + 确定性沙盒已落地**（图模型、身份/心理、graph-runner 后端、Kernel Lab 画布前端、Build 创作者语言全部完成；导演驱动多拍支持多角色同回合，custom_state 支持创作者自定义世界语义，扩展点支持创作者下钻到代码层组合纯函数钩子；typecheck 干净，**152/152 测试全绿**；worker 进程级隔离、多 ai 拓扑串接等属遗留增强）
决策来源：用户明确选择「全面多 AI 编排」+「Build 预设模板/创作者语言」；自由调查采用「router 选角 + 角色代入 + director 导演」，心理状态仅角色本人可改；世界已重置到 revision=0。

## 一、问题与目标

### 现状诊断

- **Kernel Lab 退化**：当前是固定 6 节点（context/prompt/model/parse/validate/commit），全管线只有 model 节点做一次 LLM 调用，只有 prompt 节点能写提示词；节点间数据流隐式，用户只能布尔勾选，看不到每个节点读了什么、数据从哪来。
- **原画布已实现过该能力**：`src/lab/canvas.ts` 是 edges 驱动 DAG，每个 AI 节点（ai/remember/forget/router/director）带独立 `config.prompt`，调用上下文 = 上游节点真实输出。但 `docs/ARCHITECTURE.md` 已明确它是**不接 `src/core` 的独立原型**，只能参照、不能混用。
- **Build 看不懂**：动作权限用内核术语的 3 组勾选矩阵（effect 种类/目标角色/节点），创作者不知道为什么勾、不勾会怎样。
- **Play 自由模式机制空转（实测确认）**：后端链路虽接了真实内核，但实测两次玩家输入只产出明婆婆的第三人称旁白（「玩家试图杀死明婆婆」），effects 为空、无承诺、facts 不变。模型在「旁白复述」而非「扮演角色」，完整案件只存在于脚本回放的写死 sequence，自由模式没有让机制动态发生的叙事层。

### 目标

1. 把「自由编排 + 每节点独立提示词/上下文」融入权威内核：AI 节点可多个、可连线，每个独立 prompt 与模型参数。
2. Build 用创作者语言 + 角色模板，让权限配置可读，高级才下钻矩阵。

### 不可动摇的安全边界

- 最终 `WorldProposal` 必须经确定性 `validateWorldProposal` + 原子 `applyWorldProposal`。
- 任何 AI 节点产出的都是「候选/草稿」，不能跳过 validate、不能自己 commit。
- commit 节点固定、唯一、位于图末端；基础结构校验、修订防重放、原子提交不开放关闭。

## 二、新图模型（kernel-config 升级）

### 节点类型（8 类，重定义语义）

| 类型 | 身份 | 数量 | 配置要点 |
|---|---|---|---|
| input | 确定性·玩家输入源 | 恰好 1 | 运行时注入 playerInput |
| context | 确定性·世界投影 | 恰好 1 | 沿用 ContextNodeConfig（10 字段 + 5 个身份/心理通道） |
| router | AI·选择回应者 | 恰好 1 | 据玩家话语选 primaryActor；未选中的角色 ai 节点跳过 |
| director | AI·剧情导演 | 恰好 1 | 基于角色目标与前置链给剧情引导，不直接写世界 |
| ai | AI·角色调用单元 | ≥1，可多个 | 代入身份卡说台词 + 出 effect；上下文由入边决定 |
| parse | 确定性·解析最终提案 | 恰好 1 | 沿用 ParseNodeConfig（jsonOnly/strip/lenient/retries） |
| validate | 确定性·规则裁决 | 恰好 1 | 沿用 ValidateNodeConfig（8 开关） |
| commit | 确定性·原子提交 | 恰好 1 | `{atomic:true}` 固定 |

**核心变化**：把原来分离的 prompt + model 合并为一个 `ai` 节点（一次角色 AI 调用 = 一个节点，自带提示词与参数），ai 可多个；新增 input 显式数据源，并接回原画布的 router（选角）与 director（导演）作为自由模式的固定 AI 环节，二者 prompt 可编辑、不可删除。

### AI 节点配置

三类 AI 节点（router/director/ai）共享同一组基础字段，区别在内置输出契约：

```ts
interface AiNodeConfig {
  prompt: string;                       // 该节点独立 system 提示词（空=内置默认）
  temperature: number;                  // 每节点独立模型参数
  maxOutputTokens: number;
  thinking: "enabled" | "disabled";
  jsonOnly: boolean;                    // 输出契约：是否强制 JSON
  // 上下文由入边决定，不写死在 config
}
```

- **router**：强制 JSON，输出 `{actorId, reason}`（单选一个在场角色作为 primaryActor）；契约要求只能选在场角色，选到不在场者直接抛错。
- **director**：强制 JSON，输出 `{beat, tone, notes}`；beat/notes 是本回合的导演建议而非已发生事实，不直接写世界。
- **ai（角色）**：代入角色身份，输出经 parse 解析的意图（台词 summary + effects）；可配 jsonOnly。
- 每个 AI 节点的内置契约由引擎在 system 末尾追加（沿用原画布 contract 思路），用户 prompt 与契约分离、互不覆盖。

### 图结构

- 沿用 `KernelConfig {schemaVersion, id, nodes, edges}`；节点带 x/y 坐标，edges 为 `{id, from, to}`。
- 因配置为 server 模块级单例、重置即回默认，schemaVersion 保持 1 并直接演进，默认图重写；另提供旧结构（prompt/model 分离）→ 新图的迁移函数以兼容旧保存。

### 图约束（validateKernelConfig 重写）

- DAG：拓扑排序、无环（环报错沿用原画布「展开成有限轮次」措辞）；节点 ≤ 60、边 ≤ 200。
- input/context/router/director/parse/validate/commit 各恰好一个；ai ≥ 1。
- 主链不可断、不可绕：input、context 为源（无入边）；commit 为汇（无出边，拓扑末端）。
  - router 入边来自 input/context；director 入边含 router；
  - 每个 ai 至少一条入边，且入边含 router/director/context；角色 ai 是否执行由 router 输出决定，未选中即 skip；
  - parse 入边必须来自 ai，validate 接 parse，commit 接 validate。
- 参数范围：temperature 0–2、maxRetries 0–3 整数、投影通道布尔、模型参数合法。
- 连线引用完整、无重复、无自环。

### 默认图迁移

`defaultKernelConfig` 重写为标准自由模式链，行为与旧默认等价、便于基线平移：

`input → context → router → director → ai（角色，prompt 空=默认、参数=旧默认）→ parse → validate → commit`

- 连接关系：input+context → router；input+context+router → director；router+director+context → ai；ai → parse → validate → commit。
- 默认图含一个角色 ai 节点；用户可在画布上继续添加 ai 节点并连线，实现多角色/多步骤协作。

### 角色身份卡属于 ScenarioSpec（不是 KernelConfig）

角色「是谁」是世界内容，与管线「如何处理 turn」是两个关注点，因此身份卡挂在 `ActorSpec` 上、由 Build 编辑，再由 context 投影注入 ai 节点，不在管线图里写死。详见第五节。

## 三、拓扑执行引擎（新建 graph-runner）

新建 `src/kernel/graph-runner.ts`，核心 `runGraphTurn(settings, state, playerInput, config, signal, chat?)`，其中 `chat: ChatFn` 可注入（测试用 mock），默认用 `makeChat(settings)` 闭包按节点 AiNodeConfig 调真实 `chatCompletion`：

1. 拓扑排序得执行顺序，维护 `outputs: Map<nodeId, value>`。
2. 逐节点执行：
   - **input**：`{kind:"input", text: playerInput}`。
   - **context**：`{kind:"context", world: projectedWorld(state, cfg)}`（复用现有 projectedWorld，含身份/心理通道）。
   - **router**：读 input+context，system = 节点 prompt（空=内置「选角器」）+ 选角契约，`chat` 出 `{actorId, reason}`；校验 actorId 为在场角色，否则抛错；输出选角结果。
   - **director**：读 input+context+router，system = 节点 prompt（空=内置「导演」）+ 导演契约，出 `{beat, tone, notes}`；导演建议仅作引导、不写世界；输出剧情计划。
   - **ai（角色）**：先看 router 是否选中该角色，未选中直接 `{skipped:true}` 不调用 AI；选中则 system = 角色身份卡 + customPrompt + director 引导 + 角色契约，user = `JSON.stringify(入边上游上下文)`，按节点自身参数 `chatCompletion`；输出 `{kind:"ai", text, messages, call}`。模型以角色第一人称产出台词，不再做第三人称旁白。
   - **parse**：取入边 ai 的 text，`normalizeModelOutput` → `parseIntentDraft` 得 IntentDraft；失败按 maxRetries 对**该 ai 节点**带错误反馈重调后再解析；输出 `{kind:"parse", intent}`。
   - **validate**：`compileIntent` → WorldProposal，`validateWorldProposal`（只校验不应用），失败抛结构化错误码；输出 `{kind:"validate", proposal, warnings}`。
   - **commit**：`applyWorldProposal` → `{state, committed, warnings}`。
3. 返回 `{turn, trace:{nodeOutput, calls}}`：nodeOutput 记录每节点真实输出（含 router/director 解析结果），calls 记录每次独立 AI 调用；最终 accepted/rejected、warnings、新 state 都在 turn 内。

**重试边界**：parse 失败只对角色 ai 节点带错误反馈重调（maxRetries 上限），不重跑 router/director（已由单测验证）；全链路重算由用户手动重新发起。

**与现有代码关系**：复用 projectedWorld/defaultSystemPrompt/normalizeModelOutput/parseIntentDraft/compileIntent/validateWorldProposal/applyWorldProposal。`server.ts` 的 turn 端点新增 `mode==='graph'` 分支调用 runGraphTurn 并返回额外 `graphTrace`，默认仍走 `playKernelTurn` 兼容路径，旧测试不受影响。

## 四、Kernel Lab 前端画布化（重写 kernel-lab.js，已落地）

参照原画布 canvas.js 的交互思路，原生无构建，已实现并经 playwright 实测（`scripts/pw-kernel-lab.cjs`，11 项断言全过）：

- 左侧画布：8 类节点卡片（类型色标、中文名、输入/输出端口）+ SVG 带箭头连线；节点可拖拽调整布局，端口点击即可自由连线（非自身、非重复，保存时再经后端权威校验）。
- 右侧 inspector（按类型）：
  - ai/router/director：独立提示词 textarea（核心，留空回退内置默认）、temperature/maxOutputTokens/thinking、jsonOnly（router/director 锁定强制，角色 ai 可改）。
  - context：15 个投影通道分组（含身份/心理 5 通道），每个开关带真实判定说明。
  - parse：代码块剥离/宽松修复/重试；validate：8 规则分组 + 错误码标签；commit：固定底座只读说明。
- 数据流显式：inspector 内列出每个节点的输入/输出连接并可断开；画布顶部「画布试跑」条可直接以 graph 模式真实运行一回合，节点标记「已执行/未触发」，并可展开查看节点真实输出与 AI 完整请求、回复、用量。
- 工具栏：添加角色 AI 节点（自动接入相同上游）、保存并应用、恢复默认内核。固定 singleton 环节不可删除，仅角色 ai 可增删。

## 五、Build：角色身份卡 + 预设模板 + 创作者语言

### 5.1 静态身份卡（ActorSpec 扩展，稳定层）

`ActorSpec` 在现有 id/name/locationId/portrait 上增加可选 `identity`，只承载**不随回合轻易变**的部分：

```ts
interface ActorIdentity {
  role: string;          // 身份/职业，如「灯铺掌柜」「守桥人」
  background: string;    // 背景来历
  personality: string;   // 性格底色
  speechStyle: string;   // 默认说话方式/语气
  customPrompt: string;  // 角色专属提示词（高级，可空）
}
```

- Build 角色 tab 做成可视化「身份卡」：立绘 + 上述字段，替代现在只有位置/立绘的简陋表单。
- 目标/动机/情绪/态度**不放在这里**：它们会演化，属于动态状态（见 5.2）。
- `buildWorldFromSpec` 把 identity 带入 `ActorState.identity`，让只接收 state 的引擎能读到。

### 5.2 动态角色状态（ActorState 扩展，演化层）

`ActorState` 新增 `mind`，四个维度全部实现，随 revision 原子提交、可回放：

```ts
interface GoalState {
  goalId: string;
  text: string;
  status: "active" | "achieved" | "abandoned";
}
interface AttitudeState {
  targetActorId: ActorId;
  label: string;         // 关系/态度，如「信任」「心存戒备」「欠人情」
}
interface ActorMind {
  goals: GoalState[];          // ① 当前目标
  motivation: string;          // ② 当下动机/驱动力
  emotion: string;             // ③ 情绪/心境
  attitudes: AttitudeState[];  // ④ 对他人关系/态度
}
```

- `ActorSpec` 另带可选 `initialMind` 作为初始心理状态；`createWorldState` 用它初始化，缺省给空结构。
- **四类新 effect 让心理变化可提案、可校验、可提交**（EffectKind 扩展）：

```ts
UpdateGoalEffect     { kind:"update_goal", actorId, op:"add|achieve|abandon", goalId?, text?, reason }
SetMotivationEffect  { kind:"set_motivation", actorId, motivation, reason }
SetEmotionEffect     { kind:"set_emotion", actorId, emotion, reason }
UpdateAttitudeEffect { kind:"update_attitude", actorId, targetActorId, label, reason }
```

- **硬规则一·ownership**：每个 effect 的 actorId 必须等于执行者 `action.actorId`——只能改自己的内心，他人无法直接改写，只能通过事件间接影响；违反抛 `MIND_OWNERSHIP_MISMATCH`。
- **硬规则二·事件依据**：`reason` 必填，引用本回合事件，防止无来由「变心」；goal 引用须存在、attitude 的 target 角色须注册。
- 这些 effect 同样进 action 的 `allowedEffectKinds` 授权矩阵，由 Build 控制角色能否「改变心理」。
- 内核只保证授权、一致性与可追溯；「心理变化是否合理」是模型的语义判断，内核不替它判断。

### 5.3 心理与身份投影：Kernel 中用户可选

ContextNodeConfig 在现有 10 个投影通道上新增 5 个可开关通道，用户在 Kernel Lab 自选、支持消融：

- `includeActorIdentity`（静态身份卡）
- `includeGoals`、`includeMotivation`、`includeEmotion`、`includeAttitudes`（动态心理四维度）

`projectedWorld` 按开关把当前 primaryActor 的身份与心理投影进 ai 节点；ai 节点最终 system = 管线通用指令 + 角色身份卡 + 角色 customPrompt，user 上下文含投影后的心理状态。关闭通道即回退到「不读该信息」的基线行为。

### 5.4 动作权限模板

- 引入行为模板，一键写入三组权限：
  - **对话者**：仅对话，无 effect；
  - **证人**：对话 + 被观察后 add_knowledge；
  - **承诺方**：create/transition_commitment；
  - **交易 NPC**：create/transfer/show_item；
  - **可移动角色**：move_actor；
  - **自定义**：下钻原始矩阵。
- 用「这个角色能做什么」的行为语言替代 effect kind 术语；每项标注后果（不勾 = 该行为被内核拒绝）。
- 保留底层 checkGroup 矩阵供高级下钻，不删能力；节点前置/强度、在场角色同步加说明并联动舞台预览。
- 权限模板不改内核数据结构与校验，只改编辑入口与呈现；身份卡是 ScenarioSpec 的真实字段扩展。

**落地实现（2026-12-02）**：

- 模板与权限的纯数据/纯逻辑抽到 `apps/lab-web/build-templates.js`（无 DOM，配套 `.d.ts`），`build.js` 只负责渲染；`activeTemplateId` 按外在（非心理）授权归类，`applyTemplateEffects` 套模板时保留已授权心理、`withMindEffects` 改心理时保留外在，两条通道互不覆盖。
- 动作卡片默认只露「行为模板 + 内心变化」两组，完整 14 类矩阵收进 `details.advanced` 折叠，需要时再下钻，不删能力。
- 修复一个真实后端 bug：`validateScenarioSpec` 的 effect 白名单原本只有 10 类、漏了 4 类心理 effect，用户在 Build 保存含心理授权的规格会被误拒；已补全为 14 类，并由 `pw-build.cjs` 勾选 set_emotion 后校验通过实证。
- `server.ts` 静态文件为显式映射，新增 `build-templates.js` 路由。

## 六、测试与验证

已落地单测（全套 **127/127 全绿**，typecheck 干净）：

- `test/kernel-config.test.ts`（16 例）：图校验 DAG/环、上限、安全底座唯一、主链不可绕过、非法连线、MutableKernelConfig 处理 readonly。
- `test/mind-effects.test.ts`（10 例）：initialMind 初始化、四类 mind effect 结构校验、ownership（非本人改心理抛 MIND_OWNERSHIP_MISMATCH）、reason 事件依据、goal 生命周期与 attitude 目标校验、applyEffects 正确更新 mind。
- `test/graph-runner.test.ts`（3 例，注入 fake ChatFn）：router/director/ai 三次独立调用且 system prompt 各自不同、parse 失败只重跑 ai 不重跑 router/director、router 选不在场角色抛错。
- `test/build-templates.test.ts`（6 例）：14 类 effect/4 心理分组/6 模板结构、activeTemplateId 外在归类（心理不影响判定）、applyTemplateEffects 保留心理替换外在、withMindEffects 过滤非心理项、defaultActionFor 全授权。

待补单测（遗留增强）：多 ai 节点完整串接、未选中角色 ai 被 skip、自定义下钻不丢数据、身份投影通道开关消融。

- 真实端到端已验证（2026-12-02）：重启 server 后 graph 模式，router 据相关性选阿橹、director 给「指认金万贯」节拍、角色第一人称台词并真实提交 add_knowledge/set_emotion/update_attitude，心理随事件原子演化（情绪「紧张又兴奋」→「紧张又害怕」），revision 正常推进。
- 浏览器实测已完成：`scripts/pw-kernel-lab.cjs` 画布 11 项全过；`scripts/pw-build.cjs` Build 身份卡/初始心理/行为模板/心理 effect 后端校验 15 项全过。

## 七、分阶段交付（每阶段独立可验证）

- A：图模型 + 校验 + 默认图迁移（纯数据 + 单测）✅
- B：graph-runner 引擎 + server graph 模式分支（后端可跑 + 单测）✅
- C：Kernel Lab 画布前端（playwright 浏览器实测 11 项全过）✅
- D：Build 模板与创作者语言（playwright 15 项全过）✅
- E：全量回归与文档更新 ✅

## 八、文件清单

新增（已落地）：`src/kernel/graph-runner.ts`、`test/mind-effects.test.ts`、`test/kernel-config.test.ts`、`test/graph-runner.test.ts`、`test/build-templates.test.ts`、`apps/lab-web/build-templates.{js,d.ts}`（Build 纯逻辑模块及类型声明）、`scripts/pw-kernel-lab.cjs`（画布实测）、`scripts/pw-build.cjs`（Build 实测）

修改：`src/core/kernel-config.ts`（8 节点类型 + 5 个投影通道）、`src/core/scenario-spec.ts`（ActorIdentity/initialMind + 转换；effect 校验集合补全为 14 类含心理）、`src/core/types.ts`（ActorState.identity/mind、新 EffectKind 与 effect 接口）、`src/core/state.ts`（身份与心理初始化）、`src/core/engine.ts`（mind effect 校验 + applyEffects）、`src/kernel/intent.ts`、`src/kernel/intent-adapter.ts`（新 effect 解析）、`src/kernel/compiler.ts`（mind effect 编译）、`src/kernel/play-turn.ts`、`src/kernel/intent-prompt.ts`（EFFECT_SIGNATURES 扩展、router/director 契约）、`src/index.ts`、`src/lab/server.ts`（graph 模式 + build-templates 静态路由）、`apps/lab-web/kernel-lab.{js,css,html}`、`apps/lab-web/build.{js,css}`

## 九、劣势修复（2026-12-03）

系统分析识别出三个「声称领先证据」的边界，本轮修复其中劣势 2、3（劣势 1「可通关完整故事」属内容验证，不在本轮）。

### 9.1 劣势 2：单回合单角色 → 导演驱动多拍（#81）

**问题**：原 graph 一回合只代入 router 选中的一个角色、单口陈述，其他在场角色无法当场回应、反驳或作证，缺少戏剧交锋。

**设计判断**：走「导演驱动多节拍」，而非要求创作者手画多 ai 拓扑——同一个 primary ai 节点被多次调用、每次代入不同角色，既解决多角色戏剧问题，又不增加画布复杂度。

落地（`src/kernel/graph-runner.ts` 重写）：

- 新增 `MAX_BEATS=4`（防失控与成本爆炸）与 `DirectorBeat`（actorId/beat/tone/notes）。
- director 契约改为输出 `{"beats":[{actorId,beat,tone,notes}]}`：第一拍通常是 router 选中角色，需要他人当场回应/反驳/作证则追加节拍，同角色不相邻重复，无多人互动必要时只给一拍；`parseDirectorBeats` 兼容旧单拍格式。
- 新增 `runOneBeat`：基于当前 state 重新 project world，构建该角色消息（含 selectedActor/direction/priorBeats），在重试预算内把 parse 失败与内核 rejected 都纳入带反馈重试，并校验 `draft.primaryActor` 必须等于该拍 actorId。
- 主循环逐拍执行：accepted 则 `currentState=turn.state`、`priorBeats` 累加，后一角色看到前一角色提交后的新世界；`GraphRunResult` 新增 `turns` 数组、保留 `turn=turns[0]` 兼容。
- `server.ts` graph 分支透出全部 `turns`，用最后一个 accepted 节拍写回最终 kernelState；Play（cinema）前端把多拍顺序播放为连续角色气泡，Kernel Lab 画布按节拍列出每次 ai 调用。

**证据**：真实模型一个回合输出 **3 个角色（明婆婆/金万贯/沈砚）当场交锋、全部 accepted、revision 推进到 3**；`graph-runner.test.ts` 第 4 例多拍确定性验证，`pw-cinema.cjs` 同回合多角色实测通过。

### 9.2 劣势 3：effect 硬编码封闭 → 自定义状态通道（#82）

**问题**：14 类 effect 写死，创作者无法定义世界原本没有的语义（如声望、阵营、自定义计数），「通用 runtime」被高估。

**设计判断**：走「数据驱动自定义状态通道」，而非开放任意代码插件，以保住内核确定性与安全。

落地：

- 新增第 15 类 effect `custom_state`（domain 命名空间 / key / op: `set|merge|append|remove` / value? / reason）与 `WorldState.customState`（`Record<domain, Record<key, JsonValue>>`）。
- 内核做硬 ownership（谁行动谁写）、op/value 匹配、merge（须对象）/append（须数组）类型一致校验，并按 op 不可变应用；context 新增 `includeCustomState` 投影通道（投影通道数 15→16）。
- 横向接入 types/state/engine/errors/intent/adapter/compiler/kernel-config/intent-prompt/scenario-spec，前端 build-templates/build.js/kernel-lab.js 与实测断言同步；浮灯驿预置 respond 动作授权 custom_state。

**证据**：真实模型端到端产出 `custom_state`（domain=reputation, op=set, value=50）、内核 accepted、提交后世界 `customState.reputation.jin_wan_guan_public_reputation = 50` 真实落库；`test/custom-state.test.ts` 8 例覆盖四 op 与各类拦截，adapter 解析新增 1 例。

### 9.3 诚实边界（保持不变）

- 内核**不理解自定义业务语义**（如「声望不能为负」），只保证结构一致、ownership 与安全存储；业务规则是否合理仍由模型与创作者负责。
- 未授权的 custom_state 会被内核以 `EFFECT_NOT_ALLOWED` 拒绝（已实测），自定义能力不绕过动作授权闸门。
- 多 ai 节点（多个独立 ai 节点而非复用单节点）完整串接仍属遗留工程增强；导演多拍已解决多角色戏剧问题。

### 9.4 本轮新增测试与文件

- 新增 `test/custom-state.test.ts`（8 例）、`scripts/pw-cinema.cjs`（多拍实测）；`graph-runner.test.ts` 扩到 4 例、`kernel-intent-adapter.test.ts` 扩到 6 例、`build-templates.test.ts` 同步 15 类。
- 全套 **137/137 全绿**，typecheck 干净；kernel-lab 实测 15 项、build 实测 15 项、cinema 实测全过。

## 十、受控开放扩展点 + 确定性沙盒（2026-12-04）

### 10.1 方向：不是结局、不是勾选，而是把内核拆开暴露

经两次方向纠偏后明确：**不做结局机制**，把确定性内核清晰拆解、暴露，让使用者从最简到最复杂任意组装，并在建立的游戏里直观体验不同组装带来的行为差异；且**不是简单勾选或层级选择**，要灵活到能深入代码层组合逻辑，同时平台不能因此限制太多。

核心张力是「开放代码 vs 确定性内核」。结论是**高天花板的受控开放，而非放任任意代码**：

- 用户钩子全部是**纯函数**，跨边界数据可 JSON 序列化，时间与随机由内核受控注入，不允许读外部状态。
- `validate` 钩子只能**追加约束**（只能更严，不能放行内核已拒绝的提案）；`apply` 由内核在 commit 阶段调用；模型仍只能产出 `IntentDraft`，不能直接写状态。
- 安全主链 `validate → commit` 不可绕过：原子性是「状态转换」概念本身，关闭它就没有良定义边界；revision/ownership 是防具体错误的护栏（并发丢失更新、重复计入、越权脑控），本就是 `ValidateNodeConfig` 里的布尔开关，受控单线程/god-mode 场景可放宽。

### 10.2 五个扩展点与钩子签名

| 扩展点 | 挂载节点 | 钩子返回 | 作用 |
|---|---|---|---|
| project | context | `Record<string, JsonValue>` | 追加投影给下游的项目级上下文 |
| prompt | router/director/ai | `string` | 改写/追加该节点提示词 |
| parse | parse | `IntentDraft` | 自定义模型输出到意图草稿的解析 |
| validate | validate | `ExtensionViolation[]` | 固定校验后追加规则，空数组放行、非空拒绝 |
| apply | commit | `Partial<AppliedStatePatch>` | commit 阶段由内核调用，产出受控状态补丁 |

`ExtensionViolation = { code, message, effectIndex? }`；`AppliedStatePatch = Pick<WorldState, facts|factVisibility|actors|attractors|items|customState>`。

### 10.3 源码约定与确定性沙盒

- **源码形式**：`source` 是「求值为钩子函数的单个表达式」，如 `(input) => {...}`；无模块加载器、不能 import/require，外部能力只来自注入的 `input`（选此形式是因无启动 flag 的 `node:vm` 对 ESM export 支持受限）。
- **静态拦截**：执行前扫描禁用标识符并给出替代提示——`Date/setTimeout/fetch/process/require/globalThis/localStorage/...` 等副作用全局，以及 `Math.random` 成员调用；替代分别指向 `env.clock.now`、`env.rng.next()`。
- **vm 隔离**：`runInNewContext` 执行 `(${source})(__input)`，内建对象经安全化（Math 移除 `random`、显式屏蔽危险全局），默认 100ms timeout 中断死循环；跨 realm 错误按结构读取 `message` 统一包装（不能用主上下文 `instanceof Error`）。
- **受控环境**：`ControlledEnvironment = { clock:{now:number}, rng:{next:()=>number} }`；rng 用 mulberry32，server 回调里以 revision 作 clockNow、revision+1 作 rng 种子，二者都属状态、回放一致。

### 10.4 存储、透传与前端下钻

- **内容寻址存储**：`createExtensionModule` 对规范化 source 算 sha256 contentHash，初始 version=1；`ExtensionRegistry.upsert` 同 hash 原样返回、新内容 version+1；另提供五个点的自包含 `REFERENCE_SOURCE` 作为下钻起点。
- **透传链路**：`engine.ts` 新增 `ExtraValidate` 类型，`applyWorldProposal` 加第 4 可选参数，在 `validateWorldProposal` 后、`applyEffects` 前调用；`turn.ts`、`graph-runner.ts`、`play-turn.ts` 逐层透传，`index.ts` 导出全部扩展能力。钩子返回违规→`EXTENSION_VIOLATION`，钩子自身错误/非数组返回→`EXTENSION_FAILED`。
- **前端下钻**：Kernel Lab inspector 头部加「</> 下钻到代码」按钮，按 `NODE_EXT_POINT`（context→project；router/director/ai→prompt；parse→parse；validate→validate；commit→apply；input 无映射）打开代码 modal，有已存扩展则加载、否则以参考实现为起点，可编辑并 POST 保存；modal 底部明示纯函数与禁用约束。

### 10.5 证据与诚实边界

- **真实拦截**：保存 `custom.test.deny`（validate 恒返回一条违规）后以 graph 模式跑真实 turn，返回 `status=rejected`、`errorCode=EXTENSION_VIOLATION`、`message="custom.test.deny: test.deny 测试规则拦截"`，证明扩展在真实事务里生效、整笔回滚。
- **浏览器实测**：`scripts/pw-extension-drill.cjs` 8 项全过（下钻按钮、modal 加载参考实现、编辑保存、重开回显、context→project 映射、input 数据源提示）。
- **测试**：新增 `extension-sandbox.test.ts`（9 例）、`run-extensions.test.ts`（6 例），全套 **152/152 全绿**、typecheck 干净。
- **诚实边界**：当前为单进程 `node:vm` 隔离，**worker 进程级强隔离尚未做**；registry 暂无删除/禁用扩展端点（重启清空模块级单例）；`apply` 钩子的用户函数自动回流成画布节点、通用并排对照台尚未做（#86）；扩展只保证受控与确定性，业务规则合理性仍由模型与创作者负责。

### 10.6 本轮文件清单

- 新增：`src/extensions/extension-points.ts`、`extension-sandbox.ts`、`extension-store.ts`、`run-extensions.ts`；`test/extension-sandbox.test.ts`、`test/run-extensions.test.ts`；`scripts/pw-extension-drill.cjs`。
- 修改：`src/core/engine.ts`（ExtraValidate + 调用）、`src/core/errors.ts`（两错误码）、`src/kernel/turn.ts`、`graph-runner.ts`、`play-turn.ts`（透传）、`src/index.ts`（导出）、`apps/lab-web/kernel-lab.{html,js,css}`（下钻 modal 与样式）。
