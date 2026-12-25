/**
 * Reference API list prices in USD per 1M tokens, used to express subscription usage as an
 * API-equivalent value. Models without a published price stay unpriced instead of guessed.
 *
 * Published prices as of 2026-12-25: platform.claude.com, developers.openai.com and
 * aistudio.google.com. Standard tier, shortest cache-write TTL, base prompt-length tier
 * (long-context surcharges cannot be derived from aggregates).
 */
import type { ObsClientRow, ObsModelRow, ObsTokens } from '@/services/api/observability';

export interface ModelRate {
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
}
export type RateTable = Record<string, ModelRate>;

export const PRICING_STORAGE_KEY = 'prox.referencePricing.v1';

const r = (input: number, cacheRead: number, cacheWrite: number, output: number): ModelRate => ({
  input,
  cacheRead,
  cacheWrite,
  output,
});

export const DEFAULT_RATES: RateTable = {
  'claude-fable-5-2': r(8, 0.2, 10, 40),
  'claude-fable-5-1': r(10, 0.25, 12.5, 50),
  'claude-fable-5': r(10, 1, 12.5, 50),
  'claude-opus-5-6': r(4, 0.2, 5, 20),
  'claude-opus-5-5': r(4, 0.2, 5, 20),
  'claude-opus-5': r(5, 0.5, 6.25, 25),
  'claude-opus-4-8': r(5, 0.5, 6.25, 25),
  'claude-opus-4-7': r(5, 0.5, 6.25, 25),
  'claude-opus-4-6': r(5, 0.5, 6.25, 25),
  'claude-opus-4-5': r(5, 0.5, 6.25, 25),
  'claude-opus-4-1': r(15, 1.5, 18.75, 75),
  'claude-opus-4': r(15, 1.5, 18.75, 75),
  'claude-sonnet-5-6': r(2, 0.1, 2.5, 10),
  'claude-sonnet-5-5': r(2, 0.1, 2.5, 10),
  'claude-sonnet-5': r(2, 0.2, 2.5, 10),
  'claude-sonnet-4-6': r(3, 0.3, 3.75, 15),
  'claude-sonnet-4-5': r(3, 0.3, 3.75, 15),
  'claude-sonnet-4': r(3, 0.3, 3.75, 15),
  'claude-haiku-5-5': r(0.1, 0.01, 0.125, 0.5),
  'claude-haiku-4-5': r(1, 0.1, 1.25, 5),
  'gpt-6.3-astra': r(8, 0.4, 10, 40),
  'gpt-6.2-astra': r(8, 0.4, 10, 40),
  'gpt-6.2-sol': r(2, 0.1, 2.5, 10),
  'gpt-6.1-sol': r(2, 0.1, 2.5, 10),
  'gpt-6.1-terra': r(1, 0.05, 1.25, 5),
  'gpt-6-astra': r(10, 1, 12.5, 50),
  'gpt-6-sol': r(2, 0.2, 2.5, 10),
  'gpt-6-luna': r(0.1, 0.01, 0.125, 0.5),
  'gpt-5.6-sol': r(5, 0.5, 6.25, 30),
  'gpt-5.6-terra': r(2, 0.2, 2.5, 12),
  'gpt-5.6-luna': r(0.2, 0.02, 0.25, 1.2),
  // No separate cache-write price below: written tokens are billed as plain input.
  'gpt-5.5': r(5, 0.5, 5, 30),
  'gpt-5.4': r(2.5, 0.25, 2.5, 15),
  'gpt-5.4-mini': r(0.75, 0.075, 0.75, 4.5),
  'gpt-5.2': r(1.75, 0.175, 1.75, 14),
  'gpt-5.1': r(1.25, 0.125, 1.25, 10),
  'gemini-4-carbon': r(4, 0.2, 4, 20),
  'gemini-4-neon': r(3, 0.15, 3, 15),
  'gemini-4-hydrogen': r(1.5, 0.075, 1.5, 7.5),
  'gemini-helium': r(1.5, 0.075, 1.5, 7.5),
  // Antigravity's name for the same model.
  'gemini-4-helium': r(1.5, 0.075, 1.5, 7.5),
  'gemini-3.8-flash': r(0.75, 0.075, 0.75, 3.75),
  'gemini-3.6-flash': r(0.75, 0.075, 0.75, 3.75),
  'gemini-3.5-flash-lite': r(0.3, 0.03, 0.3, 2.5),
  'gemini-3.1-pro': r(2, 0.2, 2, 12),
  'gemini-3.1-flash-lite': r(0.25, 0.025, 0.25, 1.5),
  'gemini-3-flash': r(0.5, 0.05, 0.5, 3),
};

const EFFORT_SUFFIX = /-(?:minimal|low|medium|high|xhigh|max|thinking|tiered|preview|1m)$/;

/** Reduces a routed model name to the id a price list uses. */
export function pricingModelId(model: string): string {
  let id = model.trim().toLowerCase();
  id = id.slice(id.lastIndexOf('/') + 1).replace(/\s*(?:\([^)]*\)|\[[^\]]*\])$/, '');
  id = id.replace(/-(?:\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  while (EFFORT_SUFFIX.test(id)) id = id.replace(EFFORT_SUFFIX, '');
  return id;
}

/** Exact custom name, then custom base id, then the published price; null = unknown. */
export function resolveRate(model: string, custom: RateTable = {}): ModelRate | null {
  const exact = model.trim().toLowerCase();
  const id = pricingModelId(model);
  for (const [table, key] of [
    [custom, exact],
    [custom, id],
    [DEFAULT_RATES, id],
  ] as const) {
    if (Object.prototype.hasOwnProperty.call(table, key)) return table[key];
  }
  return null;
}

const LOCAL_MODEL = /^(?:qwen|mistral|muse-glimmer|llama|ollama\/|local\/)/;
const FREE: ModelRate = r(0, 0, 0, 0);
export const LOCAL_PRICE = 'Local ($0)';

/** Models that run on own hardware. They never carry an API price, not even a custom one. */
export const isLocalProviderOrModel = (provider = '', model = ''): boolean =>
  provider.trim().toLowerCase() === 'opencode' || LOCAL_MODEL.test(model.trim().toLowerCase());

const rowRate = (row: ObsModelRow, custom: RateTable): ModelRate | null =>
  isLocalProviderOrModel(row.provider, row.model) ? FREE : resolveRate(row.model, custom);

/** Disjoint token classes. The backend's input total includes both cache classes. */
export function splitTokens(t: ObsTokens) {
  const cacheRead = t.cache_read_tokens;
  const cacheWrite = t.cache_write_tokens;
  const newInput = Math.max(0, t.input_tokens - cacheRead - cacheWrite);
  return { newInput, cacheRead, cacheWrite, output: t.output_tokens };
}

export const totalTokens = (t: ObsTokens): number => {
  const s = splitTokens(t);
  return s.newInput + s.cacheRead + s.cacheWrite + s.output;
};

export const cacheRatio = (t: ObsTokens): number | null => {
  const s = splitTokens(t);
  const input = s.newInput + s.cacheRead + s.cacheWrite;
  return input > 0 ? s.cacheRead / input : null;
};

export interface Cost {
  value: number;
  withoutCache: number;
  /** Negative when cache writes cost more than the reads saved. */
  saved: number;
}

export function tokenCost(t: ObsTokens, rate: ModelRate): Cost {
  const s = splitTokens(t);
  const value =
    (s.newInput * rate.input +
      s.cacheRead * rate.cacheRead +
      s.cacheWrite * rate.cacheWrite +
      s.output * rate.output) /
    1e6;
  const withoutCache =
    ((s.newInput + s.cacheRead + s.cacheWrite) * rate.input + s.output * rate.output) / 1e6;
  return { value, withoutCache, saved: withoutCache - value };
}

export interface PricedModel {
  row: ObsModelRow;
  /** null = no reference price for this model. */
  cost: Cost | null;
  /** Runs locally: the cost is $0 by definition. */
  local: boolean;
}

export interface PricedUsage extends Cost {
  models: PricedModel[];
  /** Used models that carry tokens but have no reference price. */
  unpriced: string[];
  /** The total means something: some API usage has a price, or none needed one. */
  known: boolean;
  /** Everything used here ran locally. */
  local: boolean;
}

export function priceModels(rows: ObsModelRow[], custom: RateTable = {}): PricedUsage {
  const models = rows
    .map((row): PricedModel => {
      const rate = rowRate(row, custom);
      return {
        row,
        cost: rate && tokenCost(row, rate),
        local: isLocalProviderOrModel(row.provider, row.model),
      };
    })
    .sort(
      (a, b) =>
        (b.cost?.value ?? -1) - (a.cost?.value ?? -1) || totalTokens(b.row) - totalTokens(a.row)
    );
  const sum = (key: keyof Cost) => models.reduce((acc, m) => acc + (m.cost?.[key] ?? 0), 0);
  const used = models.filter((m) => totalTokens(m.row) > 0);
  const unpriced = used.filter((m) => !m.cost).map((m) => m.row.model);
  return {
    models,
    value: sum('value'),
    withoutCache: sum('withoutCache'),
    saved: sum('saved'),
    unpriced,
    known: unpriced.length === 0 || used.some((m) => m.cost !== null && !m.local),
    local: used.length > 0 && used.every((m) => m.local),
  };
}

/**
 * Average $/1M per token class across a window's model mix. Time buckets carry no model
 * split, so per-bucket dollars are an estimate; summed over the window they match the total.
 */
export function blendedRate(rows: ObsModelRow[], custom: RateTable = {}): ModelRate {
  const tokens = { newInput: 0, cacheRead: 0, cacheWrite: 0, output: 0 };
  const spent = { ...tokens };
  for (const row of rows) {
    const rate = rowRate(row, custom);
    const s = splitTokens(row);
    tokens.newInput += s.newInput;
    tokens.cacheRead += s.cacheRead;
    tokens.cacheWrite += s.cacheWrite;
    tokens.output += s.output;
    if (!rate) continue;
    spent.newInput += s.newInput * rate.input;
    spent.cacheRead += s.cacheRead * rate.cacheRead;
    spent.cacheWrite += s.cacheWrite * rate.cacheWrite;
    spent.output += s.output * rate.output;
  }
  const per = (key: keyof typeof tokens) => (tokens[key] > 0 ? spent[key] / tokens[key] : 0);
  return {
    input: per('newInput'),
    cacheRead: per('cacheRead'),
    cacheWrite: per('cacheWrite'),
    output: per('output'),
  };
}

const isRate = (value: unknown): value is ModelRate =>
  typeof value === 'object' &&
  value !== null &&
  (['input', 'cacheRead', 'cacheWrite', 'output'] as const).every((key) => {
    const n = (value as Record<string, unknown>)[key];
    return typeof n === 'number' && Number.isFinite(n) && n >= 0;
  });

export function loadCustomRates(): RateTable {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PRICING_STORAGE_KEY) || '{}');
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, ModelRate] => isRate(entry[1]))
    );
  } catch {
    return {};
  }
}

export function saveCustomRates(rates: RateTable): boolean {
  try {
    if (Object.keys(rates).length) localStorage.setItem(PRICING_STORAGE_KEY, JSON.stringify(rates));
    else localStorage.removeItem(PRICING_STORAGE_KEY);
    return true;
  } catch {
    return false;
  }
}

export interface ClientGroup extends ObsTokens {
  key: string;
  client_ip: string;
  /** Only filterable identity when no IP was recorded. */
  caller_scope: string;
  scopes: string[];
  requests: number;
  errors: number;
}

/** One row per IP, so a row's numbers match the logs its link opens. */
export function groupClients(rows: ObsClientRow[]): ClientGroup[] {
  const groups = new Map<string, ClientGroup>();
  for (const row of rows) {
    const key = row.client_ip ? `ip:${row.client_ip}` : `scope:${row.caller_scope}`;
    const group = groups.get(key) ?? {
      key,
      client_ip: row.client_ip,
      caller_scope: row.client_ip ? '' : row.caller_scope,
      scopes: [],
      requests: 0,
      errors: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      output_tokens: 0,
      reasoning_tokens: 0,
    };
    if (row.caller_scope && !group.scopes.includes(row.caller_scope))
      group.scopes.push(row.caller_scope);
    group.requests += row.requests;
    group.errors += row.errors;
    group.input_tokens += row.input_tokens;
    group.cache_read_tokens += row.cache_read_tokens;
    group.cache_write_tokens += row.cache_write_tokens;
    group.output_tokens += row.output_tokens;
    group.reasoning_tokens += row.reasoning_tokens;
    groups.set(key, group);
  }
  return [...groups.values()].sort((a, b) => b.requests - a.requests);
}
