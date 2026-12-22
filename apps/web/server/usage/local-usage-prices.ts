import { MINUTE_MS, type TokenCounts } from "@/shared/local-usage";

// Standard USD per million tokens: input, output, short cache write, cache read.
// https://github.com/BerriAI/litellm/blob/c5c31c528f0072d0fe29edadb8787780a028516a/model_prices_and_context_window.json (2026-12-20).
// Claude Opus and Sonnet 5.6: https://platform.claude.com/docs/en/about-claude/pricing
// Retain the two retired Gemini 2.5 Flash previews from the 2026-12-02 snapshot.
export type Rates = [number, number, number | null, number | null];
export type PriceHistory = Map<string, { minute: number; rates: Rates }[]>;
const rates: Record<string, Rates> = {
  "claude-fable-5": [10.0, 50.0, 12.5, 1.0],
  "claude-fable-5-1": [10.0, 50.0, 12.5, 0.25],
  "claude-fable-5-2": [8.0, 40.0, 10.0, 0.2],
  "claude-fable-latest": [8.0, 40.0, 10.0, 0.2],
  "claude-haiku-4-5": [1.0, 5.0, 1.25, 0.1],
  "claude-haiku-4-5-20251001": [1.0, 5.0, 1.25, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.125, 0.01],
  "claude-haiku-latest": [0.1, 0.5, 0.125, 0.01],
  "claude-mythos-5": [10.0, 50.0, 12.5, 1.0],
  "claude-mythos-5-1": [10.0, 50.0, 12.5, 0.25],
  "claude-mythos-5-2": [8.0, 40.0, 10.0, 0.2],
  "claude-mythos-preview": [10.0, 50.0, 12.5, 1.0],
  "claude-opus-4-5": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-5-20251101": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-6": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-6-20260205": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-7": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-7-20260416": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-4-8": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-5": [5.0, 25.0, 6.25, 0.5],
  "claude-opus-5-5": [4.0, 20.0, 5.0, 0.2],
  "claude-opus-5-6": [4.0, 20.0, 5.0, 0.2],
  "claude-opus-latest": [4.0, 20.0, 5.0, 0.2],
  "claude-sonnet-4-5": [3.0, 15.0, 3.75, 0.3],
  "claude-sonnet-4-5-20250929": [3.0, 15.0, 3.75, 0.3],
  "claude-sonnet-4-6": [3.0, 15.0, 3.75, 0.3],
  "claude-sonnet-5": [2.0, 10.0, 2.5, 0.2],
  "claude-sonnet-5-5": [2.0, 10.0, 2.5, 0.1],
  "claude-sonnet-5-6": [2.0, 10.0, 2.5, 0.1],
  "claude-sonnet-latest": [2.0, 10.0, 2.5, 0.1],
  "gemini-2.5-flash": [0.3, 2.5, null, 0.03],
  "gemini-2.5-flash-lite": [0.1, 0.4, null, 0.01],
  "gemini-2.5-flash-lite-preview-09-2025": [0.1, 0.4, null, 0.01],
  "gemini-2.5-flash-preview-09-2025": [0.3, 2.5, null, 0.03],
  "gemini-2.5-pro": [1.25, 10.0, null, 0.125],
  "gemini-3-flash-preview": [0.5, 3.0, null, 0.05],
  "gemini-3.1-flash-lite": [0.25, 1.5, null, 0.025],
  "gemini-3.1-flash-lite-preview": [0.25, 1.5, null, 0.025],
  "gemini-3.1-pro-preview": [2.0, 12.0, null, 0.2],
  "gemini-3.1-pro-preview-customtools": [2.0, 12.0, null, 0.2],
  "gemini-3.5-flash": [1.5, 9.0, null, 0.15],
  "gemini-3.5-flash-lite": [0.3, 2.5, null, 0.03],
  "gemini-3.6-flash": [0.75, 3.75, null, 0.075],
  "gemini-3.7-flash": [0.75, 3.75, null, 0.075],
  "gemini-3.8-flash": [0.75, 3.75, null, 0.075],
  "gemini-3.8-flash-cyber": [1.5, 7.5, null, 0.15],
  "gemini-4-argon": [4.0, 20.0, null, 0.2],
  "gemini-4-carbon": [4.0, 20.0, null, 0.2],
  "gemini-4-helium": [1.5, 7.5, null, 0.075],
  "gemini-4-helium-eap": [1.5, 7.5, null, 0.075],
  "gemini-4-hydrogen": [1.5, 7.5, null, 0.075],
  "gemini-4-neon": [3.0, 15.0, null, 0.15],
  "gemini-helium": [1.5, 7.5, null, 0.075],
  "gpt-5": [1.25, 10.0, null, 0.125],
  "gpt-5-2025-08-07": [1.25, 10.0, null, 0.125],
  "gpt-5-chat": [1.25, 10.0, null, 0.125],
  "gpt-5-chat-latest": [1.25, 10.0, null, 0.125],
  "gpt-5-codex": [1.25, 10.0, null, 0.125],
  "gpt-5-mini": [0.25, 2.0, null, 0.025],
  "gpt-5-mini-2025-08-07": [0.25, 2.0, null, 0.025],
  "gpt-5-nano": [0.05, 0.4, null, 0.005],
  "gpt-5-nano-2025-08-07": [0.05, 0.4, null, 0.005],
  "gpt-5-pro": [15.0, 120.0, null, null],
  "gpt-5-pro-2025-10-06": [15.0, 120.0, null, null],
  "gpt-5-search-api": [1.25, 10.0, null, 0.125],
  "gpt-5-search-api-2025-10-14": [1.25, 10.0, null, 0.125],
  "gpt-5.1": [1.25, 10.0, null, 0.125],
  "gpt-5.1-2025-11-13": [1.25, 10.0, null, 0.125],
  "gpt-5.1-chat-latest": [1.25, 10.0, null, 0.125],
  "gpt-5.1-codex": [1.25, 10.0, null, 0.125],
  "gpt-5.1-codex-max": [1.25, 10.0, null, 0.125],
  "gpt-5.1-codex-mini": [0.25, 2.0, null, 0.025],
  "gpt-5.2": [1.75, 14.0, null, 0.175],
  "gpt-5.2-2025-12-11": [1.75, 14.0, null, 0.175],
  "gpt-5.2-chat-latest": [1.75, 14.0, null, 0.175],
  "gpt-5.2-codex": [1.75, 14.0, null, 0.175],
  "gpt-5.2-pro": [21.0, 168.0, null, null],
  "gpt-5.2-pro-2025-12-11": [21.0, 168.0, null, null],
  "gpt-5.3-chat-latest": [1.75, 14.0, null, 0.175],
  "gpt-5.3-codex": [1.75, 14.0, null, 0.175],
  "gpt-5.4": [2.5, 15.0, null, 0.25],
  "gpt-5.4-2026-03-05": [2.5, 15.0, null, 0.25],
  "gpt-5.4-mini": [0.75, 4.5, null, 0.075],
  "gpt-5.4-mini-2026-03-17": [0.75, 4.5, null, 0.075],
  "gpt-5.4-nano": [0.2, 1.25, null, 0.02],
  "gpt-5.4-nano-2026-03-17": [0.2, 1.25, null, 0.02],
  "gpt-5.4-pro": [30.0, 180.0, null, null],
  "gpt-5.4-pro-2026-03-05": [30.0, 180.0, null, null],
  "gpt-5.5": [5.0, 30.0, null, 0.5],
  "gpt-5.5-2026-04-23": [5.0, 30.0, null, 0.5],
  "gpt-5.5-cyber": [12.5, 75.0, null, 1.25],
  "gpt-5.5-cyber-preview": [12.5, 75.0, null, 1.25],
  "gpt-5.5-pro": [30.0, 180.0, null, null],
  "gpt-5.5-pro-2026-04-23": [30.0, 180.0, null, null],
  "gpt-5.6": [5.0, 30.0, 6.25, 0.5],
  "gpt-5.6-cyber": [12.5, 75.0, 15.625, 1.25],
  "gpt-5.6-luna": [0.2, 1.2, 0.25, 0.02],
  "gpt-5.6-sol": [5.0, 30.0, 6.25, 0.5],
  "gpt-5.6-terra": [2.0, 12.0, 2.5, 0.2],
  "gpt-6-astra": [10.0, 50.0, 12.5, 1.0],
  "gpt-6-astra-healthcare": [10.0, 50.0, null, 1.0],
  "gpt-6-astra-law": [10.0, 50.0, null, 1.0],
  "gpt-6-cyber": [20.0, 100.0, 25.0, 2.0],
  "gpt-6-luna": [0.1, 0.5, 0.125, 0.01],
  "gpt-6-luna-healthcare": [0.1, 0.5, 0.125, 0.01],
  "gpt-6-rosalind": [10.0, 50.0, 12.5, 1.0],
  "gpt-6-sol": [2.0, 10.0, 2.5, 0.2],
  "gpt-6.1-sol": [2.0, 10.0, 2.5, 0.1],
  "gpt-6.1-sol-healthcare": [2.0, 10.0, null, 0.1],
  "gpt-6.1-terra": [1.0, 5.0, 1.25, 0.05],
  "gpt-6.1-terra-healthcare": [1.0, 5.0, 1.25, 0.05],
  "gpt-6.2-astra": [8.0, 40.0, 10.0, 0.4],
  "gpt-6.2-astra-healthcare": [8.0, 40.0, 10.0, 0.4],
  "gpt-6.2-astra-law": [8.0, 40.0, 10.0, 0.4],
  "gpt-6.2-sol": [2.0, 10.0, 2.5, 0.1],
  "gpt-6.2-sol-healthcare": [2.0, 10.0, 2.5, 0.1],
  "gpt-6.3-astra": [8.0, 40.0, 10.0, 0.4],
  "gpt-6.3-astra-healthcare": [8.0, 40.0, 10.0, 0.4],
  "o3": [2.0, 8.0, null, 0.5],
  "o3-2025-04-16": [2.0, 8.0, null, 0.5],
  "o3-deep-research": [10.0, 40.0, null, 2.5],
  "o3-deep-research-2025-06-26": [10.0, 40.0, null, 2.5],
  "o3-mini": [1.1, 4.4, null, 0.55],
  "o3-mini-2025-01-31": [1.1, 4.4, null, 0.55],
  "o3-pro": [20.0, 80.0, null, null],
  "o3-pro-2025-06-10": [20.0, 80.0, null, null],
  "o4-mini": [1.1, 4.4, null, 0.275],
  "o4-mini-2025-04-16": [1.1, 4.4, null, 0.275],
  "o4-mini-deep-research": [2.0, 8.0, null, 0.5],
  "o4-mini-deep-research-2025-06-26": [2.0, 8.0, null, 0.5],
};

// https://aistudio.google.com/docs/pricing#gemini-3.8-flash
// The 3.7 endpoint routes to 3.8. Use UTC for the advertised end of promotional pricing.
const flashChangeMinute = Date.UTC(2027, 0, 1) / MINUTE_MS;
const flashStandard: Rates = [1.5, 7.5, null, 0.15];

function resolveRates(model: string, minute: number, history?: PriceHistory): Rates | undefined {
  // Antigravity adds effort suffixes and sometimes a tier marker to Gemini 4 IDs.
  let base = model;
  if (!history?.has(base) && !Object.hasOwn(rates, base)) {
    base = model.replace(/-(?:minimal|low|medium|high|xhigh|max|thinking)$/, "");
    if (base.startsWith("gemini-") && base !== model && !history?.has(base)) base = base.replace(/-tiered$/, "");
  }
  // Codex uses GPT-5.6 Luna for auto-review: https://community.openai.com/t/1388484
  if (model === "codex-auto-review" && !history?.has(model)) base = "gpt-5.6-luna";
  const synced = history?.get(base)?.find(entry => entry.minute <= minute);
  const bundled = Object.hasOwn(rates, base) ? rates[base] : undefined;
  if (/^gemini-3\.[678]-flash$/.test(base)) {
    if (minute < flashChangeMinute) return bundled;
    if (!synced || synced.rates.every((rate, i) => rate === bundled?.[i])) return flashStandard;
  }
  return synced?.rates ?? bundled;
}

export function estimateLocalUsageCost(
  model: string, tokens: TokenCounts, minute = Date.now() / MINUTE_MS, history?: PriceHistory,
) {
  const rate = resolveRates(model, minute, history);
  if (!rate) return tokens.total === 0 ? { usd: 0, savedUsd: 0 } : null;
  const [input, output, write, read] = rate;
  if ((tokens.cacheWrite && write === null) || (tokens.cacheRead && read === null)) return null;
  const cacheCost = tokens.cacheWrite * (write ?? 0) + tokens.cacheRead * (read ?? 0);
  // A cache write replaces a regular input token and can cost more than that token.
  return {
    usd: (tokens.input * input + tokens.output * output + cacheCost) / 1_000_000,
    savedUsd: ((tokens.cacheWrite + tokens.cacheRead) * input - cacheCost) / 1_000_000,
  };
}

export function estimateLocalUsageUsd(
  model: string, tokens: TokenCounts, minute?: number, history?: PriceHistory,
): number | null {
  return estimateLocalUsageCost(model, tokens, minute, history)?.usd ?? null;
}
