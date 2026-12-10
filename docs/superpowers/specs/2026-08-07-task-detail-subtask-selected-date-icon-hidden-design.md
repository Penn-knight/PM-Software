# 子任务选定截止时间后隐藏日历图标设计

## 目标

任务详情抽屉的子任务在选定截止时间并返回非编辑态后，只显示截止日期文字和负责人头像，不再显示日期旁的日历图标。点击子任务标题进入编辑态时，仍保留日历按钮，以便重新选择截止时间。

## 现状与根因

`renderTaskDetailSubtaskComposer` 在非编辑态只要存在截止日期，就同时渲染 `task-detail-subtask-due` 日期文字和 `task-detail-subtask-reminder` 日历图标。现有静态测试也把该图标作为必需结构，因此当前展示契约与新需求相反。

## 交互设计

- 非编辑态且存在截止日期：显示“日期 + 截止”文字，不显示日历图标。
- 非编辑态且不存在截止日期：不显示日期文字或日历图标。
- 编辑态：继续显示日期选择按钮和负责人按钮；选择日期后沿用现有即时保存与刷新流程。
- 本次不改变日期选择器、保存接口、负责人显示、提醒逻辑或子任务排序行为。

## 实现设计

在 `frontend/app.js` 的非编辑态子任务元信息模板中移除 `task-detail-subtask-reminder` 节点，保留 `task-detail-subtask-due`、负责人头像和右侧箭头。编辑态的 `data-task-detail-subtask-edit-due-date` 按钮及其日历图标保持不变。

删除 `frontend/styles-ui-system.css` 中只服务于该已移除节点的样式，避免留下失效选择器。

## 测试与验证

先更新 `frontend/tests/ui-design-system.test.mjs` 中的子任务紧凑行契约：要求非编辑态渲染截止日期文字，但不得包含 `task-detail-subtask-reminder`；同时保留既有编辑态日历按钮断言。确认测试在生产代码修改前因旧图标仍存在而失败，再做最小实现并运行完整前端测试。
