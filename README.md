# EdgeProbe

轻量服务器指标与 HTTP 可用性监控应用。本地使用 SQLite，后续可适配 EdgeOne KV + Blob；Agent 使用 Rust 编写。

> 当前版本为 v0.6.0：新增设置页 TOTP 两步验证、一次性恢复码，以及内置 MCP 管理端点和细粒度 Token 权限；同时保留 v0.5.1 的浅色/深色主题切换、v0.5.0 运维台视觉、独立 Agent 管理、资源级通知、Rust Agent 上报、HTTP 拨测、告警中心和通知中心。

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

生产部署请在 `.env` 中设置强密码、`SESSION_SECRET` 和 `CRON_SECRET`，并设置 `COOKIE_SECURE=true`。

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
- TOTP 密钥使用 AES-256-GCM 加密后存入 SQLite，接口不会返回已保存密钥；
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

可在设置页调整。小时聚合、EdgeOne KV/Blob Repository、PostgreSQL Repository 和 Agent 系统服务安装脚本属于后续阶段。

## 目录

```text
server/   TypeScript + Hono + node:sqlite 后端
web/      React + Vite 管理面板
agent/    Rust 主机指标 Agent
DESIGN.md 完整设计方案
```

## 安全说明

- Agent Token 与 MCP Token 均只在创建/重置时显示一次，数据库保存 SHA-256 哈希。
- 管理员密码使用 PBKDF2-SHA256；TOTP 密钥使用 AES-256-GCM 加密存储，恢复码仅保存哈希且一次性使用。
- MCP Token 与管理员登录 Session 分离，并支持按模块授予读/写 scope、停用和吊销。
- Cookie 使用 HttpOnly、SameSite=Lax；HTTPS 部署时启用 Secure。
- 当前版本为单管理员模型，尚未实现 IP 白名单和完整审计日志，这些在后续安全增强中补齐。

未经明确指令，不会执行 Git 提交、推送或 EdgeOne 部署。
