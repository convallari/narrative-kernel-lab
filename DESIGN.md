---
name: Narrative Kernel Lab
description: 可编辑、可执行、可追溯的 NPC 节点画布。
colors:
  accent: "#315fa8"
  accent-hover: "#234c8d"
  background: "#eef1f4"
  paper: "#fff"
  ink: "#243341"
  muted: "#657383"
  line: "#d5dde5"
  header: "#172838"
  hover: "#eaf0f9"
  hover-border: "#8ba7cd"
  focus: "#5e8bc9"
  node-border: "#c8d3df"
  node-head: "#f7f9fb"
  done: "#4f9271"
  failed: "#bb4a41"
  evidence: "#f3f6f9"
typography:
  title:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "20px"
    fontWeight: 700
  body:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "14px"
    lineHeight: 1.5
  label:
    fontFamily: '"Segoe UI", "Microsoft YaHei", sans-serif'
    fontSize: "12px"
  code:
    fontFamily: "Consolas, monospace"
    fontSize: "12px"
    lineHeight: 1.7
rounded:
  control: "5px"
  node: "12px"
spacing:
  compact: "8px"
  small: "12px"
  panel: "22px"
components:
  button:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 11px"
  button-primary:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.paper}"
    rounded: "{rounded.control}"
    padding: "8px 11px"
  button-primary-hover:
    backgroundColor: "{colors.accent-hover}"
  input:
    backgroundColor: "{colors.paper}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "8px 11px"
  node:
    backgroundColor: "{colors.paper}"
    rounded: "{rounded.node}"
    width: "230px"
  node-heading:
    backgroundColor: "{colors.node-head}"
    padding: "10px 12px"
---

# Design System: Narrative Kernel Lab

## Overview

当前默认入口采用紧凑的深蓝页头、蓝色操作强调、蓝灰画布与白色节点。视觉层级服务于编辑模块、执行流程及核查调用证据，不引入额外品牌隐喻。

本文件从 `apps/lab-web/canvas.css`、`canvas.html` 与 `canvas.js` 提取已实现的系统。表面布局与 Operate 方向记录在 `.impeccable/surfaces/apps-lab-web-canvas-html.md`；行为说明见 `docs/CANVAS_GUIDE.md`。没有已批准的视觉稿或正式 seed card，不将文档描述视为此类审批记录。

旧 `/research`、`/first`、`/full` 页面保留原浅绿视觉；其实际样式文件仍是维护这些旧页面的依据。旧绿色不是当前画布默认系统，也不因本文刷新而要求旧页面换色。

**Key Characteristics:**

- 紧凑系统字体、标准表单、细边框和平面容器。
- 蓝色表示主要操作及选择；执行状态同时显示文字。
- 图结构、可编辑详情和运行证据保持邻近。
- 长内容在所属区域滚动或换行。

## Colors

### Primary

`accent` 用于运行全部、节点选择、NPC 标签和活动连线；`accent-hover` 用于主要按钮悬停。`focus` 提供键盘焦点。普通按钮通过 `hover` 与 `hover-border` 显示悬停。

### Neutral

`header` 构成深蓝页头；`background` 是蓝灰工作底色。`paper` 用于节点、检查区与工具栏，`node-head` 区分可拖动标题。`ink`、`muted` 分别承担主要文本与辅助说明；`line`、`node-border` 划分区域与节点。`evidence` 承载代码和 JSON。

节点边框的 `done`、`failed` 只表达执行状态，同时保留“已执行”“失败”文字。NPC 分组使用浅色填充、虚线边界与组名，不为每个角色引入独立品牌颜色。

## Typography

系统无衬线字体承担中文界面；Consolas 等宽字体承担代码和 JSON，没有独立展示字体。

- 页头名称为 19px 粗体；检查区标题使用 `title`；分区标题为 14px 粗体。
- 正文与标准控件使用 `body`；标签、节点预览和历史控件使用 `label`。
- 辅助 NPC 标签与端口为 11px；节点类型为 10px，仅用于次级信息。
- 编辑文本框为 13px、1.7 行高，代码使用 `code`。缩放与运行进度采用等宽数字。
- 长节点名称省略显示，预览限制两行；完整内容在检查区提供。代码和 JSON 保留换行并允许长词折行。

## Layout

桌面画布采用左侧弹性工作区与右侧检查区。高度以视口为边界，画布与检查区分别滚动；工具条和历史条不随画布内容滚走。具体宽度、断点与工作区结构属于画布表面约束，见匹配的 surface brief。

标准控件使用紧凑内边距；表单纵向排列，说明紧邻相关字段。工具栏允许换行，移动端保留运行、历史与详情入口。

## Elevation & Depth

无卡片阴影。背景分层、1px 边框、虚线 NPC 分组与选中轮廓表达层级。选中节点显示 2px 强调色轮廓，外移 1px；键盘焦点为 2px 焦点色轮廓，外移 2px，画布焦点向内偏移。

按钮背景色仅在用户未要求减少动态效果时使用 120ms ease-out 过渡；不增加节点位移动画。

## Shapes

标准控件使用 `control` 小圆角，节点使用 `node` 圆角并裁切内部内容。端口按钮带空心圆标记。代码证据块与主要检查区保持直角，图的曲线箭头明确表达连接方向。

## Components

### Buttons

普通按钮白底细边框，主要操作蓝底白字。悬停改变背景和边框；禁用态不透明度为 0.5、等待指针。删除模块用红色文字。保留可见焦点和清晰文字，不用颜色单独表达操作含义。

### Inputs / Fields

标准输入、选择框和文本框使用一致的边框、圆角和内边距。检查区字段占满可用宽度；多行文本可垂直调整尺寸。焦点和蓝色插入光标清晰可见。

### Graph Nodes and Groups

白色节点包含可拖动标题、所属 NPC、两行预览和输入／输出端口。选中状态使用蓝色轮廓，成功／失败状态使用边框与文字。NPC 虚线分组与组名表达归属；节点坐标表示排布，连接表达流程。

### Inspector and Evidence

右栏根据所选节点展示名称、NPC 与可编辑内容，并提供输入连接、执行结果及可展开的实际输入、AI 请求、记忆与引擎代码。证据块可换行并独立滚动，最大高度为 330px。历史源码来自运行时保存的快照；修改配置后新建运行，不将旧结果冒充当前草稿结果。

### Status and History

工具栏下方状态条反馈连接、执行和错误。底部历史条承载记录选择、查看／继续、导出和进度；必须在画布可视范围内可达。长图滚动发生在画布视口，不能把历史条挤到图的完整高度以下。

## Do's and Don'ts

### Do:

- **Do** 维持蓝灰画布、白色节点、深蓝页头和蓝色操作强调。
- **Do** 保留文字状态、可见焦点和完整证据访问路径。
- **Do** 将节点概览与右栏详细编辑配合使用。
- **Do** 将历史运行的来源与当前编辑配置明确区分。

### Don't:

- **Don't** 将旧绿色页面误记为当前默认画布系统。
- **Don't** 让长图内容撑开工作区而挤走历史控制。
- **Don't** 用节点位置暗示与实际连线不同的执行顺序。
- **Don't** 将本画布布局强制应用到旧研究或教学页面。

## 画布编辑操作

节点标题提供直接删除，画布工具条提供撤销、重做、复制与删除所选。选中的连线可以删除；所有删除均可在本次编辑中撤销。右栏顶部固定模块切换和操作按钮，正文通过“编辑 / 运行记录 / 代码”切换，避免长运行日志遮住编辑入口。字段输入不重新创建编辑器，以保留光标。检查区可展开到 55vw，窄屏保持上下堆叠。空画布展示添加模块与撤销提示，保存允许未完成的连线。


系统层使用浅蓝实线分组，NPC 保留虚线分组；新增模块与检查区可选择归属层级。世界状态、AI 分流、剧情导演固定在系统层。未触发节点使用灰色虚线和“未触发”文字，避免误认为成功执行。
