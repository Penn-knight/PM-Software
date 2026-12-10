# 本机 MySQL 持久化实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 使用电脑现有的 MySQL 8 服务持久化项目数据，并提供安全、可重复的本机初始化和启动入口。

**Architecture:** 自动化测试继续使用内存存储，本机启动脚本强制配置 MySQL。初始化脚本注册现有 MySQL 为 Windows 服务，交互获取一次 `root` 密码，创建专用账户并生成被忽略的 `.env`；后端连接失败时终止启动，不静默回退。

**Tech Stack:** Go 标准库、MySQL 8.0.45、MySQL CLI、PowerShell 5+、Go/Python 现有测试套件

---

### Task 1: 恢复后端测试基线

**Files:**
- Modify: `backend/internal/app/app_test.go:608`
- Test: `backend/internal/app/app_test.go`

- [ ] **Step 1: 复现测试包语法错误**

Run: `cd backend; go test ./internal/app`

Expected: FAIL，错误包含 `app_test.go:609:57: expected '{', found newline`。

- [ ] **Step 2: 修复缺失的大括号，不改变断言语义**

```go
if updatedModule["module"].(map[string]any)["name"] != "FIXED" {
	t.Fatalf("unexpected module name: %v", updatedModule)
}
```

- [ ] **Step 3: 运行接口测试**

Run: `cd backend; go test ./internal/app`

Expected: PASS；若出现新的业务断言失败，按实际错误单独定位，不把无关修复混在本步骤。

- [ ] **Step 4: 若测试文件存在同源批量损坏，从已验证快照整体恢复**

当前文件被同一次错误替换污染了多处字符串和语法。只读检查确认 Git 对象 `5885d9a7e88ed6a9b089b43d2606ae79a3a49a1f` 包含相同的 60 个测试函数、无 `FIXED` 污染且无乱码。使用 `git cat-file blob` 读取该对象，并通过 `apply_patch` 恢复 `backend/internal/app/app_test.go`；不得创建提交、分支、索引或修改 Git 历史。恢复后运行 `gofmt` 和 `go test ./internal/app`。

### Task 2: 增加数据库强制启动配置

**Files:**
- Modify: `backend/cmd/server/config.go`
- Modify: `backend/cmd/server/config_test.go`
- Modify: `backend/cmd/server/main.go`

- [ ] **Step 1: 添加缺少 DSN 时应失败的测试**

```go
func TestLoadConfigRequiresDatabaseDSN(t *testing.T) {
	_, err := loadConfig(mapEnv(map[string]string{"REQUIRE_DATABASE": "true"}))
	if err == nil || !strings.Contains(err.Error(), "DATABASE_DSN") {
		t.Fatalf("loadConfig() error = %v, want DATABASE_DSN detail", err)
	}
}
```

- [ ] **Step 2: 添加提供 DSN 时可启动的测试**

```go
func TestLoadConfigAcceptsRequiredDatabase(t *testing.T) {
	config, err := loadConfig(mapEnv(map[string]string{
		"REQUIRE_DATABASE": "true",
		"DATABASE_DSN": "project_app:secret@tcp(127.0.0.1:3306)/project_management",
	}))
	if err != nil || !config.RequireDatabase || config.DatabaseDSN == "" {
		t.Fatalf("config = %#v, error = %v", config, err)
	}
}
```

- [ ] **Step 3: 运行测试确认新增用例失败**

Run: `cd backend; go test ./cmd/server`

Expected: FAIL，提示 `RequireDatabase` 或 `DatabaseDSN` 尚不存在。

- [ ] **Step 4: 实现配置解析与明确错误**

在 `serverConfig` 增加：

```go
DatabaseDSN   string
RequireDatabase bool
```

在 `loadConfig` 中读取：

```go
DatabaseDSN: strings.TrimSpace(getenv("DATABASE_DSN")),
RequireDatabase: strings.EqualFold(strings.TrimSpace(getenv("REQUIRE_DATABASE")), "true"),
```

并在返回前校验：

```go
if config.RequireDatabase && config.DatabaseDSN == "" {
	return serverConfig{}, errors.New("DATABASE_DSN is required when REQUIRE_DATABASE=true")
}
```

- [ ] **Step 5: 主程序只使用已校验的配置值**

```go
dataStore := store.Store(store.NewMemoryStore())
if config.DatabaseDSN != "" {
	if err := database.ApplyMySQLMigrations(config.DatabaseDSN, database.MigrationPath()); err != nil {
		log.Fatalf("mysql migration failed: %v", err)
	}
	mysqlStore, err := store.NewMySQLCLIStore(config.DatabaseDSN)
	if err != nil {
		log.Fatalf("mysql store failed: %v", err)
	}
	dataStore = mysqlStore
	log.Println("MySQL persistence enabled")
}
```

- [ ] **Step 6: 验证配置测试**

Run: `cd backend; go test ./cmd/server`

Expected: PASS。

### Task 3: 避免数据库密码出现在命令行参数

**Files:**
- Modify: `backend/internal/database/mysql_cli.go`
- Modify: `backend/internal/store/mysql_cli.go`
- Modify: `backend/internal/database/mysql_cli_test.go`
- Modify: `backend/internal/store/mysql_cli_test.go`

- [ ] **Step 1: 添加命令环境辅助函数测试**

测试应断言密码通过 `MYSQL_PWD=<password>` 放入子进程环境，并且返回的参数中不存在 `-p<password>`。辅助函数签名固定为：

```go
func MySQLCommandEnv(password string) []string
```

- [ ] **Step 2: 运行数据库与存储测试确认失败**

Run: `cd backend; go test ./internal/database ./internal/store`

Expected: FAIL，提示 `MySQLCommandEnv` 未定义。

- [ ] **Step 3: 实现临时子进程环境**

```go
func MySQLCommandEnv(password string) []string {
	env := os.Environ()
	if password == "" {
		return env
	}
	return append(env, "MYSQL_PWD="+password)
}
```

迁移命令和运行时查询命令均删除 `-p...` 参数，并设置：

```go
cmd.Env = database.MySQLCommandEnv(config.Password)
```

- [ ] **Step 4: 验证数据库与存储测试**

Run: `cd backend; go test ./internal/database ./internal/store`

Expected: PASS。

### Task 4: 允许受限应用账户重复执行迁移

**Files:**
- Modify: `backend/internal/database/mysql_cli.go`
- Modify: `backend/internal/database/mysql_cli_test.go`

- [ ] **Step 1: 添加 MySQL 参数构造测试**

测试应断言迁移命令包含 `-D project_management`，且迁移输入不再拼接 `CREATE DATABASE`。参数辅助函数签名固定为：

```go
func MySQLArgs(config MySQLConfig, selectDatabase bool) []string
```

- [ ] **Step 2: 运行测试确认失败**

Run: `cd backend; go test ./internal/database`

Expected: FAIL，提示 `MySQLArgs` 未定义。

- [ ] **Step 3: 实现数据库选择参数并收窄迁移职责**

```go
func MySQLArgs(config MySQLConfig, selectDatabase bool) []string {
	args := []string{"-h", config.Host, "-P", config.Port, "-u", config.User, "--default-character-set=utf8mb4"}
	if selectDatabase {
		args = append(args, "-D", config.Database)
	}
	return args
}
```

`ApplyMySQLMigrations` 直接把迁移文件内容交给已选择数据库的 MySQL 命令；数据库创建由一次性初始化脚本负责。

- [ ] **Step 4: 验证数据库测试**

Run: `cd backend; go test ./internal/database`

Expected: PASS。

### Task 5: 创建本机 MySQL 初始化入口

**Files:**
- Create: `scripts/setup-local-mysql.ps1`
- Modify: `.env.example`

- [ ] **Step 1: 创建具有前置检查的初始化脚本**

脚本必须检查 `D:\MySQL\bin\mysqld.exe`、`mysql.exe`、`my.ini` 和 `D:\MySQL\Data`；缺少任一项就抛出明确错误。非管理员运行时通过 `Start-Process -Verb RunAs` 重新启动自身。

- [ ] **Step 2: 注册并启动专用 Windows 服务**

默认新服务名为 `ProjectManagementMySQL`。安装前必须检查 Windows 服务注册信息：若已有服务的可执行文件和配置文件分别指向 `D:\MySQL\bin\mysqld.exe` 与 `D:\MySQL\my.ini`，复用该服务（本机当前为 `MySQL80`）；若存在多个匹配服务则明确失败；只有不存在匹配服务时才执行：

```powershell
& 'D:\MySQL\bin\mysqld.exe' --install ProjectManagementMySQL --defaults-file='D:\MySQL\my.ini'
if ($LASTEXITCODE -ne 0) { throw 'MySQL 服务注册失败。' }
Set-Service -Name ProjectManagementMySQL -StartupType Automatic
Start-Service -Name ProjectManagementMySQL
```

已存在时不得重复注册，只确保启动类型和运行状态正确。

- [ ] **Step 3: 安全获取 root 密码并验证连接**

```powershell
$secure = Read-Host '请输入 MySQL root 密码' -AsSecureString
$credential = [pscredential]::new('root', $secure)
$rootPassword = $credential.GetNetworkCredential().Password
$env:MYSQL_PWD = $rootPassword
& 'D:\MySQL\bin\mysql.exe' -h 127.0.0.1 -P 3306 -u root --batch --skip-column-names -e 'SELECT 1'
if ($LASTEXITCODE -ne 0) { throw 'root 密码验证失败。' }
```

无论成功失败，都在 `finally` 中删除 `Env:MYSQL_PWD` 并清空明文变量。

- [ ] **Step 4: 创建数据库和应用账户**

生成仅含字母和数字的随机应用密码，执行：

```sql
CREATE DATABASE IF NOT EXISTS project_management CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'project_app'@'127.0.0.1' IDENTIFIED BY '<generated-password>';
ALTER USER 'project_app'@'127.0.0.1' IDENTIFIED BY '<generated-password>';
GRANT ALL PRIVILEGES ON project_management.* TO 'project_app'@'127.0.0.1';
FLUSH PRIVILEGES;
```

- [ ] **Step 5: 生成本机 `.env` 并执行迁移**

若已有由本脚本生成且格式有效的 `.env`，从其中读取并复用 `project_app` 的现有应用密码；格式不符合预期时在任何数据库变更前失败。这样迁移或最终写文件失败时，旧 `.env` 不会因提前轮换密码而失效。首次初始化才生成新的应用密码。

`.env` 内容固定包含：

```dotenv
APP_ENV=development
REQUIRE_DATABASE=true
DATABASE_DSN=project_app:<generated-password>@tcp(127.0.0.1:3306)/project_management?parseTime=true&charset=utf8mb4&loc=Local
MYSQL_CLIENT=D:\MySQL\bin\mysql.exe
TOKEN_SECRET=<generated-random-secret>
BACKEND_ADDR=:8080
AI_SERVICE_URL=http://127.0.0.1:8090
UPLOAD_DIR=.cache/uploads
```

随后临时加载这些变量，在 `backend` 目录运行 `go run ./cmd/migrate`。Expected: 输出 `mysql migrations applied`。

### Task 6: 创建可靠的本机启动入口

**Files:**
- Create: `scripts/start-local.ps1`
- Test: `scripts/start-local.ps1`

- [ ] **Step 1: 实现 `.env` 读取与必填项检查**

脚本逐行忽略空行和 `#` 注释，按第一个 `=` 分隔键值并写入当前进程环境。缺少 `.env`、`DATABASE_DSN` 或 `REQUIRE_DATABASE=true` 时直接报错并提示运行 `setup-local-mysql.ps1`。

- [ ] **Step 2: 检查 MySQL 服务和端口**

```powershell
$serviceName = Select-MySqlServiceName -Candidates (Get-MySqlServiceCandidates) `
    -DefaultServiceName ProjectManagementMySQL `
    -MysqldPath 'D:\MySQL\bin\mysqld.exe' `
    -MyIniPath 'D:\MySQL\my.ini'
$service = Get-Service -Name $serviceName -ErrorAction SilentlyContinue
if (-not $service -or $service.Status -ne 'Running') {
	throw 'MySQL 服务未运行，请先运行 scripts\setup-local-mysql.ps1。'
}
```

- [ ] **Step 3: 启动 Go 后端**

脚本将 `D:\GO\bin` 加入当前进程 `Path`，把项目 `.cache\go-build` 设置为 `GOCACHE`，切换到 `backend` 后执行 `go run ./cmd/server`；进程退出后恢复原目录。

- [ ] **Step 4: 验证缺少 `.env` 时失败行为**

在不改动真实 `.env` 的情况下，给脚本提供可测试的 `-EnvFile` 参数并指向不存在文件。

Run: `powershell -NoProfile -ExecutionPolicy Bypass -File scripts/start-local.ps1 -EnvFile .missing-env`

Expected: 非零退出，错误包含“找不到本地配置”。

### Task 7: 文档和全量验证

**Files:**
- Modify: `README.md`
- Modify: `docs/local-development.md`
- Test: backend and AI service test suites

- [ ] **Step 1: 更新无 Docker 的启动说明**

文档首页给出两条入口：首次运行 `scripts\setup-local-mysql.ps1`，日常运行 `scripts\start-local.ps1`；说明 `.env` 不得分享，应用数据保存在 `D:\MySQL\Data`。

- [ ] **Step 2: 运行 Go 全量测试**

Run: `cd backend; go test ./...`

Expected: 所有包 PASS。

- [ ] **Step 3: 运行 Python 测试**

Run: `cd ai-service; python -m unittest discover -s tests`

Expected: 所有测试 PASS。

- [ ] **Step 4: 验证 MySQL 结构与权限**

使用应用账户执行 `SELECT DATABASE()` 和 `SHOW TABLES`；Expected: 当前库为 `project_management`，核心业务表存在。尝试访问其他数据库不得依赖或扩大权限。

- [ ] **Step 5: 验证重启持久化**

启动后端，登录获得 token，创建标题含唯一时间戳的任务，记录返回 ID；停止并重新启动后端，再按 ID 查询。Expected: 状态码 200 且标题、ID 与重启前一致。

- [ ] **Step 6: 输出审查结论**

最终报告必须列出已修复问题、仍保留的 MySQL CLI/事务风险、测试命令结果，以及用户后续只需执行的启动入口。不得声称 CLI 存储已经具备跨多命令事务。

> 本计划按用户要求省略所有 Git 提交、分支和工作树步骤。
