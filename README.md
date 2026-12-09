# Narrative Kernel Lab

> 面向 AI 互动叙事与游戏玩法验证的可视化研究型运行时。
>
> **核心主张：让叙事状态、角色记忆和 AI 行为都成为可检查、可回放、可实验的系统。**
>
> A visual research runtime for AI interactive storytelling: make narrative state, character memory, and model behavior inspectable, replayable, and testable.

[![Node.js](https://img.shields.io/badge/Node.js-24%2B-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Tests](https://img.shields.io/badge/tests-172%20passing-2ea44f)](#验证)
[![License: All Rights Reserved](https://img.shields.io/badge/license-All%20Rights%20Reserved-red)](NOTICE.md)

## 项目简介

Narrative Kernel Lab 是一个 topic-neutral 的 AI 互动叙事研究内核。它把传统依赖提示词和黑盒模型的角色行为，拆解为可以被编辑、验证、回放和对比的运行时结构，适合用于：

- AI 游戏和互动故事的玩法原型
- 角色记忆、关系与承诺的状态管理
- 多轮剧情的可回放实验与 A/B 对照
- 技术评审与架构沟通中的可运行 Demo 与研究验证

项目当前包含一个本地 Web Lab，可直接查看架构、运行场景和角色状态。

## 为什么值得展示

### 1. Self-hosted live source

记忆模块、架构节点和运行逻辑以项目源码形式存在。开发者可以直接编辑节点、查看 Diff，并观察修改如何影响后续叙事状态。

### 2. Open State + Open Actions

角色状态以结构化数据表达，AI 行为通过受约束的 Open Actions 进入状态演化流程。每次变化都经过校验并支持原子回滚，便于解释和调试。

### 3. Architecture-under-test

系统把叙事架构本身纳入测试。可以运行确定性场景、并行分支和红队用例，检查角色行为是否符合约束，而不是只凭最终文本判断效果。

### 4. 面向产品原型的可视化入口

- `/kernel-lab`：实时架构台，查看节点、Context 组装与状态提交
- `/stage`：运行互动场景，观察叙事回合和角色反应
- `/world`：编辑世界、角色和初始状态

## 快速开始

环境要求：Node.js 24。

```powershell
npm install
npm run lab
```

打开 <http://127.0.0.1:4317/>。

## 验证

```powershell
npm run check
```

该命令会执行 TypeScript 类型检查和完整测试集。

其他常用命令：

```powershell
npm run example      # 运行外交场景示例
npm run benchmark    # 运行协议基准实验
npm run lab:once     # 启动一次本地服务
```

## 目录结构

```text
src/core/       状态、角色、效果与叙事引擎基础类型
src/kernel/     开放动作、运行器、并行实验与解释能力
src/extensions/ 可插拔扩展与沙箱
src/lab/        本地 Lab 服务与 API
apps/lab-web/   Kernel Lab、Stage、World 三个前端入口
examples/       可运行场景与红队示例
test/           单元测试、协议测试与架构测试
docs/           架构、实验平台与演示文档
scripts/        本地诊断与构建辅助脚本
results/        基准实验输出数据
paper/          研究计划与路线图
archive/        历史版本归档（legacy canvas / lab / pages）
```

## 文档入口

- [产品定位](PRODUCT.md)
- [设计说明](DESIGN.md)
- [系统架构](docs/ARCHITECTURE.md)
- [实验平台设计](docs/EXPERIMENT_PLATFORM_DESIGN.md)
- [演示脚本](docs/DEMO_SCRIPT.md)
- [许可与声明](NOTICE.md)

## 项目状态

当前版本是持续迭代中的研究原型。核心引擎、Web Lab、示例场景和测试集已经纳入仓库，后续会继续完善更多玩法模板、模型适配器和部署方式。

## License

Copyright © 2026 Xiaoyu Zhang。**保留所有权利（All Rights Reserved）。**

未经版权人事先书面许可，任何人不得复制、修改、分发本仓库中的代码、文档与演示素材，也不得将其用于商业用途。在 GitHub 平台内查看与 fork 遵循 GitHub 服务条款，不构成额外授权。完整声明见 [NOTICE.md](NOTICE.md)。
