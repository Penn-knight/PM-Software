# 公司内部项目管理系统

多项目研发与测试管理平台，覆盖任务管理、AI 测试用例生成、用例审核入库、用例分配执行、缺陷提交修复验证、统计报表和项目质量追踪。

版本：v2.0 (2026-07-06 优化版)

## 技术栈

| 层级 | 技术 |
| --- | --- |
| 前端 | 原生 JavaScript ES Modules、HTML5/CSS3 |
| 主业务后端 | Go 1.26（标准库 HTTP） |
| AI 服务 | Python FastAPI + Pydantic |
| 数据库 | MySQL 8.x |
| 缓存与队列 | Redis 7 |
| 文件存储 | MinIO |
| 部署 | Docker Compose |

## 当前包含

- ✅ 登录认证（自定义 HMAC-SHA256 签名令牌）、Token 刷新、用户管理
- ✅ 公司级角色（admin/member/guest）与项目级角色（owner/product/developer/tester/observer）
- ✅ 多项目管理、项目集、立项审批
- ✅ 项目成员、模块（两级）、版本管理
- ✅ 任务管理系统：创建/指派/流转/阻塞/验收/关闭/取消，列表与看板视图
- ✅ 测试用例管理：手工/AI 生成/导入，草稿/待审核/已通过/已驳回/已入库/已废弃全状态
- ✅ AI 用例生成：FastAPI 服务、结构化输出、审核流程、任务取消
- ✅ 测试执行：批次管理、结果记录、失败转 BUG
- ✅ 缺陷管理：提交/指派/修复/验证/关闭/重新激活/驳回/延期，看板视图
- ✅ 评论（@ 提及）、附件上传下载、动态日志、站内通知
- ✅ 工作台、全局搜索、项目报表、工时中心
- ✅ 商用级 UI：设计 Token、状态色彩体系、响应式布局
- ✅ CSV 导入导出（用例/任务/BUG/测试报告）
- ✅ Docker Compose 一键部署（MySQL + Redis + MinIO + 服务）

## 在群里管理任务和缺陷

在目标项目的「系统管理 → API 设置」中，企业管理员或项目拥有者可以分别启用飞书、企业微信和钉钉。每个平台各绑定一个群、一个允许发送指令的平台账号和一个项目成员。将「任务写入清单」或「缺陷写入清单」设为「群内选择清单」，即可启用对应的新建指令。「不创建任务」和「不提交缺陷」会分别关闭对应的新建指令。机器人按绑定成员的权限和项目流转规则执行操作，结果发回原群。

- **飞书**　在企业自建应用中添加机器人，开通“接收群聊中 @ 机器人消息事件”和“以应用的身份发消息”权限。在项目的「飞书群机器人」启用群指令，填写 App ID、App Secret，并选择事件接收方式。[飞书消息权限](https://open.feishu.cn/document/uAjLw4CM/ukTMukTMukTM/reference/im-v1)
  - **本机调试**　选「长连接（本机调试）」并保存，保持项目后端运行且可访问飞书开放平台。后端会主动连接飞书。再到飞书「事件与回调 → 事件配置」选择「使用长连接接收事件」并保存。[飞书长连接说明](https://open.feishu.cn/document/server-side-sdk/golang-sdk-guide/handle-events)
  - **公网服务器**　选「公网 HTTPS 回调」，填入 Verification Token，开启事件加密时再填 Encrypt Key。保存后复制事件回调地址，在飞书「事件与回调 → 事件配置」选择「将事件发送至开发者服务器」，填写公网可访问的 HTTPS 回调地址。
  - 在飞书「事件配置」添加「接收消息」事件 `im.message.receive_v1`，发布应用并将机器人加入目标群。回到项目设置，绑定群的 `chat_id`、发指令者在此应用下的 `open_id` 及对应项目成员。保存后用该账号在群里 @ 机器人并发送「帮助」。
- **企业微信**　在「微信与企业微信群机器人」选择「企业微信群 · 智能机器人长连接」，填入 Bot ID、Bot Secret、群会话 ID 和发送者的 userid，保存后将智能机器人加入群。后端通过长连接接收群内 @ 消息。[企业微信智能机器人 SDK](https://github.com/WecomTeam/aibot-node-sdk)
- **钉钉**　在企业内部应用中启用机器人，选用 HTTP 接收模式。填写项目页面给出的 HTTPS 回调地址，保存 Client ID、Client Secret、群的 `conversationId` 和同企业发送者的 `senderStaffId`。发布机器人并加入群后，在群里 @ 它发送指令。[钉钉机器人接收消息](https://opensource.dingtalk.com/developerpedia/docs/learn/bot/appbot/receive/)

第一次可以发送「@机器人 帮助」。发送「@机器人 查询所有任务」查看任务，或发送「@机器人 查询缺陷 负责人为【张三】 状态为【进行中】」组合筛选。每页显示 6 条，在同一查询末尾加「第2页」可翻页。

发送「@机器人 新建任务 补充登录用例」或「@机器人 新建缺陷 登录后出现白屏」后，机器人先列出可写入清单的编号和完整路径。如果管理员在 API 设置中选定了具体清单，该清单会标为「推荐」。在 10 分钟内以相同唤醒方式回复「确认清单 #123」，把 123 换成目标清单编号。只有一个清单时可按提示回复「确认」，也可以回复「清单 第2页」继续查看，或回复「取消」放弃。

群内新建和网页新建使用相同的日期规则。开始时间默认是北京时间的创建当天，截止时间默认是 7 个自然日后。负责人优先取可指派的创建者，群内创建时使用机器人绑定的项目成员。缺陷默认勾选项目已启用的 iOS、Android 和 PC。只有所选清单与可用版本同名时才自动填入发现版本，匹配时忽略末尾的“版本”二字。没有匹配项时显示“-空-”。在群内手动选择或清空版本后，切换清单会保留这一选择。

创建成功后，机器人在原群回复该条任务或缺陷的编号、标题、清单路径和当前状态。在项目根目录的 `.env` 中将 `PUBLIC_BASE_URL` 设为群成员能访问的项目首页地址，重启后端后，回执还会附上该条记录的详情链接。

发送「@机器人 更改：100000状态为：已解决」可更新状态。任务与缺陷同号时，请明确发送「@机器人 任务 #100000 状态 已解决」或相应的缺陷指令。默认在 10 分钟内回复「确认」后提交状态修改。开启「自动提交」后，状态修改直接执行，新建任务或缺陷仍需确认清单。

## 在项目中协作编辑文档

在「文档管理」中单击 DOCX 或 XLSX 文件名，即可进入内置编辑器。也可以从「新建」选择「文档」或「电子表格」。编辑器和所需组件由本项目提供，文件保存在公司配置的文件存储中。编辑器显示「已保存」后，其他有权访问的成员即可看到新版，也可以从文件菜单下载。

### 从飞书导入文档与表格

飞书[下载整个文件夹](https://www.feishu.cn/hc/zh-CN/articles/360049067463-下载云文档和文件夹到本地)时，会把云文档和表格保存为 `.url` 快捷方式。Windows 可能隐藏扩展名，文件类型显示为「Internet 快捷方式」。这类文件只有网址，修改扩展名无法得到正文。

**直接上传原件**。在飞书中单独打开文档或表格，点击右上角「… → 下载为」，选择 Word（`.docx`）或 Excel（`.xlsx`），然后在本系统上传。此方式不依赖项目的飞书应用权限。

**通过快捷方式批量导入**。请先完成下方授权。确认应用缺少导出权限时，系统跳过本批剩余的飞书快捷方式。单个文件无权导出不影响其余文件。遇到授权问题，可展开查看受影响的文件名。授权生效后点击「重试未导入项」，已成功的文件不会重复上传。也可以点击「选择 Word 或 Excel 文件」上传已下载的原件。

在「文档管理 → 上传」选择飞书下载的 `.url` 快捷方式。系统会将云文档导出为 DOCX，将电子表格或多维表格导出为 XLSX，保存到当前目录。单个文件导入后自动打开，批量上传会逐个导入并汇总结果。已有的飞书快捷方式由原上传者在目录中单击后原位导入，原链接保留在文件的「历史版本」中供下载。导入失败不会覆盖原文件。

1. 在当前项目「系统管理 → API 设置 → 飞书群机器人」填写企业自建应用的 App ID 和 App Secret，保存即可，无需启用群指令。
2. 为应用开通 [云文档导出权限](https://open.feishu.cn/document/server-docs/docs/drive-v1/export_task/create)（`docs:document:export` 或 `drive:export:readonly`），发布应用。文件所有者可在飞书文档右上角选择「… → 更多 → 添加文档应用」，[添加同一个应用](https://open.feishu.cn/document/server-docs/docs/docs-overview?lang=zh-CN)，并确认它能读取和导出文件。知识库链接还需要 [读取知识库节点](https://open.feishu.cn/document/ukTMukTMukTM/uUDN04SN0QjL1QDN/wiki-v2/space/get_node) 的权限及对应节点的访问权限。
3. 「系统管理 → 权限管理 → 文档 → 导入飞书云文档」默认授权企业管理员与项目拥有者。导入使用项目应用的身份，请仅将此权限授予可以访问该应用所管理文档的角色。上传者还需要目标目录的写入权限。

本地副本沿用所在目录和文件的分享权限，编辑只保存在本系统。飞书特有的视图、互动组件和复杂图片排版可能无法完整保留。导出文件上限为 16 MiB，编辑数据上限为 8 MiB。

如果已有导出的 DOCX 或 XLSX 实体文件，原上传者可以对快捷方式选择「上传更新」，选中实体文件后直接在系统内编辑。此方式无需飞书应用授权，原文件名主干、目录和分享权限会保留。

### 编辑与协作

在文档的段落左侧点击六点按钮，或按 Shift+F10，可转换标题和列表、调整缩进与颜色、添加批注，或在下方插入表格。文档大纲可按标题跳转。

表格顶部的工具栏支持格式刷、换行、合并、行高列宽、冻结窗格和批注。「下拉列表」可以给选区设置可选值，例如「未执行、通过、失败」。「条件格式」可以按文字或数值自动着色。「公式」可为选区插入求和、平均值等常用计算。两种编辑器都可按 Ctrl+F 或 ⌘+F 打开查找，展开替换后可批量修改。表格会搜索整个工作簿。

文件创建者和有相应权限的项目管理员可以在编辑器顶部打开「协作者」，为项目成员授予或撤销该文件的编辑权限。不同段落或单元格的并行修改可以自动合并。同一处内容发生冲突时，可以下载本地副本，再选择保留哪个版本。

复杂 Word 排版、Excel 图表、透视表及部分公式可能存在兼容差异。首次保存会归档上传原件。编辑器中的「历史版本」可以下载原件或之前的版本，具备恢复权限的用户也可以在文件列表的右键菜单中恢复。PDF 继续使用预览。

## 开发环境内置账号

生产模式（`APP_ENV=production` 或 `ENV=production`）必须配置数据库和独立的令牌密钥，迁移不会创建演示账号。生产数据库需通过受控的管理员初始化流程准备账号。本次保护不会重置已有数据库的密码。

| 用户名 | 密码 | 角色 |
| --- | --- | --- |
| admin | admin123 | 系统管理员 |
| alice | alice123 | 普通成员，1 号项目负责人 |
| bob | bob123 | 普通成员 |

## 本地运行

### 本机 MySQL（当前电脑推荐）

不需要 Docker。首次运行时，在项目根目录执行：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\setup-local-mysql.ps1
```

脚本会复用电脑上现有的 `MySQL80` 服务，要求你在本机窗口中输入一次 MySQL `root` 密码，然后创建权限受限的 `project_app` 账户、执行迁移并生成不会提交的 `.env`。不要把 `.env.example` 中的占位密码当作真实配置。

以后日常启动只需：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-local.ps1
```

该入口强制使用 MySQL；数据库不可用或配置缺失时会明确失败，不会静默切换到重启即丢失的内存数据。访问：http://localhost:8080

如需同时启用本地 AI mock 服务，可另开一个终端：

```powershell
cd ai-service
pip install -r requirements.txt
python -m app.service
```

### Docker Compose（可选）

电脑安装 Docker 后，也可以运行：

```powershell
docker compose up --build
```

## 核心 API

```text
POST /api/v1/auth/login
POST /api/v1/auth/refresh
GET  /api/v1/auth/me

GET    /api/v1/projects
POST   /api/v1/projects
GET    /api/v1/projects/:id
PATCH  /api/v1/projects/:id

GET    /api/v1/projects/:id/tasks
POST   /api/v1/projects/:id/tasks
POST   /api/v1/tasks/:id/assign
POST   /api/v1/tasks/:id/start

GET    /api/v1/projects/:id/bugs
POST   /api/v1/projects/:id/bugs
POST   /api/v1/bugs/:id/assign
POST   /api/v1/bugs/:id/fix

GET    /api/v1/projects/:id/test-cases
POST   /api/v1/projects/:id/test-cases
POST   /api/v1/test-cases/:id/review

POST   /api/v1/projects/:id/ai/test-cases/generate
GET    /api/v1/ai/jobs/:id

GET    /api/v1/projects/:id/test-runs
POST   /api/v1/projects/:id/test-runs
POST   /api/v1/test-run-results/:id/create-bug

GET    /api/v1/projects/:id/stats
GET    /api/v1/projects/:id/report
GET    /api/v1/dashboard/my-work
GET    /api/v1/notifications
GET    /api/v1/search?q=keyword
```

## AI 服务接口

```text
GET  /health
POST /internal/v1/test-cases/generate
POST /internal/v1/bugs/suggest-reproduce-steps
```

## 项目结构

```text
├── backend/           # Go 主业务后端
│   ├── cmd/server/    # 入口与配置
│   ├── internal/
│   │   ├── app/       # HTTP 处理器
│   │   ├── auth/      # 签名令牌认证
│   │   ├── domain/    # 领域模型
│   │   └── store/     # 存储层（内存/MySQL）
│   └── migrations/    # 数据库迁移
├── frontend/          # Web 前端
│   ├── app.js         # 应用逻辑
│   ├── index.html     # 页面结构
│   └── styles.css     # 样式
├── ai-service/        # Python AI 服务
│   └── app/
│       └── service.py # FastAPI 应用
├── docker-compose.yml
└── docs/              # 设计文档
```

本地未设置 `TOKEN_SECRET` 时会使用开发默认值。若设置 `APP_ENV=production` 或 `ENV=production`，必须显式提供非默认 `TOKEN_SECRET`，否则后端会拒绝启动，避免生产环境误用固定签名密钥。

前端默认以 1 号项目为本地工作区。登录 `alice/alice123` 可以管理 1 号项目；登录 `admin/admin123` 可以创建新项目；登录 `bob/bob123` 需要先被加入项目后才能查看或处理任务、BUG、测试用例和测试执行。

启动 AI mock 服务：

```powershell
cd ai-service
python -m app.service
```

AI 服务地址：

```text
http://127.0.0.1:8090
```

后端默认会调用上述地址，也可以通过 `AI_SERVICE_URL` 覆盖。页面入口在左侧导航的 `AI 用例生成`。

同一项目的多个账号可以同时生成用例，功能名称相同也互不影响。每个账号只能查看自己的生成任务和未送审草稿。选中用例并移动到「用例评审」后，有项目查看权限的成员才能看到这些用例和步骤。未选中的草稿、原始生成请求和任务记录仍仅对生成者可见。

基础认证接口：

```text
POST /api/v1/auth/login
POST /api/v1/auth/refresh
GET  /api/v1/auth/me
```

所有账号的登录会话初始有效期为 24 小时。在当前有效期的最后 30 分钟内，点击、输入、滚动或刷新页面可将到期时间向后延长 30 分钟。进入新的续期窗口后可再次延长，同一浏览器的标签页共享到期时间。例如，第 23 小时 59 分操作，到期时间会延至第 24 小时 30 分。静置和后台轮询不会续期。到期时页面顶部中央提示重新登录，刷新或下一次操作会直接进入登录页。

阶段 4 新增后端接口：

```text
POST /api/v1/projects/:projectId/ai/test-cases/generate
GET  /api/v1/projects/:projectId/ai/jobs
GET  /api/v1/ai/jobs/:id
POST /api/v1/ai/jobs/:id/cancel
```

阶段 5 新增后端接口：

```text
GET /api/v1/projects/:projectId/stats
GET /api/v1/notifications
```

阶段 5 列表筛选参数：

```text
GET /api/v1/projects/:projectId/tasks?q=&status=&type=&priority=&assignee_id=
GET /api/v1/projects/:projectId/bugs?q=&status=&severity=&priority=&assignee_id=&related_task_id=&related_test_case_id=
GET /api/v1/projects/:projectId/test-cases?q=&status=&case_type=&priority=&assignee_id=&source_task_id=
```

阶段 5 CSV 导出接口会沿用同一组筛选参数：

```text
GET /api/v1/projects/:projectId/tasks/export.csv
GET /api/v1/projects/:projectId/bugs/export.csv
GET /api/v1/projects/:projectId/test-cases/export.csv
```

阶段 6 评论接口：

```text
POST /api/v1/tasks/:id/comments
POST /api/v1/bugs/:id/comments
POST /api/v1/test-cases/:id/comments
```

任务、BUG、测试用例详情接口会同时返回 `comments`。评论内容中使用 `@username` 提及同项目成员时，会给对方生成站内通知。

阶段 7 附件接口：

```text
POST /api/v1/tasks/:id/attachments
POST /api/v1/bugs/:id/attachments
POST /api/v1/test-cases/:id/attachments
GET  /api/v1/attachments/:id/download
```

任务、BUG、测试用例详情接口会同时返回 `attachments`。默认附件保存到 `.cache/uploads`，也可以通过 `UPLOAD_DIR` 指定本地目录。

阶段 8 测试执行与 BUG AI 辅助接口：

```text
POST /api/v1/test-run-results/:id/bug
POST /api/v1/test-run-results/:id/attachments
POST /api/v1/bugs/:id/ai/reproduce-steps
```

失败执行结果可以直接创建并关联 BUG；执行结果支持上传截图、日志等证据附件，转 BUG 时会自动复制到 BUG 附件中；BUG 编辑页可调用本地 AI mock 服务生成复现步骤、预期结果和实际结果建议，用户确认后再保存。

阶段 9 关联追踪：

```text
GET /api/v1/tasks/:id       返回 related_test_cases、related_bugs
GET /api/v1/test-cases/:id  返回 source_task、related_bugs
GET /api/v1/bugs/:id        返回 related_task、related_test_case
```

前端在任务、BUG、测试用例列表选中记录后，会在评论区上方展示“关联追踪”，可直接跳转到来源任务、关联用例或关联 BUG。

阶段 10 BUG 状态通知：

```text
PATCH /api/v1/bugs/:id/status  status=fixed    通知 BUG 创建人进入待验证
PATCH /api/v1/bugs/:id/status  status=reopened 通知 BUG 负责人继续处理
```

顶部通知和工作台通知列表可点击定位到对应任务、BUG、测试用例详情或 AI 生成任务，点击“已读”仅标记通知。

阶段 11 任务看板：

```text
GET /api/v1/projects/:projectId/tasks/board
```

前端在 `我的任务` 模块新增 `任务看板` 页签，按 `待处理`、`进行中`、`待验收`、`已完成`、`已关闭` 五个状态分栏展示当前项目任务。

阶段 12 项目报表：

```text
GET /api/v1/projects/:projectId/report
```

前端新增 `项目报表` 页面，展示工作项总数、未完成工作、任务/BUG/用例总数、测试执行通过率，以及任务状态、BUG 状态、BUG 严重级别、测试结果分布。

阶段 13 测试用例废弃：

```text
DELETE /api/v1/test-cases/:id
```

该接口会将测试用例状态更新为 `deprecated`，不物理删除用例，历史步骤、评论、附件和关联 BUG 仍可查看；废弃后的用例不能再新增测试执行结果。

阶段 19 顶部全局搜索：

```text
GET /api/v1/search?q=
```

该接口只返回当前用户可见项目内的项目、任务、BUG 和测试用例。前端顶部搜索框输入关键字后按 Enter，会显示搜索结果并可点击跳转到对应项目或工作项详情。

阶段 20 测试用例 CSV 导入：

```text
POST /api/v1/projects/:projectId/test-cases/import.csv
```

CSV 表头示例：

```text
title,precondition,priority,case_type,step_1_action,step_1_expected,step_2_action,step_2_expected
```

接口会先校验整份 CSV，再批量创建测试用例，避免部分行成功、部分行失败。前端在 `测试用例库` 模块新增 `导入 CSV` 页签。

## 本地测试

```powershell
cd backend
$env:Path = 'D:\GO\bin;' + $env:Path
$env:GOCACHE = (Resolve-Path '..').Path + '\.cache\go-build'
go test ./...
```

```powershell
cd ai-service
python -m unittest discover -s tests
```

## Docker Compose 本地部署

本地功能稳定后已经补充 Docker Compose 启动路径，可一次性拉起 MySQL、Redis、MinIO、Python AI mock 服务和 Go 后端：

```powershell
docker compose up --build
```

服务地址：

```text
Web/API:      http://localhost:8080
AI mock:      http://localhost:8090
MySQL:        127.0.0.1:3307
Redis:        127.0.0.1:6379
MinIO API:    http://localhost:9000
MinIO Console:http://localhost:9001
```

Compose 模式下后端会通过 `mysql` 服务名连接 MySQL，并通过 `http://ai-service:8090` 调用 AI mock 服务。Redis 用于未读计数缓存；配置并连接 MinIO 后附件优先存入对象存储，不可用时回退到本地上传目录。

## MySQL 数据库初始化

本机已有 MySQL 时，可以先创建真实库表：

```powershell
cd backend
$env:Path = 'D:\GO\bin;' + $env:Path
$env:DATABASE_DSN = 'root:你的密码@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local'
$env:MYSQL_CLIENT = 'D:\MySQL\bin\mysql.exe'
go run ./cmd/migrate
```

当前服务使用 MySQL CLI store：Go 后端通过 MySQL 命令行客户端执行 SQL。查询进程设有超时和并发上限；它仍然不是持久连接池。后续若引入数据库驱动，需要单独验证事务、查询结果解码及现有数据兼容性。

本机已验证 MySQL 8 客户端可用，迁移会创建 `project_management` 库以及核心业务表，包含 `test_cases`、`test_case_steps`、`ai_generation_jobs`、`test_runs`、`test_run_results`、`notifications`。
默认种子用户的 `password_hash` 字段写入 PBKDF2-SHA256 哈希；新建用户也会写入同一格式。

使用 MySQL 运行后端：

```powershell
cd backend
$env:Path = 'D:\GO\bin;' + $env:Path
$env:GOCACHE = (Resolve-Path '..').Path + '\.cache\go-build'
$env:DATABASE_DSN = 'root:你的密码@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local'
$env:MYSQL_CLIENT = 'D:\MySQL\bin\mysql.exe'
go run ./cmd/server
```


## 工程质量检查

使用已有的 Go 1.26、Node.js 22+、Python 3.13+ 和 PowerShell 7，先在 Python 环境安装 `ai-service/requirements.txt`，再执行：

```powershell
pwsh -NoProfile -File scripts/check-quality.ps1
```

该入口不启动应用服务。它执行检查器回归测试、前端语法及静态模块依赖检查、全部前端单元测试、Python 语法及依赖版本检查、PowerShell 语法检查、Go 格式检查、`go vet`、全部 Go 测试、Go 构建及 AI 测试。Windows 环境还会执行不启动服务的启动脚本测试，CI 为此设置了独立的 Windows 作业。AI 测试超时同样判为失败。失败不会被忽略，后续检查仍会执行，最终返回非零退出码。

可单独执行 `npm run check:frontend`、`npm run test:frontend`、`npm run test:quality`、`npm run test:powershell`、`npm run check:python`。前端是原生 ES Modules，无打包或 TypeScript 编译步骤；语法检查不等价于 ESLint、类型检查或浏览器回归。静态依赖检查覆盖本地相对路径和站点绝对路径的 import/export、文件名大小写、循环依赖及命名导出，解析和链接期间不执行应用代码，不涵盖运行时拼接路径。需要监听端口的 `start-local-port.tests.ps1` 不在无服务测试入口内，需要单独授权执行。

Go 的 AI/MinIO HTTP 合约测试通过注入传输层在进程内执行，不监听端口。MySQL 集成测试仍需要各测试说明中的专用数据库环境，缺少环境时已有集成测试会报告 skip，不代表数据库验证通过。浏览器测试需人工启动应用后另行执行，本入口不会自动运行这些脚本。

`.github/workflows/quality.yml` 使用相同检查入口。现存失败测试会阻断质量检查，不能把添加流水线视为已通过验收。Docker 构建也执行全部 Go 测试，前端测试文件保留在仓库中但不进入运行镜像。
