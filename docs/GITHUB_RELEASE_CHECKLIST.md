# GitHub 首发清单

状态：发布前检查表

## 1. 权利与隔离

- [ ] 确认代码作者和雇佣/合作协议允许公开。
- [ ] 新仓库不包含《三国演义》正文快照、游戏剧本、美术、音频、字体和生成资产。
- [ ] 不包含 `.env`、本机 AI 配置、失败原文日志、玩家输入或存档。
- [ ] 不复制 DeepSeek 生产适配器；示例使用供应商无关接口。
- [ ] 所有示例人物、地点和剧情均为原创或明确许可。
- [ ] 对迁移文件记录来源、改写说明和原始版权归属。
- [ ] 使用 secret scanner 和大文件检查扫描完整历史，而不只扫描当前工作树。

## 2. 许可证

推荐优先评估 **Apache License 2.0**：它对商业采用友好，并包含明确专利授权和贡献条款，适合框架与论文共同发布。若目标只是最简传播且没有专利顾虑，可选择 MIT。

- [ ] 项目负责人确认 Apache-2.0 或 MIT。
- [ ] 添加 `LICENSE` 和每个第三方依赖/样例的 `NOTICE`。
- [ ] 确认依赖许可证与所选许可证兼容。
- [ ] 若论文可能涉及专利，公开代码或论文前先完成机构流程。

## 3. 仓库结构

- [ ] `README.md`：30 秒价值说明、5 分钟 quick start、架构图和失败边界。
- [ ] `docs/concepts.md`：state、event、memory、attractor、proposal、commit。
- [ ] `docs/authoring.md`：如何声明人物、权限、吸引子和 reducer。
- [ ] `examples/`：至少一个 CLI 和一个最小 Web 示例。
- [ ] `benchmarks/`：固定 trace、预期违规和评测命令。
- [ ] `CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`SECURITY.md`。
- [ ] issue templates、PR template、changelog 和版本策略。

## 4. 工程门禁

- [ ] Node LTS 范围明确，lockfile 已提交。
- [ ] `npm test`、typecheck、lint、format check 在干净 clone 通过。
- [ ] CI 覆盖 Windows、Linux，必要时覆盖 macOS。
- [ ] 核心测试不联网、不调用真实模型、无随机不稳定性。
- [ ] schema 有版本；破坏性变更有迁移或明确拒绝策略。
- [ ] 构建产物不包含 tests、fixtures、prompt 日志或密钥。
- [ ] npm package 的 `files` 白名单经过 `npm pack --dry-run` 检查。
- [ ] 同一初始状态与事件流的 replay hash 跨平台一致。

## 5. 文档诚实性

- [ ] 明确说明框架能保证的是结构化状态不变量，不是任意自然语言绝对正确。
- [ ] 明确模型失败、响应非法和存档失败时的行为。
- [ ] 提供拒绝 proposal 的最小例子，而不只展示 happy path。
- [ ] 标注实验使用的模型、日期、参数、成本和不可复现因素。
- [ ] 不把《隆中对》的自动测试数量当成通用框架效果证据。

## 6. 首发版本建议

- 版本：`0.1.0`，API 标记 experimental；
- 发布物：GitHub source + docs + examples + benchmark traces；
- 可选：npm prerelease；
- 不在首发承诺 Unity/Unreal/Python 全套支持；
- 首个 tag 前由独立审查检查 schema、存档、提示注入和许可证边界。

## 7. 外部动作

以下动作必须由项目负责人确认后执行：

- [ ] 创建 GitHub 组织或选择个人账号；
- [ ] 确认仓库名和可见性；
- [ ] 初始化远端、推送、设置分支保护；
- [ ] 发布 tag / GitHub Release / npm 包；
- [ ] 上传论文预印本或向会议投稿；
- [ ] 对外宣布项目。
