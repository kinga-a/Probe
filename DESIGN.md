# EdgeProbe 探针应用设计方案

> 版本：v0.3，首版本地实现已完成并通过基础冒烟验证。  
> 目标：参考 CF-Server-Monitor、Beszel、UptimePolaris、Uptime Kuma，实现可本地 SQLite 部署、也可运行在 EdgeOne KV + Blob 上的轻量主机与网站监控应用。

> 实现偏差：为避免原生 SQLite 模块编译和部署兼容问题，首版没有使用 Kysely + better-sqlite3，而是使用 Node.js 22 内置的 `node:sqlite` 与预编译 SQL。Repository 抽象、小时聚合和 EdgeOne KV/Blob 适配仍在后续阶段。

## 1. 已确认的选择

| 决策项 | 方案 |
|---|---|
| 第一版范围 | 主机指标探针 + HTTP 可用性拨测 |
| Agent 语言 | Rust |
| 本地存储 | SQLite |
| EdgeOne 存储 | KV + Blob；PostgreSQL 作为后续升级项 |
| 通知渠道 | 通用 Webhook + Bark；Hookroom 后续再适配 |

## 2. 第一版功能范围

### 2.1 主机监控

1. Rust Agent 上报 CPU、内存、Swap、磁盘、网络速率、负载、运行时间、主机名和系统信息。
2. 管理后台展示服务器在线状态、最新指标、历史曲线和 Agent 版本。
3. 每台服务器独立 Token，服务端只保存 Token 的 SHA-256 哈希，明文仅在创建或重置时展示一次。
4. 支持离线、CPU、内存、磁盘阈值告警和恢复通知。
5. 本地使用 SQLite；EdgeOne 使用 KV 保存索引、最新状态和短期缓冲，Blob 保存历史时间块与导出文件。

### 2.2 HTTP 拨测

1. 支持 HTTP/HTTPS 目标。
2. 可配置检测间隔、超时、期望状态码和可选响应体关键字。
3. 记录成功/失败、HTTP 状态码、响应耗时、错误信息和检测时间。
4. 支持连续失败次数判断，避免单次抖动直接告警。
5. EdgeOne 函数侧只保证 HTTP 检测；TCP、ICMP、DNS、内网协议后续由 Rust Agent 或 Go 探测节点承担。

### 2.3 通知

第一版实现：

- 通用 JSON Webhook；
- Bark；
- 告警去重、恢复通知和发送记录。

Hookroom、Server酱、Telegram、飞书、Slack 等通过统一 Notifier 接口后续扩展。

### 2.4 第一版不做

- 不做 Agent 远程 Shell、任意命令执行或文件管理。
- 不做完整 Uptime Kuma 协议矩阵、公开状态页自定义域名矩阵和主题市场。
- 不做多租户计费、AI 模型监控和第三方监控订阅聚合。
- 不依赖 WebSocket 长连接；Agent 和拨测结果均通过 HTTP 上报/执行。
- 不把 KV 当作任意条件查询的关系数据库，也不把 Blob 当作可追加写入的时序数据库。

## 3. 总体架构

```text
Rust Agent ──HTTP 上报──┐
                        ├─> API 路由 ─> 监控服务 ─> Repository 接口
HTTP 拨测定时任务 ──────┘                         │
                                                  ├─ 本地：SQLite
                                                  └─ EdgeOne：KV + Blob

浏览器管理后台 ──静态资源 + /api/*──> 同一套 TypeScript 业务核心

定时任务
├── 本地 Node Timer
├── EdgeOne Cron
└── 外部 Cron 调用 /api/cron/tick（兜底）
```

业务层只依赖 Repository 接口，例如：

- `upsertServer`
- `appendMetricSamples`
- `queryMetricSamples`
- `listServersWithLatest`
- `upsertMonitorTarget`
- `appendCheckResults`
- `queryCheckResults`
- `createOrGetActiveAlert`
- `resolveAlert`
- `enqueueNotification`

SQLite 和 KV/Blob 分别提供实现，避免业务代码直接拼接平台专属存储 API。

## 4. 技术栈

| 模块 | 选型 |
|---|---|
| 前端 | React + TypeScript + Vite |
| 图表 | ECharts 或 Recharts |
| 后端 | TypeScript、Web Standard Fetch Handler、Hono |
| 参数校验 | Zod |
| 本地 HTTP 服务 | `@hono/node-server` |
| 本地数据库 | SQLite；首版使用 Node.js 22 内置 `node:sqlite` + 预编译 SQL，后续视需要引入查询构造器 |
| EdgeOne 运行时 | Edge Functions 兼容运行时；共享核心避免 Node 专属 API |
| EdgeOne KV | 配置、索引、会话、最新状态、短期指标缓冲、限流和 Cron 锁 |
| EdgeOne Blob | 历史指标块、拨测历史块、告警归档、导出和备份 |
| Agent | Rust + Tokio + reqwest(rustls) + sysinfo |
| 部署 | 本地 Node/Docker；EdgeOne Pages + Functions |

当前 EdgeOne 文档说明：KV 适合配置、Session、计数器等小键值状态，仅 Edge Functions 使用；Blob 支持 Edge/Cloud Functions，可按目录保存结构化 JSON 数据集，并支持强一致读取。编码前仍需用最小示例验证当前控制台绑定名、SDK 版本和函数目录约定。

## 5. 本地 SQLite 数据模型

### 5.1 主要表

- `admins`：管理员、PBKDF2 密码哈希、认证版本。
- `sessions` 或无状态签名会话：登录态与失效控制。
- `servers`：服务器名称、分组、Token 哈希、启用状态、公开状态、系统信息、最后上报时间。
- `metrics_latest`：每台服务器最新指标和原始 JSON。
- `metrics_raw`：短期原始指标点，索引为 `(server_id, timestamp)`。
- `metrics_hourly`：小时平均、最大、P95 等聚合数据。
- `monitor_targets`：HTTP 拨测目标、间隔、超时、期望状态码、关键字、连续失败阈值。
- `check_results`：拨测结果。
- `alert_rules`：离线、CPU、内存、磁盘、HTTP 失败规则。
- `alert_events`： firing/resolved 状态、去重键、开始和恢复时间、发送次数。
- `notification_channels`：Webhook/Bark 配置，密钥加密或仅写环境变量。
- `notification_deliveries`：通知发送结果。
- `settings`：保留天数、默认阈值、站点名称等。
- `schema_migrations`：数据库迁移版本。

### 5.2 保留策略

- 原始指标和拨测明细默认保留 7 天。
- 小时聚合默认保留 90 天。
- 告警事件保留最近 500 条或按时间清理。
- 清理任务由 Cron 幂等执行。

## 6. EdgeOne KV + Blob 存储设计

KV 和 Blob 不提供 SQL 关联查询，因此按“索引 + 单实体 + 时间块”组织，只适配个人或少量服务器规模。

### 6.1 KV 键设计

```text
v1/admin
v1/auth/version
v1/session/{sessionHash}

v1/server/index
v1/server/{serverId}
v1/server-token/{tokenHash}
v1/latest/{serverId}

v1/metric-buffer/{serverId}/{yyyyMMddHH}
v1/metric-flush-lock/{serverId}/{yyyyMMddHH}

v1/monitor/index
v1/monitor/{monitorId}
v1/check-buffer/{monitorId}/{yyyyMMddHH}

v1/alert/active/{dedupeKey}
v1/alert/index
v1/channel/index
v1/channel/{channelId}

v1/rate/login/{ip}
v1/rate/report/{serverId}
v1/cron/lock/{yyyyMMddHHmm}
```

约束：

- 单个 KV Value 必须小于平台当前 1 MB 限制。
- Agent 默认每 60 秒上报一个聚合点，一小时约 60 个点，正常远低于 1 MB。
- Rust Agent 内部可按 5–10 秒采样，但上报时发送分钟级平均值/最大值，避免一小时缓冲过大。
- KV 是最终一致性，边缘缓存可能有约 60 秒延迟；面板状态允许短暂延迟，登录失效和限流不作为强一致金融级控制。

### 6.2 Blob 对象设计

Blob 不支持向已有文件追加内容，因此采用“小时块关闭后写不可变对象”的方式：

```text
metrics/{serverId}/raw/{yyyy}/{MM}/{dd}/{HH}.json
metrics/{serverId}/hourly/{yyyy}/{MM}/{dd}/{HH}.json

checks/{monitorId}/raw/{yyyy}/{MM}/{dd}/{HH}.json
checks/{monitorId}/hourly/{yyyy}/{MM}/{dd}/{HH}.json

alerts/{yyyy}/{MM}/{dd}/{alertId}.json
exports/{yyyyMMdd}/{name}.json
backups/{yyyyMMdd}/{snapshot}.json
```

当前小时数据先写 KV buffer；小时结束后由 Cron 或下一次上报懒触发 flush：

1. 获取该小时 flush 锁。
2. 强一致读取 KV buffer。
3. 计算小时聚合。
4. 写入 Blob 原始块和聚合块。
5. 确认 Blob 写入成功后删除或标记已归档 KV buffer。
6. 若 Blob 已存在，先读取校验，避免 Cron 重试产生重复对象。

### 6.3 历史查询路径

- 最近一小时：读取 KV buffer。
- 最近 24 小时/7 天明细：按小时列出并读取 Blob 对象。
- 更长时间：读取小时聚合对象。
- 服务器列表：读取 `server/index`，再批量读取 `server/{id}` 和 `latest/{id}`。
- 不做跨大量服务器的复杂排序分页；第一版按名称、最后上报时间和状态在应用层排序。

该方案适合几台到十几台服务器、分钟级上报。若未来服务器数量、查询复杂度或保留周期显著增长，再增加 EdgeOne PostgreSQL Repository，业务层无需重写。

## 7. HTTP 拨测设计

### 7.1 检测模型

每个目标包含：

- 名称；
- URL；
- 启用状态；
- 检测间隔，EdgeOne 侧最低按 60 秒；
- 超时时间；
- 期望状态码范围；
- 可选关键字；
- 连续失败次数阈值；
- 通知规则。

EdgeOne Cron 每分钟触发一次调度。由于函数实例不维护常驻定时器，到点判断基于 `last_checked_at + interval`，并用 KV Cron 锁避免重复执行。

### 7.2 结果记录

每次检测记录：

```json
{
  "timestamp": 1767000000,
  "success": false,
  "statusCode": 502,
  "latencyMs": 832,
  "error": "expected keyword not found",
  "source": "edgeone"
}
```

当前小时写入 KV check buffer，关闭后归档 Blob。连续失败达到阈值才生成 firing 告警，恢复时生成 resolved 事件。

## 8. API 设计

### 8.1 Agent

```http
POST /api/agent/report
Authorization: Bearer <server-token>
```

Rust Agent 上报主机信息和分钟聚合指标。服务端完成 Token 校验、更新服务器元数据、最新状态、指标缓冲和阈值判断。

### 8.2 管理端

- `POST /api/admin/login`
- `POST /api/admin/logout`
- `GET /api/admin/me`
- `GET/POST/PATCH/DELETE /api/admin/servers`
- `POST /api/admin/servers/:id/reset-token`
- `GET /api/admin/servers/:id/metrics`
- `GET/POST/PATCH/DELETE /api/admin/monitors`
- `GET /api/admin/monitors/:id/results`
- `GET /api/admin/alerts`
- `GET/PUT /api/admin/settings`
- `GET/POST/PATCH/DELETE /api/admin/channels`
- `POST /api/admin/channels/:id/test`

### 8.3 定时与公开接口

- `POST /api/cron/tick`：使用 `CRON_SECRET` 鉴权，幂等执行离线检测、拨测调度、告警、flush、聚合和清理。
- `GET /api/healthz`：无需登录的健康检查。
- 公开状态页接口放到后续阶段；第一版优先完成登录后的管理后台。

## 9. Rust Agent 设计

第一版支持 Linux，后续补 Windows/macOS。

建议依赖：

- `tokio`：异步运行时；
- `reqwest` + rustls：HTTP 上报，避免系统 OpenSSL 依赖问题；
- `sysinfo`：CPU、内存、磁盘、网络和负载；
- `serde` / `serde_json`：序列化；
- `clap`：参数和子命令；
- `tracing`：日志。

配置项：

```text
endpoint
token
sample_interval_seconds = 10
report_interval_seconds = 60
include_nics / exclude_nics
include_mounts / exclude_mounts
```

Agent 行为：

- 内部采样，上报分钟聚合值。
- 上报失败时在内存中保留有限批次，恢复后补传；不承诺长期断网持久化。
- 不接受服务端远程执行命令。
- 后续提供 systemd 安装脚本、版本号、SHA-256 校验和升级包。

## 10. 告警与通知

### 10.1 规则

- 离线：`now - last_seen_at` 超过阈值，默认 180 秒。
- CPU：持续 N 分钟超过阈值。
- 内存：持续 N 分钟超过阈值。
- 磁盘：超过阈值。
- HTTP 拨测：连续失败 N 次。
- 恢复：指标或检测结果恢复后发送恢复通知。

### 10.2 去重

使用稳定 `dedupe_key`，例如：

```text
{serverId}:offline
{serverId}:cpu
{monitorId}:http-failure
```

同一未恢复事件不重复创建；可按固定间隔发送提醒。通知失败记录到投递日志，不影响指标入库。

### 10.3 通知格式

通用 Webhook 第一版发送 JSON：

- 事件类型；
- 服务器或监控目标；
- 状态；
- 当前值/错误；
- 时间；
- 详情链接。

Bark 使用其推送 URL 和设备 Key。Hookroom 所需签名原文、时间戳和消息包装格式等实际适配时再按其文档单独实现，不提前混入通用 Webhook。

## 11. 前端页面

第一版完成：

1. 登录页。
2. 总览页：服务器和 HTTP 监控卡片、异常数量、最后更新时间。
3. 服务器详情：CPU、内存、磁盘、网络、负载曲线和 Agent 安装命令。
4. 拨测详情：可用率、响应时间曲线、最近检测记录。
5. 告警页：活动告警、恢复事件和投递状态。
6. 设置页：保留策略、阈值、Webhook/Bark 配置和测试按钮。

移动端从第一版适配：窄屏卡片单列、图表降低高度、表格改为卡片或横向滚动，主要操作放入折叠菜单。

## 12. 安全要求

- 管理员密码使用 PBKDF2-SHA256，后续兼容旧哈希升级。
- 会话 Cookie 使用 `HttpOnly`、`Secure`、`SameSite=Lax`。
- 登录按 IP + 用户名做失败限流。
- Agent Token 只保存 SHA-256 哈希。
- 管理接口统一校验登录态，Agent 接口只允许上报对应服务器数据。
- 所有外部输入使用 Zod 校验。
- SQLite 使用参数化查询；EdgeOne KV/Blob 不拼接可执行查询。
- 日志不输出完整 Token、密码、Webhook Secret 或 Bark Key。
- 安全响应头先采用 CSP Report-Only，避免影响前端构建产物。

## 13. 本地运行与部署

本地环境变量：

```bash
STORAGE_DRIVER=sqlite
SQLITE_PATH=./data/probe.db

ADMIN_USERNAME=admin
ADMIN_PASSWORD_HASH=<pbkdf2-hash>
SESSION_SECRET=<long-random-secret>
CRON_SECRET=<long-random-secret>

REPORT_INTERVAL_SECONDS=60
OFFLINE_THRESHOLD_SECONDS=180
RAW_RETENTION_DAYS=7
HOURLY_RETENTION_DAYS=90
```

提供：

- `npm run dev`：本地开发；
- `npm run build`：构建前端和本地服务；
- `npm start`：运行 Node 服务；
- 后续提供 Dockerfile 和 docker-compose，挂载 `./data`。

## 14. EdgeOne 部署

EdgeOne 资源：

- Pages：前端静态资源。
- Edge Function：`/api/*` 和 Cron 入口。
- KV：命名空间绑定，例如 `PROBE_KV`。
- Blob：默认存储桶，例如 `probe-data`。
- 环境变量：管理员密码哈希、会话密钥、Cron 密钥、站点 URL。
- Cron：每分钟请求 `/api/cron/tick`。

由于 KV 当前文档标注主要在 Edge Functions 中使用，共享后端不能依赖 `node:sqlite`、Node 文件系统或原生 TCP 驱动；本地 SQLite 实现放在 Node 专属适配层。

## 15. 实施顺序

### P0：双存储骨架

- 初始化前端、后端、共享类型和配置。
- 定义 Repository 接口。
- 完成 SQLite migration 和基础服务。
- 做 EdgeOne KV/Blob 最小读写验证。
- 完成健康检查和本地启动脚本。

### P1：主机上报链路

- 管理员初始化、登录和会话。
- 服务器创建、Token 生成与重置。
- Rust Agent 实现 Linux 指标采集、聚合、上报和配置文件。
- 最新状态与历史数据入库。

### P2：主机面板

- 总览卡片、服务器详情和历史曲线。
- Agent 安装命令、Token 重置和移动端适配。

### P3：HTTP 拨测与 Cron

- 监控目标 CRUD。
- EdgeOne/本地双调度器。
- 检测结果缓冲、归档和曲线图。
- Cron 幂等锁、聚合和清理。

### P4：告警通知

- 离线、资源阈值和 HTTP 连续失败规则。
- 告警去重、恢复和投递记录。
- Webhook 与 Bark 渠道及测试按钮。

### P5：EdgeOne 适配与线上验证

- KV/Blob Repository 完整实现。
- EdgeOne 构建、环境变量、KV/Blob 绑定和 Cron。
- 备份导出和保留清理。
- 线上版本核对与端到端验证。

### P6：Agent 打包

- systemd 安装脚本。
- 版本号、SHA-256 校验、升级和回滚。
- Windows/macOS 服务支持按需推进。

## 16. 后续升级项

- EdgeOne PostgreSQL Repository，用于复杂查询、事务和大规模历史数据。
- Hookroom 签名适配。
- 公开状态页和自定义域名。
- TCP、DNS、TLS、证书到期等探测协议。
- 多节点 Agent 拨测与共识判定。
- Windows/macOS Agent 服务和 Docker 指标。

## 17. 参考资料

- CF-Server-Monitor：Agent 上报、Cron、D1/KV 和通知设计。
- Beszel：Rust/Go Agent、主机指标和网络监控产品形态。
- UptimePolaris：双后端、Agent 探测、HTTP/TCP 监控和 Edge/Go 能力差异。
- Uptime Kuma：HTTP 拨测、状态页和通知渠道。
- EdgeOne 存储文档：KV、Blob、PostgreSQL 的定位、运行时和配额差异。

> 待明确回复“确认开始”后，再创建代码文件、提交或推送；未经指令不执行 Git 提交、推送或 EdgeOne 部署。
