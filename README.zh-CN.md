> [English](./README.md) | **中文**

# Quota Dashboard

自托管的 AI 订阅与 API 额度看板。支持按组管理多个账号、查看配额和余额、回看用量历史，以及通过飞书接收配额和账号异常提醒。服务端负责采集用量，并将快照保存到 SQLite。

![配额矩阵看板：两个分组共六个账号，包含分段配额刻度条、预付余额和一个被限流的账号](./docs/screenshots/dashboard.zh-CN.png)

所有截图均使用模拟账号和用量数据。

界面支持简体中文和英文，默认跟随浏览器语言；也可以在顶栏或任意弹窗中通过「AUTO | 中文 | EN」切换并固定语言。

## 本地运行

使用 Node.js 26 和 pnpm 11.9.0，版本见 [`.nvmrc`](./.nvmrc) 和 [`package.json`](./package.json)。在仓库根目录运行：

```bash
pnpm install --frozen-lockfile
pnpm setup:env
pnpm dev
```

打开 `http://localhost:3000`。初始化脚本会生成 `apps/web/.env`，写入加密密钥、会话密钥和管理员密码，并设置 `AUTH_DISABLED=true` 以便本地开发。脚本会保留已有配置。要测试登录，将 `AUTH_DISABLED` 改为 `false`，重启后使用文件里的管理员密码。

## 添加账号

打开「账号管理」→「+ 新增账号」，选择服务商卡片、填写别名、按需设置分组，然后配置凭据。每个服务商都可以添加多个账号。

| 服务商      | 凭据                                                                      | 展示内容                                                       |
| ----------- | ------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Kimi Code   | Kimi Code API Key                                                         | 会话和周配额、月度总量                                         |
| Moonshot    | API Key，可选地区                                                         | 对应地区货币的余额                                             |
| Claude      | Claude Code OAuth Access Token，可选 Refresh Token                        | 会话、周度和模型专属配额、额外支出                             |
| Codex       | Codex OAuth Access Token，推荐填写 ChatGPT Account ID，可选 Refresh Token | 会话、周度和 Spark 配额、Credits，以及可获取的重置次数到期时间 |
| Grok        | Grok CLI 订阅 Token，可选 Refresh Token 和 Client ID                      | 额度用量、重置时间、产品用量占比、预付余额                     |
| RightAPI    | RightAPI 用户 Token                                                       | 预付余额                                                       |
| Antigravity | [在服务器登录 agy](#antigravityagy-cli)                                   | Gemini 和 Claude/GPT 的会话及周配额                            |

**导入凭据。** Claude 和 Codex 支持选择文件或粘贴 `~/.claude/.credentials.json` 和 `~/.codex/auth.json` 的 JSON 内容。Grok 可在运行 `grok login` 后导入 `~/.grok/auth.json`，也可手动将对应账号的 `key` 填入 Access Token。Grok 使用订阅凭据。文件包含多个账号时，先选择要导入的账号。浏览器在本地解析文件并填入表单，保存时只提交支持的凭据字段。

**OAuth 续期。** 为 Claude 和 Codex 配置 Refresh Token 后即可自动续期，Grok 还需要 Client ID。启用续期时，建议为看板使用独立的登录会话，避免 CLI 和看板同时轮换同一个 Token。续期被永久拒绝后，需要重新登录并替换凭据。

**管理账号。** 重命名、调整分组和停用都会保留凭据与历史。停用后账号从看板隐藏，后台跳过采集。通过页面保存凭据会整套替换，清空留空的可选字段和旧用量历史，并立即为已启用账号查询用量。点击「重新获取用量」可以直接重试。已停用的账号可点击「启用并获取用量」恢复采集。删除账号会一并清除该账号的数据。

已有数据库会自动将旧槽位迁移为独立账号，包括 `codex` 和 `codex2`，并保留凭据、历史和启用状态。

![账号与凭据控制台：左侧为账号列表和启停开关，右侧为所选 Codex 账号的别名、JSON 导入和凭据字段](./docs/screenshots/account-management.zh-CN.png)

## 查看用量和历史

点击账号行上的「曲线」，可查看近 24 小时、7 天或 30 天。选择配额窗口可查看最新记录、最低值和最高值。图中方块标记表示检测到的重置，虚线标出 70% 和 90% 阈值，断线表示用量未知或缺少采样。图表使用浏览器所在时区。

![Codex 用量历史曲线，展示四次配额重置和一处采样间隔](./docs/screenshots/usage-history.zh-CN.png)

能访问服务的访客都可以查看只读看板和配额历史，包括账号别名、分组和配额用量。账号身份、余额和支出仅管理员可见。如需限制整个看板的访问范围，请在反向代理或网络层控制访问。

### 本地用量趋势

在运行 Claude Code、Codex 或 Antigravity 的设备上，从仓库目录导出用量：

```bash
node scripts/export-local-usage.mjs "我的设备" > local-usage.json
```

登录看板，打开 **本地用量 → 导入用量**，选择生成的 JSON。支持今天、近 7 天、近 30 天、本月至今和自定义起止时刻（最长 32 天），均按浏览器时区统计。点击日柱或小时柱可查看该时段的明细，点击「上一级时段」可返回。费用按标准 API 短上下文费率估算，可按模型查看预估费用与已计时响应的加权输出速度（tok/s），也可切到「按天」展开每天的模型明细。可以按设备、工具和模型筛选，并切换总 Token、非缓存输入、输出、缓存用量及输出速度（tok/s）。

脚本读取 Claude Code 的 `~/.claude/projects` 和 `~/.config/claude/projects`，Codex 的 `~/.codex/sessions` 和 `~/.codex/archived_sessions`，以及 Antigravity 的 `~/.gemini/antigravity/brain`、`~/.gemini/antigravity-cli/brain` 和 `~/.gemini/antigravity-ide/brain`。可以通过 `CLAUDE_PROJECTS_DIR`、`CLAUDE_CONFIG_DIR`、`CODEX_HOME` 或 `ANTIGRAVITY_HOME` 指定自定义目录。导出文件包含近 31 天按分钟和模型汇总的 token 数与响应耗时，原始会话日志保留在设备上。

#### 费用分析

登录后，从总览打开 **费用分析**（默认近 7 天），或从 **本地用量** 和 **使用趋势** 带入当前时间范围及设备、工具、模型筛选。费用趋势可显示合计或按模型堆叠。选择柱子查看该时段费用，再点「查看明细」逐级查看小时和分钟。键盘可用左右方向键选择，回车进入明细。

- 预估费用按标准 API 费率计算，与订阅账单可能不同。日均费用按有采集数据的本地日期计算，包含有记录的空闲日和未结束的当天。
- 无缓存费用将缓存读写 Token 都按普通输入计价，输出费用保持不变。净节省为无缓存费用减去预估费用，节省率以无缓存费用为分母。缓存写入成本较高时，净节省可能为负。
- 缓存命中率按 Token 统计，等于缓存读取量除以全部输入量（非缓存输入、缓存读取和缓存写入之和）。未定价用量参与命中率统计，费用和节省仅统计可定价部分。

#### 价格表自动更新

服务器启动时检查 [LiteLLM 公开价格表](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json)，每 24 小时在后台更新一次。只下载公开文件，不发送本地用量、模型清单或凭据。费用表下方显示上次成功同步时间。同步失败时每小时重试，继续使用 SQLite 缓存和内置价格。设置 `LOCAL_USAGE_PRICE_SYNC=false` 并重启可关闭联网更新。此开关独立于 `ENABLE_POLLER`。

首次收录的模型会自动补算已有用量，无需重新导入。之后的价格变化从同步时起生效，另有明确生效日期的规则按用量时间计算。未收录的模型或缺少适用缓存费率的用量仍显示「价格未知」。

#### 自动上传

用 `openssl rand -hex 32` 生成专用密钥，在看板服务端设置 `LOCAL_USAGE_UPLOAD_TOKEN` 并重启服务。Docker 部署将变量加入 `.env.docker` 后重新创建容器。

在采集设备上设置同名环境变量为相同的密钥，然后运行：

```bash
export LOCAL_USAGE_DASHBOARD_URL=https://quota.example.com
node scripts/export-local-usage.mjs "我的设备" --watch
```

`--watch` 启动时上传一次，程序保持运行时默认每隔 5 分钟采集并上传，失败会在下个周期重试。用 `LOCAL_USAGE_UPLOAD_INTERVAL_SECONDS` 调整间隔。用系统定时任务运行时可改用 `--upload`，每次执行只上传一次。跨设备上传时请使用 HTTPS。

更新的报表按设备和工具替换上一份报表。不同设备请使用不同名称，手动导入和自动上传可共用同一设备名。打开的趋势图每 30 秒刷新，此视图仅管理员可见。

## 部署

使用单个常驻进程运行后台轮询和 OAuth 续期。重启和升级时保留加密密钥及数据目录。SQLite 中的凭据使用 AES-256-GCM 加密，解密需要原来的 `APP_ENC_KEY`。

### Docker

在仓库根目录创建 `.env.docker`。分别用 `openssl rand -hex 32` 生成 `APP_ENC_KEY` 和 `AUTH_SECRET`，并设置强管理员密码。重建容器时继续使用同一份配置。

```dotenv
APP_ENC_KEY=<32 字节的十六进制密钥>
AUTH_SECRET=<单独生成的 32 字节十六进制密钥>
DASHBOARD_PASSWORD=<管理员密码>
AUTH_DISABLED=false
```

```bash
docker buildx build --load -t quota-dashboard .
docker run -d --name quota-dashboard --restart unless-stopped \
  --env-file .env.docker \
  -p 127.0.0.1:3000:3000 \
  -v quota-dashboard-data:/app/apps/web/data \
  quota-dashboard
```

示例将端口绑定到本机回环地址，供同机反向代理访问。通过 HTTPS 对外提供服务，并由代理设置可信的 `X-Forwarded-For`，供应用按 IP 限流。未设置 `DASHBOARD_PASSWORD` 时，管理操作会被拒绝，只读看板仍可访问。推送到 `main` 时，[镜像工作流](./.github/workflows/docker-image.yml)会向 GitHub Container Registry 发布 `latest` 和短提交 SHA 标签。

### 独立 Node 服务

运行 `pnpm build`，再通过环境变量传入上述生产配置后执行 `pnpm start`。将 `DATABASE_PATH` 设置为持久且可写的目录下的绝对路径，让数据库保存在构建产物之外。HTTPS 和反向代理的配置与 Docker 部署相同。

### Antigravity（agy CLI）

Dockerfile 在为 Linux AMD64 或 ARM64 构建镜像时会安装固定版本的 agy。独立部署需要在服务器安装 agy，并将其加入 `PATH`，或通过 `AGY_CLI_PATH` 指定二进制的绝对路径。

创建「Antigravity (agy CLI)」账号后，从账号设置复制带有看板账号 ID 的命令，在部署服务器的交互式终端执行。

```bash
# Docker
docker exec -it quota-dashboard node scripts/agy-login.mjs YOUR_ACCOUNT_ID

# 独立部署，在仓库根目录使用与服务端相同的环境变量执行
node scripts/agy-login.mjs YOUR_ACCOUNT_ID
```

按 CLI 提示在浏览器登录 Google，把授权码粘贴回同一个终端。输入 `/exit` 退出 agy，回到账号控制台点击「重新获取用量」（新账号为「启用并获取用量」）。登录失效时重复此流程。

Docker 将登录文件保存在数据卷的 `/app/apps/web/data/agy/` 下。独立部署默认使用数据库同目录下的 `agy` 目录。显式设置 `AGY_HOME_DIR` 时，服务和登录脚本应使用同一个绝对路径。agy 将 OAuth Token 以明文文件写入各自的账号目录，请保护数据卷及备份。

## 启用飞书通知

在飞书群添加自定义机器人，设置 `FEISHU_WEBHOOK_URL`。如启用了签名校验，同时设置 `FEISHU_WEBHOOK_SECRET`，然后重启服务。可用管理员会话发送 `POST /api/notify/test` 验证投递。

| 通知     | 默认行为                                                                                             |
| -------- | ---------------------------------------------------------------------------------------------------- |
| 服务启动 | 启动时发送一次                                                                                       |
| 配额重置 | 检测到重置且重置前已用至少 80% 时发送。周配额不受此阈值限制                                          |
| 额度不足 | 支持的配额指标达到 80% 和 95% 已用时提醒。余额阈值需另行设置，使用各服务商的原始单位                 |
| 账号异常 | 连续失败 3 次后提醒，凭据被拒绝则立即提醒。轮询开启时，数据过期阈值取 30 分钟与 3 个轮询周期中较长者 |
| 恢复     | 采集恢复后，向收到过账号异常提醒的渠道发送                                                           |

未恢复的异常按账号、指标和通知渠道进入 6 小时冷却。跨越更高阈值或升级为凭据异常时，可以立即发送。通知可能包含账号别名和分组。可通过 `TZ` 设置通知时间所用的时区，通过 `DASHBOARD_URL` 给提醒添加看板链接。

[`apps/web/.env.example`](./apps/web/.env.example)列出了轮询和通知设置，包括如何配置余额阈值，以及如何单独关闭额度不足和账号异常提醒。

## 开发维护

CI 执行 `pnpm check:boundaries`、`pnpm typecheck`、`pnpm test` 和 `pnpm build`。测试使用合成凭据和临时数据库。模块边界、服务商接入、存储兼容和接口说明见[项目结构与维护指南](./docs/architecture.zh-CN.md)。
