#!/usr/bin/env node
// Interactive agy login for one dashboard account; the runner keeps each account's token under its own HOME.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const webDir = resolve(dirname(fileURLToPath(import.meta.url)), "../apps/web");
const envFile = join(webDir, ".env");
// Does not override variables already set, so the HOME matches what the server computes.
if (existsSync(envFile)) process.loadEnvFile(envFile);

// Must stay in sync with agy-runner.ts (ACCOUNT_ID, agyHomeFor, PASSTHROUGH_ENV).
const ACCOUNT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const PASSTHROUGH_ENV = ["LANG", "LC_ALL", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];

const accountId = process.argv[2] ?? "";
if (!ACCOUNT_ID.test(accountId)) {
  console.error("用法：node scripts/agy-login.mjs <账号 ID>（仅限字母、数字、下划线和连字符，最长 64 位）");
  process.exit(1);
}

// Relative paths resolve against apps/web, the server's working directory.
const homeRoot = process.env.AGY_HOME_DIR
  ? resolve(webDir, process.env.AGY_HOME_DIR)
  : join(dirname(resolve(webDir, process.env.DATABASE_PATH ?? "./data/quota.sqlite")), "agy");
const home = join(homeRoot, accountId);
await mkdir(home, { recursive: true, mode: 0o700 });

const env = {
  HOME: home,
  // A non-empty SSH_TTY makes agy keep its token in $HOME instead of the system keychain.
  SSH_TTY: "quota-dashboard",
  AGY_CLI_DISABLE_AUTO_UPDATE: "true",
  PATH: process.env.PATH ?? "",
};
for (const key of [...PASSTHROUGH_ENV, "TERM"]) {
  if (process.env[key] != null) env[key] = process.env[key];
}

console.log("在浏览器登录成功后，输入 /exit（或连按两次 Ctrl-C）退出 agy。");
const child = spawn(process.env.AGY_CLI_PATH || "agy", [], { stdio: "inherit", env });
child.once("error", (error) => {
  console.error(error.code === "ENOENT" ? "未找到 agy，可通过 AGY_CLI_PATH 指定路径" : `启动 agy 失败：${error.message}`);
  process.exit(1);
});
child.once("exit", (code, signal) => {
  if (code === 0) console.log("agy 已退出。如已登录成功，请回到仪表盘点击「重新获取用量」。");
  process.exit(code ?? (signal ? 1 : 0));
});
