# 机制来源与项目边界

日期：2026-11-10
状态：独立项目已建立

## 为什么要分离

原游戏同时包含章节内容、UI、生产模型调用、存档兼容和大量产品规则。如果直接在原仓库里继续做论文实验，机制变化可能破坏游戏，游戏需求也会不断改变实验对象。

本项目因此只保留可通用、可重复、可独立解释的机制。原游戏与研究项目之间没有运行时依赖，也不共享 `node_modules`、配置、构建产物或 Git 历史。

## 从原章节确认过的机制

| 机制 | 原游戏中的位置 | 本项目中的重实现 |
| --- | --- | --- |
| 规范世界状态和事件日志 | `packages/contracts/src/world.ts`、`world-state.ts` | `src/core/types.ts`、`state.ts` |
| 人物可见事件和记忆上下文 | `world/world-request-context.ts` | `src/core/projection.ts` |
| 承诺建立、更新和来源事件 | `world/proposal-continuity.ts` | `src/core/engine.ts`、`src/memory/commitment-memory.ts` |
| 过期提案拒绝和状态提交 | `world/proposal.ts` | `src/core/engine.ts` |
| 历史吸引子及前置关系 | `world/simulation.ts` | `src/core/types.ts`、`engine.ts` |
| 模型提案协议 | `contracts/src/ai-world.ts` | `src/core/simulation.ts` |

这些路径只用于说明研究来源。独立仓库不会导入它们。

## 明确保留在原游戏中的内容

- 三国人物、章节、历史事实、原著文本和美术音频；
- 六幕钩子、战役指标、博望结算和旧第三幕兼容路径；
- 游戏 Web UI、小游戏宿主和社区批注；
- DeepSeek 或其他生产模型的配置、日志、密钥及错误样本；
- 针对当前中文内容写成的提示词和特殊修复规则；
- 原存档格式与迁移代码。

## 抽取原则

1. 不复制整份产品核心文件，只重建被明确测试的不变量；
2. 例子使用原创、题材无关的人物和事件；
3. 模型可以提出候选效果，但不能直接修改规范状态；
4. 结构测试、真实模型实验和玩家体验分别报告；
5. 尚未由实验支持的主张写成假设，不写成结论。

## 物理隔离结果

- 原项目：`first-act-standalone-complete-20260920`
- 研究项目：`narrative-kernel-lab`
- 原项目中的 `framework-extraction` 已整体迁出；
- 研究项目可独立执行安装、测试、案例和基准命令；
- 研究项目尚未配置远端或公开发布。
