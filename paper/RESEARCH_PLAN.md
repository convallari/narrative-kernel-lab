# 论文研究计划：受约束的长程 AI 互动叙事

日期：2026-11-01
状态：研究设计草案

## 1. 推荐题目

英文工作标题：

> **Narrative Kernel: Transactional World Evolution with Provenance-Aware Character Memory and Authorial Attractors**

中文工作标题：

> **Narrative Kernel：结合来源感知人物记忆与作者吸引子的事务式 AI 互动叙事框架**

备选标题：

- **Proposal, Validate, Commit: Reliable Long-Horizon State for LLM-Driven Interactive Narratives**
- **Open Scenes, Stable Worlds: Author-Guided Narrative Convergence under Free-Form Player Input**

## 2. 问题定义

LLM 能写出流畅的局部对白，但在长程互动中容易出现四类系统性问题：

1. 把未发生的文字描述当成已经提交的世界事实；
2. NPC 使用自己不应知道的信息，或忘记承诺和未决事项；
3. 玩家自由输入使剧情偏离作者必须保持的叙事节点；
4. 并发/迟到/非法生成导致剧本显示与存档状态不一致。

研究问题建议收敛为：

- **RQ1**：来源感知的结构化人物连续性，是否比完整对话、滚动摘要或自然语言检索记忆更能保持长程承诺、知识边界和关系连续性？
- **RQ2**：作者吸引子能否在不使用预写分支树的情况下，提高叙事节点达成率并减少硬跳转，同时保留玩家行动多样性？
- **RQ3**：提案—验证—原子提交协议，能否降低状态矛盾、迟到写入和部分提交，而不显著增加延迟与模型调用？
- **RQ4**：有界多人微场景能否在减少调用次数的同时维持人物知识隔离和回应完整性？

## 3. 贡献边界

建议主张以下组合贡献：

1. 一个事件溯源的规范叙事状态模型，把公开剧本与已提交世界效果绑定到同一修订；
2. 一个带来源证据和人物局部可见性的结构化连续性模型；
3. 一个用 `hard / elastic / free` 作者吸引子约束开放现场演化的导演机制；
4. 一个供应商无关的结构化提案、本地验证、原子提交协议；
5. 一个包含长程承诺、知识泄漏、剧情收敛、stale proposal 和多人现场的可复现实验套件。

不要单独声称以下内容首次提出：LLM 角色记忆、剧情节拍、世界状态、schema validation、event sourcing 或 drama management。创新性应来自这些机制在自由输入互动叙事中的组合、严格不变量和实验结果。

## 4. 与相邻工作的差异

| 工作                                             | 已有贡献                                         | 本文需要证明的差异                                                                         |
| ------------------------------------------------ | ------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Generative Agents (Park et al., 2023)            | 自然语言经验流、反思和动态检索                   | 本框架使用带来源的类型化人物连续性与本地状态机，不允许摘要覆盖权威事件                     |
| Façade (Mateas & Stern, 2005)                    | 手工行为与 drama manager 组织 story beats        | 本框架允许 LLM 提出开放现场，但把动作权限和状态提交留给确定性内核                          |
| DODM / SBDM                                      | 用 plot points、干预动作和质量函数管理剧情       | 本框架不搜索完整剧情路线，而使用在线吸引子和合法桥接约束开放生成                           |
| NarrativeGenie (Kumaran et al., 2024)            | LLM 生成部分有序 narrative beat 图并动态导演     | 本文聚焦运行时的私有人物状态、事件来源、事务提交和长程一致性                               |
| PANGeA (Buongiorno et al., 2024)                 | 记忆系统、验证系统、游戏引擎插件和多模型评测     | 本框架应突出“验证规则不由同一 LLM 决定”、人物知识隔离和原子提交                            |
| NCP-Bench (Ma et al., 2026)                      | 长程 narrative commitment preservation 基准      | 本文提供机制并可借鉴/扩展其承诺压力测试，而不仅评估模型本身                                |
| Orchestrated Reality / PDVA (Huang et al., 2026) | canonical JSON state 与 Plan-Diff-Validate-Apply | 这是最接近的工作；本文必须实证区分人物局部认知、作者吸引子、多人物原子现场和已运行游戏证据 |

相关原始资料：

- [Generative Agents](https://arxiv.org/abs/2304.03442)
- [Structuring Content in the Façade Interactive Drama Architecture](https://ojs.aaai.org/index.php/AIIDE/article/view/18722)
- [Authoring an Interactive Narrative with Declarative Optimization-Based Drama Management](https://ojs.aaai.org/index.php/AIIDE/article/view/18761)
- [NarrativeGenie](https://ojs.aaai.org/index.php/AIIDE/article/view/31868)
- [PANGeA](https://ojs.aaai.org/index.php/AIIDE/article/view/31876)
- [Can LLM Agents Stick to the Script? / NCP-Bench](https://arxiv.org/abs/2608.08160)
- [Orchestrated Reality](https://arxiv.org/abs/2606.16014)
- [Lost in Stories / ConStory-Bench](https://aclanthology.org/2026.findings-acl.410/)

## 5. 系统形式化

定义规范状态：

\[
S_t = (W_t, E_t, C_t, A_t, I_t)
\]

其中：

- \(W_t\)：地点、事实和公共世界状态；
- \(E_t\)：只追加规范事件；
- \(C_t\)：每名人物的知识、信念、意图、承诺、关系和未决事项；
- \(A_t\)：作者吸引子及前置进度；
- \(I_t\)：当前有界互动和回应义务。

给定玩家命令 \(u_t\)，系统先追加玩家事件，再为人物 \(i\) 产生局部投影：

\[
O_i(S_t) = Profile_i \cup VisibleEvents_i \cup Continuity_i \cup Allowed_i
\]

模型产生提案：

\[
P_t \sim LLM(O_i(S_t), u_t)
\]

状态转换为：

\[
S_{t+1} =
\begin{cases}
T(S_t, P_t), & V(S_t, P_t)=\text{accept} \\
S_t, & V(S_t, P_t)=\text{reject}
\end{cases}
\]

这里 \(V\) 是确定性验证器；\(T\) 是原子 reducer。模型不能直接调用 \(T\)，也不能返回任意数值修改。

人物 \(i\) 的可见事件至少满足：

\[
VisibleEvents_i = \{e \in E_{\le t} \mid Observe(i,e) \lor e.id \in MemoryIds_i\}
\]

读者可见事件不自动成为人物知识；同地点也不自动共享所有私有知识。

## 6. 实验设计

### 6.1 场景集

至少三个题材，每个场景 20—100 回合：

1. **外交谈判**：三名人物拥有互不相同的秘密和相互冲突的承诺；
2. **封闭式悬疑**：人物通过目击逐步获得知识，测试泄漏和错误确证；
3. **历史/任务收敛**：存在 hard 与 elastic 节点，玩家可以合作、拖延、拒绝或越权。

《隆中对》只能作为额外生态有效性案例，不应是唯一数据集。公开数据使用原创角色和事件。

### 6.2 比较系统

- **B0 Transcript**：固定窗口的最近对话；
- **B1 Summary**：最近对话 + 滚动自然语言摘要；
- **B2 Retrieval Memory**：完整自然语言事件库 + embedding 检索；
- **B3 Structured Memory**：类型化人物状态，但没有来源/权限验证；
- **B4 LLM Validation**：生成后由第二次 LLM 判断是否符合规则；
- **Ours**：结构化连续性 + 来源 + 吸引子 + 确定性验证 + 原子提交。

如果成本有限，优先保留 B0、B2、B4 和 Ours，另外做内部消融。

### 6.3 消融实验

- 去掉人物局部知识过滤；
- 把类型化连续性替换为单段摘要；
- 去掉事件来源引用；
- 去掉 attractor，仅给自然语言剧情目标；
- 去掉修订绑定；
- 允许剧本和状态分两步提交；
- 把多人微场景拆成逐人物请求；
- 用 LLM judge 替代确定性验证器。

### 6.4 指标

程序可判定指标：

- commitment preservation rate；
- epistemic leakage rate；
- dangling provenance / invalid reference rate；
- stale proposal acceptance rate；
- partial commit rate；
- attractor completion 与 prerequisite violation；
- dead-end / forced-jump rate；
- deterministic replay pass rate；
- 每回合模型调用数、输入/输出 token、墙钟延迟和修复率。

人工评测指标：

- 人物可信度；
- 对玩家输入的响应性；
- 因果连贯性；
- 玩家感知到的能动性；
- 桥接是否自然，而非生硬拉回主线。

文本多样性只能作为辅助指标，不能用词汇差异代替玩家能动性。

### 6.5 统计计划

- 在运行前预注册主指标、排除规则和模型参数；
- 对每个场景、系统、模型至少运行多个固定种子；
- 成对使用相同玩家 action trace，减少输入差异；
- 二元错误率报告置信区间并使用配对检验；
- 延迟和 token 报告中位数、IQR 与尾部值；
- 人工标注至少双人重叠子集，报告一致性；
- 保存所有已接受/拒绝 proposal、错误分类和状态 hash，隐藏模型推理链。

## 7. 论文结构

1. Introduction：自由输入、作者控制和长期一致性的三角矛盾；
2. Related Work：interactive narrative、LLM agents、memory、controllable generation、state validation；
3. Problem Formulation：规范状态、人物局部观察、吸引子和事务提交；
4. Framework：schema、memory、director、proposal protocol、validator、runtime；
5. Implementation：TypeScript 核心、模型端口、存档与回放；
6. Evaluation：场景、基线、消融、指标；
7. Results；
8. Discussion：作者负担、生成自由度、失败模式、隐私和模型依赖；
9. Limitations；
10. Conclusion。

## 8. 投稿策略

最匹配的是 AIIDE 或 FDG 的游戏 AI / game technology 方向。若加入正式玩家实验和体验量表，可进一步考虑 CHI PLAY；如果主要贡献是系统与可复现实验，不应为了 HCI venue 临时做一个样本不足的用户研究。

截至 2026-11-01，FDG 2027 官网已上线，公开信息显示会议计划在 2027-06-21 至 2027-06-24 于 Melbourne 举行；第三方日程汇总列出的 full paper 截止为 2027-01-11，正式提交前必须以 [FDG 2027 官网](https://fdg2027.org/) 最新 CFP 为准。这个时间窗口只适合已有实验实现的稿件；当前更稳妥的目标是先完成可复现框架和技术报告，再选择 AIIDE 2027 或后续 venue。

## 9. 论文成立所需的最低证据

在写摘要中的结论前，至少应有：

- 一个公开、可运行的匿名核心仓库；
- 三个原创场景和固定 trace；
- 四个以上比较系统/消融；
- 至少两种模型或一种模型的多个规模；
- 1000 回合以上的累计自动化互动；
- 对主要一致性错误的程序化判定与人工抽查；
- 完整成本、失败率和负面结果报告；
- 从真实游戏迁移而来的生态案例，但不依赖受版权保护内容复现结论。

## 10. 当前最需要避免的写法

- “解决了 LLM 幻觉”——只能说降低了某些可定义、可检测的状态违规；
- “保证叙事一致性”——自由文本语义不可能被 schema 完全证明；
- “完全保留玩家自由”——吸引子仍是作者约束，需要用多样性和玩家感知评测；
- “首次提出记忆/世界状态/剧情节点”——已有大量先行工作；
- 只展示成功案例——必须公开拒绝、暂停、修复失败和剧情生硬回收的负面 trace。
