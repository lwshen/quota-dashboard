# Antigravity（agy CLI）额度数据源 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增 provider `agy`：服务端在容器里运行 Antigravity 官方 CLI `agy -p /usage --output-format json` 读取 Gemini / Claude+GPT 的 5 小时与每周额度，仪表盘不保存任何 Google OAuth 凭据。

**Architecture:** core 只做纯解析和策略（`providers/agy.ts`），通过 `FetchContext.cli` 注入的 `CliRunner` 拿到 agy 输出；Node 子进程、HOME 目录、超时与进程组清理都在 `apps/web/server/usage/agy-runner.ts`。每个仪表盘账号有独立的 agy HOME（`<data>/agy/<accountId>`），由 `scripts/agy-login.mjs` 在服务器上交互式登录一次，之后 agy 自行续期 token。

**Tech Stack:** TypeScript、Next.js 15 route handlers、Node 22 `child_process`、node:test、Docker（node:22-slim）。

**Spec:** 本计划依据 2026-12-01 在本机 Docker 中完成的验证（结论抄在下方「验证结论」），以及项目记忆 `agy-in-container-spike`。

## 验证结论（spec 摘要）

- `agy` 1.5.21 的 linux_amd64 / linux_arm64 版本均可在 `node:22-slim` 运行，仅依赖 glibc，二进制 265 MB。
- 设置非空 `SSH_TTY` 后，登录写入文件 `$HOME/.gemini/antigravity-cli/antigravity-oauth-token`（0600，JSON 字段：`token.access_token`、`token.refresh_token`、`token.expiry`、`auth_method`、`id_token_email`），不需要系统钥匙串。
- 登录：交互式 `agy` → 选 Google OAuth → 打印授权链接 → 浏览器登录 → 把授权码粘贴回终端。
- `agy -p /usage --output-format json` 约 3 秒、内存峰值约 127 MiB，stdout 为单个 JSON：

```json
{
  "status": "SUCCESS",
  "command": {
    "name": "usage",
    "data": {
      "groups": [
        {
          "name": "Gemini Models",
          "buckets": [
            {
              "id": "gemini-weekly",
              "name": "Weekly Limit Remaining",
              "description": "…",
              "window": "weekly",
              "remaining_fraction": 0.9991,
              "reset_time": "2026-12-08T12:11:13Z"
            },
            {
              "id": "gemini-5h",
              "name": "Five Hour Limit Remaining",
              "window": "5h",
              "remaining_fraction": 0.9966,
              "reset_time": "2026-12-01T17:11:13Z"
            }
          ]
        },
        {
          "name": "Claude and GPT models",
          "buckets": [
            {
              "id": "3p-weekly",
              "window": "weekly",
              "remaining_fraction": 0.1145,
              "reset_time": "2026-12-03T04:21:51Z"
            },
            {
              "id": "3p-5h",
              "window": "5h",
              "remaining_fraction": 1,
              "reset_time": "1970-01-01T00:00:00Z"
            }
          ]
        }
      ]
    }
  }
}
```

- 未登录时：stderr 立即打印 `Authentication required. Please visit the URL to log in:`，然后自己等 60 秒，stdout 输出 `{"status":"ERROR","error":"authentication failed or timed out",…}`。
- access token 过期时 agy 会用 refresh token 续期并写回文件（refresh token 不变）。

## Global Constraints

- Provider ID 固定为 `agy`，显示名 `Antigravity (agy CLI)`，accentColor `#60ba7e`。**不得复用 `antigravity`**：#28 之后旧 `antigravity` 账号行留在库中并被隐藏，复用会让它们以无凭据状态重新出现并被轮询。
- 新增 `SourceMode` 值 `"cli"`；`agy` 只在 `auto` 和 `cli` 下返回策略。
- core（`packages/core/src`）不得 import Node 内置模块（`pnpm check:boundaries` 会拦截）。
- agy 调用参数固定：`-p /usage --output-format json`。
- 子进程环境变量**只**包含：`HOME`、`SSH_TTY=quota-dashboard`、`AGY_CLI_DISABLE_AUTO_UPDATE=true`（必须是小写 `true`）、`BROWSER=<私有目录>/open`、`PATH=<私有目录>:<原 PATH>`、`TMPDIR`、以及存在时透传的 `LANG`、`LC_ALL`、`HTTPS_PROXY`、`HTTP_PROXY`、`NO_PROXY`（含小写形式）。绝不透传 `APP_ENC_KEY`、`AUTH_SECRET`、`DASHBOARD_PASSWORD`、`FEISHU_*` 等。
- 超时 90 000 ms，stdout 上限 1 048 576 字节；全进程同一时刻最多运行一个 agy。
- 账号 ID 作为目录名前必须匹配 `/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/`。
- 环境变量：`AGY_CLI_PATH`（默认 `agy`）、`AGY_HOME_DIR`（默认 `<DATABASE_PATH 所在目录>/agy`）。
- Docker 固定 agy 版本 `1.5.21-6662629461196800`，下载地址 `https://storage.googleapis.com/antigravity-public/antigravity-cli/<版本>/<linux-x64|linux-arm>/<cli_linux_x64.tar.gz|cli_linux_arm64.tar.gz>`；SHA-512：
  - amd64 `bc704c0539f15dcf6f9b0661a68a2a5c18d63ef5e87061b677200e0c2f44cb93ab8920fd3db609cd54b061559620734955112fdc64900ddaa7c48ad621dc06ae`
  - arm64 `1a8bba2c2a1397b614be1df2101c5dad3f238a56332831ff464079ddafa1e893f6b5a68fb05a0f316e50ae4b5297acba93c1ddef230bcfe1192d23c14c49623d`
- 代码注释只用英文、只写 why；UI 文案和抛出的错误信息用中文。
- 每个阶段结束前跑 `pnpm typecheck && pnpm test && pnpm check:boundaries`，全部通过才提交。
- 提交前确认不在 `main` 分支（先 `git switch -c feat/agy-cli-provider`）。

## Review Focus

1. **agy 未登录或登录失效**：用户期望几秒内看到「需要重新登录」，而不是每轮轮询卡 60 秒 → Task 3 测试 `fails fast when agy asks for authentication`。
2. **仪表盘密钥泄露到 agy 子进程环境**（agy 会启动 MCP 等子进程）→ Task 3 测试 `passes only the allowlisted environment`。
3. **agy 卡死或留下孙进程** → Task 3 测试 `kills the whole process group on timeout`。
4. **多个账号同时轮询**导致多个 127 MiB 进程并发 → Task 3 测试 `serializes runs across accounts`。
5. **账号 ID 含路径分隔符**导致 HOME 落在 `<data>/agy` 之外 → Task 3 测试 `rejects account ids that could escape the home root`。

---

## 阶段 1：本地可用的最小版本

**交付物：** 本地开发环境（Mac 上已安装 `agy`）中可以新建 `Antigravity (agy CLI)` 账号，运行 `node scripts/agy-login.mjs <accountId>` 登录后，仪表盘显示 4 个额度窗口，并纳入历史与提醒。
**已知限制：** Docker 镜像尚未包含 agy；账号设置页没有登录说明；删除账号不会删除其 agy HOME。

### Task 1: 解析 agy 用量报告

**Files:**

- Create: `packages/core/src/providers/agy.ts`
- Test: `packages/core/tests/agy.test.cjs`

**Interfaces:**

- Produces: `export function parseAgyUsageReport(text: string): NamedRateWindow[] | null`（在 `providers/index.ts` 加 `export { agyDescriptor, parseAgyUsageReport } from "./agy";`，core 根 index 已 `export * from "./providers"`；`agyDescriptor` 在 Task 2 补上）

- [ ] **Step 1: 写失败测试** `packages/core/tests/agy.test.cjs`，fixture 用上方「验证结论」中的 JSON（再加一个 `disabled: true` 的 bucket 和一个缺少 `remaining_fraction` 的 bucket）。测试名与断言：
  - `parses agy usage groups into named windows`：返回 4 项，顺序 `Gemini 5小时`、`Gemini 每周`、`Claude/GPT 5小时`、`Claude/GPT 每周`；`id` 为 `agy-gemini-5h` 等（`agy-` + bucket id）；`window.windowMinutes` 为 300 / 10080；`Claude/GPT 每周` 的 `window.usedPercent` 约等于 88.55（`(1-0.11445896)*100`，允许 1e-6 误差）；`window.resetDescription` 等于 bucket 的 `description`。
  - `treats the epoch reset of an untouched bucket as no reset`：`3p-5h` 的 `window.resetsAt === null`，`usageKnown === true`，`usedPercent === 0`。
  - `marks disabled or fraction-less buckets as unknown`：这两项 `usageKnown === false`、`window.usageKnown === false`、`usedPercent === 0`。
  - `keeps versioned Gemini groups under their own title`：组名 `Gemini 4 Argon` 的 weekly bucket 标题为 `Gemini 4 Argon 每周`，排在普通 Gemini 与 Claude/GPT 之后。
  - `rejects reports that are not successful usage commands`：`status:"ERROR"`、`command.name:"help"`、非 JSON、无 groups、全部 bucket 未知时均返回 `null`。

- [ ] **Step 2: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "agy|fail"`
      Expected: `parseAgyUsageReport is not a function` 之类的失败。

- [ ] **Step 3: 实现 `parseAgyUsageReport`**。从 #27 的旧实现恢复并改写：`git show b2f0694:packages/core/src/providers/antigravity.ts` 第 97–230 行（`parseRemainingFraction`、`normalizeGroupTitle`、`normalizeWindowToken`、`classifyBucketWindow`、`parseAntigravityQuotaSummary`）。改动：根对象必须 `status === "SUCCESS"` 且 `command.name === "usage"`，groups 取自 `command.data.groups`；bucket 字段读 `id`/`name`/`window`/`remaining_fraction`/`reset_time`/`description`/`disabled`；`reset_time` 解析结果早于 `2000-01-01T00:00:00Z` 时视为 `null`；组标题映射 `Gemini`（不含数字）、`Claude/GPT`（含 claude 或 gpt）、其余保留原名；窗口标题 `5小时` / `每周`，未知周期用 bucket `name`；标题格式 `${组标题} ${窗口标题}`。所有 bucket 都未知时返回 `null`。

- [ ] **Step 4: 运行确认通过**
      Run: `pnpm test`
      Expected: 全部 PASS。

- [ ] **Step 5: 提交**
  ```bash
  git add packages/core/src/providers/agy.ts packages/core/tests/agy.test.cjs packages/core/src/providers/index.ts
  git commit -m "feat(core): 解析 agy /usage 报告"
  ```

### Task 2: `agy` provider 与 CLI runner 注入

**Files:**

- Modify: `packages/core/src/adapter.ts`（`SourceMode`、`FetchContext`、新类型）
- Modify: `packages/core/src/providers/agy.ts`（策略与 descriptor）
- Modify: `packages/core/src/model.ts:1`（`UsageProvider` 加 `"agy"`）
- Modify: `packages/core/src/registry.ts`（`DESCRIPTORS` 中排在 `claude` 之后）
- Modify: `packages/core/src/usage-fetcher.ts`（`Dependencies.cli`，传入 `runPipeline` 的 ctx）
- Modify: `apps/web/app/api/credentials/route.ts`（mode 白名单加 `"cli"`）
- Test: `packages/core/tests/agy.test.cjs`、`packages/core/tests/usage-fetcher.test.cjs`

**Interfaces:**

- Consumes: `parseAgyUsageReport`（Task 1）
- Produces（`adapter.ts`，经 index 导出）：
  ```ts
  export type SourceMode = "auto" | "api" | "oauth" | "web" | "cli";
  export interface CliRunResult {
    stdout: string;
    timedOut: boolean;
    authRequired: boolean;
    accountEmail?: string | null;
  }
  export interface CliRunner {
    agyUsage(): Promise<CliRunResult>;
  }
  export interface FetchContext {
    now: Date;
    http: HttpClient;
    cachedSnapshot?: UsageSnapshot | null;
    cli?: CliRunner;
  }
  ```
- Produces（`usage-fetcher.ts`）：`Dependencies<Key>` 新增可选 `cli?(accountId: Key): CliRunner | undefined`
- Produces（`providers/agy.ts`）：`export const agyDescriptor: ProviderDescriptor`（`credentialFields: []`，无 `refresh`）

- [ ] **Step 1: 写失败测试**（`agy.test.cjs`，策略通过 `core.getDescriptor("agy").resolveStrategies("auto")[0]` 取得，ctx 传入假的 `cli`）：
  - `agy snapshot carries the parsed windows and the signed-in email`：`cli.agyUsage` 返回 fixture stdout 与 `accountEmail: "user@example.com"` → `snapshot.provider === "agy"`，`primary/secondary/tertiary === null`，`extraRateWindows.length === 4`，`identity.accountEmail === "user@example.com"`，`dataConfidence === "exact"`。
  - `agy maps runner outcomes to typed errors`：`authRequired: true` → `UnauthorizedError`，消息含 `agy 未登录`；`stdout` 为 `{"status":"ERROR","error":"authentication failed or timed out"}` → `UnauthorizedError`；`timedOut: true` → `UpstreamError`，消息含 `超时`；`status:"ERROR","error":"boom"` → `UpstreamError`；成功但无可用 bucket → `UpstreamError`；ctx 无 `cli` → `NotConfiguredError`。
  - `agy only resolves in auto and cli modes and never revives the legacy id`：`resolveStrategies("oauth")` 为空数组；`core.isProvider("antigravity") === false`；`core.listDescriptors()` 包含 `agy`。
  - `usage-fetcher.test.cjs` 新增 `passes the account's cli runner into the fetch context`：fixture 的 `dependencies.cli = (id) => ({ id })`，`usage(creds, ctx)` 断言 `ctx.cli.id` 等于调用 fetcher 时传入的账号 ID；未提供 `dependencies.cli` 时 `ctx.cli === undefined`。

- [ ] **Step 2: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "agy|cli runner|fail"`
      Expected: 上述测试 FAIL（`unknown provider: agy` 等）。

- [ ] **Step 3: 实现**。策略 `id: "agy-cli"`、`sourceMode: "cli"`、`isAvailable: () => true`、`shouldFallback: () => false`。错误文案：未登录 `agy 未登录或登录已失效，请在服务器上运行 node scripts/agy-login.mjs <账号 ID> 重新登录`；超时 `agy 查询超时`；其他 `agy 返回错误：<error 前 200 字符>`；无数据 `agy 未返回可用额度`；无 runner `此部署未启用 agy CLI`。`usage-fetcher.ts` 中两处 `runPipeline(..., { now: now(), http })` 改为带上 `cli: deps.cli?.(accountId)`。

- [ ] **Step 4: 运行确认通过**
      Run: `pnpm typecheck && pnpm test && pnpm check:boundaries`
      Expected: 全部通过。

- [ ] **Step 5: 提交**
  ```bash
  git add packages/core apps/web/app/api/credentials/route.ts
  git commit -m "feat(core): 新增 agy provider 与 CLI runner 注入"
  ```

### Task 3: 服务端 agy runner

**Files:**

- Create: `apps/web/server/usage/agy-runner.ts`
- Create: `apps/web/tests/fixtures/fake-agy.cjs`（可执行，首行 `#!/usr/bin/env node`）
- Modify: `apps/web/runtime/env.ts`（`agyCliPath: string`、`agyHomeDir: string | null`，只读原始字符串，不做路径运算）
- Modify: `apps/web/server/usage/fetcher.ts`（`createUsageFetcher` 传入 `cli`）
- Modify: `apps/web/.env.example`（两个新变量与说明）
- Test: `apps/web/tests/agy-runner.test.cjs`

**Interfaces:**

- Consumes: `CliRunner`、`CliRunResult`、`NotConfiguredError`（`@quota/core`）
- Produces:

  ```ts
  export interface AgyRunnerConfig {
    binary: string;
    homeRoot: string;
    timeoutMs?: number;
    maxOutputBytes?: number;
  }
  export function agyHomeFor(homeRoot: string, accountId: string): string; // throws Error on invalid id
  export function agyTokenPath(home: string): string; // <home>/.gemini/antigravity-cli/antigravity-oauth-token
  export function createAgyRunner(
    config: AgyRunnerConfig,
  ): (accountId: string) => CliRunner;
  export function agyRunnerConfigFromEnv(): AgyRunnerConfig; // homeRoot 默认 join(dirname(resolve(ENV.dbPath)), "agy")
  export async function removeAgyHome(
    homeRoot: string,
    accountId: string,
  ): Promise<void>;
  ```

- [ ] **Step 1: 写 `fake-agy.cjs`**（`chmod +x` 后提交，git 会保留可执行位）：读取 `$HOME/scenario`（一行文本）；文件不存在时输出 `HOME=<$HOME>` 并退出 0（Task 4 用）；其余按场景行为：`success` 输出 fixture JSON 并退出 0；`auth` 往 stderr 写 `Authentication required. Please visit the URL to log in:` 后 sleep 60 秒；`hang` 启动一个 `sleep 300` 孙进程，把它的 pid 写入 `$HOME/grandchild.pid`，然后自己也挂住；`env` 先执行 `$BROWSER https://example.invalid` 并记下退出码，再把 `{"status":"SUCCESS","command":{"name":"usage","data":{"groups":[]}},"env":<process.env>,"browserExit":<退出码>}` 写到 stdout（私有目录在运行结束后会被删除，所以 BROWSER 必须在子进程里验证）；`big` 写 2 MiB 到 stdout；`slow` 写入 `$HOME/../timeline` 开始和结束时间戳，中间 sleep 300 ms，再输出 success。

- [ ] **Step 2: 写失败测试** `apps/web/tests/agy-runner.test.cjs`（用 `createWebLoader` 加载 `server/usage/agy-runner.ts`；每个测试在 `mkdtemp` 下建 homeRoot，给需要的账号写 token 文件 `{"id_token_email":"user@example.com"}` 和 scenario）：
  - `returns stdout and the signed-in email on success`：`stdout` 可被 `parseAgyUsageReport` 解析，`accountEmail === "user@example.com"`，`timedOut === false`，`authRequired === false`。
  - `reports authRequired without spawning when the token file is missing`：无 token 文件 → `authRequired === true`，且 `$HOME/scenario` 未被读取（场景设为 `hang`，测试在 1 秒内完成）。
  - `fails fast when agy asks for authentication`：场景 `auth` → `authRequired === true`，耗时 < 2000 ms。
  - `passes only the allowlisted environment`：测试进程先设 `process.env.APP_ENC_KEY="secret"`、`DASHBOARD_PASSWORD="secret"`；场景 `env` → 子进程 env 中没有这两个键，且 `AGY_CLI_DISABLE_AUTO_UPDATE === "true"`、`SSH_TTY` 非空、`HOME` 等于该账号 home、`browserExit !== 0`。
  - `kills the whole process group on timeout`：`timeoutMs: 500`，场景 `hang` → `timedOut === true`；结束后 `process.kill(grandchildPid, 0)` 抛出 `ESRCH`。
  - `stops reading beyond the output limit`：`maxOutputBytes: 1024`，场景 `big` → 被终止，`stdout.length <= 1024`。
  - `serializes runs across accounts`：两个账号都用 `slow` 场景，同时调用 → timeline 中第二个开始时间 ≥ 第一个结束时间。
  - `rejects account ids that could escape the home root`：`agyHomeFor(root, "../x")`、`"a/b"`、`""`、`"."` 抛错；`"0f5c…-uuid"` 与 `"codex"` 通过。
  - `throws NotConfiguredError when the binary is missing`：`binary: "/nonexistent/agy"`。
  - `cleans up its private directory`：成功和超时后，`os.tmpdir()` 下以 `quota-agy-` 开头的目录不残留。

- [ ] **Step 3: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "agy-runner|fail"`
      Expected: 模块不存在而 FAIL。

- [ ] **Step 4: 实现 `agy-runner.ts`**。要点（测试未完全约束的选择）：
  - `mkdtemp(join(tmpdir(), "quota-agy-"))` 作为 cwd，内写 `open` 与 `xdg-open`（内容 `#!/bin/sh\nexit 1\n`，mode 0o700）。
  - `spawn(binary, ["-p", "/usage", "--output-format", "json"], { cwd, env, detached: true, stdio: ["ignore", "pipe", "pipe"] })`；`detached` 让子进程成为进程组长，结束时用 `process.kill(-child.pid, "SIGKILL")` 清理整组（包括 MCP 等后代）；该调用在 `finally` 中无条件执行并吞掉 `ESRCH`。
  - stderr 只在内存中匹配 `Authentication required`，不记录日志、不返回给调用方。
  - 模块级 `let queue: Promise<unknown> = Promise.resolve()` 串行化所有调用。
  - `accountEmail` 从 token 文件的 `id_token_email` 读取（`JSON.parse` 包在 try/catch 中，失败返回 null；**不得**用 `require()` 读取，避免解析错误时把文件内容打进日志）。
  - spawn 的 `error` 事件 `ENOENT` → `NotConfiguredError("未找到 agy，可通过 AGY_CLI_PATH 指定路径")`。
  - 启动前 `mkdir(home, { recursive: true, mode: 0o700 })`。

- [ ] **Step 5: 接入**：`fetcher.ts` 中 `const agy = createAgyRunner(agyRunnerConfigFromEnv());`，`createUsageFetcher({ …, cli: (accountId) => getCredential(accountId)?.provider === "agy" ? agy(accountId) : undefined })`。

- [ ] **Step 5b: 无凭据字段的账号自动建凭据行**。轮询只遍历 `listCredentials()`，而 agy 账号没有可填的字段；让用户提交空表单既别扭，重新保存还会经 `saveCredential` → `clearUsageData` 清空历史。决定：`POST /api/accounts` 创建账号后，若 `getDescriptor(provider).credentialFields.length === 0`，立即 `saveCredential(id, "cli", {}, now)`。在 `apps/web/tests/accounts.test.cjs` 新增测试 `a newly created agy account is polled without a credentials POST`：创建 agy 账号后 `GET /api/credentials` 含该账号且 `mode === "cli"`；mock 的 `cli` runner 在 `fetchAllConfigured()` 后被调用一次。

- [ ] **Step 6: 运行确认通过**
      Run: `pnpm typecheck && pnpm test && pnpm check:boundaries`
      Expected: 全部通过。

- [ ] **Step 7: 提交**
  ```bash
  git add apps/web/server/usage apps/web/runtime/env.ts apps/web/.env.example apps/web/app/api/accounts/route.ts apps/web/tests
  git commit -m "feat(web): 通过子进程运行 agy 查询额度"
  ```

### Task 4: 服务器登录脚本与本地端到端验证

**Files:**

- Create: `scripts/agy-login.mjs`
- Test: `apps/web/tests/agy-runner.test.cjs`（新增一个测试）

**Interfaces:**

- Consumes: 与 `agyHomeFor` 相同的 ID 规则和 HOME 路径公式（脚本是 .mjs，不能 import TS，规则在两处各写一份，由测试保证一致）。
- Produces: CLI `node scripts/agy-login.mjs <accountId>`

- [ ] **Step 1: 写失败测试** `login script and runner agree on the account home`：以 `AGY_HOME_DIR=<tmp>`、`AGY_CLI_PATH=<apps/web/tests/fixtures/fake-agy.cjs>`（无 scenario 文件时输出 `HOME=…`）用 `spawnSync` 运行 `node scripts/agy-login.mjs acct-1`，stdout 中的 HOME 等于 `agyHomeFor(<tmp>, "acct-1")`；参数 `../x` 时退出码非 0。

- [ ] **Step 2: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "login script|fail"`
      Expected: FAIL（脚本不存在）。

- [ ] **Step 3: 实现脚本**：若 `<脚本目录>/../apps/web/.env` 存在，先 `process.loadEnvFile()` 读入（不覆盖已有环境变量），保证开发环境下与服务端算出同一个 HOME；校验 ID；HOME 根目录 = `AGY_HOME_DIR`，否则 `join(dirname(resolve(<脚本目录>/../apps/web, DATABASE_PATH ?? "./data/quota.sqlite")), "agy")`；`mkdir` 0700；`spawn(AGY_CLI_PATH ?? "agy", [], { stdio: "inherit", env: <与 runner 相同的白名单 + TERM> })`；退出后提示「登录完成后回到仪表盘点击『重新获取用量』」。

- [ ] **Step 4: 运行确认通过**
      Run: `pnpm test`
      Expected: PASS。

- [ ] **Step 5: 本地端到端验证**（需要真实 agy 与浏览器登录）：
  1. `pnpm dev`，在账号管理中新建 `Antigravity (agy CLI)` 账号，记下账号 ID（创建后立即尝试一次，应显示「agy 未登录…」）；
  2. `node scripts/agy-login.mjs <账号 ID>`，完成浏览器登录；
  3. 在账号设置里点「重新获取用量」。
     Expected: 卡片显示 `Gemini 5小时`、`Gemini 每周`、`Claude/GPT 5小时`、`Claude/GPT 每周`，数值与 `agy` 的 `/usage` 一致。
  4. 登录失效的真实路径（不是删文件的捷径）：备份 token 文件，把其中 `token.refresh_token` 改成无效值、`token.expiry` 改成过去时间，再点「重新获取用量」。
     Expected: 数秒内（明显少于 60 秒）显示「agy 未登录或登录已失效…」。若真实 agy 在这种情况下不打印 `Authentication required`，记录它实际的 stderr/stdout，并据此调整 Task 3 的检测条件。验证后恢复备份。

- [ ] **Step 6: 提交（阶段 1 完成）**
  ```bash
  git add scripts/agy-login.mjs apps/web/tests/agy-runner.test.cjs
  git commit -m "feat: 新增 agy 登录脚本"
  ```

---

## 阶段 2：Docker 镜像内置 agy

**交付物：** `docker build` 出的镜像自带固定版本 agy 和登录脚本，`docker exec -it <容器> node scripts/agy-login.mjs <账号 ID>` 登录后即可轮询；登录态保存在 `/app/apps/web/data` 卷中，重建容器不丢。
**已知限制：** 登录需要能进入容器的交互式终端（`docker exec -it`）；托管平台（如 Zeabur）的网页终端或 exec 能否完成粘贴授权码的流程尚未验证；镜像增大约 265 MB；agy 自动更新被禁用，升级需改 Dockerfile 中的版本与 SHA-512 后重新构建；token 以明文文件（0600，root）存放在数据卷中，没有用 `APP_ENC_KEY` 加密。

### Task 5: Dockerfile 与部署文档

**Files:**

- Modify: `Dockerfile`
- Modify: `README.md`、`README.zh-CN.md`（新增「Antigravity（agy CLI）」小节：登录命令、数据卷说明、已知限制）

**Interfaces:**

- Produces: 镜像内 `/opt/agy/bin/agy`、`/app/scripts/agy-login.mjs`，`ENV AGY_CLI_PATH=/opt/agy/bin/agy AGY_HOME_DIR=/app/apps/web/data/agy`

- [ ] **Step 1: 新增构建阶段** `FROM debian:bookworm-slim AS agy`：`ARG TARGETARCH`、`ARG AGY_VERSION=1.5.21-6662629461196800`、两个 SHA-512 的 ARG（值见 Global Constraints）；安装 `curl ca-certificates`；按 `TARGETARCH` 选 `linux-x64/cli_linux_x64.tar.gz` 或 `linux-arm/cli_linux_arm64.tar.gz`；`sha512sum -c` 校验失败即构建失败；解出 `antigravity` 并重命名为 `/opt/agy/bin/agy`。不运行官方 `install.sh`（它总是装最新版且会执行 `agy install`）。

- [ ] **Step 2: runner 阶段**：`COPY --from=agy /opt/agy/bin/agy /opt/agy/bin/agy`、`COPY scripts/agy-login.mjs ./scripts/agy-login.mjs`，并设置上面的两个 ENV。

- [ ] **Step 3: 验证构建与版本**
      Run: `docker build -t quota-dashboard:agy . && docker run --rm quota-dashboard:agy /opt/agy/bin/agy --version`
      Expected: 输出 `1.5.21`。

- [ ] **Step 4: 验证容器内登录与轮询**
      Run: `docker run -d --name qd-agy -p 3000:3000 -v qd-agy-data:/app/apps/web/data --env-file apps/web/.env quota-dashboard:agy`；在 UI 新建 agy 账号；`docker exec -it qd-agy node scripts/agy-login.mjs <账号 ID>`；点「重新获取用量」；然后 `docker rm -f qd-agy` 并用同一卷重新 `docker run`。
      Expected: 登录后显示 4 个窗口；重建容器后无需再次登录即可获取用量。

- [ ] **Step 5: 提交（阶段 2 完成）**
  ```bash
  git add Dockerfile README.md README.zh-CN.md
  git commit -m "build: Docker 镜像内置固定版本 agy CLI"
  ```

---

## 阶段 3：账号页引导与清理

**交付物：** agy 账号的设置页显示带账号 ID 的登录命令，不再出现「凭据在服务端加密存储」等不适用的文案；删除账号时一并删除它的 agy HOME（包括 token 文件）。
**已知限制：** 登录仍需在服务器终端完成，无法在网页里完成（agy 的授权码要回填给发起登录的那个进程，且只等 60 秒）；卡片上的邮箱来自 token 文件，agy 的报告里没有套餐信息。

### Task 6: 账号设置页的 agy 登录说明

**Files:**

- Create: `apps/web/shared/agy.ts`
- Modify: `apps/web/components/accounts/AddCredentialForm.tsx`
- Test: `apps/web/tests/provider-card.test.cjs`（或新建 `apps/web/tests/agy-ui.test.cjs`，沿用 `renderToStaticMarkup` 写法）

**Interfaces:**

- Produces: `export function agyLoginCommand(accountId: string): string` → `docker exec -it <容器名> node scripts/agy-login.mjs ${accountId}`

- [ ] **Step 1: 写失败测试**：
  - `agy accounts show the login command instead of credential fields`：渲染 `AddCredentialForm`（provider `agy`，`credentialFields: []`，accountId `acct-1`，带一个已有 credential）→ HTML 含 `node scripts/agy-login.mjs acct-1` 和 `重新获取用量`，不含 `凭据在服务端加密存储`，也不含 `保存并获取用量` / `保存凭据`（避免再次保存清空历史）。
  - `agy cards render quota windows without primary lanes`：用 Task 1 fixture 生成的快照渲染 `ProviderCard` → 含 `Claude/GPT 每周` 和 `88`（百分比）。

- [ ] **Step 2: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "agy|fail"`
      Expected: 第一个测试 FAIL。

- [ ] **Step 3: 实现**：在 `AddCredentialForm` 中仿照 grok 的写法加 `provider.provider === "agy"` 小节，标题「在服务器上登录 agy」，正文说明「此账号通过服务器上的 agy CLI 查询额度，不需要在这里填写凭据。首次使用或提示登录失效时，在服务器终端运行下面的命令，按提示在浏览器登录 Google 账号并粘贴授权码，然后点击『重新获取用量』。」，命令放在 `<code>` 中；`provider.credentialFields.length === 0` 时不渲染「账户凭据」小节和提交按钮，只保留「重新获取用量 / 启用并获取用量」。

- [ ] **Step 4: 运行确认通过**
      Run: `pnpm typecheck && pnpm test && pnpm check:boundaries`
      Expected: 全部通过。

- [ ] **Step 5: 提交**
  ```bash
  git add apps/web/shared/agy.ts apps/web/components/accounts/AddCredentialForm.tsx apps/web/tests
  git commit -m "feat(web): agy 账号显示服务器登录说明"
  ```

### Task 7: 删除账号时清理 agy HOME

**Files:**

- Modify: `apps/web/app/api/accounts/route.ts`（DELETE）
- Modify: `apps/web/app/api/credentials/route.ts`（DELETE）
- Modify: `docs/architecture.zh-CN.md`（在维护地图中加入 `agy-runner.ts` 与 HOME 目录说明）
- Test: `apps/web/tests/accounts.test.cjs`

**Interfaces:**

- Consumes: `removeAgyHome`、`agyRunnerConfigFromEnv`（Task 3）

- [ ] **Step 1: 写失败测试** `deleting an agy account removes its agy home but keeps other homes`：fixture 的 env 增加 `agyHomeDir: <tmp>`；创建两个 agy 账号并各写一个 token 文件；DELETE `/api/accounts?accountId=<第一个>` → 第一个 HOME 不存在，第二个仍在；DELETE `/api/credentials?accountId=<第二个>` 同样删除其 HOME；对 codex 账号执行 DELETE 不触碰 `<tmp>`。

- [ ] **Step 2: 运行确认失败**
      Run: `pnpm test 2>&1 | grep -E "agy home|fail"`
      Expected: FAIL。

- [ ] **Step 3: 实现**：两个 DELETE 处理函数在删除前读取账号的 provider，删除数据库记录后若为 `agy` 则 `await removeAgyHome(agyRunnerConfigFromEnv().homeRoot, id)`（`rm -rf`，目录不存在时不报错）。

- [ ] **Step 4: 运行确认通过**
      Run: `pnpm typecheck && pnpm test && pnpm check:boundaries`
      Expected: 全部通过。

- [ ] **Step 5: 提交（阶段 3 完成）**
  ```bash
  git add apps/web/app/api docs/architecture.zh-CN.md apps/web/tests/accounts.test.cjs
  git commit -m "feat(web): 删除 agy 账号时清理登录目录"
  ```
