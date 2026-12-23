# Narrative Kernel Lab · AI 游戏运行时

当角色说出一句不该知道的暗号，创作者可以沿着个人记录、检索结果和模型输入逐步排查。Narrative Kernel Lab 让游戏开发者和叙事策划自行设计角色记忆规则，用同一组对话比较修改前后的效果，再从同一存档试演不同的行动。

[![Node.js](https://img.shields.io/badge/Node.js-24-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-6-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: All Rights Reserved](https://img.shields.io/badge/license-All%20Rights%20Reserved-red)](NOTICE.md)

## 《浮灯驿》系统实录

[![《浮灯驿》运行时，左侧为当前对局，右侧可查看角色状态，下方展示节点执行过程](docs/demo/studio.png)](https://github.com/convallari/narrative-kernel-lab/releases/download/studio-2026-12-23/Narrative-Kernel-Studio.mp4)

**[下载实录 · 2 分 44 秒](https://github.com/convallari/narrative-kernel-lab/releases/download/studio-2026-12-23/Narrative-Kernel-Studio.mp4)**　·　[8 页演示文稿（内嵌视频）](https://github.com/convallari/narrative-kernel-lab/releases/download/studio-2026-12-23/Narrative-Kernel.pptx)　·　[Windows x64 便携版](https://github.com/convallari/narrative-kernel-lab/releases/download/studio-2026-12-23/Narrative-Kernel-Windows.zip)　·　[中文字幕](docs/demo/studio.zh-CN.srt)

实录沿用原对局的模型回复。先看私聊和角色记忆，01:28 进入架构画布检查模型输入，02:03 从同一份存档试演两种交钥匙的行动。PPT 补充设计方法、对照实验与局限。

## 运行第一局

Windows x64 便携包解压后双击 `Narrative-Kernel/Start.cmd` 即可。源码版需要 Node.js 24，双击 `Start-Kernel-Lab.cmd` 或运行 `node scripts/launch-lab.mjs`。首次打开进入游戏运行时，之后会恢复本机存档。

- 左侧运行当前剧本。点击角色，右侧检查它的位置、动机、物品、承诺与亲历事件。底部显示已保存架构及对应的执行记录，可选择节点进入画布。
- 右上「分支试演」从同一份快照计算两个提案。展开「改写行动」可以更换执行者、物品、受众或剧情目标，也可编辑 JSON。修改后重新试演，点击「提交分支」才改变正式存档。切换世界、架构变更或进度变化后需要重新试演。
- 操作示例来自《浮灯驿》。先让沈砚和明婆婆分别交出第二把钥匙，再观察物品归属。若要体验完整剧情，可从新局开始依次选择首个金色动作，途中在水码头找阿橹、在灯铺查物证，最后回灯台验银、对质、结案。选择先立银契会引出另一条承诺记录。
- 选择「世界编辑」制作自己的场景、角色、物品和初始条件。「架构画布」负责记忆模块、节点代码、提示词、连线与上下文预览。「游戏舞台」可切换到面向玩家的界面。时间线回退会移除所选时刻之后的进度。
- 默认使用本地规则和预设行动，角色对白来自剧本。金色剧情动作专为内置剧本编写。通用分支试演根据当前世界生成，并可编辑。要让模型生成提案，配置模型后选「AI 自由输入」。发出的上下文由当前架构决定，请先核对模型服务与数据范围。

## 记忆实验（独立调试工具）

在导航栏打开「记忆实验」。运行 `node scripts/build-designer.mjs` 可另行构建离线实验页 `output/release/Kernel-Lab.html`。离线版模拟对话写入并运行同一读取函数，完整应用通过本地内核写入和重放。两者可互相导入方案与测试。

1. 在右侧输入原话和追问。选择私聊、公开通知、有人缺席、隔轮追问中的任意组合，修改三位角色的名字，检查每条预期。也可点「单独写一条」自定 1 至 8 名角色的在场情况和预期。每组最多 12 条。
2. 点击验证。逐人检查是否按预期写入、当前输入是否有原话。展开筛选记录查看哪一轮被排除或命中。测试每隔一轮会插入一条公开的「进度记录」。
3. 在「比较读取范围」里固定其他条件，比较三种权限。「试算下一步」实际重跑一批只改一项的方案。只显示保留原有通过项且能改善当前结果的建议，采用前可审阅。
4. 在已经通过的测试上点「找反例」。输入另一种有效问法，或增加间隔。确认预期仍然适用，再把失败加入本组。保存版本后可继续编辑或导出方案与测试。
5. 修改规则后，点击测试下方的「上次对比」查看逐项、逐人变化。要复测已保存的规则，在「我的方案」选择「与当前对比」。两套规则都使用当前草稿的测试和预期。导出对比记录可留存证据，换机编辑请用「导出方案与测试」。
6. 完整版支持将保存的方案送到架构画布，或用新旧版本重跑相同测试。回归页优先选择最近保存的设计，再选择已保存的试玩用例。用户主动选择后才使用内置剧本。

默认先按在场情况与私聊对象过滤，再保留最近 2 条。开启按提问召回后，提问与原话或回复含相同的连续两个汉字或字母数字时会优先选入。常驻词只优先排列可读记录，仍受输出上限约束。这里只检查亲历事件字段，不能由此推断模型必定答对或其他字段不会泄露信息。

### 记忆读取规则实验

用「答辩改到图书馆三楼。」和「答辩在哪儿？」生成四项测试，间隔 6 轮。「所有人」和「只给答话人」都只通过 1 项。前者让无权角色看到原话，后者漏掉公开发言的听众。「按在场与私聊」通过 3 项。开启按提问召回后通过全部 4 项。

选择隔轮追问，在「找反例」中输入「我该去几楼？」。保留预期并加入后为 4/5。将「答辩」设为常驻词后为 5/5。此时将输出上限改为 1，本组仍为 5/5，人均每次输入从 1.6 条降至 0.8 条。它统计记录条数，不能换算成模型费用。

保留这套规则，在「管理测试」中批量追加「周四交稿」和「截止时间呢？」。新一组只通过 3 项，合计 8/9。这个结果说明常驻词只覆盖了部分需求。以上操作无法证明对任意对话都有效。

另一个实验可以从演示方案开始。在「我的方案」导入此前导出的实验 JSON，保存为「上限 1 条」。编辑第五项，保持六轮间隔，在「自定义中间对话」输入「答辩需要带学生证。」。两条消息都命中了常驻词，较新的提醒挤掉了地点，结果变成 4/5。把上限改为 2，再与保存的版本对比。此时两套规则面对同一条新提醒，通过数为 4/5 和 5/5，漏发从 3 人次降至 0，人均输入从 0.8 条升至 1.2 条。

## 工作区

| 工作区 | 路径 | 主要任务 |
| --- | --- | --- |
| 游戏运行时 | `/` | 运行和检查同一局游戏，试演并提交分支 |
| 记忆实验 | `/designer` | 创建规则、测试与版本 |
| 回归测试 | `/regression` | 用同一套测试比较两个版本，区分新增失败、修复与待核查 |
| 架构实验 | `/kernel-lab` | 在画布上调整模块、源码与连线，检查输入差异 |
| 场景编辑 | `/world` | 设置角色、场景、物品及初始状态 |
| 试玩调试 | `/stage` | 试玩本地预设或 AI 对话，切到调试模式查看执行过程 |
| 记忆检查 | `/?current` | 核对实际试玩的对话写入与下一轮输入，把异常存为测试 |
| 示例库 | `/?examples` | 可选的《浮灯驿》演示和两套跨剧本测试，共 16 条 |

## 数据和分享

当前标签页在会话存储中保留方案草稿，浏览器本地存储保留已保存的设计。完整版还会把架构快照和测试原文保存在本机服务中。正式启动会把对局和回退快照保存在 `private/lab/session-v1.json`。对外分享前检查导出的对话原文，勿分享 private 目录。运行 `node scripts/build-guide.mjs` 可单独构建剧本示例页。

## 技术结构

TypeScript 内核校验动作提案后提交世界状态。角色投影按事件受众和记忆记录划分可见信息。Web 工作台可以编辑检索逻辑并查看组装结果。记忆检查页独立使用核心可见性规则和实际组装数据进行核对，便于发现检索记录与最终输入不一致的情况。

## 快速开始

需要 Node.js 24。Windows 用户请双击项目文件夹内的 `Start-Kernel-Lab.cmd`。启动器会先验证服务，再打开默认浏览器。使用时保持启动窗口打开。如果默认端口被占用，请使用窗口中显示的实际地址。仅启动无需安装开发依赖，也可运行 `node scripts/launch-lab.mjs`。需要开发和类型检查时再运行以下命令。

```powershell
npm install
npm run lab
```

打开 <http://127.0.0.1:4317/>。

## 验证

```powershell
npm run check
npm run verify:runtime  # 需要本机 Playwright Chromium
node scripts/verify-stage.mjs  # 使用回环地址模拟模型服务
```

该命令会执行 TypeScript 类型检查和完整测试集。有本地 Playwright Chromium 时，运行 `node scripts/verify-designer.mjs` 检查版本复测和架构画布。构建离线版后运行 `node scripts/verify-portable.mjs` 核对离线和完整版的结果。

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
apps/lab-web/   记忆检查、场景编辑、试玩调试与架构实验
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
- [架构画布](docs/CANVAS_GUIDE.md)
- [回归验证](docs/REGRESSION_PLAN.md)
- [许可与声明](NOTICE.md)

## 项目状态

2026-12-23 · 研究原型。现已支持编辑世界与架构、查看角色实际输入、从同一存档试演分支，以及把试玩时暴露的问题保存为回归用例。见[版本说明与复现步骤](docs/STUDIO.md)。

在《浮灯驿》的 12 条固定用例上，共用聊天记录通过 6 条，只给答话人通过 5 条，按在场和私聊范围读取通过 12 条。运行 `node scripts/verify-studio.mjs` 可复现 PPT 的对照结果。测试检查原话的写入与读取，模型回答质量还需要单独评估。

## License

Copyright © 2026 Xiaoyu Zhang。**保留所有权利（All Rights Reserved）。**

未经版权人事先书面许可，任何人不得复制、修改、分发本仓库中的代码、文档与演示素材，也不得将其用于商业用途。在 GitHub 平台内查看与 fork 遵循 GitHub 服务条款，不构成额外授权。完整声明见 [NOTICE.md](NOTICE.md)。
