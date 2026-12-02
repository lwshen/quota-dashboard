# 项目结构与维护指南

Quota Dashboard 是一个 pnpm workspace。`packages/core` 定义统一用量模型、服务商协议和采集流程；`apps/web` 提供 Next.js 页面、API、存储、轮询和通知。Next.js 通过 `transpilePackages` 直接编译 Core 的 TypeScript 源码。

安装、账号配置和部署见 [中文 README](../README.zh-CN.md) 或 [English README](../README.md)。

## 目录与依赖边界

| 位置                                                           | 职责                                                |
| -------------------------------------------------------------- | --------------------------------------------------- |
| `packages/core/src/model.ts`                                   | `UsageSnapshot`、`RateWindow`、用量和账单的字段语义 |
| `packages/core/src/adapter.ts`、`registry.ts`、`providers/`    | 服务商描述、策略选择、协议实现和数据归一化          |
| `packages/core/src/usage-fetcher.ts`                           | 可注入存储、HTTP 和 CLI 的通用采集流程              |
| `packages/core/src/http.ts`、`net.ts`、`decode.ts`、`reset.ts` | 传输、URL 校验、容错解码和配额重置检测              |
| `apps/web/app/`、`components/`、`client/`                      | 页面和路由入口、功能组件、浏览器交互                |
| `apps/web/shared/`                                             | 纯计算、格式化、接口类型和凭据 JSON 解析            |
| `apps/web/runtime/`                                            | Edge 与 Node 共用的配置读取和会话签名               |
| `apps/web/server/`                                             | 凭据校验、安全、存储、用量采集和通知                |
| `scripts/`                                                     | 本地环境初始化、agy 登录、边界检查和测试入口        |

```mermaid
flowchart TD
    UI["页面和组件"] --> Client["client 浏览器交互"]
    UI --> Shared["shared 纯逻辑与类型"]
    Client --> Shared
    Middleware["middleware"] --> Runtime["runtime 配置和会话"]
    API["API 路由"] --> Runtime
    API --> Server["server 服务端业务"]
    Server --> Runtime
    Server --> Shared
    Server --> Core["core 用量模型与协议"]
    Shared --> Core
```

浏览器代码可依赖 `shared/`；`server/` 和 `runtime/` 留在服务端。共享逻辑使用传入的数据，避免访问环境变量、数据库、文件系统或网络。`runtime/` 需要在 Edge 中执行，签名使用 Web Crypto。Core 保持独立于 Web 应用、Next.js 和 React。

`pnpm check:boundaries` 检查本地静态导入、重新导出和字符串形式的动态导入，沿依赖链验证浏览器与 Edge 边界。类型导入被忽略；第三方依赖仍需通过构建和运行验证。存储模块通过 `server/storage/index.ts` 提供接口，内部直接引用具体文件以避免循环依赖。

## 用量采集

浏览器从看板 API 读取归一化数据。Node 服务端负责向上游请求用量、注入凭据，并在需要时运行 CLI。这样可以在服务端访问本地凭据和 CLI，并将上游鉴权与浏览器隔离。

`server/usage/fetcher.ts` 接入 Core 的 `createUsageFetcher`。手动刷新和后台轮询在同一进程内按账号 ID 合并并发请求。采集流程按需续期 OAuth 凭据、调用服务商策略，再写入最新快照；成功的快照同时加入 `snapshot_history`。通知模块在写入前比较上一份成功快照，避免覆盖重置检测的基准。`instrumentation.ts` 在 Node 运行时启动后台轮询（默认 300 秒，最短 60 秒）并触发启动通知。

每个 `ProviderDescriptor` 提供凭据字段和有序的 `ProviderFetchStrategy` 列表。`runPipeline` 选择适用策略，遇到错误时按策略的 `shouldFallback` 决定是否继续。添加服务商时，在 `packages/core/src/providers/` 实现策略和描述对象，经 `providers/index.ts` 和 `registry.ts` 注册，并更新 `model.ts` 的 `UsageProvider`。表单和基础卡片从描述对象读取字段。自定义 JSON 导入、CLI 登录或特殊展示需要对应的 Web 集成。

维护解析器时以 `model.ts` 为准：`usedPercent` 表示已用比例，缺失用量保留未知状态；不同的模型、时长和账单单位需要独立标识。Codex 的月度上限与独立购买的 Credits 可同时展示，重复报告的余额只计一次。Codex 的可选账单查询与 Grok 的备用查询失败时，应保留主要响应中已取得的数据。Claude、Codex 和 Grok 会保存轮换后的 Token 和上游返回的到期时间。永久续期错误等待凭据替换，临时错误遵循退避策略。对应协议行为由 `packages/core/tests/` 的离线样本覆盖。

agy 通过 `server/usage/agy-runner.ts` 执行 `agy -p /usage --output-format json`，每个账号有独立的 HOME，查询在同一进程内串行执行。登录脚本和执行器必须指向同一个目录。删除账号或凭据时，服务端会尝试清理对应的 HOME；清理失败会记录警告。更新容器内的 agy 版本时，同步更新 [Dockerfile](../Dockerfile) 中的版本和两个架构的 SHA-512 校验值。

## API 与权限

| 接口                                                      | 权限与用途                                                                            |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `GET /api/usage`                                          | 公开读取已启用账号的快照和状态；访客响应会去掉账号身份和账单字段                      |
| `GET /api/history?accountId=…&range=24h`                  | 公开查询已启用账号的历史，范围为 `24h`、`7d` 或 `30d`；账单曲线仅管理员可见           |
| `GET/POST /api/local-usage`                               | 管理员查询本地 token 趋势或导入设备生成的报表                                         |
| `POST /api/local-usage/upload`                            | 用 `LOCAL_USAGE_UPLOAD_TOKEN` 作为 Bearer 密钥上传报表                                |
| `GET /api/providers`                                      | 公开读取服务商模板，列表排除旧 `codex2` 槽位                                          |
| `GET/POST/PATCH/DELETE /api/accounts`                     | 管理员读取、新建、修改和删除账号；服务商在创建后固定                                  |
| `GET/POST/DELETE /api/credentials`                        | 管理员读取配置状态、保存或删除凭据；读取接口只返回元数据                              |
| `POST /api/refresh`                                       | 管理员刷新；传 `{"accountId":"…"}` 刷新单个账号，空请求体刷新所有已配置且已启用的账号 |
| `PATCH /api/providers`                                    | 管理员接口，兼容使用旧服务商槽位的客户端                                              |
| `POST /api/notify/test`                                   | 管理员发送测试通知                                                                    |
| `POST /api/login`、`POST /api/logout`、`GET /api/session` | 登录、登出和查询当前会话                                                              |

`middleware.ts` 放行只读看板、所需的读取接口及登录相关请求。设备上传接口自行验证专用密钥，其余应用路由默认要求管理员会话。未设置 `DASHBOARD_PASSWORD` 时拒绝管理操作。中间件对匹配的路由按 IP 限流，提交密码使用独立的、更严格的限额。会话 Cookie 为 HTTP-only，设置了 `SameSite=Lax`；生产环境还设置 `Secure`。生产环境变量和代理配置见 [部署说明](../README.zh-CN.md#部署)。

凭据由 `server/security/crypto.ts` 加密。用量 API 省略保存于快照中的原始上游响应 `extra`。`DEBUG=true` 会将上游 HTTP GET 响应正文写入服务端日志，仅用于本地排查。Kimi 和 RightAPI 的自定义 Base URL 需要为公网 HTTPS 地址；保存凭据时校验地址和 DNS 解析结果，采集时再检查 URL 字面值。连接使用的 IP 未固定在保存时校验的 DNS 结果上。

## 存储与历史兼容

`server/storage/db.ts` 负责连接 SQLite、创建表和升级旧库。项目使用 `better-sqlite3` 与手写 SQL。Next.js 将该原生模块作为外部依赖，pnpm workspace 配置允许其构建脚本运行。

账号的主键是看板账号 ID。该 ID 与 `UsageSnapshot.provider` 表示的服务商类型、Codex 凭据中的 ChatGPT Account ID 各有用途。旧库的 `provider` 列继续作为凭据、快照、历史和提醒表的账号键。旧槽位迁移保留原 ID、密文和历史；读取 `codex2` 的快照时将服务商归一化为 `codex`。迁移可重复运行，删除的账号不会因此重建。部分接口保留旧 `provider` 参数以兼容旧槽位客户端。

账号重命名或换组只更新元数据。停用保留凭据和历史，并清理提醒状态。整套替换凭据会清理该账号的快照、历史和提醒；API 仍支持显式的同账号凭据更新，保留历史并重置健康提醒。OAuth 自动轮换使用版本校验保存，保留提醒状态。删除账号时清理该账号的数据。

历史按时间范围读取 `snapshot_history`。图表分桶保留首尾、极值和检测到的重置点。缺失窗口、未知用量和长采样间隔断线，避免用错误的连续趋势连接数据。

`scripts/export-local-usage.mjs` 在使用 CLI 的设备上将日志汇总到分钟和模型。`local_usage_reports` 保存同一设备和工具的最新报表时间与覆盖范围，`local_usage_buckets` 保存对应的 token 汇总，两者在同一事务中替换。趋势接口按浏览器计算的时间边界重新分桶。

## 通知

`server/notify/index.ts` 注册渠道并在采集结果或轮询周期上触发检查。新增渠道实现 `NotifyChannel`。消息使用服务端时区，可包含账号别名和分组。启用选项及默认值见 [环境变量示例](../apps/web/.env.example)。

`notification_alert_state` 保存连续失败次数、冷却和按渠道投递状态，重启后继续生效。只有成功投递的警告才进入相应渠道的冷却或恢复通知流程。未恢复的采集或凭据警告会抑制重复的数据过期警告。上游问题使用 Core 的类型分类；通知正文使用固定文案和归一化数据。

## 验证

从仓库根目录运行：

```bash
pnpm check:boundaries
pnpm typecheck
pnpm test
pnpm build
```

CI 执行以上命令。`scripts/test.mjs` 将 Core 编译到临时目录，再用 Node 自带的测试运行器执行 `packages/core/tests/` 和 `apps/web/tests/`。`apps/web/tests/helpers/load-web.cjs` 为测试隔离模块缓存和依赖替身。测试使用合成凭据和临时数据库。若遇到 SQLite 的 `NODE_MODULE_VERSION` 不匹配，先切换到 [`.nvmrc`](../.nvmrc) 指定的 Node 版本，再重新安装依赖。
