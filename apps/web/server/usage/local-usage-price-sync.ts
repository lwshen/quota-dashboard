import { ENV } from "@/runtime/env";
import { readLocalUsagePrices, saveLocalUsagePrices } from "@/server/storage/local-usage-prices";
import type { Rates } from "./local-usage-prices";

const PRICE_URL = "https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json";
const MAX_BYTES = 24 * 1024 * 1024;
const HOUR = 3_600_000;

function modelId(key: string, provider: unknown): string | undefined {
  if (key.length > 160 || !/^[a-z0-9./_-]+$/i.test(key)) return;
  if (provider === "openai" && /^(?:gpt-|codex-|o\d)/.test(key) && !key.includes("/")) return key;
  if (provider === "anthropic" && key.startsWith("claude-") && !key.includes("/")) return key;
  if ((provider === "gemini" || provider === "vertex_ai") && key.startsWith(`${provider}/gemini-`)) {
    return key.slice(provider.length + 1);
  }
}

function perMillion(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) return null;
  return Number((value * 1_000_000).toFixed(9));
}

export function parseLocalUsagePrices(data: unknown): Map<string, Rates> {
  if (!data || typeof data !== "object" || Array.isArray(data)) throw new Error("Invalid price catalog");
  const catalog = data as Record<string, Record<string, unknown>>;
  const prices = new Map<string, Rates>();
  for (const [key, item] of Object.entries(catalog)) {
    // LiteLLM aliases point to catalog keys, including the provider prefix.
    const entry = typeof item?.alias_of === "string" ? catalog[item.alias_of] : item;
    if (entry?.mode !== "chat" && entry?.mode !== "responses") continue;
    const provider = entry.litellm_provider;
    const model = modelId(key, provider);
    if (!model || (provider === "vertex_ai" && Object.hasOwn(catalog, `gemini/${model}`))) continue;
    const input = perMillion(entry.input_cost_per_token);
    const output = perMillion(entry.output_cost_per_token);
    const write = perMillion(entry.cache_creation_input_token_cost);
    const read = perMillion(entry.cache_read_input_token_cost);
    if (!input || !output || (entry.cache_creation_input_token_cost != null && write === null)
      || (entry.cache_read_input_token_cost != null && read === null)) continue;
    prices.set(model, [input, output, write, read]);
  }
  // Never replace a working cache with an error payload or a partial provider feed.
  const ids = [...prices.keys()];
  if (!["gpt-", "claude-", "gemini-"].every(prefix => ids.some(id => id.startsWith(prefix)))) {
    throw new Error("Incomplete price catalog");
  }
  return prices;
}

async function downloadPrices() {
  const response = await fetch(PRICE_URL, {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok || !response.body) throw new Error(`Price download failed (HTTP ${response.status})`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
    bytes += chunk.value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      throw new Error("Price catalog exceeds size limit");
    }
    chunks.push(chunk.value);
  }
  return parseLocalUsagePrices(JSON.parse(Buffer.concat(chunks, bytes).toString("utf8")));
}

let syncing = false;
let started = false;

export async function syncLocalUsagePrices(now = Date.now()): Promise<void> {
  if (syncing || !ENV.localUsagePriceSync) return;
  const { syncedAt } = readLocalUsagePrices();
  if (syncedAt !== null && now - syncedAt < 24 * HOUR) return;
  syncing = true;
  try {
    const prices = await downloadPrices();
    saveLocalUsagePrices(prices, now);
  } finally {
    syncing = false;
  }
}

export function startLocalUsagePriceSync(): void {
  if (started || !ENV.localUsagePriceSync) return;
  started = true;
  const check = () => {
    syncLocalUsagePrices().catch(() => console.warn("[prices] LiteLLM sync failed, retrying in an hour"));
  };
  check();
  setInterval(check, HOUR).unref();
}
