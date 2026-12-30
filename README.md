# EdgeProbe

轻量服务器指标与 HTTP 可用性监控应用。本地/常驻服务器使用 SQLite，EdgeOne Makers 云端版本使用托管 PostgreSQL 与 Node.js Cloud Functions；Agent 使用 Rust 编写。

> 当前版本为 v0.9.0：HTTP 拨测详情新增域名与证书资产档案，可手动维护域名到期、续费金额/周期、自动续费、TLS 证书到期和颁发者，并复用告警中心与通知渠道；新增 PostgreSQL `0004_domain_assets.sql` 迁移。v0.8.3 优化了弹窗长表单布局、底部操作栏常驻、按钮图标文字对齐和窄屏操作区；v0.8.2 的 `0003` 迁移修复了 `ep_exec` 在 PostgreSQL 正则下无法识别 SELECT/WITH/RETURNING、导致查询不返回行的问题。项目同时包含服务器资产、手动账单流量、密码保护状态页、EdgeOne PostgreSQL 适配、外部 cron、TOTP、MCP、HTTP 拨测、告警和通知能力。

## 本地运行

要求 Node.js >= 22.5（使用内置 `node:sqlite`）。

```bash
cp .env.example .env
npm install
npm run build
npm start
```

打开 <http://localhost:8787>。

如果未设置 `ADMIN_PASSWORD`，开发环境会创建默认账号：

```text
用户名：admin
密码：admin123456
```

生产部署请在 `.env` 中设置强密码、`SESSION_SECRET` 和 `CRON_SECRET`，并设置 `COOKIE_SECURE=true`；如需公开状态页，再设置可选的 `STATUS_PASSWORD`。

## EdgeOne Makers 部署

当前版本已提供 EdgeOne 原生云函数入口和 PostgreSQL 迁移脚本：

- `cloud-functions/api/[[default]].js`：承接 `/api/*`；
- `cloud-functions/mcp/[[default]].js`：承接 `/mcp`；
- `server/src/cloud.ts`：将 EdgeOne `Request`/`env` 适配到 Hono；
- `db/migrations/0001_init_postgres.sql`：幂等 PostgreSQL 表结构和 `ep_exec` RPC；
- `db/migrations/0002_server_service_info.sql`：服务器账单与流量资产表；
- `db/migrations/0003_fix_ep_exec_rows.sql`：修复 PostgreSQL `ep_exec` 查询返回逻辑；
- `db/migrations/0004_domain_assets.sql`：域名续费与证书到期资产表；
- `edgeone.json`：安装、构建、静态产物、函数超时和迁移目录配置。

### 1. 导入项目

在 EdgeOne Makers 中通过 GitHub 仓库 `kinga-a/Probe` 导入。根目录使用：

```text
安装命令：npm ci
构建命令：npm run build
输出目录：web/dist
Node 版本：22.21.1
```

这些值已写入 `edgeone.json`，通常无需在控制台重复填写。

### 2. 创建并绑定 PostgreSQL

在 Makers「存储 / PostgreSQL」中创建数据库（地域建议与云函数一致，例如广州或新加坡），然后绑定到当前项目。

默认变量前缀为 `MY_PG`，云函数服务端需要：

```text
MY_PG_URL=托管 PostgreSQL Data API URL
MY_PG_SECRET_KEY=服务端 secret key
```

如果绑定时把变量前缀/别名设置为 `DB`，本项目也兼容：

```text
DB_URL=...
DB_SECRET_KEY=...
```

不要把 `SECRET_KEY` 配置成 `VITE_`、`PUBLIC_` 等浏览器可见变量。`*_PUBLISHABLE_KEY` 不用于当前服务端 SQL 兼容层。

### 3. 配置应用环境变量

在 EdgeOne 项目环境变量中至少配置：

```text
SESSION_SECRET=至少 32 位的随机长字符串
CRON_SECRET=另一个随机长字符串
STATUS_PASSWORD=状态页访问密码
ADMIN_USERNAME=admin
ADMIN_PASSWORD=强管理员密码
COOKIE_SECURE=true
```

`COOKIE_SECURE` 在云函数入口未显式配置时也会默认按线上 HTTPS 启用。还可按需配置 `OFFLINE_THRESHOLD_SECONDS`、`RAW_RETENTION_DAYS`、`CHECK_RETENTION_DAYS`。

若未设置 `ADMIN_PASSWORD`，首次初始化会创建 `admin / admin123456`，仅建议用于临时预览，正式环境必须设置强密码。

### 4. 执行迁移并重新部署

PostgreSQL 迁移只在**生产环境部署**且项目已绑定数据库时，由平台在构建后的部署阶段自动执行；预览部署会跳过。

如果第一次部署时还未绑定数据库，请在绑定 PostgreSQL 和环境变量后重新部署一次。可在部署日志中确认 `db/migrations` 已执行。迁移脚本全部使用 `IF NOT EXISTS`、`CREATE OR REPLACE` 和 `ON CONFLICT DO NOTHING`，可重复执行。

### 5. 配置外部定时巡检

EdgeOne 平台 schedules 的最小间隔限制为一天，不适合本项目每分钟级拨测。请使用外部 cron、定时云主机或 cron 监控服务每分钟调用：

```bash
curl -X POST "https://你的域名/api/cron/tick" \
  -H "Authorization: Bearer ${CRON_SECRET}"
```

也支持以下两种传密钥方式：

```text
POST /api/cron/tick?cron_secret=...
Content-Type: application/json

{"cronSecret":"..."}
```

云函数不保证常驻进程，因此不能依赖 Node 进程内的 `setInterval`；外部 tick 是 EdgeOne 版本自动拨测、离线判断和数据清理的触发源。Agent 主动上报、页面手动检测和 MCP 即时调用不依赖该定时器。

### 6. 验证

部署后检查：

```text
GET  https://你的域名/api/healthz
POST https://你的域名/mcp
```

健康检查应返回 `{"ok":true,...}`；未带 MCP Token 调用 `/mcp` 应返回 401。随后使用管理员账号登录，添加 HTTP 监控、通知渠道和 MCP Token。

Rust Agent 的上报地址填写线上域名即可，例如：

```bash
./edgeprobe-agent \
  --endpoint "https://你的域名" \
  --token "后台生成的 Agent Token" \
  --interval 60
```

## 开发模式

```bash
# 终端 1：API，默认 8787
npm run dev

# 终端 2：前端，默认 5173
npm run dev:web
```

Vite 会把 `/api` 代理到 `http://localhost:8787`。

## Rust Agent

当前云环境未安装 Rust 工具链时不能在此处直接编译；在目标服务器或本地安装 Rust 后执行：

```bash
cd agent
cargo build --release
```

运行：

```bash
./target/release/edgeprobe-agent \
  --endpoint "http://你的服务地址:8787" \
  --token "后台生成的 Agent Token" \
  --interval 60
```

Agent v0.3.0 起额外上报内核、CPU 型号/核数和全部主要挂载点容量；旧版 Agent 仍可上报基础指标，新详情卡片会提示升级。

也支持环境变量：

```bash
export EDGEPROBE_ENDPOINT="https://probe.example.com"
export EDGEPROBE_TOKEN="eps_xxx"
export EDGEPROBE_INTERVAL="60"
./edgeprobe-agent
```

## HTTP 拨测

在「HTTP 拨测」页面添加 `http://` 或 `https://` 目标。服务端每分钟调度到期目标，支持：

- 状态码范围；
- 可选响应关键字；
- 超时与连续失败阈值；
- 最近心跳条、可用率、当前/平均/P95/峰值响应耗时；
- 1 小时、6 小时、24 小时明细趋势和悬浮提示；
- 分组筛选、立即检测、暂停/启用、通知静音、编辑和删除；
- 最近检测记录、失败和恢复告警。

EdgeOne 函数侧后续也以 HTTP `fetch` 拨测为主；ICMP、原始 TCP、内网协议和数据库协议由 Agent 或独立探测节点承担。

## 通知

在「通知渠道」页面添加和管理渠道：

- 通用 Webhook：发送统一 JSON 事件，包含 `event`、`category`、`alert`、`resource`、`context` 和 `links`；
- Bark：通过 `/push` JSON 接口发送，支持分组、级别和点击跳转；
- 可按事件分类、严重级别、指定服务器/HTTP 监控过滤；
- 可单独关闭恢复通知，配置超时和有限重试；
- 支持渠道编辑、启停、测试发送、24 小时送达统计和投递记录查看；
- 每台服务器和每个 HTTP 监控可单独静音，或指定允许接收的渠道；不指定渠道时继承全局匹配规则；
- Webhook URL、Bark Key 等敏感配置在接口中脱敏，编辑时留空表示保留原值。

## 两步验证

在「设置 → 两步验证」中开启或关闭 TOTP：

- 使用 Google Authenticator、1Password、Authy 等标准 TOTP 应用扫码或手动录入密钥；
- TOTP 密钥使用 AES-256-GCM 加密后存入数据库，接口不会返回已保存密钥；
- 开启时生成 10 个一次性恢复码，数据库仅保存 SHA-256 哈希；
- 登录密码正确后，已开启 TOTP 的账号还需要输入 6 位动态码或恢复码；
- 关闭 TOTP 或重新生成恢复码时需要再次验证密码和当前动态码/恢复码；
- 生产环境请固定并保密 `SESSION_SECRET`。更换该密钥后已加密的 TOTP 密钥无法解密，可使用仍有效的恢复码登录并关闭后重新绑定。

## MCP 接入

在「MCP 接入」页面创建独立的 `epmcp_` Token。Token 只在创建响应中完整显示一次，数据库仅保存 SHA-256 哈希和用于识别的前缀。

MCP 端点：

```text
POST https://你的域名/mcp
Authorization: Bearer epmcp_...
Content-Type: application/json
```

Token 按模块授予读取或写入权限：总览、服务器/Agent、HTTP 监控、通知渠道、告警和系统设置。可随时停用、启用或吊销 Token；越权工具调用会返回 MCP 工具错误，而不会执行对应操作。

支持的工具包括：

- 总览统计；
- 服务器列表、指标、新增、编辑、删除和 Agent Token 重置；
- HTTP 监控与检测记录查询、新增、编辑、删除、立即检测；
- 通知渠道、投递记录查询，渠道新增、编辑、删除和测试；
- 告警查询与恢复；
- 系统设置读取和更新。

MCP 客户端配置示例：

```json
{
  "mcpServers": {
    "edgeprobe": {
      "url": "https://你的域名/mcp",
      "headers": {
        "Authorization": "Bearer epmcp_你的_TOKEN"
      }
    }
  }
}
```

当前实现为无状态 JSON-RPC / Streamable HTTP 风格端点，支持 `initialize`、`ping`、`tools/list` 和 `tools/call`。

## 账单、流量与公开状态页

服务器详情页可手动维护：

- 厂商/线路备注、费用金额、币种、计费周期、到期或续费日期、提前提醒天数、自动续费和备注；
- 月流量配额、当前已用流量、每月重置日、统计方向和告警阈值。

这些字段全部可选，不填写不会影响监控。到期前、逾期未自动续费或流量达到阈值时，会复用现有告警中心和 Webhook/Bark 通知渠道。

## 域名与证书资产

HTTP 拨测详情页可维护与该站点关联的域名档案：

- 域名、注册商、域名到期日、提前提醒天数和自动续费标记；
- 续费金额、币种、续费周期和备注；
- TLS 证书到期日、证书颁发者；
- 可手动关联当前 HTTP 监控，也会按监控 URL 的域名/父域名自动匹配展示。

域名或证书进入提醒窗口、已经过期时，会生成 `domain_due`、`domain_overdue`、`cert_due`、`cert_expired` 告警；通知渠道可订阅「账单/域名/证书」事件分类。第一期不自动查询 WHOIS、注册商价格或实时 TLS 证书，续费金额和到期时间以手动维护为准。

配置 `STATUS_PASSWORD` 后，可通过以下地址访问密码保护的状态页：

```text
https://你的域名/status
```

状态页展示已启用 HTTP 拨测的当前状态、24 小时可用率、延迟，以及已填写的账单/流量摘要；不展示 Agent Token、完整监控 URL、服务器 IP 或主机指标明细。未配置 `STATUS_PASSWORD` 时状态页接口返回 503。

## 界面与交互

- v0.5.1 起支持浅色/深色主题：首次访问跟随系统，手动切换后保存到浏览器本地；
- v0.5.0 起采用运维台配色，降低装饰性光晕、彩色图标块和过重阴影；
- 统一卡片、表格、表单、弹窗、开关、筛选器、通知渠道和图表 tooltip 的间距、边框与状态色；
- 页面切换、弹窗、导航选中、卡片悬停和列表进入采用 140–220ms 的轻量过渡；
- 自动尊重系统「减少动态效果」设置，移动端保留窄屏布局并隐藏桌面端导航指示条。

## 分组与 Agent

- 侧边栏分为「监控」和「配置」两组，Agent 管理为独立页面；
- 服务器沿用 `group_name`，HTTP 监控也支持分组；
- 两个列表均支持分组筛选和名称/URL/主机搜索；
- Agent 创建/编辑弹窗中可直接配置该资源的通知开关和渠道范围。

告警去重键示例：

```text
server:{serverId}:offline
server:{serverId}:cpu
monitor:{monitorId}:http
```

## 数据保留

默认：

- 原始主机指标保留 7 天；
- HTTP 检测记录保留 7 天；
- 离线阈值 180 秒；
- CPU/内存/磁盘阈值 90%。

可在设置页调整。小时聚合、EdgeOne KV/Blob 冷存储和 Agent 系统服务安装脚本属于后续阶段。

## 目录

```text
server/          TypeScript + Hono 后端（本地 SQLite / EdgeOne PostgreSQL）
web/             React + Vite 管理面板
agent/           Rust 主机指标 Agent
cloud-functions/ EdgeOne Cloud Functions 文件路由入口
db/migrations/   EdgeOne 托管 PostgreSQL 迁移脚本
edgeone.json     EdgeOne Makers 构建与函数配置
DESIGN.md        完整设计方案
```

## 安全说明

- Agent Token 与 MCP Token 均只在创建/重置时显示一次，数据库保存 SHA-256 哈希。
- 管理员密码使用 PBKDF2-SHA256；TOTP 密钥使用 AES-256-GCM 加密存储，恢复码仅保存哈希且一次性使用。
- MCP Token 与管理员登录 Session 分离，并支持按模块授予读/写 scope、停用和吊销。
- Cookie 使用 HttpOnly、SameSite=Lax；HTTPS 部署时启用 Secure。
- 当前版本为单管理员模型，尚未实现 IP 白名单和完整审计日志，这些在后续安全增强中补齐。

未经明确指令，不会执行 Git 提交、推送或 EdgeOne 部署。
