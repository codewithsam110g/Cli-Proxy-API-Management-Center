import { afterEach, describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { createElement, type ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createMemoryRouter, MemoryRouter, RouterProvider } from 'react-router-dom';
import { healthPill } from '@/prox/health';
import { ConversationModal, ConversationThread } from '@/prox/components/ConversationModal';
import { parseConversation, turnStart, type Block } from '@/prox/lib/conversation';
import { externalAccounts, splitWindowName } from '@/prox/lib/externalQuota';
import { orderSessions } from '@/prox/lib/routing';
import { fillSeries } from '@/prox/lib/ranges';
import { LiveView } from '@/prox/pages/LivePage';
import { ConversationTable, LogsPage } from '@/prox/pages/LogsPage';
import { StatsPage, StatsView } from '@/prox/pages/StatsPage';
import { ProxLoginPage } from '@/prox/ProxLoginPage';
import { ProxRoot } from '@/prox/ProxRoot';
import { ProxViewerPortal, ViewerStatus } from '@/prox/ProxViewerPortal';
import type {
  ObsQuotaSample,
  ObsRequest,
  ObsRequestRecord,
  ObsSession,
  ObsSummary,
} from '@/services/api/observability';
import type { PortalStatus } from '@/services/api/portal';
import { normalizeRoutingSnapshot } from '@/services/api/routingSessions';
import { useAuthStore } from '@/stores/useAuthStore';

const NOW = Date.parse('2026-12-25T12:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();
const render = (element: ReactElement) =>
  renderToStaticMarkup(createElement(MemoryRouter, null, element));
const renderAt = (path: string, element: ReactElement) =>
  renderToStaticMarkup(createElement(MemoryRouter, { initialEntries: [path] }, element));
const noop = () => {};

const viewer = {
  id: 'opaque',
  username: 'reader',
  role: 'viewer' as const,
  capabilities: ['status:read'],
};
afterEach(() =>
  // getInitialState is what server rendering reads.
  Object.assign(useAuthStore.getInitialState(), { isAuthenticated: false, principal: null })
);

test('sign-in offers both roles without legacy branding', () => {
  const html = render(createElement(ProxLoginPage));
  expect(html).toContain('prox');
  expect(html).toContain('Owner (Management key)');
  expect(html).toContain('Viewer (Portal)');
  expect(html).toContain('type="password"');
  expect(html).toContain('Remember on this device');
  expect(html).not.toMatch(/CLI ?Proxy/i);
});

describe('viewer portal', () => {
  const status: PortalStatus = {
    server_time: at(0),
    available: true,
    truncated: true,
    accounts: [
      {
        id: 'opaque-account-id',
        label: 'Team account',
        provider: 'claude',
        availability: 'quota_exhausted',
        model_count: 4,
        windows: [
          {
            kind: 'session',
            remaining_percent: 0,
            resets_at: at(90),
            observed_at: at(-60),
            freshness: 'stale',
          },
          {
            kind: 'weekly',
            remaining_percent: null,
            resets_at: null,
            observed_at: null,
            freshness: 'unknown',
          },
        ],
      },
    ],
  };
  test('separates 0% from unknown and marks stale and truncated data', () => {
    const html = render(createElement(ViewerStatus, { status, now: NOW }));
    expect(html).toContain('Team account');
    expect(html).toContain('0%');
    expect(html).toContain('resets in 1h 30m');
    expect(html).toContain('stale');
    expect(html.match(/Not checked yet/g)).toHaveLength(1);
    expect(html).toContain('Some accounts are not shown');
    expect(html).not.toContain('opaque-account-id');
  });
  test('every route renders only the portal for a viewer', () => {
    Object.assign(useAuthStore.getInitialState(), { isAuthenticated: true, principal: viewer });
    for (const path of ['/', '/live', '/logs', '/stats', '/accounts', '/config']) {
      const router = createMemoryRouter(
        [
          {
            path: '/',
            element: createElement(ProxRoot),
            children: [{ path: '*', element: createElement('p', null, 'OWNER PAGE') }],
          },
        ],
        { initialEntries: [path] }
      );
      const html = renderToStaticMarkup(createElement(RouterProvider, { router }));
      expect(html).toContain('Read-only viewer');
      expect(html).toContain('reader');
      expect(html).not.toContain('OWNER PAGE');
      expect(html).not.toContain('nav-link');
    }
  });
  test('a viewer without the status capability sees nothing', () => {
    Object.assign(useAuthStore.getInitialState(), {
      isAuthenticated: true,
      principal: { ...viewer, capabilities: [] },
    });
    expect(render(createElement(ProxViewerPortal))).toContain('Access denied');
  });
  test('its module imports no owner API', () => {
    const source = readFileSync('src/prox/ProxViewerPortal.tsx', 'utf8');
    const imports = [...source.matchAll(/from '(@\/services[^']*)'/g)].map((m) => m[1]);
    expect(imports).toEqual(['@/services/api/portal']);
    expect([...source.matchAll(/portalApi\.(\w+)/g)].map((m) => m[1])).toEqual(['status']);
  });
});

describe('Live', () => {
  const snapshot = normalizeRoutingSnapshot({
    enabled: true,
    quota_poll_interval_seconds: 300,
    accounts: [
      {
        id: 'acc-1',
        label: 'Main',
        provider: 'claude',
        observed_at: at(0),
        windows: [
          {
            kind: 'short',
            label: '5-hour',
            remaining_percent: 45,
            reset_at: at(180),
            reserve_percent: 5,
          },
        ],
      },
      { id: 'acc-2', label: 'Spare', provider: 'claude', windows: [] },
    ],
    sessions: [
      {
        id: 'k1',
        session_id: 'sess-parent',
        provider: 'claude',
        model: 'claude-opus-5-6',
        auth_id: 'acc-1',
        generation: 3,
        successes: 7,
        last_seen: at(-1),
        input_tokens: 100,
        cache_read_tokens: 80,
        pending_auth_id: 'acc-2',
      },
      {
        id: 'k2',
        session_id: 'sess-idle',
        provider: 'claude',
        auth_id: 'acc-1',
        last_seen: at(-300),
      },
    ],
  });
  const props = {
    snapshot,
    samples: {},
    historyNote: 'note',
    day: null,
    dayNote: 'ClickHouse off',
    clientIps: new Map([['sess-parent', '100.64.0.1']]),
    now: NOW,
    kind: 'short' as const,
    onKind: noop,
    busy: new Set<string>(),
    onRefresh: noop,
    onDrain: noop,
    onConfigure: noop,
    onMove: async () => {},
  };
  test('shows unknowns as unknown when there is no history', () => {
    const html = render(createElement(LiveView, props));
    expect(html).toContain('45%');
    expect(html).toContain('Not enough samples yet');
    expect(html).toContain('Quota not checked yet');
    expect(html).toContain('ClickHouse off');
    expect(html).toContain('Collecting samples');
    expect(html).not.toContain('g-projection');
    expect(html).not.toContain('g-observed');
  });
  test('draws the curve, pace, reserve and projection from samples', () => {
    const samples = {
      'short:acc-1': [0, 1, 2, 3, 4].map((i) => ({
        t: NOW - (120 - i * 30) * 60_000,
        remaining: 85 - i * 10,
      })),
    };
    const html = render(
      createElement(LiveView, { ...props, samples, day: { requests: 200, errors: 2 } })
    );
    for (const layer of ['g-observed', 'g-pace', 'g-reserve', 'g-projection'])
      expect(html).toContain(layer);
    expect(html).toContain('−20.0%/hr');
    expect(html).toContain('Hits 5% reserve in 2h 00m (before 3h 00m reset)');
    expect(html).toContain('99.0% success');
  });
  test('lists active sessions with IP, cache share and pending move', () => {
    const html = render(createElement(LiveView, props));
    expect(html).toContain('sess-parent');
    expect(html).not.toContain('sess-idle');
    expect(html).toContain('100.64.0.1');
    expect(html).toContain('80% cached');
    expect(html).toContain('Moving → Spare');
  });
  test('an empty gateway stays calm', () => {
    const html = render(
      createElement(LiveView, {
        ...props,
        snapshot: { ...snapshot, accounts: [], sessions: [] },
      })
    );
    expect(html).toContain('No routing accounts yet');
    expect(html).toContain('No conversations yet');
  });
  describe('external synced quota', () => {
    const sample = (over: Partial<ObsQuotaSample>): ObsQuotaSample => ({
      ts: at(-3),
      source: 'agy_sync',
      auth_id: 'agy-cli',
      account_label: 'Antigravity (agy CLI)',
      provider: 'antigravity',
      window_name: '5-hour',
      remaining_percent: 96,
      reset_at: at(240),
      quota_stopped: false,
      quota_exhausted: false,
      stop_reason: '',
      ...over,
    });
    const samples = [
      sample({}),
      sample({ ts: at(-8), remaining_percent: 99 }),
      sample({ window_name: 'weekly', remaining_percent: 49, reset_at: at(4000) }),
    ];
    test('window names give a length and a pool', () => {
      const HOUR = 3_600_000;
      expect(splitWindowName('5-hour', NaN)).toEqual({ kind: 'short', pool: '' });
      expect(splitWindowName('weekly', NaN)).toEqual({ kind: 'long', pool: '' });
      expect(splitWindowName('gemini-5h', NaN)).toEqual({ kind: 'short', pool: 'gemini' });
      expect(splitWindowName('3p_weekly', NaN)).toEqual({ kind: 'long', pool: '3p' });
      expect(splitWindowName('Gemini Models (Weekly Limit Remaining)', NaN)).toEqual({
        kind: 'long',
        pool: 'Gemini Models',
      });
      expect(splitWindowName('gemini-4-neon', 90 * HOUR)).toEqual({
        kind: 'long',
        pool: 'gemini-4-neon',
      });
      expect(splitWindowName('gemini-4-neon', NaN).kind).toBe('short');
    });
    test('uses the newest sample per window and separates pools', () => {
      const [account] = externalAccounts(samples, snapshot.accounts, NOW);
      expect(account).toMatchObject({ id: 'agy-cli', authId: 'agy-cli', observedAt: at(-3) });
      expect(account.windows.map((w) => [w.kind, w.remainingPercent])).toEqual([
        ['short', 96],
        ['long', 49],
      ]);
      const pools = externalAccounts(
        [sample({ window_name: 'Gemini 5-hour' }), sample({ window_name: 'Claude 5-hour' })],
        [],
        NOW
      );
      expect(pools.map((p) => p.label)).toEqual([
        'Antigravity (agy CLI) · Claude',
        'Antigravity (agy CLI) · Gemini',
      ]);
      expect(new Set(pools.map((p) => p.id)).size).toBe(2);
    });
    test('skips routed accounts and credentials removed from the gateway', () => {
      expect(
        externalAccounts(
          [sample({ auth_id: 'acc-1' }), sample({ auth_id: 'deleted', source: 'live' })],
          snapshot.accounts,
          NOW
        )
      ).toEqual([]);
    });
    test('a reading from before the reset is unknown now', () => {
      const external = externalAccounts([sample({ reset_at: at(-1) })], [], NOW);
      expect(external[0].windows[0].remainingPercent).toBeNull();
      expect(render(createElement(LiveView, { ...props, external }))).toContain(
        'Waiting for the next sync'
      );
    });
    test('renders next to the gateway accounts, read-only and outside their totals', () => {
      const external = externalAccounts(samples, snapshot.accounts, NOW);
      const html = render(createElement(LiveView, { ...props, external }));
      const panel = html.match(
        /<article[^>]*aria-label="Antigravity \(agy CLI\)".*?<\/article>/s
      )?.[0];
      expect(panel).toContain('Synced via agy CLI');
      expect(panel).toContain('96%');
      for (const control of ['Drain', 'Configure', 'Refresh']) expect(panel).not.toContain(control);
      expect(html).toContain('Configure');
      expect(html).toContain('2 / 2');
      expect(html).not.toContain('<option value="agy-cli"');
    });
    test('shows without any gateway account', () => {
      const html = render(
        createElement(LiveView, {
          ...props,
          snapshot: { ...snapshot, accounts: [], sessions: [] },
          external: externalAccounts(samples, [], NOW),
        })
      );
      expect(html).toContain('No routing accounts yet');
      expect(html).toContain('Synced via agy CLI');
    });
  });
  test('nests subagents and never loses sessions to parent cycles', () => {
    const [base] = snapshot.sessions;
    const make = (id: string, parent: string) => ({
      ...base,
      id,
      sessionId: id,
      parentSessionId: parent,
    });
    const rows = orderSessions([
      make('child', 'root'),
      make('root', ''),
      make('x', 'y'),
      make('y', 'x'),
    ]);
    expect(rows.map((r) => [r.session.id, r.nested]).slice(0, 2)).toEqual([
      ['root', false],
      ['child', true],
    ]);
    expect(rows).toHaveLength(4);
  });
});

describe('Stats', () => {
  const zero = {
    requests: 0,
    errors: 0,
    input_tokens: 0,
    cache_read_tokens: 0,
    cache_write_tokens: 0,
    output_tokens: 0,
    reasoning_tokens: 0,
    cache_hit_ratio: 0,
    avg_latency_ms: 0,
    avg_ttft_ms: 0,
  };
  const summary = (over: Partial<ObsSummary> = {}): ObsSummary => ({
    enabled: true,
    bucket: 'day',
    totals: { ...zero, p50_latency_ms: 0, p95_latency_ms: 0, p50_ttft_ms: 0, p95_ttft_ms: 0 },
    by_model: [],
    by_account: [],
    by_client: [],
    by_project: [],
    series: [],
    client_filters_supported: true,
    project_filters_supported: true,
    ...over,
  });
  const props = {
    range: '7d' as const,
    now: NOW,
    custom: {},
    breakdown: {},
    clientFilterIgnored: false,
    onEditRates: noop,
    onOpenLogs: noop,
  };
  test('empty window', () => {
    const html = render(createElement(StatsView, { ...props, summary: summary() }));
    expect(html).toContain('No requests in this window');
    expect(html).not.toContain('NaN');
    expect(html).toContain('— cache read ratio');
  });
  test('populated window: value, savings, ranking and unknown prices', () => {
    const usage = {
      ...zero,
      requests: 100,
      errors: 1,
      input_tokens: 10_000_000,
      cache_read_tokens: 8_000_000,
      cache_write_tokens: 1_000_000,
      output_tokens: 500_000,
    };
    const html = render(
      createElement(StatsView, {
        ...props,
        breakdown: {
          'account:acc-1': [{ ...usage, model: 'claude-opus-5-6', provider: 'claude' }],
        },
        summary: summary({
          totals: {
            ...usage,
            p50_latency_ms: 0,
            p95_latency_ms: 0,
            p50_ttft_ms: 0,
            p95_ttft_ms: 1340,
          },
          by_model: [
            { ...usage, model: 'claude-opus-5-6', provider: 'claude' },
            { ...usage, model: 'mystery-9', provider: 'other' },
          ],
          by_account: [{ ...usage, auth_id: 'acc-1', account_label: 'Main', provider: 'claude' }],
          by_client: [{ ...usage, client_ip: '100.64.0.1', caller_scope: 's' }],
          series: [{ ...usage, bucket: '2026-12-25T00:00:00Z', p95_ttft_ms: 900 }],
        }),
      })
    );
    expect(html).toContain('$20.60');
    expect(html).toContain('$29.40');
    expect(html).toContain('80.0% cache read ratio');
    expect(html).toContain('10.5M');
    expect(html).toContain('99.0% success · p95 TTFT 1.34s');
    expect(html).toContain('No reference price for mystery-9');
    expect(html).toContain('no rate');
    expect(html).toContain('100.64.0.1');
  });
  test('ranks projects and shows local models as free', () => {
    const usage = { ...zero, requests: 4, input_tokens: 1_000_000, output_tokens: 1000 };
    const local = { ...usage, model: 'qwen4-35b-a3b', provider: 'opencode' };
    const html = render(
      createElement(StatsView, {
        ...props,
        breakdown: {
          'project:CLIProxyAPI': [{ ...usage, model: 'claude-opus-5-6', provider: 'claude' }],
          'project:local-lab': [local],
        },
        summary: summary({
          by_model: [local],
          by_project: [
            { ...usage, project: 'CLIProxyAPI' },
            { ...usage, project: 'local-lab' },
          ],
        }),
      })
    );
    expect(html).toContain('Projects ranking');
    expect(html).toContain('CLIProxyAPI');
    expect(html).toContain('$4.02');
    // The model row and the project that only ran local models.
    expect(html.match(/Local \(\$0\)/g)).toHaveLength(2);
    expect(html).not.toContain('No reference price');
    expect(html).not.toContain('no rate');
  });
  test('says so when the gateway cannot filter or report projects', () => {
    const html = render(
      createElement(StatsView, {
        ...props,
        projectFilterIgnored: true,
        summary: summary({ project_filters_supported: false }),
      })
    );
    expect(html).toContain('these numbers cover every project');
    expect(html).toContain('This gateway does not report projects yet');
  });
  test('the page offers the project filter and the local source', () => {
    const html = renderAt('/stats?project=CLIProxyAPI', createElement(StatsPage));
    expect(html).toContain('All projects');
    expect(html).toContain('<option value="CLIProxyAPI" selected="">');
    expect(html).toContain('T3 / Local');
  });
  test('says so when the gateway ignored the client filter', () => {
    const html = render(
      createElement(StatsView, { ...props, summary: summary(), clientFilterIgnored: true })
    );
    expect(html).toContain('these numbers cover everyone');
  });
  test('gaps in the series stay visible', () => {
    const slots = fillSeries([{ bucket: '2026-12-23T00:00:00Z' }], 'day', '7d', NOW);
    expect(slots).toHaveLength(8);
    expect(slots.filter((s) => s.point)).toHaveLength(1);
  });
});

describe('Logs', () => {
  const current = (path: string) =>
    renderAt(path, createElement(LogsPage)).match(/aria-current="page">([^<]*)</)?.[1];
  test('conversations come first and are the default', () => {
    const html = renderAt('/logs', createElement(LogsPage));
    const tabs = [...html.matchAll(/class="subtab(?: active)?"[^>]*>([^<]*)</g)].map((m) => m[1]);
    expect(tabs).toEqual(['Conversations', 'Requests', 'Quota &amp; Moves']);
    expect(current('/logs')).toBe('Conversations');
    expect(html).toContain('All projects');
    expect(html).toContain('T3 / Local');
    expect(html).not.toContain('<dialog');
  });
  test('deep links open the matching view', () => {
    expect(current('/logs?tab=requests')).toBe('Requests');
    expect(current('/logs?tab=quota')).toBe('Quota &amp; Moves');
    expect(current('/logs?id=req-123')).toBe('Requests');
    expect(renderAt('/logs?id=req-123', createElement(LogsPage))).toContain('Turn inspector</h2>');
    expect(current('/logs?session_id=sess-1')).toBe('Conversations');
    expect(renderAt('/logs?session_id=sess-1', createElement(LogsPage))).toContain(
      'Conversation</h2>'
    );
    // The requests view keeps the session as a plain filter.
    const raw = renderAt('/logs?tab=requests&session_id=sess-1', createElement(LogsPage));
    expect(raw).not.toContain('<dialog');
    expect(raw).toContain('Show all sessions');
  });
  test('the conversations table has a project column', () => {
    const session = {
      session_id: 'sess-1',
      project: 'CLIProxyAPI',
      parent_session_id: '',
      caller_scope: '',
      client_ips: [],
      models: ['claude-opus-5-6'],
      auth_ids: ['acc-1'],
      request_count: 3,
      error_count: 0,
      input_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      output_tokens: 0,
      last_user_preview: 'fix it',
      last_ts: at(-5),
    } as unknown as ObsSession;
    const html = render(
      createElement(ConversationTable, {
        sessions: [session, { ...session, session_id: 'sess-2', project: '' }],
        empty: '',
        now: NOW,
        accountName: () => 'Main',
        onOpen: noop,
      })
    );
    expect(html).toContain('<th>Project</th><th>Session</th>');
    expect(html).toContain('<td><span class="pill pill-muted">CLIProxyAPI</span></td>');
    expect(html).toContain('<td>—</td>');
  });
});

describe('conversation thread', () => {
  const turn = (id: string, over: Partial<ObsRequest> = {}) =>
    ({
      request_id: id,
      ts: at(0),
      source: 'live',
      project: 'CLIProxyAPI',
      provider: 'claude',
      auth_id: 'acc-1',
      account_label: '',
      requested_model: '',
      serving_model: 'claude-opus-5-6',
      status_code: 200,
      latency_ms: 1200,
      input_tokens: 1000,
      cache_read_tokens: 500,
      cache_write_tokens: 0,
      output_tokens: 100,
      reasoning_tokens: 0,
      user_preview: `ask ${id}`,
      assistant_preview: `answer ${id}`,
      ...over,
    }) as ObsRequest;
  const thread = (turns: ObsRequest[], total = turns.length) =>
    render(
      createElement(ConversationThread, {
        thread: { enabled: true, turns, total, session: null },
        accountName: () => 'Main',
        onInspect: noop,
      })
    );
  test('the modal names the session and links to its raw requests', () => {
    const html = render(
      createElement(ConversationModal, {
        sessionId: 'sess-1',
        accountName: String,
        onClose: noop,
        onRequests: noop,
        onInspect: noop,
      })
    );
    expect(html).toContain('max-width:920px');
    expect(html).toContain('sess-1');
    expect(html).toContain('View raw requests');
  });
  test('reads in order with only the newest turn open', () => {
    const html = thread([turn('one'), turn('two')]);
    expect(html.indexOf('#1')).toBeLessThan(html.indexOf('#2'));
    expect(html).toContain('ask one');
    expect([...html.matchAll(/aria-expanded="(\w+)"/g)].map((m) => m[1])).toEqual([
      'false',
      'true',
    ]);
    expect(html).toContain('Loading turn…');
    expect(html).toContain('2 turns · 2.2k tokens · 50% cached');
    expect(html).toContain('CLIProxyAPI');
    expect(html).toContain('Main');
  });
  test('says when older turns are not listed and keeps their numbering', () => {
    const html = thread([turn('a'), turn('b')], 250);
    expect(html).toContain('Showing the latest 2 of 250 turns');
    expect(html).toContain('tokens of the latest 2 turns');
    expect(html).toContain('#249');
    expect(html).toContain('#250');
  });
  test('imported usage is a calm token timeline', () => {
    const over = { source: 't3_import', user_preview: '', assistant_preview: '' };
    const html = thread([turn('a', over), turn('b', over)]);
    expect(html).toContain('Imported usage history — token &amp; model metrics only');
    expect(html).not.toContain('aria-expanded');
    expect(html.match(/1.1k tokens · 50% cached/g)).toHaveLength(2);
  });
  test('a mixed session opens its newest turn that has text', () => {
    const html = thread([
      turn('a'),
      turn('b', { source: 'agy_sync', user_preview: '', assistant_preview: '' }),
    ]);
    expect(html).not.toContain('Imported usage history');
    expect(html.match(/aria-expanded="true"/g)).toHaveLength(1);
  });
  test('a turn starts after the previous answer', () => {
    const roles = (...list: string[]) =>
      list.map((role): Block => ({ role, kind: 'text', text: '' }));
    expect(turnStart(roles('user'))).toBe(0);
    expect(turnStart(roles('user', 'assistant', 'tool', 'user'))).toBe(2);
    expect(turnStart(roles('user', 'model', 'user'))).toBe(2);
    expect(turnStart(roles('user', 'assistant', 'user', 'assistant'))).toBe(2);
    expect(turnStart([])).toBe(0);
  });
});

test('health indicator wording', () => {
  const health = { enabled: true, reachable: true, storage_paused: false } as never;
  const pill = (over: object, error = '') =>
    healthPill({ data: { ...(health as object), ...over } as never, error });
  const GiB = 1024 ** 3;
  expect(pill({ db_bytes_used: 1.84 * GiB, max_disk_bytes: 16 * GiB })).toBe('1.84 / 16 GiB');
  expect(pill({ enabled: false })).toBe('Obs off');
  expect(pill({ storage_paused: true })).toBe('Paused');
  expect(pill({ reachable: false })).toBe('Unreachable');
  expect(healthPill({ data: null, error: 'x' })).toBe('Status unavailable');
});

describe('conversation parsing', () => {
  const parse = (over: Partial<ObsRequestRecord>) =>
    parseConversation({
      system_prompt: '',
      messages_json: '',
      response_text: '',
      response_thinking: '',
      response_tool_calls_json: '',
      ...over,
    } as ObsRequestRecord);
  test('Claude, OpenAI chat, Responses and Gemini shapes', () => {
    const kinds = (messages: unknown) =>
      parse({ messages_json: JSON.stringify(messages) }).history.map((b) => [b.kind, b.text]);
    expect(
      kinds([
        { role: 'user', content: 'hi' },
        {
          role: 'assistant',
          content: [
            { type: 'thinking', thinking: 'hm' },
            { type: 'tool_use', name: 'ls', input: {} },
          ],
        },
        { role: 'user', content: [{ type: 'tool_result', content: 'ok' }] },
      ])
    ).toEqual([
      ['text', 'hi'],
      ['thinking', 'hm'],
      ['tool_call', '{}'],
      ['tool_result', 'ok'],
    ]);
    expect(
      kinds([
        { role: 'system', content: 'hidden: shown separately' },
        { role: 'assistant', content: null, tool_calls: [{ function: { arguments: '{"a":1}' } }] },
        { role: 'tool', content: 'done' },
      ])
    ).toEqual([
      ['tool_call', '{\n  "a": 1\n}'],
      ['tool_result', 'done'],
    ]);
    expect(
      kinds([
        { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'q' }] },
        { type: 'function_call_output', output: 'r' },
      ])
    ).toEqual([
      ['text', 'q'],
      ['tool_result', 'r'],
    ]);
    expect(kinds([{ role: 'model', parts: [{ text: 'g' }] }])).toEqual([['text', 'g']]);
  });
  test('a truncated capture falls back to raw text', () => {
    const result = parse({ messages_json: '[{"role":"user","content":"cut', response_text: 'a' });
    expect(result.unparsed).toContain('cut');
    expect(result.response).toHaveLength(1);
  });
});

test('the entry points mount only prox', () => {
  const html = readFileSync('index.html', 'utf8');
  expect(html).toContain('<title>prox</title>');
  const entries = readFileSync('src/main.tsx', 'utf8') + readFileSync('src/App.tsx', 'utf8');
  for (const [, path] of entries.matchAll(/from '(@\/[^']+)'|import '(@\/[^']+)'/g))
    if (path) expect(path).toStartWith('@/prox/');
  const files = readdirSync('src/prox', { recursive: true, encoding: 'utf8' }).filter((f) =>
    /\.tsx?$/.test(f)
  );
  for (const file of files) {
    const source = readFileSync(`src/prox/${file}`, 'utf8');
    expect(source).not.toMatch(/from '@\/(components|pages|router|i18n|hooks|styles)\b/);
    expect(source).not.toMatch(/tanuh/i);
  }
});
