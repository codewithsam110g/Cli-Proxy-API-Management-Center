import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { apiClient } from '@/services/api/client';
import { observabilityApi } from '@/services/api/observability';
import { loadWindowSamples } from '@/prox/lib/quotaHistory';
import { parseSource, sourceFilter } from '@/prox/lib/source';
import { loadThread } from '@/prox/lib/thread';
import { loadCredentialRouting, routingPatch, type RoutingForm } from '@/prox/lib/credentials';

const instance = (apiClient as unknown as { instance: AxiosInstance }).instance;
const adapter = instance.defaults.adapter;
let requests: Array<{ path: string; params: Record<string, unknown> }> = [];
let respond: (path: string, params: Record<string, unknown>) => { status: number; data: unknown };

beforeEach(() => {
  requests = [];
  respond = () => ({ status: 200, data: { enabled: true } });
  apiClient.setConfig({ apiBase: 'http://fixture.invalid', managementKey: 'fixture-owner' });
  instance.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const path = `${config.baseURL}${config.url}`;
    const params = (config.params ?? {}) as Record<string, unknown>;
    requests.push({ path, params });
    const { status, data } = respond(path, params);
    const response = { data, status, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError('failed', undefined, config, null, response);
    return response;
  };
});
afterEach(() => {
  instance.defaults.adapter = adapter;
  apiClient.setConfig({ apiBase: '', managementKey: '' });
});

const BASE = 'http://fixture.invalid/v8/management/observability/history';

describe('requests', () => {
  test('use the documented paths', async () => {
    await observabilityApi.getHealth();
    await observabilityApi.getSummary();
    await observabilityApi.listSessions();
    await observabilityApi.listRequests();
    await observabilityApi.getRequestDetail('req/1 a');
    await observabilityApi.listQuota();
    expect(requests.map((r) => r.path)).toEqual([
      `${BASE}/health`,
      `${BASE}/summary`,
      `${BASE}/sessions`,
      `${BASE}/requests`,
      `${BASE}/requests/req%2F1%20a`,
      `${BASE}/quota`,
    ]);
  });
  test('serialize filters, keep zero bounds and drop unset ones', async () => {
    await observabilityApi.listRequests({
      client_ip: '100.64.0.1',
      caller_scope: 'scope-a',
      source: 'backfill',
      q: 'find me',
      min_ttft_ms: 0,
      max_cache_ratio: 0,
      status: 429,
      model: '',
      auth_id: undefined,
      limit: 50,
      offset: 0,
    });
    expect(requests[0].params).toEqual({
      client_ip: '100.64.0.1',
      caller_scope: 'scope-a',
      source: 'backfill',
      q: 'find me',
      min_ttft_ms: 0,
      max_cache_ratio: 0,
      status: 429,
      limit: 50,
      offset: 0,
    });
  });
});

test('project and source lists reach every endpoint that supports them', async () => {
  const scope = { project: 'CLIProxyAPI', source: 't3_import,agy_sync' as const };
  await observabilityApi.getSummary(scope);
  await observabilityApi.listSessions(scope);
  await observabilityApi.listRequests(scope);
  await observabilityApi.listQuota({ source: scope.source });
  expect(requests.map((r) => r.params)).toEqual([
    scope,
    scope,
    scope,
    { source: 't3_import,agy_sync' },
  ]);
});
test('the source toggle maps to the API filter', () => {
  expect(sourceFilter(parseSource('t3_import,agy_sync'))).toBe('t3_import,agy_sync');
  expect(sourceFilter(parseSource('live'))).toBe('live');
  expect(sourceFilter(parseSource('nonsense'))).toBe('');
  expect(sourceFilter(parseSource(null))).toBe('');
});

describe('conversation thread', () => {
  const row = (id: string) => ({ request_id: id, session_id: 's' });
  test('reads oldest first and needs no rollup when complete', async () => {
    respond = () => ({
      status: 200,
      data: { enabled: true, total: 2, requests: [row('new'), row('old')] },
    });
    const thread = await loadThread('s');
    expect(thread.turns.map((t) => t.request_id)).toEqual(['old', 'new']);
    expect(thread.session).toBeNull();
    expect(requests).toEqual([
      { path: `${BASE}/requests`, params: { session_id: 's', limit: 100 } },
    ]);
  });
  test('looks up the exact session when only the newest turns were loaded', async () => {
    respond = (path) => ({
      status: 200,
      data: path.endsWith('/requests')
        ? { enabled: true, total: 250, requests: [row('new')] }
        : {
            enabled: true,
            sessions: [{ session_id: 'mentions-s' }, { session_id: 's', request_count: 250 }],
          },
    });
    expect((await loadThread('s')).session).toMatchObject({ session_id: 's', request_count: 250 });
  });
  test('a failed rollup does not hide the turns', async () => {
    respond = (path) =>
      path.endsWith('/requests')
        ? { status: 200, data: { enabled: true, total: 250, requests: [row('new')] } }
        : { status: 500, data: {} };
    const thread = await loadThread('s');
    expect(thread.turns).toHaveLength(1);
    expect(thread.session).toBeNull();
  });
});

describe('availability', () => {
  test('503 with enabled=false is a normal disabled result', async () => {
    respond = () => ({ status: 503, data: { enabled: false, error: 'disabled' } });
    expect((await observabilityApi.getSummary()).enabled).toBe(false);
    expect((await observabilityApi.listSessions()).sessions).toEqual([]);
    expect((await observabilityApi.listRequests()).requests).toEqual([]);
    expect((await observabilityApi.getRequestDetail('x')).request).toBeNull();
    expect((await observabilityApi.listQuota()).samples).toEqual([]);
  });
  test('503 with enabled=true is a failed query, not "disabled"', async () => {
    respond = () => ({ status: 503, data: { enabled: true, error: 'query failed' } });
    await expect(observabilityApi.getSummary()).rejects.toMatchObject({ status: 503 });
  });
  test('a proxy 503 without the backend body is not mistaken for "disabled"', async () => {
    respond = () => ({ status: 503, data: 'upstream down' });
    await expect(observabilityApi.listRequests()).rejects.toMatchObject({ status: 503 });
  });
  test('an older gateway is unsupported, and a missing request is an error', async () => {
    respond = () => ({ status: 404, data: {} });
    expect(await observabilityApi.getHealth()).toMatchObject({ enabled: false, unsupported: true });
    await expect(observabilityApi.getRequestDetail('gone')).rejects.toMatchObject({ status: 404 });
  });
});

describe('normalization', () => {
  test('missing by_client becomes [] and marks client filters as unsupported', async () => {
    respond = () => ({
      status: 200,
      data: {
        enabled: true,
        totals: { requests: '12', input_tokens: '9007199254' },
        series: [{ bucket: '2026-12-25T00:00:00Z' }],
      },
    });
    const old = await observabilityApi.getSummary();
    expect(old.by_client).toEqual([]);
    expect(old.client_filters_supported).toBe(false);
    expect(old.totals.requests).toBe(12);
    expect(old.series[0].p95_ttft_ms).toBeNull();
    respond = () => ({ status: 200, data: { enabled: true, by_client: [] } });
    expect((await observabilityApi.getSummary()).client_filters_supported).toBe(true);
  });
  test('project fields are read, and an older gateway is marked as unable to filter', async () => {
    respond = () => ({
      status: 200,
      data: {
        enabled: true,
        by_project: [{ project: 'CLIProxyAPI', requests: '3', input_tokens: 5 }],
        sessions: [{ session_id: 's', project: 'CLIProxyAPI' }, { session_id: 't' }],
        requests: [{ request_id: 'r', project: 'CLIProxyAPI' }],
        request: { request_id: 'r', project: 'CLIProxyAPI' },
        first_live_ts: '2026-12-25T00:00:00Z',
      },
    });
    const summary = await observabilityApi.getSummary();
    expect(summary.by_project[0]).toMatchObject({ project: 'CLIProxyAPI', requests: 3 });
    expect(summary.project_filters_supported).toBe(true);
    const { sessions } = await observabilityApi.listSessions();
    expect(sessions.map((s) => s.project)).toEqual(['CLIProxyAPI', '']);
    expect((await observabilityApi.listRequests()).requests[0].project).toBe('CLIProxyAPI');
    expect((await observabilityApi.getRequestDetail('r')).request?.project).toBe('CLIProxyAPI');
    expect((await observabilityApi.getHealth()).first_live_ts).toBe('2026-12-25T00:00:00Z');
    respond = () => ({ status: 200, data: { enabled: true } });
    const old = await observabilityApi.getSummary();
    expect(old.by_project).toEqual([]);
    expect(old.project_filters_supported).toBe(false);
    expect(await observabilityApi.getHealth()).not.toHaveProperty('first_live_ts');
  });
  test('zero times mean never and invalid percentages stay unknown', async () => {
    respond = () => ({
      status: 200,
      data: {
        enabled: true,
        last_flush_at: '0001-01-01T00:00:00Z',
        samples: [{ remaining_percent: 0 }, { remaining_percent: 140 }, {}],
      },
    });
    expect((await observabilityApi.getHealth()).last_flush_at).toBe('');
    const quota = await observabilityApi.listQuota();
    expect(quota.samples.map((s) => s.remaining_percent)).toEqual([0, null, null]);
  });
});

test('a viewer session cannot reach any history endpoint', async () => {
  apiClient.setConfig({
    apiBase: 'http://fixture.invalid',
    managementKey: '',
    portalToken: 'viewer',
  });
  await expect(observabilityApi.getHealth()).rejects.toThrow('Viewer request denied');
  await expect(observabilityApi.listRequests()).rejects.toThrow('Viewer request denied');
  expect(requests).toEqual([]);
});

test('quota history pages past the backend row limit', async () => {
  const now = Date.parse('2026-12-25T12:00:00Z');
  respond = (_, params) => ({
    status: 200,
    data: {
      enabled: true,
      samples: Array.from({ length: params.offset === 0 ? 500 : 3 }, () => ({
        ts: '2026-12-25T11:00:00Z',
        remaining_percent: 50,
      })),
    },
  });
  const points = await loadWindowSamples({ accountId: 'a', kind: 'short', label: '5-hour' }, now);
  expect(points).toHaveLength(503);
  expect(requests.map((r) => r.params)).toEqual([
    {
      auth_id: 'a',
      window_name: '5-hour',
      from: '2026-12-25T07:00:00.000Z',
      limit: 500,
      offset: 0,
    },
    {
      auth_id: 'a',
      window_name: '5-hour',
      from: '2026-12-25T07:00:00.000Z',
      limit: 500,
      offset: 500,
    },
  ]);
});

describe('credential routing', () => {
  test('returns only the allowlisted fields of a credential document', async () => {
    respond = () => ({
      status: 200,
      data: new Blob([
        JSON.stringify({
          access_token: 'fixture-secret',
          excluded_models: ['claude-opus-*', ' Claude-Opus-* ', 7],
          prefix: 'team',
        }),
      ]),
    });
    expect(await loadCredentialRouting('a.json')).toEqual({
      excludedModels: ['claude-opus-*'],
      prefix: 'team',
      proxyUrl: '',
    });
  });
  test('errors never quote the document', async () => {
    respond = () => ({ status: 200, data: new Blob(['{"access_token":"fixture-secret"']) });
    await expect(loadCredentialRouting('a.json')).rejects.toThrow('Unreadable credential document');
  });
  test('patches only what changed', () => {
    const before: RoutingForm = {
      priority: '',
      weight: '3',
      prefix: '',
      note: 'n',
      proxyUrl: '',
      excludedModels: ['b', 'a'],
    };
    expect(routingPatch(before, { ...before, excludedModels: ['A', 'b'] })).toEqual({});
    expect(
      routingPatch(before, { ...before, priority: '5', weight: '', excludedModels: [] })
    ).toEqual({ priority: 5, weight: null, excluded_models: [] });
    expect(routingPatch(before, { ...before, weight: '0' })).toEqual({ weight: 0 });
  });
});
