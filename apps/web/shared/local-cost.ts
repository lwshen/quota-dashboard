import {
  emptyTokenCounts, MINUTE_MS, TOKEN_FIELDS, type LocalUsageColumn, type LocalUsagePoint, type ModelUsage,
} from "./local-usage";

export type Amount = Omit<ModelUsage, "model" | "pricedUsd" | "savedUsd"> & {
  savedUsd: number;
  knownUsd: number;
  hasPriced: boolean;
  hasUnpriced: boolean;
};

function emptyAmount(): Amount {
  return { ...emptyTokenCounts(), usd: 0, knownUsd: 0, savedUsd: 0, hasPriced: false, hasUnpriced: false, durationMs: 0, timedOutput: 0 };
}

function addAmount(to: Amount, row: Omit<ModelUsage, "model">) {
  for (const field of TOKEN_FIELDS) to[field] += row[field];
  if (row.usd === null) {
    to.usd = null;
    to.hasUnpriced = true;
  } else if (to.usd !== null) to.usd += row.usd;
  const priced = row.usd ?? row.pricedUsd;
  if (priced !== undefined) {
    to.knownUsd += priced;
    to.savedUsd += row.savedUsd ?? 0;
    if (row.total > 0 || priced > 0) to.hasPriced = true;
  }
  to.durationMs += row.durationMs;
  to.timedOutput += row.timedOutput;
}

function addModel(models: Map<string, Amount>, row: ModelUsage) {
  const amount = models.get(row.model) ?? emptyAmount();
  addAmount(amount, row);
  models.set(row.model, amount);
}

export function summarizeUsage(points: LocalUsagePoint[], columns: LocalUsageColumn[]) {
  const models = new Map<string, Amount>();
  const days = new Map<string, { models: Map<string, Amount>; total: Amount; covered: boolean }>();
  const total = emptyAmount();
  const intervals = columns.map(() => emptyAmount());
  for (const [index, point] of points.entries()) {
    const column = columns[index]!;
    if (column.state === "future") continue;
    const date = new Date(point.minute * MINUTE_MS);
    const key = [date.getFullYear(), String(date.getMonth() + 1).padStart(2, "0"), String(date.getDate()).padStart(2, "0")].join("-");
    const day = days.get(key) ?? { models: new Map<string, Amount>(), total: emptyAmount(), covered: false };
    day.covered ||= column.value !== null;
    for (const row of point.models) {
      addModel(models, row);
      addModel(day.models, row);
      addAmount(day.total, row);
      addAmount(total, row);
      addAmount(intervals[index]!, row);
    }
    days.set(key, day);
  }
  return { days, models, total, intervals };
}

export function costMetrics(amount: Amount) {
  const input = amount.input + amount.cacheRead + amount.cacheWrite;
  const priced = !amount.hasUnpriced || amount.hasPriced;
  const baseline = amount.knownUsd + amount.savedUsd;
  return {
    usd: priced ? amount.knownUsd : null,
    withoutCache: priced ? baseline : null,
    savings: priced ? amount.savedUsd : null,
    savingsRate: priced && baseline > 0 ? amount.savedUsd / baseline : null,
    hitRate: input > 0 ? amount.cacheRead / input : null,
  };
}

export function usdFormatter(locale: string) {
  const currency = { style: "currency", currency: "USD" } as const;
  const money = new Intl.NumberFormat(locale, currency);
  const subCent = new Intl.NumberFormat(locale, { ...currency, maximumSignificantDigits: 2 });
  return (usd: number) => (usd !== 0 && Math.abs(usd) < 0.01 ? subCent : money).format(usd);
}
