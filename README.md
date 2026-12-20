> **English** | [中文](./README.zh-CN.md)

# Quota Dashboard

A self-hosted dashboard for AI subscriptions and API accounts. Track quota windows and balances across multiple accounts, inspect usage history, and get quota and account-health alerts in Feishu. The server collects usage and stores snapshots in SQLite.

![Dashboard matrix showing six accounts in two groups with segmented quota meters, a prepaid balance and a rate-limited account](./docs/screenshots/dashboard.png)

All screenshots use mock accounts and usage data.

The interface is available in English and Simplified Chinese. It follows the browser language by default; use the **AUTO | 中文 | EN** switch in the header or any dialog to pin a language.

## Run locally

Use Node.js 26 (see [`.nvmrc`](./.nvmrc)) and pnpm 11.9.0 (pinned in [`package.json`](./package.json)). Run these commands from the repository root.

```bash
pnpm install --frozen-lockfile
pnpm setup:env
pnpm dev
```

Open `http://localhost:3000`. The setup script generates `apps/web/.env` with an encryption key, a session secret, an administrator password, and `AUTH_DISABLED=true` for local development. It preserves an existing file. To test sign-in, set `AUTH_DISABLED=false`, use the password in that file, and restart the server.

## Add accounts

Open **ACCOUNTS** → **+ ADD ACCOUNT**. Choose a provider card, enter an alias, optionally assign a group, then configure credentials. Any provider can have multiple accounts.

| Provider    | Credential                                                                       | Usage shown                                                                       |
| ----------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| Kimi Code   | Kimi Code API key                                                                | Session and weekly quotas, monthly total                                          |
| Moonshot    | API key and optional region                                                      | Balance in the region’s currency                                                  |
| Claude      | Claude Code OAuth access token, optional refresh token                           | Session, weekly and model-specific quotas, extra spend                            |
| Codex       | Codex OAuth access token, recommended ChatGPT Account ID, optional refresh token | Session, weekly and Spark quotas, Credits, and reset-credit expiry when available |
| Grok        | Grok CLI subscription token, optionally with refresh token and client ID         | Credit usage, reset time, product breakdown, prepaid balance                      |
| RightAPI    | RightAPI user token                                                              | Prepaid balance                                                                   |
| Antigravity | [Server-side agy login](#antigravity-agy-cli)                                    | Gemini and Claude/GPT session and weekly quotas                                   |

**Import credentials.** Claude and Codex accept a JSON file or pasted JSON from `~/.claude/.credentials.json` and `~/.codex/auth.json`. For Grok, run `grok login` and import `~/.grok/auth.json`, or enter the account’s `key` as the access token. Grok requires a subscription token. Select an account if the file contains several. The browser parses these files locally and fills the form for review. Saving submits the supported credential fields.

**OAuth renewal.** Supply a refresh token to enable automatic renewal for Claude and Codex. Grok also needs the client ID. Use a separate login session for the dashboard when enabling renewal, since the dashboard and a local CLI can otherwise rotate the same token. After a permanent renewal failure, sign in again and replace the credentials.

**Manage accounts.** Renaming, regrouping, and disabling preserve credentials and history. Disabled accounts are hidden and skipped by automatic polling. Saving credentials through the UI replaces the entire set, clears omitted optional fields and old usage history, and fetches immediately for enabled accounts. Use **REFETCH USAGE** to retry without replacing credentials. To resume a disabled account, choose **ENABLE & FETCH USAGE**. Deleting an account also removes its data.

Existing installations automatically migrate legacy slots, including `codex` and `codex2`, to accounts while preserving credentials, history, and enabled states.

![Accounts console with the account list and on/off switches on the left and the selected Codex account’s alias, credential import and credential fields on the right](./docs/screenshots/account-management.png)

## View usage and history

Choose **HISTORY** on an account row to view the past 24 hours, 7 days, or 30 days. Choose a quota window to see its latest, minimum, and maximum recorded usage. Square markers show detected resets, dashed lines mark the 70% and 90% thresholds, and gaps indicate unknown usage or missing samples. Chart times use the browser’s timezone.

![Codex usage history showing four quota resets and a gap in sampling](./docs/screenshots/usage-history.png)

The dashboard and quota history are publicly readable by anyone who can reach the service. Visitors can see aliases, groups, and quota usage. Account identity, balances, and spend require administrator access. Restrict access at the reverse proxy or network level if the dashboard itself should be private.

### Local usage trends

From the repository directory on a device running Claude Code, Codex, or Antigravity, export its local usage:

```bash
node scripts/export-local-usage.mjs "My device" > local-usage.json
```

Sign in to the dashboard, open **本地用量** (Local usage), and choose **导入用量** (Import usage). Choose today, the last 7 or 30 days, month to date, or custom start and end times up to 32 days apart in the browser’s timezone. Click a day or hour to inspect its usage and return using **Previous range**. View estimated USD costs and weighted output speed (tok/s) by model or expand a date under **By day**. Estimates use standard short-context API rates. Filter by device, tool, or model and switch between total, uncached input, output, cache token counts, and output speed (tok/s).

The script reads `~/.claude/projects` and `~/.config/claude/projects` for Claude Code, `~/.codex/sessions` and `~/.codex/archived_sessions` for Codex, and `~/.gemini/antigravity/brain`, `~/.gemini/antigravity-cli/brain`, and `~/.gemini/antigravity-ide/brain` for Antigravity. Set `CLAUDE_PROJECTS_DIR`, `CLAUDE_CONFIG_DIR`, `CODEX_HOME`, or `ANTIGRAVITY_HOME` for custom paths. The export contains up to 31 days of token counts and aggregated response durations grouped by minute and model. The original session logs stay on the device.

#### Cost analysis

After signing in, open **Cost analysis** from the dashboard for the last seven days. Opening it from **Local usage** or **Usage Trend** keeps the current range and device, tool, and model filters. Switch between total and stacked costs by model. Select a bar and open its details to drill down to hours and minutes. You can also use the arrow keys and Enter.

- Estimates use standard API rates and can differ from subscription charges. Daily averages count local dates with collected data, including covered idle days and the current partial day.
- The uncached estimate charges cache reads and writes at the regular input rate and leaves output cost unchanged. Net savings subtract estimated cost from this baseline. The savings rate divides that difference by the baseline. Write premiums can make savings negative.
- The token hit rate divides cached reads by all input tokens, including writes. Unpriced usage counts toward the hit rate. Costs and savings cover priced usage only.

#### Automatic price updates

The server checks the [public LiteLLM price list](https://github.com/BerriAI/litellm/blob/main/model_prices_and_context_window.json) on startup and refreshes it in the background every 24 hours. It downloads the public file without sending usage, model names, or credentials. The cost table shows the last successful sync. If a download fails, the server retries hourly and continues using SQLite and bundled prices. Set `LOCAL_USAGE_PRICE_SYNC=false` and restart to disable downloads independently of `ENABLE_POLLER`.

Newly priced models apply to existing usage without another import. Later rate changes apply from the sync time unless an explicit effective date is known. Unlisted models and usage with missing cache rates still show as unpriced.

#### Automatic upload

Generate a dedicated token with `openssl rand -hex 32`, set `LOCAL_USAGE_UPLOAD_TOKEN` on the dashboard server, and restart it. For Docker, add the variable to `.env.docker` and recreate the container.

Set the same token in `LOCAL_USAGE_UPLOAD_TOKEN` on the collecting device, then run:

```bash
export LOCAL_USAGE_DASHBOARD_URL=https://quota.example.com
node scripts/export-local-usage.mjs "My device" --watch
```

Watch mode uploads on startup and then every five minutes by default while the process is running. Failed uploads retry on the next cycle. Set `LOCAL_USAGE_UPLOAD_INTERVAL_SECONDS` to change the interval. A system scheduler can use `--upload` for a one-shot run. Use HTTPS when sending reports to another machine.

Newer reports replace earlier reports for the same device and tool. Give each device a distinct name, and reuse it for both manual and automatic imports. The trend view refreshes every 30 seconds while open and requires administrator access.

## Deploy

Run one long-lived instance for background polling and OAuth renewal. Keep the encryption key and data directory across restarts and upgrades. SQLite credentials are encrypted with AES-256-GCM and need the original `APP_ENC_KEY` to be decrypted.

### Docker

From the repository root, create `.env.docker` with the settings below. Generate separate values for `APP_ENC_KEY` and `AUTH_SECRET` with `openssl rand -hex 32` and choose a strong administrator password. Reuse the same environment file when recreating the container.

```dotenv
APP_ENC_KEY=<32-byte hex key>
AUTH_SECRET=<separate 32-byte hex secret>
DASHBOARD_PASSWORD=<administrator password>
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

The example binds to loopback for a reverse proxy on the same host. Serve the dashboard over HTTPS and have the proxy set a trusted `X-Forwarded-For` value for per-IP rate limiting. Without `DASHBOARD_PASSWORD`, management is locked while the read-only dashboard remains available. The [container workflow](./.github/workflows/docker-image.yml) publishes `latest` and short-SHA tags to GitHub Container Registry on pushes to `main`.

### Standalone Node server

Run `pnpm build` and then `pnpm start` with the production settings above supplied as environment variables. Set `DATABASE_PATH` to an absolute path in a persistent, writable directory so the database stays outside the build output. Use the same HTTPS and proxy setup as Docker.

### Antigravity (agy CLI)

The Dockerfile installs a pinned agy binary when building for Linux AMD64 or ARM64. On a standalone host, install agy and put it on `PATH` or set `AGY_CLI_PATH` to its absolute path.

Add an **Antigravity (agy CLI)** account and copy the command with its dashboard account ID from the account settings. Run it in an interactive terminal on the deployment host.

```bash
# Docker
docker exec -it quota-dashboard node scripts/agy-login.mjs YOUR_ACCOUNT_ID

# Standalone, from the repository root with the server’s environment
node scripts/agy-login.mjs YOUR_ACCOUNT_ID
```

Follow the CLI prompt to sign in with Google and paste the authorization code into the same terminal. Exit agy with `/exit`, then click **REFETCH USAGE** (or **ENABLE & FETCH USAGE** for a new account) in the accounts console. Repeat this login if the session expires.

Docker keeps login files on the data volume under `/app/apps/web/data/agy/`. A standalone install defaults to an `agy` directory next to the database. If you set `AGY_HOME_DIR`, use the same absolute path for both the server and the login script. agy stores each account’s OAuth token in a plaintext file under its own directory. Protect the data volume and any backups.

## Enable Feishu notifications

Add a custom bot to a Feishu group and set `FEISHU_WEBHOOK_URL`. Set `FEISHU_WEBHOOK_SECRET` if the bot requires a signature, then restart the service. To test delivery, send an authenticated `POST /api/notify/test` using an administrator session.

| Notification   | Default behavior                                                                                                                                                                     |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Startup        | Sends once when the service starts                                                                                                                                                   |
| Quota reset    | Sends for detected resets if prior usage reached 80%. Weekly windows are exempt from the threshold                                                                                   |
| Low quota      | Warns at 80% and 95% used on supported quota metrics. Balance thresholds are opt-in and use the provider’s native unit                                                               |
| Account health | Warns after three failed fetches or immediately for rejected credentials. While polling is active, stale data warns after 30 minutes or three polling intervals, whichever is longer |
| Recovery       | Sends after a successful fetch to channels that received an account-health warning                                                                                                   |

Unresolved warnings have a six-hour cooldown per account, metric, and channel. A higher threshold or escalation to a credential error can alert immediately. Messages can include the account alias and group. Set `TZ` for timestamps in notifications and `DASHBOARD_URL` to add a dashboard link to alert messages.

[`apps/web/.env.example`](./apps/web/.env.example) lists polling and notification settings, including balance thresholds and how to disable health and low-quota alerts independently of reset, startup, and test messages.

## Develop

CI runs `pnpm check:boundaries`, `pnpm typecheck`, `pnpm test`, and `pnpm build`. Tests use synthetic credentials and temporary databases. The maintenance guide covers module boundaries, provider adapters, storage compatibility, and the API. [Architecture and maintenance guide (Chinese)](./docs/architecture.zh-CN.md)
