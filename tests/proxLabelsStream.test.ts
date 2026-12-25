import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { AxiosError, type AxiosInstance, type InternalAxiosRequestConfig } from 'axios';
import { readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { HealthContext } from '@/prox/health';
import { ClientName, ClientNames } from '@/prox/components/ClientName';
import { SessionsTable } from '@/prox/components/SessionsTable';
import {
  clientText,
  describeClient,
  loadClientLabels,
  saveClientLabel,
  useClientLabelsStore,
} from '@/prox/lib/clientLabels';
import { formatBytes } from '@/prox/lib/format';
import {
  createRefresher,
  createSseParser,
  parseStreamEvent,
  subscribeObservabilityStream,
  type SseFrame,
  type StreamState,
} from '@/prox/lib/sse';
import { LabelModal } from '@/prox/pages/accounts/ApiKeysTab';
import {
  HealthDetail,
  ObservabilityTab,
  StorageTables,
} from '@/prox/pages/config/ObservabilityTab';
import { TailState } from '@/prox/pages/LogsPage';
import { StatsView } from '@/prox/pages/StatsPage';
import { apiClient } from '@/services/api/client';
import {
  clientLabelsApi,
  observabilityApi,
  type ObsHealth,
  type ObsStreamEvent,
  type ObsSummary,
} from '@/services/api/observability';
import type { RoutingSession } from '@/services/api/routingSessions';
import { useAuthStore } from '@/stores/useAuthStore';

const KEY = 'fixture-owner-key';
const BASE = 'http://fixture.invalid/v8/management';
const IP = '100.64.0.7';
const SCOPE = 'abcdef0123456789abcdef';

const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, element));
const tick = (ms = 0) => new Promise((resolve) => realTimeout(resolve, ms));
const realTimeout = globalThis.setTimeout;
const realFetch = globalThis.fetch;
const instance = (apiClient as unknown as { instance: AxiosInstance }).instance;
const adapter = instance.defaults.adapter;
const storage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

let calls: Array<{ method: string; url: string; body: unknown }> = [];
let respond: (method: string, url: string) => { status: number; data: unknown };

const signIn = (role: 'admin' | 'viewer' = 'admin') => {
  const owner = role === 'admin';
  apiClient.setConfig({
    apiBase: 'http://fixture.invalid',
    managementKey: owner ? KEY : '',
    portalToken: owner ? '' : 'viewer-token',
  });
  useAuthStore.setState({
    isAuthenticated: true,
    managementKey: owner ? KEY : '',
    principal: { id: 'p', username: 'p', role, capabilities: ['status:read'] },
  });
};
const blankLabels = {
  revision: -1,
  status: 'idle' as const,
  labels: {},
  supported: false,
  error: '',
};
/** Server rendering reads the store's initial state. */
const showLabels = (labels: Record<string, string>, revision = apiClient.getConnectionRevision()) =>
  Object.assign(useClientLabelsStore.getInitialState(), { revision, labels, supported: true });

beforeAll(() => {
  // Vite replaces this constant at build time.
  Object.assign(globalThis, { __APP_VERSION__: 'test' });
  const map = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => void map.set(k, v),
      removeItem: (k: string) => void map.delete(k),
    },
  });
});
afterAll(() => {
  Reflect.deleteProperty(globalThis, '__APP_VERSION__');
  if (storage) Object.defineProperty(globalThis, 'localStorage', storage);
  else Reflect.deleteProperty(globalThis, 'localStorage');
});
beforeEach(() => {
  calls = [];
  respond = () => ({ status: 200, data: {} });
  instance.defaults.adapter = async (config: InternalAxiosRequestConfig) => {
    const url = `${config.baseURL}${config.url}`;
    const method = (config.method ?? 'get').toUpperCase();
    calls.push({ method, url, body: config.data ? JSON.parse(String(config.data)) : undefined });
    const { status, data } = respond(method, url);
    const response = { data, status, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError('failed', undefined, config, null, response);
    return response;
  };
  useClientLabelsStore.setState(blankLabels);
  signIn();
});
afterEach(() => {
  instance.defaults.adapter = adapter;
  globalThis.fetch = realFetch;
  globalThis.setTimeout = realTimeout;
  Object.assign(useClientLabelsStore.getInitialState(), blankLabels);
  apiClient.setConfig({ apiBase: '', managementKey: '' });
  useAuthStore.setState({ isAuthenticated: false, managementKey: '', principal: null });
});

describe('client labels', () => {
  test('a label leads and keeps the address; without one the address stands alone', () => {
    const labels = { [IP]: 'ssrk-m4-pro', [`scope:${SCOPE}`]: 'ci-key' };
    expect(describeClient(labels, IP, SCOPE)).toEqual({ primary: 'ssrk-m4-pro', secondary: IP });
    expect(describeClient(labels, '100.64.0.8', SCOPE)).toEqual({
      primary: 'ci-key',
      secondary: '100.64.0.8',
    });
    expect(describeClient(labels, '', SCOPE)).toEqual({
      primary: 'ci-key',
      secondary: 'Key abcdef0123…',
    });
    expect(describeClient({}, IP, SCOPE)).toEqual({ primary: IP, secondary: '' });
    expect(describeClient({}, '', SCOPE)).toEqual({ primary: 'Key abcdef0123…', secondary: '' });
    expect(describeClient(labels)).toEqual({ primary: '', secondary: '' });
    expect(clientText({ primary: 'laptop', secondary: IP })).toBe(`laptop (${IP})`);
    expect(clientText({ primary: IP, secondary: '' })).toBe(IP);
  });

  test('the API encodes keys and treats a missing endpoint as unsupported', async () => {
    respond = (method) => ({ status: 200, data: method === 'PUT' ? { label: 'x' } : {} });
    expect(await clientLabelsApi.set(`scope:${SCOPE}`, ' x ')).toBe('x');
    await clientLabelsApi.remove('fd7a::1');
    expect(calls).toEqual([
      { method: 'PUT', url: `${BASE}/client-labels/scope%3A${SCOPE}`, body: { label: ' x ' } },
      { method: 'DELETE', url: `${BASE}/client-labels/fd7a%3A%3A1`, body: undefined },
    ]);
    respond = () => ({ status: 404, data: {} });
    expect(await clientLabelsApi.list()).toEqual({ labels: {}, supported: false });
    respond = () => ({ status: 500, data: {} });
    await expect(clientLabelsApi.list()).rejects.toThrow();
  });

  test('loads once per connection', async () => {
    respond = () => ({ status: 200, data: { labels: { [IP]: 'one', bad: 7, blank: '' } } });
    await Promise.all([loadClientLabels(), loadClientLabels()]);
    await loadClientLabels();
    expect(calls).toHaveLength(1);
    expect(useClientLabelsStore.getState()).toMatchObject({
      status: 'ready',
      supported: true,
      labels: { [IP]: 'one' },
    });
    signIn();
    await loadClientLabels();
    expect(calls).toHaveLength(2);
  });

  test('saving updates the store at once and an empty label clears it', async () => {
    respond = (method) => ({
      status: 200,
      data: method === 'GET' ? { labels: {} } : { key: IP, label: 'desk' },
    });
    await loadClientLabels();
    await saveClientLabel(IP, '  desk ');
    expect(calls[1]).toMatchObject({ method: 'PUT', body: { label: 'desk' } });
    expect(useClientLabelsStore.getState().labels).toEqual({ [IP]: 'desk' });
    await saveClientLabel(IP, '   ');
    expect(calls[2].method).toBe('DELETE');
    expect(useClientLabelsStore.getState().labels).toEqual({});
  });

  test('a failed save changes nothing', async () => {
    respond = () => ({ status: 200, data: { labels: { [IP]: 'old' } } });
    await loadClientLabels();
    respond = () => ({ status: 500, data: {} });
    await expect(saveClientLabel(IP, 'new')).rejects.toThrow();
    expect(useClientLabelsStore.getState().labels).toEqual({ [IP]: 'old' });
  });

  test('results of an earlier connection are dropped and never shown', async () => {
    respond = () => {
      signIn();
      return { status: 200, data: { labels: { [IP]: 'other-gateway' } } };
    };
    await loadClientLabels();
    showLabels({ [IP]: 'other-gateway' }, apiClient.getConnectionRevision() - 1);
    expect(render(createElement(ClientName, { clientIp: IP }))).not.toContain('other-gateway');
    respond = () => ({ status: 200, data: { labels: {} } });
    await loadClientLabels();
    expect(useClientLabelsStore.getState().labels).toEqual({});
  });

  test('a viewer never reaches the endpoint', async () => {
    signIn('viewer');
    await loadClientLabels();
    await expect(saveClientLabel(IP, 'x')).rejects.toThrow('Only the owner');
    await expect(clientLabelsApi.list()).rejects.toThrow('Viewer request denied');
    await expect(observabilityApi.getStorage()).rejects.toThrow('Viewer request denied');
    expect(calls).toHaveLength(0);
  });

  test('pages show the label with its address', () => {
    showLabels({ [IP]: 'ssrk-m4-pro' });
    const one = render(createElement(ClientNames, { ips: [IP], callerScope: SCOPE }));
    expect(one).toContain('ssrk-m4-pro');
    expect(one).toContain(IP);
    const both = render(createElement(ClientNames, { ips: [IP, '10.0.0.1'], callerScope: '' }));
    expect(both).toContain(`title="${IP}, 10.0.0.1"`);
    expect(both).toContain('ssrk-m4-pro, 10.0.0.1');
    const session = {
      id: 'k',
      sessionId: 'sess',
      parentSessionId: '',
      provider: 'claude',
      model: 'claude-opus-5-6',
      authId: 'a',
      callerScope: SCOPE,
      lastClientIp: IP,
      pendingAuthId: '',
      lastSeen: '',
      migrations: [],
    } as unknown as RoutingSession;
    const table = render(
      createElement(SessionsTable, {
        sessions: [session],
        accounts: [],
        clientIps: new Map(),
        now: 0,
        empty: '',
        onMove: async () => {},
      })
    );
    expect(table).toContain('<div>ssrk-m4-pro</div>');
    expect(table).toContain(`<div class="mono muted">${IP}</div>`);
    const usage = { requests: 2, errors: 0, input_tokens: 1, cache_read_tokens: 0 };
    const row = { ...usage, cache_write_tokens: 0, output_tokens: 1, reasoning_tokens: 0 };
    const stats = render(
      createElement(StatsView, {
        range: '7d',
        now: 0,
        custom: {},
        breakdown: {},
        clientFilterIgnored: false,
        onEditRates: () => {},
        onOpenLogs: () => {},
        summary: {
          enabled: true,
          bucket: 'day',
          totals: row,
          by_model: [],
          by_account: [],
          by_project: [],
          by_client: [{ ...row, client_ip: IP, caller_scope: SCOPE }],
          series: [],
          client_filters_supported: true,
          project_filters_supported: true,
        } as unknown as ObsSummary,
      })
    );
    expect(stats).toContain('ssrk-m4-pro</button>');
    expect(stats).toContain(`${IP} · key abcdef0123…`);
  });

  test('the editor offers clearing only for an existing label', () => {
    const editor = (labelKey: string, labels: Record<string, string>) =>
      render(
        createElement(LabelModal, {
          labelKey,
          labels,
          suggestions: ['10.0.0.9'],
          onClose: () => {},
          onSave: async () => {},
        })
      );
    expect(editor(IP, { [IP]: 'desk' })).toContain('value="desk"');
    expect(editor(IP, { [IP]: 'desk' })).toContain('Clear label');
    expect(editor(IP, {})).not.toContain('Clear label');
    expect(editor('', {})).toContain('<option value="10.0.0.9">');
  });
});

describe('SSE frames', () => {
  const STREAM =
    'event: ready\ndata: {"enabled":true}\n\n: keepalive\n\n' +
    'event: request\ndata: {"a":\ndata: 1}\n\nid: 4\ndata:bare\n\nevent: empty\n\n';
  const EXPECTED: SseFrame[] = [
    { event: 'ready', data: '{"enabled":true}' },
    { event: 'request', data: '{"a":\n1}' },
    { event: 'message', data: 'bare' },
  ];
  const parse = (chunks: string[]) => {
    const frames: SseFrame[] = [];
    const feed = createSseParser((frame) => frames.push(frame));
    chunks.forEach(feed);
    return frames;
  };
  test('events, multi-line data and comments', () => {
    expect(parse([STREAM])).toEqual(EXPECTED);
  });
  test('any chunk boundary and line ending gives the same frames', () => {
    for (const text of [STREAM, STREAM.replace(/\n/g, '\r\n'), STREAM.replace(/\n/g, '\r')]) {
      expect(parse([...text])).toEqual(EXPECTED);
      for (let i = 1; i < text.length; i++)
        expect(parse([text.slice(0, i), text.slice(i)])).toEqual(EXPECTED);
    }
  });
  test('an unfinished frame is not delivered', () => {
    expect(parse(['event: request\ndata: {}\n'])).toEqual([]);
  });
  test('unknown events and broken payloads are ignored', () => {
    expect(parseStreamEvent({ event: 'ready', data: '{}' })).toBeNull();
    expect(parseStreamEvent({ event: 'request', data: '{oops' })).toBeNull();
    expect(parseStreamEvent({ event: 'request', data: '[]' })).toBeNull();
    expect(parseStreamEvent({ event: 'quota_sample', data: '{"provider":"claude"}' })).toEqual({
      type: 'quota_sample',
      provider: 'claude',
    } as ObsStreamEvent);
  });
});

describe('stream subscription', () => {
  interface Opened {
    url: string;
    init: RequestInit;
    send: (text: string) => void;
    end: () => void;
  }
  let opened: Opened[] = [];
  let retries: number[] = [];
  let states: StreamState[] = [];
  let events: ObsStreamEvent[] = [];

  /** Answers every connection with `reply`, or with an open stream when it returns nothing. */
  const listen = (reply: () => Response | void = () => {}) => {
    opened = [];
    retries = [];
    states = [];
    events = [];
    // Retry waits run at once, but are recorded. The silence timer is left alone.
    globalThis.setTimeout = ((run: () => void, ms = 0) => {
      const isRetry = ms >= 2_000 && ms <= 10_000;
      if (isRetry) retries.push(ms);
      return realTimeout(run, isRetry ? 0 : ms);
    }) as typeof setTimeout;
    globalThis.fetch = (async (url: string, init: RequestInit) => {
      let sink!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: (c) => void (sink = c) });
      init.signal?.addEventListener('abort', () => {
        try {
          sink.error(new Error('aborted'));
        } catch {
          // Already closed.
        }
      });
      opened.push({
        url,
        init,
        send: (text) => sink.enqueue(new TextEncoder().encode(text)),
        end: () => sink.close(),
      });
      return reply() ?? new Response(body, { headers: { 'content-type': 'text/event-stream' } });
    }) as unknown as typeof fetch;
    return subscribeObservabilityStream({
      onEvent: (event) => events.push(event),
      onState: (state) => states.push(state),
    });
  };
  const READY = 'event: ready\ndata: {"enabled":true}\n\n';

  test('sends the key in the header only and delivers events', async () => {
    const stop = listen();
    await tick();
    expect(opened[0].url).toBe(`${BASE}/observability/history/stream`);
    expect(opened[0].url).not.toContain(KEY);
    expect(opened[0].init.headers).toMatchObject({
      Authorization: `Bearer ${KEY}`,
      Accept: 'text/event-stream',
    });
    opened[0].send(`${READY}: keepalive\n\nevent: request\ndata: {"request`);
    await tick();
    expect(states).toEqual(['connected']);
    expect(events).toEqual([]);
    opened[0].send('_id":"r1"}\n\n');
    await tick();
    expect(events).toMatchObject([{ type: 'request', request_id: 'r1' }]);
    stop();
    expect(opened[0].init.signal?.aborted).toBe(true);
    await tick(5);
    expect(opened).toHaveLength(1);
    expect(states).toEqual(['connected']);
  });

  test('reconnects after a drop with a bounded backoff', async () => {
    const stop = listen(() => (opened.length <= 5 ? new Response('', { status: 502 }) : undefined));
    await tick(60);
    expect(retries).toEqual([2_000, 4_000, 8_000, 10_000, 10_000]);
    opened[5].send(READY);
    await tick();
    expect(states.slice(-2)).toEqual(['reconnecting', 'connected']);
    opened[5].end();
    await tick(10);
    expect(states.slice(-1)).toEqual(['reconnecting']);
    expect(opened).toHaveLength(7);
    stop();
  });

  test('old, disabled and non-streaming gateways switch it off without retries', async () => {
    const replies = [
      () => new Response('', { status: 404 }),
      () => new Response('', { status: 403 }),
      () => Response.json({ enabled: false }, { status: 503 }),
      () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
    ];
    for (const reply of replies) {
      listen(reply);
      await tick(10);
      expect(states).toEqual(['off']);
      expect(opened).toHaveLength(1);
    }
    listen();
    await tick();
    opened[0].send('event: ready\ndata: {"enabled":false}\n\n');
    await tick(10);
    expect(states).toEqual(['off']);
    expect(opened).toHaveLength(1);
  });

  test('a new connection ends the stream', async () => {
    listen();
    await tick();
    opened[0].send(READY);
    await tick();
    signIn();
    expect(states).toEqual(['connected', 'off']);
    expect(opened[0].init.signal?.aborted).toBe(true);
    await tick(10);
    expect(opened).toHaveLength(1);
  });

  test('is refused for viewers and without a key', async () => {
    signIn('viewer');
    listen();
    expect(() => apiClient.streamRequest('/observability/history/stream')).toThrow(
      'Viewer request denied'
    );
    await tick();
    expect(states).toEqual(['off']);
    expect(opened).toHaveLength(0);
    signIn();
    useAuthStore.setState({ managementKey: '' });
    listen();
    await tick();
    expect(states).toEqual(['off']);
    expect(opened).toHaveLength(0);
  });
});

describe('event-driven refresh', () => {
  test('a burst refreshes once, then once more when the rows are written', async () => {
    let runs = 0;
    const refresher = createRefresher(async () => void runs++, 10, 40);
    for (let i = 0; i < 20; i++) refresher.notify();
    expect(runs).toBe(0);
    await tick(30);
    expect(runs).toBe(1);
    await tick(60);
    expect(runs).toBe(2);
    refresher.notify();
    refresher.stop();
    await tick(70);
    expect(runs).toBe(2);
  });
  test('refreshes never overlap and steady traffic still gets through', async () => {
    let active = 0;
    let peak = 0;
    let finished = 0;
    const refresher = createRefresher(
      async () => {
        peak = Math.max(peak, ++active);
        await tick(15);
        active -= 1;
        finished += 1;
      },
      5,
      10
    );
    for (let i = 0; i < 30; i++) {
      refresher.notify();
      await tick(4);
    }
    refresher.stop();
    expect(peak).toBe(1);
    expect(finished).toBeGreaterThan(1);
  });
  test('the tail says how it is updating', () => {
    expect(render(createElement(TailState, { streaming: true }))).toContain('Live · SSE');
    expect(render(createElement(TailState, { streaming: true }))).toContain('dot-ok');
    expect(render(createElement(TailState, { streaming: false }))).toContain('Polling every 5s');
  });
});

describe('storage view', () => {
  const MiB = 1024 ** 2;
  const health = async (extra: object = {}): Promise<ObsHealth> => {
    respond = () => ({ status: 200, data: { enabled: true, reachable: true, ...extra } });
    return observabilityApi.getHealth();
  };
  test('byte sizes', () => {
    expect([0, 1023, 1024, 1.5 * MiB, 128 * MiB, 2048 * MiB].map(formatBytes)).toEqual([
      '0 B',
      '1023 B',
      '1 KiB',
      '1.5 MiB',
      '128 MiB',
      '2 GiB',
    ]);
  });
  test('queue memory shows only when the gateway reports it', async () => {
    const detail = (h: ObsHealth) => render(createElement(HealthDetail, { health: h, now: 0 }));
    const old = await health();
    expect(old).not.toHaveProperty('queue_bytes');
    expect(detail(old)).not.toContain('Queue memory');
    const html = detail(await health({ queue_bytes: 0, queue_max_bytes: String(128 * MiB) }));
    expect(html).toContain('Queue memory');
    expect(html).toContain('0 B / 128 MiB');
  });
  test('lists tables, reading 64-bit numbers sent as strings', async () => {
    respond = () => ({
      status: 200,
      data: {
        enabled: true,
        database: 'cliproxy_obs',
        total_bytes: String(100 * MiB),
        tables: [
          {
            table: 'obs_requests',
            rows: '127500',
            bytes_on_disk: 98 * MiB,
            data_compressed_bytes: 100,
            data_uncompressed_bytes: 820,
            parts: 14,
          },
          { table: 'obs_empty' },
        ],
      },
    });
    const storage = await observabilityApi.getStorage();
    expect(calls[0].url).toBe(`${BASE}/observability/history/storage`);
    const html = render(createElement(StorageTables, { storage }));
    expect(html).toContain('Storage by table');
    expect(html).toContain('100 MiB on disk in cliproxy_obs');
    for (const cell of ['obs_requests', '127,500', '98 MiB', '820 B', '8.2×', '14', '—'])
      expect(html).toContain(`<td>${cell}</td>`);
  });
  test('404 and 503 mean unavailable, not broken', async () => {
    for (const [status, data] of [
      [404, {}],
      [503, { enabled: false }],
      [503, { enabled: true, error: 'query failed' }],
    ] as const) {
      respond = () => ({ status, data });
      expect(await observabilityApi.getStorage()).toMatchObject({ enabled: false, tables: [] });
    }
    respond = () => ({ status: 500, data: {} });
    await expect(observabilityApi.getStorage()).rejects.toThrow();
  });
  test('the tab stays calm while no table sizes are known', async () => {
    const value = { data: await health(), error: '', loading: false, reload: async () => {} };
    const html = render(
      createElement(HealthContext.Provider, { value }, createElement(ObservabilityTab))
    );
    expect(html).toContain('Connected');
    expect(html).not.toContain('Storage by table');
    expect(html).not.toContain('role="alert"');
  });
});

test('the viewer portal does not import labels or the stream', () => {
  const source = readFileSync('src/prox/ProxViewerPortal.tsx', 'utf8');
  expect(source).not.toMatch(/clientLabels|lib\/sse|ClientName|observability/);
});
