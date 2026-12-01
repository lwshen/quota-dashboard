#!/usr/bin/env node
// Stand-in for `agy -p /usage --output-format json`; behaviour is chosen by $HOME/scenario.
const { spawn, spawnSync } = require("node:child_process");
const { appendFileSync, readFileSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");

const home = process.env.HOME ?? "";
const success = JSON.stringify({
  status: "SUCCESS",
  command: { name: "usage", data: { groups: [{ name: "Gemini Models", buckets: [
    { id: "gemini-5h", window: "5h", remaining_fraction: 0.75, reset_time: "2026-12-01T17:00:00Z" },
  ] }] } },
});
const hang = () => setInterval(() => {}, 60_000);

let scenario;
try {
  scenario = readFileSync(join(home, "scenario"), "utf8").trim();
} catch {
  process.stdout.write(`HOME=${home}\n`);
  process.exit(0);
}

switch (scenario) {
  case "success":
    process.stdout.write(success);
    break;
  case "auth":
    process.stderr.write("Authentication required. Please visit the URL to log in:\n");
    setTimeout(() => {}, 60_000);
    break;
  case "auth-long-url":
    // Real agy prints the prompt and a ~700-char OAuth URL in one write.
    process.stderr.write(`Authentication required. Please visit the URL to log in:\n  https://accounts.google.com/o/oauth2/auth?${"x".repeat(800)}\n`);
    hang();
    break;
  case "auth-split":
    process.stderr.write("Authentication req");
    setTimeout(() => {
      process.stderr.write(`uired. Please visit the URL to log in:\n  https://accounts.google.com/o/oauth2/auth?${"x".repeat(800)}\n`);
      hang();
    }, 200);
    break;
  case "fail":
    process.exit(3);
    break;
  case "hang": {
    const grandchild = spawn("sleep", ["300"], { stdio: "ignore" });
    writeFileSync(join(home, "grandchild.pid"), String(grandchild.pid));
    hang();
    break;
  }
  case "env": {
    const browser = spawnSync(process.env.BROWSER ?? "", ["https://example.invalid"], { stdio: "ignore" });
    process.stdout.write(JSON.stringify({
      status: "SUCCESS", command: { name: "usage", data: { groups: [] } },
      env: process.env, browserExit: browser.status,
    }));
    break;
  }
  case "big":
    // The first write lands exactly on a 1 KiB cap; staying alive means only a kill ends the run.
    process.stdout.write("x".repeat(1024));
    setTimeout(() => {
      process.stdout.write("x".repeat(2 * 1024 * 1024 - 1024));
      hang();
    }, 200);
    break;
  case "slow": {
    const timeline = join(home, "..", "timeline");
    appendFileSync(timeline, `start ${Date.now()}\n`);
    setTimeout(() => {
      appendFileSync(timeline, `end ${Date.now()}\n`);
      process.stdout.write(success);
    }, 300);
    break;
  }
  default:
    process.stderr.write(`unknown scenario: ${scenario}\n`);
    process.exit(2);
}
