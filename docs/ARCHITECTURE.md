# 自举式记忆架构画布、开放动作协议与平行分叉实验台

更新日期：2026-12-07
状态：**已全面落地并验证**（`tsc --noEmit` 零错误，167/167 项自动化测试全绿）。

## 一、三大第一性原理设计

1. **模块级自举真源码（Self-Hosted Live Source）**
   - 定义于 `src/core/self-hosted-arch.ts`（`SelfHostedMemoryModule` 与 `SelfHostedPipelineNode`）。
   - 系统出厂的 4 大记忆模块（`episodic_events` 亲历滑窗+关键词联想、`semantic_knowledge` 长期认知、`commitments_mind` 承诺与心理、`social_ledger` 信任与矛盾动态账本）和 7 个管线节点（`context_assembler`、`router`、`director`、`actor_turn`、`reflector`、`validator`、`committer`）本身就是直接运行在 V8 确定性沙盒中的 JS 源码与完整 Prompt。
   - 用户在 `/kernel-lab` 中点击画布任一节点，下方直接打开该节点正在执行的真实代码（支持行级出厂 Diff 对比与一键恢复出厂）。

2. **代码-数据 `<100ms` 实时联动与可视化 Context 预算条**
   - `dryRunArchitecturePreview`（`src/kernel/open-runner.ts`）无需调用远程大模型，在用户输入代码的 65ms 防抖后即刻对当前世界状态 `rN` 执行纯确定性沙盒重算：
     - 逐条返回 `auditItems`（高亮 `✓ 筛入 Context` 与 `✗ 剔除/认知隔离` 及原因）；
     - 实时计算 `contextSegments` 驱动中部彩色比例条，直观呈现系统指令、身份底座与各记忆模块的 Token 占比。

3. **开放动作协议与纯粹自主演化（Open Actions & Autonomous Evolution）**
   - `executeOpenTurnDraft` 将模型输出的动作自动分流为内核基础动作与任意自定义开放动作（Open Actions），送入各启用模块的 `applyActionCode` 校验并计算 `nextState`。
   - 任一内置护栏或模块 `applyActionCode` 返回 `{ ok: false, code, message }`，整回合（含基础状态与所有模块状态）100% 原子回滚。
   - 严守架构实验纯粹性：干跑单测（`commit: false`）与时光分叉 A/B 实验（`runParallelAbFork`）均在不可变快照上无副作用运行，绝不人为篡改对局记忆。
