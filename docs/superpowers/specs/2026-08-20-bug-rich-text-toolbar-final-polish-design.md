# 缺陷富文本工具栏最终细节修正设计

## 背景

缺陷创建弹窗的富文本工具栏已经完成控件精简与均衡化，但真实页面截图仍暴露三个细节问题：字体默认值不是黑体且四字字体标签发生换行；文字颜色和高亮图标各自重复显示两条底线；浏览器缓存仍加载旧版脚本并显示已经从源码删除的行距控件。

## 目标

- 字体选择器默认显示“黑体”。
- 四个中文字符的字体名称在工具栏中保持单行。
- 文字颜色图标只显示一条红色底线，高亮图标只显示一条黄色底线。
- 行距 `1.1` 控件在浏览器刷新后彻底消失。
- 保持现有富文本内容、菜单交互和历史行距数据兼容能力。

## 字体选择器

`font-family` 工具栏定义的默认值从 `PingFang SC` 改为 `SimHei`，显示标签为“黑体”。

字体触发器使用 `white-space: nowrap`，并将固定宽度调整到可以容纳四个中文字符、下拉箭头、间距和水平内边距。推荐最终宽度为 `78px`，同时设置相同的 `min-width`；较长英文名称可以在固定宽度内裁切或省略，但中文四字名称不得换行。

字体菜单选项、font-family 命令 allowlist 和 sanitizer 不删除任何现有字体。

## 颜色图标底线

重复底线来自两个同时生效的实现：

1. `TOOLBAR_MARKUP.textColor` 和 `TOOLBAR_MARKUP.highlight` 内的 `.bug-rich-text-icon-accent` SVG 路径。
2. 旧版 `.bug-rich-text-color-trigger::after` 伪元素。

保留 SVG 路径作为唯一底线来源：

- 文字颜色按钮保留一条红色 SVG 底线。
- 高亮按钮保留一条黄色 SVG 底线。
- 删除通用颜色触发器和 highlight 专用的 `::after` 规则，不新增替代伪元素。

这样底线继续随图标自然对齐，同时不会出现双层横线。

## 行距控件与缓存

当前 `bug-rich-text.js` 已不再创建 `line-height` compact picker，但页面仍显示 `1.1`，原因是 `index.html`、`app.js` 和相关静态资源继续使用旧缓存版本 `20260819-bug-action-width-key-v4`。

将应用静态资源版本统一更新为新的 `20260820-bug-toolbar-final-polish-v1`：

- `index.html` 中所有本地 CSS 与 `app.js` 引用使用同一版本。
- `app.js` 中本地模块 import 使用同一版本。

不重新添加或隐藏行距控件；新版本必须加载已经删除该 DOM 的当前实现。底层 `applyBugRichTextCommand("line-height", ...)` 和 sanitizer 允许值继续保留，保证历史内容兼容。

## 测试与验收

### 行为契约

- `font-family` 默认值为 `SimHei`，初始标签为“黑体”。
- `line-height`、`link`、`fullscreen` 仍不进入工具栏 DOM。
- 行距 dispatcher 与 sanitizer 兼容测试继续通过。

### 样式契约

- 字体触发器最终 `width`、`min-width` 均为 `78px`。
- 字体触发器最终 `white-space: nowrap`。
- 颜色触发器不存在 `::after` 底线规则。
- 两个 SVG `.bug-rich-text-icon-accent` 仍分别使用红色和黄色。

### 缓存契约

- `index.html` 和 `app.js` 的本地静态资源版本统一为 `20260820-bug-toolbar-final-polish-v1`。
- 旧版本字符串不再出现在这两个入口文件。

### 回归验证

- JavaScript 语法检查。
- 完整 rich-text 测试。
- 完整 UI design-system 测试。
- 完整 frontend 测试。
- `git diff --check`。
- 浏览器可进入缺陷创建弹窗时，核对“黑体”、四字单行、每个颜色图标单底线以及无 `1.1` 控件，并保存截图。

## 非目标

- 不删除历史行距内容支持。
- 不改变字体菜单选项集合。
- 不改变颜色菜单、颜色选择行为或高亮清除行为。
- 不调整缺陷表单的其他字段、侧栏、底部按钮或其他工具栏。
