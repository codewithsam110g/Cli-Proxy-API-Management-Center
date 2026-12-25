import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import type { ObsModelRow } from '@/services/api/observability';
import {
  blendedRate,
  cacheRatio,
  DEFAULT_RATES,
  groupClients,
  isLocalProviderOrModel,
  loadCustomRates,
  priceModels,
  PRICING_STORAGE_KEY,
  resolveRate,
  saveCustomRates,
  splitTokens,
  tokenCost,
  totalTokens,
} from '@/prox/lib/pricing';

const M = 1_000_000;
/** Backend convention: input includes cache, output includes reasoning. */
const usage = {
  input_tokens: 10 * M,
  cache_read_tokens: 8 * M,
  cache_write_tokens: 1 * M,
  output_tokens: 0.5 * M,
  reasoning_tokens: 0.2 * M,
};
const row = (model: string, over = {}): ObsModelRow => ({
  model,
  provider: 'claude',
  requests: 1,
  errors: 0,
  cache_hit_ratio: 0,
  avg_latency_ms: 0,
  avg_ttft_ms: 0,
  ...usage,
  ...over,
});

describe('token classes', () => {
  test('are disjoint: cache and reasoning are not counted twice', () => {
    expect(splitTokens(usage)).toEqual({
      newInput: 1 * M,
      cacheRead: 8 * M,
      cacheWrite: 1 * M,
      output: 0.5 * M,
    });
    expect(totalTokens(usage)).toBe(10.5 * M);
    expect(cacheRatio(usage)).toBeCloseTo(0.8, 10);
  });
  test('cache ratio is unknown without input', () => {
    expect(
      cacheRatio({ ...usage, input_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0 })
    ).toBeNull();
  });
});

describe('reference rates', () => {
  test('API-equivalent value and cache savings', () => {
    // Opus 5.6: 1M x $4 + 8M x $0.20 + 1M x $5 + 0.5M x $20
    const cost = tokenCost(usage, DEFAULT_RATES['claude-opus-5-6']);
    expect(cost.value).toBeCloseTo(4 + 1.6 + 5 + 10, 10);
    expect(cost.withoutCache).toBeCloseTo(40 + 10, 10);
    expect(cost.saved).toBeCloseTo(29.4, 10);
  });
  test('writes without reads honestly cost more than no cache', () => {
    const cost = tokenCost(
      { ...usage, cache_read_tokens: 0, cache_write_tokens: 10 * M },
      DEFAULT_RATES['claude-opus-5-6']
    );
    expect(cost.saved).toBeLessThan(0);
  });
  test('resolves dated, prefixed and effort variants to the published model', () => {
    const opus = DEFAULT_RATES['claude-opus-5-6'];
    for (const name of [
      'claude-opus-5-6',
      'Claude-Opus-5-6-high',
      'claude-opus-5-6-20261101',
      'team/claude-opus-5-6[1m]',
      'claude-opus-5-6(xhigh)',
    ])
      expect(resolveRate(name)).toEqual(opus);
    expect(resolveRate('gemini-4-neon-xhigh')).toEqual(DEFAULT_RATES['gemini-4-neon']);
    expect(resolveRate('gemini-4-helium')).toEqual(DEFAULT_RATES['gemini-helium']);
  });
  test('custom rates win, by exact name first', () => {
    const cheap = { input: 1, cacheRead: 1, cacheWrite: 1, output: 1 };
    const exact = { input: 2, cacheRead: 2, cacheWrite: 2, output: 2 };
    const custom = { 'claude-opus-5-6': cheap, 'claude-opus-5-6-high': exact };
    expect(resolveRate('claude-opus-5-6-low', custom)).toEqual(cheap);
    expect(resolveRate('claude-opus-5-6-high', custom)).toEqual(exact);
  });
  test('unknown models have no price and are reported, not guessed', () => {
    expect(resolveRate('mystery-9')).toBeNull();
    expect(resolveRate('constructor')).toBeNull();
    const priced = priceModels([row('mystery-9'), row('claude-opus-5-6')]);
    expect(priced.models.map((m) => m.row.model)).toEqual(['claude-opus-5-6', 'mystery-9']);
    expect(priced.models[1].cost).toBeNull();
    expect(priced.unpriced).toEqual(['mystery-9']);
    expect(priced.value).toBeCloseTo(20.6, 10);
    expect(priced.known).toBe(true);
    expect(priceModels([row('mystery-9')]).known).toBe(false);
  });
});

describe('local models', () => {
  test('are recognised by provider or by model name', () => {
    expect(isLocalProviderOrModel('OpenCode', 'anything')).toBe(true);
    for (const model of [
      'qwen4-35b-a3b',
      'Mistral-5-nano',
      'muse-glimmer-1.5',
      'llama-4',
      'ollama/gemma',
      'local/x',
    ])
      expect(isLocalProviderOrModel('', model)).toBe(true);
    expect(isLocalProviderOrModel('claude', 'claude-opus-5-6')).toBe(false);
    expect(isLocalProviderOrModel('other', 'not-qwen')).toBe(false);
    expect(isLocalProviderOrModel()).toBe(false);
  });
  test('cost $0, save $0 and are never reported as unpriced', () => {
    const rows = [
      row('qwen4-35b-a3b', { provider: 'opencode' }),
      row('claude-opus-5-6', { provider: 'opencode' }),
      row('mistral-5-nano', { provider: '' }),
    ];
    // Not even a custom rate turns local usage into a paid API.
    const paid = { input: 9, cacheRead: 9, cacheWrite: 9, output: 9 };
    const priced = priceModels(rows, { 'qwen4-35b-a3b': paid });
    expect(priced).toMatchObject({
      value: 0,
      withoutCache: 0,
      saved: 0,
      unpriced: [],
      known: true,
      local: true,
    });
    expect(tokenCost(usage, blendedRate(rows, { 'qwen4-35b-a3b': paid })).value).toBe(0);
  });
  test('do not change the value of paid models or hide unknown ones', () => {
    const local = row('qwen4-35b-a3b', { provider: 'opencode' });
    const mixed = priceModels([local, row('claude-opus-5-6')]);
    expect(mixed.value).toBeCloseTo(20.6, 10);
    expect(mixed.local).toBe(false);
    const unknown = priceModels([local, row('mystery-9')]);
    expect(unknown.unpriced).toEqual(['mystery-9']);
    expect(unknown.known).toBe(false);
  });
});

test('per-bucket estimates add up to the window total', () => {
  const rows = [row('claude-opus-5-6'), row('claude-haiku-5-5'), row('mystery-9')];
  const all = {
    input_tokens: 30 * M,
    cache_read_tokens: 24 * M,
    cache_write_tokens: 3 * M,
    output_tokens: 1.5 * M,
    reasoning_tokens: 0,
  };
  expect(tokenCost(all, blendedRate(rows)).value).toBeCloseTo(priceModels(rows).value, 8);
});

test('client rows merge by IP, and scope-only rows stay separate', () => {
  const base = { ...row('x'), model: undefined, provider: undefined };
  const groups = groupClients([
    { ...base, client_ip: '100.64.0.1', caller_scope: 'a', requests: 2 },
    { ...base, client_ip: '100.64.0.1', caller_scope: 'b', requests: 5 },
    { ...base, client_ip: '', caller_scope: 'c', requests: 1 },
  ]);
  expect(groups.map((g) => [g.client_ip, g.caller_scope, g.scopes, g.requests])).toEqual([
    ['100.64.0.1', '', ['a', 'b'], 7],
    ['', 'c', ['c'], 1],
  ]);
  expect(groups[0].input_tokens).toBe(20 * M);
});

describe('stored rates', () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const store = new Map<string, string>();
  beforeEach(() => {
    store.clear();
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
      },
    });
  });
  afterEach(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original);
    else Reflect.deleteProperty(globalThis, 'localStorage');
  });
  test('round-trip and reset', () => {
    const rate = { input: 1, cacheRead: 0, cacheWrite: 2, output: 3 };
    saveCustomRates({ mine: rate });
    expect(loadCustomRates()).toEqual({ mine: rate });
    saveCustomRates({});
    expect(store.has(PRICING_STORAGE_KEY)).toBe(false);
  });
  test('ignores damaged entries', () => {
    store.set(
      PRICING_STORAGE_KEY,
      '{"bad":{"input":-1},"ok":{"input":1,"cacheRead":1,"cacheWrite":1,"output":1}}'
    );
    expect(Object.keys(loadCustomRates())).toEqual(['ok']);
    store.set(PRICING_STORAGE_KEY, 'not json');
    expect(loadCustomRates()).toEqual({});
  });
});
