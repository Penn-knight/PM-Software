# 任务中心动态时间线实施计划

> 设计依据：[任务动态时间线设计](../specs/2026-08-05-task-activity-timeline-design.md)

## 1. 建立回归约束（先失败）

**文件：**
- 修改 `backend/internal/app/app_test.go`
- 修改 `frontend/tests/ui-design-system.test.mjs`

**步骤：**
1. 在 Go handler 测试中建立项目、任务与任务活动；请求 `GET /api/v1/projects/:id/activity-logs`，断言仅返回 `target_type = task` 的活动，且每条包含 actor（显示名、头像）和 task（id、标题、清单名）。
2. 增加前端静态回归断言，覆盖：动态筛选不会调用任务表格渲染；按本地日期分组；活动任务标题是详情抽屉触发器；空状态有明确文案；活动样式使用时间线类名。
3. 将 `frontend/index.html` 期待缓存版本先更新到 `20260805-task-activity-timeline-v8`，在尚未更新实际 HTML 缓存参数时执行缓存断言，确认它先失败。

**验证命令：**
```powershell
Set-Location backend; go test ./internal/app -run TaskActivity -count=1
node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "任务动态|缓存版本"
```

预期：新增断言在实现前失败，原因明确且只与本功能缺失相关。

## 2. 丰富任务活动接口

**文件：**
- 修改 `backend/internal/app/app.go`
- 修改 `backend/internal/app/app_test.go`

**步骤：**
1. 新建仅供 JSON 响应使用的任务活动摘要结构，保留原始 `ActivityLog` 字段，并附加：
   - `actor`: id、display_name、avatar_url
   - `task`: id、title、task_list_id、task_list_name
   - `old_value_label` / `new_value_label`：负责人变更时解析为用户名称，其他活动保留原文。
2. 在 `projectActivityLogs` 中沿用既有项目成员权限校验，从日志中筛出 `target_type == "task"`，为每条记录补齐 actor、任务与所属任务清单。
3. 对已删除用户、已删除任务或未归属清单提供安全兜底（“未知成员”“已删除任务”“未归属清单”）；不泄露无权限项目的数据。
4. 测试接口的筛选、摘要字段、负责人名称转换与删除兜底。

**验证命令：**
```powershell
Set-Location backend; go test ./internal/app -run TaskActivity -count=1
```

## 3. 用动态时间线替换任务表格内容

**文件：**
- 修改 `frontend/index.html`
- 修改 `frontend/app.js`
- 修改 `frontend/styles-ui-system.css`
- 修改 `frontend/tests/ui-design-system.test.mjs`

**步骤：**
1. 在任务中心表格同级增加独立的动态时间线容器；动态选中时隐藏任务工具条、表格与快速新建行，非动态筛选恢复原布局。
2. 将 `renderTasks()` 的 activity 分支改为渲染 `state.activityLogs`，不再按任务列表/状态条件过滤任务表格。首次数据未到时显示加载态，空数组显示“暂无任务动态”。
3. 新增活动排序与渲染函数：按本地日历日倒序分组，左侧渲染周几与大号日期，右侧渲染发生时间、头像、任务动作图标、可点击的任务标题和中文动作描述。日期行的右端显示任务清单名；没有清单时显示“未归属清单”。
4. 点击时间线内的任务标题调用现有任务详情抽屉流程；头像、文本和图标本身不触发详情。
5. 在样式表中以任务中心现有间距、雅黑全局字体与垂直居中规则为基准，添加响应式时间线样式；窄宽度时日期栏位与事件内容堆叠，确保不横向裁切。
6. 保持旧 `renderActivity()` 给独立活动页面/仪表盘使用，避免影响非任务中心模块。

**验证命令：**
```powershell
node --test frontend/tests/ui-design-system.test.mjs --test-name-pattern "任务动态"
```

## 4. 刷新一致性、缓存与端到端验证

**文件：**
- 修改 `frontend/index.html`
- 修改 `frontend/tests/ui-design-system.test.mjs`

**步骤：**
1. 完成 HTML 的 `app.js`、`styles-ui-system.css` 缓存参数更新为 `20260805-task-activity-timeline-v8`，使资源刷新后立刻加载本次版本。
2. 确认 `loadActivity()` 在项目切换与刷新时以请求上下文丢弃过时响应，并在动态激活状态下重新渲染时间线；不以旧活动数据伪装加载成功。
3. 启动本地服务，登录后进入任务中心“动态”，检查当前项目全部任务的活动、日期分组、头像/标题/动作、任务详情打开以及空状态。
4. 运行完整前端回归集与后端相关包测试，并检查改动范围，不操作无关的已修改或未跟踪文件。

**验证命令：**
```powershell
node --test frontend/tests/ui-design-system.test.mjs
Set-Location backend; go test ./internal/app ./internal/store -count=1
git diff --check
```

## 5. 交付前人工验收清单

1. 点击左侧“动态”后主区没有任务表头、任务工具条或“新建任务”按钮。
2. 数据来自当前项目下全部任务活动，而非当前用户筛选结果；刷新页面后内容保持一致。
3. 每日活动按时间线排布，正确显示周几、日期、时间、头像、任务标题、动作和清单名。
4. 点击任务标题打开相同任务的详情抽屉；点击其他区域不误开。
5. 其他任务中心入口（我负责的、我关注的、全部任务、已完成、清单）仍渲染原有表格与工具条。
