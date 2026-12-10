# 任务中心重复导航修复设计

## 问题

任务中心左侧栏同时显示任务中心导航和缺陷管理导航，导致“工作”和“快速访问”出现两套。

根因是任务中心显示规则使用 `.task-structure-section` 作为目标。`#taskStructureSection` 与 `#bugStructureSection` 都带有该共享类，因此任务视图中的 `display: flex !important` 同时放开了两套导航。

## 设计

- 将任务视图的显示选择器从共享类精确限定为 `#taskStructureSection`。
- 保留共享类的默认隐藏规则，使 `#bugStructureSection` 在任务视图继续隐藏。
- 缺陷视图现有的 `.bug-structure-section` 显示规则保持不变。
- 不修改任务导航、缺陷导航的 HTML 内容、交互逻辑或布局尺寸。

## 测试

- 新增或收紧回归测试，解析任务视图相关 CSS，确认任务视图只显式显示 `#taskStructureSection`。
- 明确断言任务视图规则不能通过共享 `.task-structure-section` 放开全部结构树。
- 运行聚焦测试、侧栏相关测试和完整 UI 测试；完整测试中的既有失败单独报告。

## 成功标准

- 任务中心左侧只保留任务中心自己的“工作”“快速访问”和“任务清单”。
- 缺陷管理导航不会出现在任务中心。
- 进入缺陷管理时，其导航仍正常显示。
