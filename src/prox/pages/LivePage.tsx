import { useCallback, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  OBS_MAX_LIMIT,
  observabilityApi,
  type ObsStreamEventType,
} from '@/services/api/observability';
import {
  routingSessionsApi,
  type RoutingAccount,
  type RoutingSession,
  type RoutingSnapshot,
} from '@/services/api/routingSessions';
import { runAction } from '../actions';
import { AccountForecastPanel } from '../components/AccountForecastPanel';
import { SessionsTable } from '../components/SessionsTable';
import { healthState, useHealth } from '../health';
import { mapLimited, useNow, useResource } from '../hooks';
import { clientText, useClientLabels } from '../lib/clientLabels';
import { formatCount, formatRatio } from '../lib/format';
import { externalAccounts, type ExternalAccount } from '../lib/externalQuota';
import { averageBurn, type QuotaPoint } from '../lib/quotaForecast';
import {
  accountForecast,
  accountWindow,
  loadWindowSamples,
  type WindowRef,
} from '../lib/quotaHistory';
import { accountState, isActiveSession } from '../lib/routing';
import { useObservabilityStream, useStreamRefresh } from '../lib/sse';
import { Kpi, Notice, SectionHead, Segmented } from '../ui';

type WindowKind = 'short' | 'long';
type SampleMap = Record<string, QuotaPoint[]>;
export interface DaySummary {
  requests: number;
  errors: number;
}
/** `key` differs from the account ID for external accounts with several pools. */
type WantedWindow = WindowRef & { key: string };
const HISTORY_POLL_MS = 120_000;
const DAY_MS = 86_400_000;
const STREAM_DEBOUNCE_MS = 1_000;
const LIVE_EVENTS: readonly ObsStreamEventType[] = ['request', 'route_event', 'quota_sample'];
const NO_EXTERNAL: ExternalAccount[] = [];

const sampleKey = (account: RoutingAccount, kind: WindowKind) => `${kind}:${account.id}`;

export function LivePage() {
  const navigate = useNavigate();
  const now = useNow();
  const [kind, setKind] = useState<WindowKind>('short');
  const [busy, setBusy] = useState<Set<string>>(new Set());
  const health = useHealth();
  const obsState = healthState(health);
  const obsOn = obsState === 'ok' || obsState === 'paused';

  const snapshot = useResource(
    useCallback(() => routingSessionsApi.list(), []),
    { pollMs: 30_000 }
  );
  const accounts = snapshot.data?.accounts;
  // Newest rows come first, so one page names every pool the local sync still reports.
  const synced = useResource(
    useCallback(async () => {
      const quota = await observabilityApi.listQuota({
        source: 'agy_sync',
        from: new Date(Date.now() - 7 * DAY_MS).toISOString(),
        limit: OBS_MAX_LIMIT,
      });
      return quota.samples;
    }, []),
    { pollMs: HISTORY_POLL_MS, enabled: obsOn }
  );
  const external = useMemo(
    () => (accounts && synced.data ? externalAccounts(synced.data, accounts, now) : NO_EXTERNAL),
    [accounts, synced.data, now]
  );
  // History only depends on which windows exist, not on every 30 s snapshot.
  const windowsKey = JSON.stringify(
    [
      ...(accounts ?? []).map((account) => ({ account, authId: account.id })),
      ...external.map((account) => ({ account, authId: account.authId })),
    ].flatMap(({ account, authId }) =>
      account.windows.map(
        (w): WantedWindow => ({
          key: sampleKey(account, w.kind),
          accountId: authId,
          kind: w.kind,
          label: w.label,
        })
      )
    )
  );
  const history = useResource(
    useCallback(async (): Promise<SampleMap> => {
      const wanted = JSON.parse(windowsKey) as WantedWindow[];
      const results = await mapLimited(wanted, 4, (w) => loadWindowSamples(w, Date.now()));
      if (wanted.length && results.every((r) => r === null))
        throw new Error('Quota history could not be read');
      return Object.fromEntries(wanted.map((w, i) => [w.key, results[i] ?? []]));
    }, [windowsKey]),
    { pollMs: HISTORY_POLL_MS, enabled: obsOn && windowsKey !== '[]' }
  );
  const day = useResource(
    useCallback(async () => {
      const from = new Date(Date.now() - DAY_MS).toISOString();
      const [summary, recent] = await Promise.all([
        observabilityApi.getSummary({ from, bucket: 'hour' }),
        observabilityApi.listRequests({ from, limit: OBS_MAX_LIMIT }),
      ]);
      const ips = new Map<string, string>();
      // Newest first: keep the latest IP per session.
      for (const r of recent.requests)
        if (r.client_ip && !ips.has(r.session_id)) ips.set(r.session_id, r.client_ip);
      return { totals: summary.enabled ? summary.totals : null, ips };
    }, []),
    { pollMs: HISTORY_POLL_MS, enabled: obsOn }
  );

  // Polling above stays on as the safety net; the stream only makes changes show sooner.
  const stream = useObservabilityStream(obsOn);
  const { reload: reloadSnapshot } = snapshot;
  const { reload: reloadSynced } = synced;
  const { reload: reloadDay } = day;
  useStreamRefresh(
    stream,
    LIVE_EVENTS,
    useCallback(
      () => Promise.all([reloadSnapshot(), reloadSynced(), reloadDay()]),
      [reloadSnapshot, reloadSynced, reloadDay]
    ),
    STREAM_DEBOUNCE_MS
  );

  const act = async (key: string, action: () => Promise<unknown>, ok: string, fail: string) => {
    setBusy((prev) => new Set(prev).add(key));
    if (await runAction(action, ok, fail)) {
      void snapshot.reload();
      if (obsOn) void history.reload();
    }
    setBusy((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
  };

  if (!snapshot.data)
    return snapshot.error ? (
      <Notice tone="err" title="Could not load live routing">
        {snapshot.error}{' '}
        <button className="link" type="button" onClick={() => void snapshot.reload()}>
          Try again
        </button>
      </Notice>
    ) : (
      <p className="muted">Loading live status…</p>
    );

  return (
    <LiveView
      snapshot={snapshot.data}
      external={external}
      refreshError={snapshot.error}
      streaming={stream.state === 'connected'}
      samples={history.data ?? {}}
      historyNote={
        obsState === 'off'
          ? 'ClickHouse observability disabled: only the current reading is shown'
          : history.error
            ? 'Quota history unavailable: only the current reading is shown'
            : 'Observed curve · dashed burn projection · dotted even pace'
      }
      day={day.data?.totals ?? null}
      dayNote={obsState === 'off' ? 'ClickHouse off' : day.error ? 'History unavailable' : ''}
      clientIps={day.data?.ips ?? new Map()}
      now={now}
      kind={kind}
      onKind={setKind}
      busy={busy}
      onRefresh={(account) =>
        void act(
          account?.id ?? '*',
          () => routingSessionsApi.refreshQuota(account?.id),
          account ? `Quota refreshed for ${account.label || account.id}` : 'Quotas refreshed',
          'Quota refresh failed'
        )
      }
      onDrain={(account) =>
        void act(
          account.id,
          () => routingSessionsApi.drain(account.id, !account.draining),
          `${account.label || account.id} ${account.draining ? 'resumed' : 'is draining'}`,
          'Change failed'
        )
      }
      onConfigure={(account) =>
        navigate(`/accounts?${new URLSearchParams({ configure: account.id })}`)
      }
      onMove={(session, authId) =>
        act(
          `move:${session.id}`,
          () => routingSessionsApi.move(session.id, authId, session.generation),
          'Move queued: it applies on the next safe turn',
          'Move failed'
        )
      }
    />
  );
}

export function LiveView({
  snapshot,
  external = NO_EXTERNAL,
  refreshError = '',
  streaming = false,
  samples,
  historyNote,
  day,
  dayNote,
  clientIps,
  now,
  kind,
  onKind,
  busy,
  onRefresh,
  onDrain,
  onConfigure,
  onMove,
}: {
  snapshot: RoutingSnapshot;
  /** Accounts the gateway does not route to; shown read-only and left out of its totals. */
  external?: ExternalAccount[];
  refreshError?: string;
  /** The event stream is connected, so changes show within seconds. */
  streaming?: boolean;
  samples: SampleMap;
  historyNote: string;
  /** null = unknown or switched off. */
  day: DaySummary | null;
  dayNote: string;
  clientIps: Map<string, string>;
  now: number;
  kind: WindowKind;
  onKind: (kind: WindowKind) => void;
  busy: Set<string>;
  onRefresh: (account?: RoutingAccount) => void;
  onDrain: (account: RoutingAccount) => void;
  onConfigure: (account: RoutingAccount) => void;
  onMove: (session: RoutingSession, authId: string) => Promise<unknown>;
}) {
  const { accounts, sessions } = snapshot;
  const [query, setQuery] = useState('');
  const [client, setClient] = useState('');
  const [accountId, setAccountId] = useState('');
  const [showIdle, setShowIdle] = useState(false);
  const { displayClient } = useClientLabels();

  const forecastFor = (account: RoutingAccount, windowKind: WindowKind) => {
    const window = accountWindow(account, windowKind);
    return window
      ? accountForecast(account, window, samples[sampleKey(account, windowKind)] ?? [], now)
      : null;
  };
  const windowNameOf = (account: RoutingAccount) =>
    accountWindow(account, kind)?.label || (kind === 'short' ? '5-hour' : 'weekly');
  const active = sessions.filter((s) => isActiveSession(s, now));
  const holding = new Set(active.map((s) => s.authId)).size;
  const burn = averageBurn(
    accounts.filter((a) => !a.disabled).map((a) => forecastFor(a, 'short')?.burnPerHour ?? null)
  );
  const states = accounts.map(accountState);
  const count = (state: string) => states.filter((s) => s === state).length;
  const notReady = [
    [count('reserve'), 'in reserve'],
    [count('draining'), 'draining'],
    [count('exhausted'), 'exhausted'],
    [count('disabled'), 'disabled'],
  ]
    .filter(([n]) => n)
    .map(([n, label]) => `${n} ${label}`)
    .join(' · ');

  const ipOf = useCallback(
    (s: RoutingSession) => s.lastClientIp || clientIps.get(s.sessionId) || '',
    [clientIps]
  );
  const clients = useMemo(() => {
    const options = new Map<string, string>();
    for (const s of sessions) {
      const ip = ipOf(s);
      if (ip) options.set(`ip:${ip}`, clientText(displayClient(ip)));
      if (s.callerScope)
        options.set(`scope:${s.callerScope}`, clientText(displayClient('', s.callerScope)));
    }
    return [...options];
  }, [sessions, ipOf, displayClient]);
  const needle = query.trim().toLowerCase();
  const shown = (showIdle ? sessions : active).filter(
    (s) =>
      (!needle ||
        [
          s.sessionId,
          s.model,
          s.callerScope,
          ipOf(s),
          displayClient(ipOf(s), s.callerScope).primary,
        ].some((v) => v.toLowerCase().includes(needle))) &&
      (!client || client === `ip:${ipOf(s)}` || client === `scope:${s.callerScope}`) &&
      (!accountId || s.authId === accountId)
  );
  const idle = sessions.length - active.length;

  return (
    <>
      {refreshError && (
        <Notice tone="warn">Live status could not be refreshed: {refreshError}</Notice>
      )}
      {!snapshot.enabled && (
        <Notice tone="warn" title="Session routing is off">
          Set routing.strategy to session-balanced in Config to pin conversations and track quota.
        </Notice>
      )}
      {snapshot.stateError && (
        <Notice tone="err" title="Routing state problem">
          {snapshot.stateError}
        </Notice>
      )}
      <div className="hero-kpis">
        <Kpi
          label="Active conversations"
          value={formatCount(active.length)}
          sub={
            active.length
              ? `on ${holding} account${holding === 1 ? '' : 's'} · ${idle} idle`
              : `${idle} idle`
          }
        />
        <Kpi
          label="Burn rate (avg)"
          value={burn === null ? '—' : burn === 0 ? 'Idle' : `${burn.toFixed(1)}%/hr`}
          sub={burn === null ? 'Collecting samples' : 'across burning 5-hour windows'}
        />
        <Kpi
          label="Accounts ready"
          value={`${count('ready')} / ${accounts.length}`}
          sub={notReady || (accounts.length ? 'all available' : 'no accounts')}
        />
        <Kpi
          label="Requests (24h)"
          value={day ? formatCount(day.requests) : '—'}
          sub={
            day
              ? day.requests
                ? `${formatRatio(1 - day.errors / day.requests)} success`
                : 'none recorded'
              : dayNote || 'Loading…'
          }
        />
      </div>

      <section>
        <SectionHead title="Quota burn & runway forecast" sub={historyNote}>
          {streaming && (
            <span className="live-state" title="Updates arrive as they happen">
              <span className="dot dot-ok" /> Live
            </span>
          )}
          {snapshot.quotaPollIntervalSeconds > 0 && (
            <span className="sec-sub">
              Auto-checks every {Math.max(1, Math.round(snapshot.quotaPollIntervalSeconds / 60))}m
            </span>
          )}
          <Segmented<WindowKind>
            label="Quota window"
            value={kind}
            options={[
              { value: 'short', label: '5h window' },
              { value: 'long', label: '7d window' },
            ]}
            onChange={onKind}
          />
          <button
            className="btn-primary"
            type="button"
            disabled={busy.has('*') || !accounts.length}
            onClick={() => onRefresh()}
          >
            {busy.has('*') ? 'Refreshing…' : 'Refresh quota'}
          </button>
        </SectionHead>
        {accounts.length === 0 && (
          <Notice>No routing accounts yet. Connect one on the Accounts page.</Notice>
        )}
        {accounts.length + external.length > 0 && (
          <div className="forecast-grid">
            {accounts.map((account) => {
              const otherKind: WindowKind = kind === 'short' ? 'long' : 'short';
              return (
                <AccountForecastPanel
                  key={account.id}
                  account={account}
                  active={active.filter((s) => s.authId === account.id).length}
                  forecast={forecastFor(account, kind)}
                  secondaryForecast={forecastFor(account, otherKind)}
                  windowName={windowNameOf(account)}
                  secondaryTag={otherKind === 'long' ? '7d' : '5h'}
                  now={now}
                  busy={busy.has(account.id) || busy.has('*')}
                  onFlipWindow={() => onKind(otherKind)}
                  onDrain={() => onDrain(account)}
                  onRefresh={() => onRefresh(account)}
                  onConfigure={() => onConfigure(account)}
                />
              );
            })}
            {external.map((account) => {
              const otherKind: WindowKind = kind === 'short' ? 'long' : 'short';
              return (
                <AccountForecastPanel
                  key={`external:${account.id}`}
                  account={account}
                  active={0}
                  forecast={forecastFor(account, kind)}
                  secondaryForecast={forecastFor(account, otherKind)}
                  windowName={windowNameOf(account)}
                  secondaryTag={otherKind === 'long' ? '7d' : '5h'}
                  now={now}
                  syncedVia="agy CLI"
                  onFlipWindow={() => onKind(otherKind)}
                />
              );
            })}
          </div>
        )}
      </section>

      <section className="divided">
        <SectionHead
          title="Conversations happening now"
          sub="A move applies on the session's next safe turn"
        >
          <input
            className="ctrl search"
            type="search"
            aria-label="Search sessions"
            placeholder="Session, model or user"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select
            className="ctrl"
            aria-label="Filter by user or IP"
            value={client}
            onChange={(e) => setClient(e.target.value)}
          >
            <option value="">All users / IPs</option>
            {clients.map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
          <select
            className="ctrl"
            aria-label="Filter by account"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            <option value="">All accounts</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label || a.id}
              </option>
            ))}
          </select>
          <label className="check">
            <input
              type="checkbox"
              checked={showIdle}
              onChange={(e) => setShowIdle(e.target.checked)}
            />
            Show idle
          </label>
        </SectionHead>
        <SessionsTable
          sessions={shown}
          accounts={accounts}
          clientIps={clientIps}
          now={now}
          empty={
            sessions.length === 0
              ? 'No conversations yet'
              : showIdle || needle || client || accountId
                ? 'No conversations match these filters'
                : 'Nothing active in the last 30 minutes'
          }
          onMove={onMove}
        />
      </section>
    </>
  );
}
