# 剧情推演与记忆机制抽取蓝图

日期：2026-11-01

状态：提议
目标：从《隆中对》工程提取一个题材无关、模型供应商无关、可验证的 AI 互动叙事运行时。

## 1. 已存在的可复用机制

现有工程不是单纯的“角色设定 + 长 prompt”。它已经形成五个可以独立发表和展示的机制层。

### 1.1 规范世界状态与只追加事件

`WorldState v8` 保存世界修订、地点、人物状态、事实、历史吸引子、事件日志、活动互动和战役状态。玩家输入先成为带类型的规范事件，AI 响应必须绑定该修订；迟到响应不能覆盖新状态。

对应源码：

- `source/packages/contracts/src/world.ts`
- `source/packages/contracts/src/world-state.ts`
- `source/packages/game-domain/src/world/world-state-control.ts`
- `source/packages/game-runtime/src/campaign-runtime.ts`

通用价值：可回放、可存档、可拒绝 stale proposal，并能把“模型说过什么”和“世界真正发生了什么”分开。

### 1.2 带来源的人物连续性

每个 NPC 独立保存：

- knowledge：人物已经获知的世界事实及来源；
- belief：命题、置信度、支持/反驳事件；
- intention：当前意图、紧迫度和状态；
- commitment：对谁做出的承诺及履行状态；
- unresolved matter：未决事项；
- relationship/trust：质性态度、信任值与只追加证据；
- emotional state：当前情绪余波；
- memory event ids：该人物可检索的规范事件引用。

对应源码：

- `source/packages/contracts/src/world-character-state.ts`
- `source/packages/game-domain/src/world/proposal-continuity.ts`
- `source/packages/game-domain/src/world/world-request-context.ts`
- `source/docs/architecture/decisions/ADR-0006-structured-npc-memory-and-continuity.md`

通用价值：记忆不是可被模型重写的一段摘要，而是带事件来源、可验证状态转换和人物知识边界的账本。

### 1.3 历史吸引子

作者把必须保持的叙事结果声明为 `hard / elastic / free`，并用前置关系和 `pending / bridging / satisfied` 进度约束开放生成。AI 可以生成空白过程，但不能自行宣告节点完成；本地只在合法动作产生真实结果后派生提交。

对应源码：

- `source/packages/chapter-content/src/history-attractors.ts`
- `source/packages/game-domain/src/world/simulation.ts`
- `source/packages/game-domain/src/campaign/campaign-hook-progress.ts`
- `source/docs/architecture/decisions/ADR-0012-history-attractor-world-simulation.md`
- `source/docs/architecture/decisions/ADR-0015-unified-open-scene-turn-and-single-attractor-chain.md`

通用价值：不用预写分支树，也能让开放玩家行动最终收敛到作者不可丢失的叙事承诺。

### 1.4 有界多人微场景

玩家输入后，仲裁层只决定回应必要性、0—2 名必需回应者和现场是否继续。世界演化层一次生成可包含多名已批准人物，但只有一个行动主责；每个配角携带自己的连续性快照和效果权限，不能共享私有知识或夺取世界动作所有权。

对应源码：

- `source/packages/game-domain/src/world/arbitration.ts`
- `source/packages/game-domain/src/campaign/campaign-arbitration.ts`
- `source/packages/game-domain/src/campaign/campaign-request-participants.ts`
- `source/docs/architecture/decisions/ADR-0018-bounded-multi-character-micro-scenes.md`

通用价值：在降低调用次数的同时，保持人物知识隔离、说话资格、行动所有权和明确停止点。

### 1.5 提案—验证—原子提交

LLM 选择一个允许动作，并返回互斥结果 `scene_response / world_action_result / player_action_result`。本地验证请求修订、行动者、在场、知识、效果权限、地点、人物连续性和吸引子映射；全部通过才同时提交公开剧本与状态变化，任一失败则世界保持不变。

对应源码：

- `source/packages/contracts/src/ai-world.ts`
- `source/packages/game-domain/src/world/proposal.ts`
- `source/packages/game-domain/src/world/proposal-continuity.ts`
- `source/packages/game-domain/src/campaign/campaign-ai-authority.ts`
- `source/packages/game-domain/src/campaign/campaign-ai-outcome.ts`
- `source/docs/architecture/decisions/ADR-0023-atomic-ai-scene-outcomes.md`

通用价值：模型是提案者，不是数据库写入者，也不是规则真值源。

## 2. 不应进入通用框架的内容

以下内容必须留在游戏或示例适配器中：

- 六幕、三国人物、地点、原著文本、固定历史事实与美术音频；
- `insight / execution / coordination / integrity` 四项产品指标及博望结算；
- 第一至第六幕的钩子、邀请选项、职责与场景文案；
- `act3-*` 兼容路径、旧存档清理和项目专用投影；
- DeepSeek 请求实现、生产配置、日志和任何本地密钥；
- 游戏 Web UI、书册视觉、小游戏宿主、社区批注；
- 只对当前中文内容成立的提示词和错误样本。

## 3. 目标架构

```text
Author Spec
  ├─ Character profiles
  ├─ Attractor graph
  ├─ Scene hooks / capabilities
  └─ Deterministic reducers
            │
            ▼
Canonical State ── projection ──► Model Context
      ▲                              │
      │                              ▼
  atomic commit ◄── validation ◄── Structured Proposal
      │
      └──────── append-only Event Log ──► save/replay/view projections
```

建议使用五个核心包：

```text
packages/
  schema/        # 稳定 ID、事件、人物连续性、提案和存档的运行时 schema
  memory/        # 人物可见事件选择、来源追踪、知识与承诺状态机
  director/      # 吸引子、场景钩子、仲裁计划和允许动作
  engine/        # validate -> reduce -> commit、修订、幂等、回放
  adapters/      # ModelPort、StorePort、ClockPort、TelemetryPort
  testing/       # 固定模型、trace runner、性质测试与评测指标
examples/
  heist/         # 原创、无版权负担的最小可玩例子
  diplomatic/    # 多人物知识隔离与承诺测试
benchmarks/
  traces/        # 长程承诺、知识泄漏、stale proposal、吸引子收敛
```

第一版只做 TypeScript。Python SDK 可以在公共契约稳定后由 JSON Schema 自动生成或薄封装，避免同时维护两套规则真值。

## 4. 建议的最小公共模型

```ts
export interface NarrativeState {
  readonly schemaVersion: number;
  readonly revision: number;
  readonly clock: number;
  readonly facts: Readonly<Record<string, JsonValue>>;
  readonly actors: readonly ActorState[];
  readonly attractors: readonly AttractorProgress[];
  readonly events: readonly NarrativeEvent[];
  readonly activeScene: SceneState | null;
  readonly processedCommandIds: readonly string[];
}

export interface ActorState {
  readonly actorId: string;
  readonly locationId: string;
  readonly present: boolean;
  readonly knowledge: readonly KnowledgeClaim[];
  readonly beliefs: readonly Belief[];
  readonly intentions: readonly Intention[];
  readonly commitments: readonly Commitment[];
  readonly openMatters: readonly OpenMatter[];
  readonly memoryEventIds: readonly string[];
}

export interface ProposalEnvelope {
  readonly proposalId: string;
  readonly basedOnRevision: number;
  readonly actionId: string;
  readonly outcome: SceneOutcome;
  readonly beats: readonly PublicBeat[];
  readonly actorEffects: readonly ActorEffectProposal[];
}
```

核心事务语义：

```text
P_t = Model(Project(S_t, command_t))

S_(t+1) = Commit(S_t, P_t),  if Validate(S_t, P_t) = accepted
S_(t+1) = S_t,               otherwise
```

验证失败可以生成错误报告或有限结构修复请求，但不能静默删除效果后展示剧本。

## 5. 通用不变量

这些不变量应成为框架测试，而不是写进 prompt 的愿望：

1. **修订绑定**：`basedOnRevision !== state.revision` 必须拒绝。
2. **原子性**：公开剧本、人物效果、地点变化和吸引子进度全部成功或全部不发生。
3. **人物知识隔离**：人物上下文只包含其可见事件、知识、信念和公开资料。
4. **来源完整性**：知识、信念、承诺、信任和未决事项的变化必须引用已存在或同事务产生的事件。
5. **行动权限**：提案只能从本轮 `allowedActions` 和每名人物的 `allowedEffects` 选择。
6. **在场与受众**：发言者、受众、目击者和被描绘人物必须已在场或由同一事件合法建立。
7. **吸引子前置**：未满足前置时不能完成后续节点；模型不能直接写 `satisfied`。
8. **结果所有权**：普通 NPC 结果、玩家行动结果和纯现场回应互斥。
9. **幂等**：相同 command/proposal 不能重复追加事件或重复产生效果。
10. **可回放**：同一初始状态和已接受事件流产生相同状态摘要。

## 6. 抽取方式

不推荐直接移动现有文件。推荐按以下顺序做语义重实现：

### 阶段 A：冻结行为清单

- 从现有测试提炼上述十类不变量；
- 为每类保存一个通过 trace、一个拒绝 trace 和一个合法反例；
- 记录现有实现的输入、输出和错误分类，不复制题材文本。

完成标准：不依赖运行游戏，也能说明通用内核必须保持哪些行为。

### 阶段 B：建立最小内核

- 新建独立 package workspace；
- 先实现 schema、稳定 ID、事件、人物连续性和 `applyProposal`；
- 使用纯函数和注入端口，不依赖浏览器、文件系统或具体模型。

完成标准：所有状态转换离线、确定、可序列化，核心无生产依赖或只有一个运行时 schema 库。

### 阶段 C：导演与记忆

- 实现人物上下文投影和知识隔离；
- 实现单链/图式吸引子接口；
- 实现场景计划、允许动作、效果权限和有界微场景。

完成标准：两个原创示例能证明跨场景承诺、私有知识和作者节点收敛。

### 阶段 D：模型适配与可玩示例

- 定义供应商无关 `ModelPort`；
- 提供一个 OpenAI-compatible HTTP 适配示例，但核心不依赖它；
- 提供 deterministic fake 供测试，不在玩家示例中伪装真实生成。

完成标准：更换模型适配器不改变状态或校验代码；模型失败保留最后有效状态。

### 阶段 E：评测与论文

- 固定模型版本、温度、预算和随机种子；
- 运行基线、消融和完整系统；
- 发布匿名 traces、schema、评测脚本与统计方法；
- 用实验结果决定论文主张，不用架构图代替证据。

## 7. 首个公开发布版本范围

建议 `v0.1.0` 只承诺：

- 单玩家、文本优先；
- 单进程、单写入者；
- 2—8 名同场人物；
- 结构化人物连续性与事件来源；
- 线性或 DAG 吸引子；
- 供应商无关提案协议；
- JSON 存档、确定性回放和离线测试工具；
- 一个原创命令行示例和一个极简 Web 示例。

暂不承诺：分布式多玩家、向量数据库、自动内容生成器、Python/Unity/Unreal 全套 SDK、复杂战斗规则、语音和图像生成。先让核心机制小、清楚、可验证。

## 8. 主要风险

- **创新性风险**：PANGeA、NarrativeGenie、Generative Agents、NCP-Bench 和 2026 年的 canonical-state/PDVA 工作已有相邻贡献；论文必须用清晰差异与实证结果定位，不能声称“首个结构化 AI 叙事框架”。
- **公开权利风险**：游戏代码、原著文本、美术、音频和生成资产的权利来源不同；公开前必须做逐文件 provenance 审计。
- **过度抽象风险**：现有约 2.2 万行核心 TypeScript 包含产品历史。第一版目标应控制在约 3,000—6,000 行核心代码，而不是复刻所有功能。
- **评测偏差风险**：只用《隆中对》会把“熟悉原著”误当成机制有效。至少需要两个原创题材和未见 trace。
- **LLM 自评风险**：约束正确性应由程序化状态检查和人工标注共同评估；LLM judge 只能是辅助指标。

## 9. 立即可执行的下一步

1. 确认许可证、工作名和示例内容是否允许脱敏改写；
2. 建立独立 Git 仓库和 TypeScript workspace；
3. 从十个不变量开始写失败测试；
4. 实现 `schema + applyProposal + replay` 的最小纵向切片；
5. 同时建立论文实验数据格式，避免框架完成后才发现无法复现实验。
