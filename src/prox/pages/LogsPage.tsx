import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { logsApi } from '@/services/api/logs';
import {
  OBS_MAX_LIMIT,
  observabilityApi,
  type ObsQuota,
  type ObsRequest,
  type ObsSession,
  type ObsSourceFilter,
  type ObsStreamEventType,
} from '@/services/api/observability';
import { routingSessionsApi } from '@/services/api/routingSessions';
import { ClientName, ClientNames } from '../components/ClientName';
import { ConversationModal } from '../components/ConversationModal';
import { ObservabilityError, ObservabilityOff } from '../components/ObservabilityNotice';
import { RouteEventText, TurnInspector } from '../components/TurnInspector';
import { healthState, useHealth } from '../health';
import { useDebounced, useNow, useResource } from '../hooks';
import { clientText, useClientLabels } from '../lib/clientLabels';
import {
  formatAgo,
  formatCount,
  formatMs,
  formatPercent,
  formatRatio,
  formatShortTime,
  formatTokens,
  shortId,
  statusTone,
} from '../lib/format';
import { cacheRatio, groupClients, totalTokens } from '../lib/pricing';
import { isRange, rangeFrom, type RangeKey } from '../lib/ranges';
import {
  parseSource,
  sourceFilter,
  SOURCE_BADGE,
  SOURCE_OPTIONS,
  type SourceKey,
} from '../lib/source';
import { useObservabilityStream, useStreamRefresh, type ObsStream } from '../lib/sse';
import { EmptyRow, Modal, Notice, Pill, ProviderDot, SectionHead, Segmented, Subtabs } from '../ui';

type Tab = 'conversations' | 'requests' | 'quota';
const TABS: Array<{ value: Tab; label: string }> = [
  { value: 'conversations', label: 'Conversations' },
  { value: 'requests', label: 'Requests' },
  { value: 'quota', label: 'Quota & Moves' },
];
const PAGE = 50;
const TAIL_MS = 5_000;
/** With the stream connected, polling only covers events that were dropped or missed. */
const TAIL_BACKUP_MS = 30_000;
const TAIL_DEBOUNCE_MS = 400;
const REQUEST_EVENTS: readonly ObsStreamEventType[] = ['request'];
const QUOTA_EVENTS: readonly ObsStreamEventType[] = ['route_event', 'quota_sample'];

interface Tail {
  /** 0 = live tail is off. */
  pollMs: number;
  stream: ObsStream;
}

export function LogsPage() {
  const now = useNow();
  const [params, setParams] = useSearchParams();
  const get = (key: string) => params.get(key) ?? '';
  const selected = get('id');
  // Links to a single request carry only its ID.
  const tab: Tab =
    TABS.find((t) => t.value === get('tab'))?.value ?? (selected ? 'requests' : 'conversations');
  const rangeParam = params.get('range');
  const range: RangeKey = isRange(rangeParam) ? rangeParam : '24h';
  const source = parseSource(params.get('source'));
  const q = get('q');
  const sessionId = get('session_id');
  const clientIp = get('client_ip');
  const callerScope = get('caller_scope');
  const model = get('model');
  const authId = get('auth_id');
  const project = get('project');
  const status = get('status');
  const [tailing, setTailing] = useState(false);
  const obsState = healthState(useHealth());
  const stream = useObservabilityStream(tailing && (obsState === 'ok' || obsState === 'paused'));
  const streaming = stream.state === 'connected';
  const tail: Tail = { pollMs: !tailing ? 0 : streaming ? TAIL_BACKUP_MS : TAIL_MS, stream };
  const { displayClient, displayGroup } = useClientLabels();

  const setFilter = useCallback(
    (changes: Record<string, string>) =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [key, value] of Object.entries(changes)) {
            if (value) next.set(key, value);
            else next.delete(key);
          }
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );

  const openSession = (id: string) => setFilter({ tab: '', id: '', session_id: id });
  /** All raw requests of the open conversation, so filters that would hide some are dropped. */
  const showRequests = (id: string) =>
    setFilter({
      tab: 'requests',
      id,
      range: 'all',
      q: '',
      client_ip: '',
      caller_scope: '',
      model: '',
      auth_id: '',
      project: '',
      status: '',
      source: '',
    });

  const [search, setSearch] = useState(q);
  const [lastQ, setLastQ] = useState(q);
  if (q !== lastQ) {
    // The URL changed elsewhere (command palette, back button).
    setLastQ(q);
    setSearch(q);
  }
  const debounced = useDebounced(search);
  useEffect(() => {
    if (debounced === search && debounced !== q) setFilter({ q: debounced });
    // Only typing pushes to the URL; URL changes are copied above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debounced]);

  const options = useResource(
    useCallback(
      () => observabilityApi.getSummary({ from: rangeFrom(range, Date.now()), bucket: 'day' }),
      [range]
    )
  );
  const routing = useResource(useCallback(() => routingSessionsApi.list(), []));
  const names = useMemo(() => {
    const map = new Map<string, string>();
    for (const a of options.data?.by_account ?? []) map.set(a.auth_id, a.account_label);
    for (const a of routing.data?.accounts ?? []) if (a.label) map.set(a.id, a.label);
    return map;
  }, [options.data, routing.data]);
  const accountName = useCallback((id: string) => names.get(id) || id, [names]);

  const filter = useMemo(
    () => ({
      q,
      client_ip: clientIp,
      caller_scope: callerScope,
      model,
      auth_id: authId,
      project,
      source: sourceFilter(source),
    }),
    [q, clientIp, callerScope, model, authId, project, source]
  );

  const clients = groupClients(options.data?.by_client ?? []).filter(
    (c) => c.client_ip || c.caller_scope
  );
  const clientsSupported = options.data?.client_filters_supported !== false;
  const clientValue = clientIp ? `ip:${clientIp}` : callerScope ? `scope:${callerScope}` : '';
  const models = [...new Set((options.data?.by_model ?? []).map((m) => m.model).filter(Boolean))];
  const accounts = [...names.keys()].filter(Boolean);
  const projects = (options.data?.by_project ?? []).map((p) => p.project).filter(Boolean);
  const projectsSupported = options.data?.project_filters_supported !== false;
  const active = Boolean(
    q || sessionId || clientValue || model || authId || project || status || source !== 'all'
  );
  const disabled = options.data?.enabled === false;

  return (
    <>
      <SectionHead
        title="Logs & turn inspector"
        sub="Full prompts, thinking, tool calls and answers"
      />
      {disabled ? (
        <>
          <ObservabilityOff unsupported={options.data?.unsupported} />
          <ServerLogTail />
        </>
      ) : (
        <>
          <Subtabs<Tab>
            label="Log views"
            value={tab}
            onChange={(value) =>
              setFilter(
                value === 'conversations'
                  ? // A leftover session filter would open that conversation right away.
                    { tab: '', id: '', session_id: '' }
                  : { tab: value, id: '' }
              )
            }
            options={TABS}
          />
          <div className="filter-group">
            {tab !== 'quota' && (
              <>
                <input
                  className="ctrl search"
                  type="search"
                  aria-label="Search logs"
                  placeholder="Search prompts, answers, IDs"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <select
                  className="ctrl"
                  aria-label="User or IP"
                  value={clientValue}
                  disabled={!clientsSupported}
                  title={clientsSupported ? undefined : 'This gateway cannot filter by client'}
                  onChange={(e) =>
                    setFilter({
                      client_ip: e.target.value.startsWith('ip:') ? e.target.value.slice(3) : '',
                      caller_scope: e.target.value.startsWith('scope:')
                        ? e.target.value.slice(6)
                        : '',
                    })
                  }
                >
                  <option value="">All users / IPs</option>
                  {clientValue && !clients.some((c) => c.key === clientValue) && (
                    <option value={clientValue}>
                      {clientText(displayClient(clientIp, callerScope))}
                    </option>
                  )}
                  {clients.map((c) => (
                    <option key={c.key} value={c.key}>
                      {clientText(displayGroup(c))}
                    </option>
                  ))}
                </select>
                <select
                  className="ctrl"
                  aria-label="Project"
                  value={project}
                  disabled={!projectsSupported}
                  title={projectsSupported ? undefined : 'This gateway cannot filter by project'}
                  onChange={(e) => setFilter({ project: e.target.value })}
                >
                  <option value="">All projects</option>
                  {project && !projects.includes(project) && (
                    <option value={project}>{project}</option>
                  )}
                  {projects.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </>
            )}
            <select
              className="ctrl"
              aria-label="Model"
              value={model}
              onChange={(e) => setFilter({ model: e.target.value })}
            >
              <option value="">All models</option>
              {model && !models.includes(model) && <option value={model}>{model}</option>}
              {models.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <select
              className="ctrl"
              aria-label="Account"
              value={authId}
              onChange={(e) => setFilter({ auth_id: e.target.value })}
            >
              <option value="">All accounts</option>
              {authId && !accounts.includes(authId) && <option value={authId}>{authId}</option>}
              {accounts.map((id) => (
                <option key={id} value={id}>
                  {accountName(id)}
                </option>
              ))}
            </select>
            {tab === 'requests' && (
              <select
                className="ctrl"
                aria-label="Status"
                value={status}
                onChange={(e) => setFilter({ status: e.target.value })}
              >
                <option value="">All statuses</option>
                <option value="200">200 OK</option>
                <option value="429">429</option>
                <option value="errors">4xx/5xx errors</option>
              </select>
            )}
            <Segmented<SourceKey>
              label="Source"
              value={source}
              options={SOURCE_OPTIONS}
              onChange={(value) => setFilter({ source: value === 'all' ? '' : value })}
            />
            <Segmented<RangeKey>
              label="Time range"
              value={range}
              options={[
                { value: '1h', label: '1h' },
                { value: '24h', label: '24h' },
                { value: '7d', label: '7d' },
                { value: '30d', label: '30d' },
                { value: 'all', label: 'All' },
              ]}
              onChange={(value) => setFilter({ range: value })}
            />
            <button
              className={`btn-quiet${tailing ? ' on' : ''}`}
              type="button"
              aria-pressed={tailing}
              onClick={() => setTailing((v) => !v)}
            >
              Live tail
            </button>
            {tailing && <TailState streaming={streaming} />}
            {active && (
              <button
                className="link"
                type="button"
                onClick={() => {
                  setSearch('');
                  setFilter({
                    q: '',
                    session_id: '',
                    client_ip: '',
                    caller_scope: '',
                    model: '',
                    auth_id: '',
                    project: '',
                    status: '',
                    source: '',
                  });
                }}
              >
                Clear filters
              </button>
            )}
          </div>
          {sessionId && tab !== 'conversations' && (
            <div className="filter-group">
              <Pill tone="accent">
                Session <span className="mono">{sessionId}</span>
              </Pill>
              <button className="link" type="button" onClick={() => setFilter({ session_id: '' })}>
                Show all sessions
              </button>
            </div>
          )}
          {!clientsSupported && clientValue && tab !== 'quota' && (
            <Notice tone="warn">
              This gateway version ignores the user / IP filter, so this list covers everyone.
            </Notice>
          )}
          {!projectsSupported && project && tab !== 'quota' && (
            <Notice tone="warn">
              This gateway version ignores the project filter, so this list covers every project.
            </Notice>
          )}
          {tab === 'requests' && (
            <RequestsTab
              // Paging restarts whenever the query changes.
              key={JSON.stringify([filter, sessionId, status, range])}
              filter={filter}
              sessionId={sessionId}
              status={status}
              range={range}
              tail={tail}
              now={now}
              selected={selected}
              accountName={accountName}
              // Closing the inspector must stay here, even when only the ID opened this tab.
              onSelect={(id) => setFilter({ id, tab: 'requests' })}
              onOpenSession={openSession}
            />
          )}
          {tab === 'conversations' && (
            <ConversationsTab
              key={JSON.stringify([filter, range])}
              filter={filter}
              range={range}
              tail={tail}
              now={now}
              accountName={accountName}
              onOpen={openSession}
            />
          )}
          {tab === 'conversations' && sessionId && (
            <ConversationModal
              key={sessionId}
              sessionId={sessionId}
              accountName={accountName}
              onClose={() => setFilter({ session_id: '' })}
              onRequests={() => showRequests('')}
              onInspect={showRequests}
            />
          )}
          {tab === 'quota' && (
            <QuotaTab
              key={JSON.stringify([model, authId, source, sessionId, range])}
              filter={{
                model,
                auth_id: authId,
                source: filter.source,
                session_id: sessionId,
              }}
              range={range}
              tail={tail}
              now={now}
              accountName={accountName}
              onSession={openSession}
            />
          )}
        </>
      )}
    </>
  );
}

export function TailState({ streaming }: { streaming: boolean }) {
  return (
    <span className="live-state" role="status">
      <span className={`dot dot-${streaming ? 'ok' : 'warn'}`} />
      {streaming ? 'Live · SSE' : 'Polling every 5s'}
    </span>
  );
}

/** Live tail follows the first page only, so older pages do not shift while being read. */
const tailPoll = (tail: Tail, page: number) => (page === 0 ? tail.pollMs : 0);

interface Filter {
  q: string;
  client_ip: string;
  caller_scope: string;
  model: string;
  auth_id: string;
  project: string;
  source: ObsSourceFilter;
}

function RequestsTab({
  filter,
  sessionId,
  status,
  range,
  tail,
  now,
  selected,
  accountName,
  onSelect,
  onOpenSession,
}: {
  filter: Filter;
  sessionId: string;
  status: string;
  range: RangeKey;
  tail: Tail;
  now: number;
  selected: string;
  accountName: (id: string) => string;
  onSelect: (id: string) => void;
  onOpenSession: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const errorsOnly = status === 'errors';
  const list = useResource(
    useCallback(async () => {
      const result = await observabilityApi.listRequests({
        ...filter,
        session_id: sessionId,
        from: rangeFrom(range, Date.now()),
        ...(errorsOnly
          ? // The backend filters by one exact status only, so errors are picked from the
            // newest rows it can return at once.
            { limit: OBS_MAX_LIMIT }
          : {
              ...(status ? { status: Number(status) } : {}),
              limit: PAGE,
              offset: page * PAGE,
            }),
      });
      return errorsOnly
        ? {
            ...result,
            scanned: result.requests.length,
            requests: result.requests.filter((r) => r.status_code >= 400),
          }
        : { ...result, scanned: 0 };
    }, [filter, sessionId, range, status, errorsOnly, page]),
    { pollMs: tailPoll(tail, page) }
  );
  useStreamRefresh(
    tail.stream,
    REQUEST_EVENTS,
    list.reload,
    TAIL_DEBOUNCE_MS,
    tailPoll(tail, page) > 0
  );
  const data = list.data;
  if (data && !data.enabled) return <ObservabilityOff unsupported={data.unsupported} />;
  const rows = data?.requests ?? [];
  const selectedIndex = selected ? rows.findIndex((r) => r.request_id === selected) : -1;
  const newerId = selectedIndex > 0 ? rows[selectedIndex - 1].request_id : '';
  const olderId =
    selectedIndex >= 0 && selectedIndex < rows.length - 1 ? rows[selectedIndex + 1].request_id : '';
  return (
    <>
      {list.error && <ObservabilityError message={list.error} onRetry={() => void list.reload()} />}
      <div className="table-wrap">
        <RequestTable
          requests={rows}
          empty={
            data
              ? 'No requests match these filters'
              : list.error
                ? 'Not loaded'
                : 'Loading requests…'
          }
          now={now}
          selected={selected}
          accountName={accountName}
          onSelect={onSelect}
        />
      </div>
      {data &&
        (errorsOnly ? (
          <div className="pager">
            {data.requests.length} errors in the newest {formatCount(data.scanned)} of{' '}
            {formatCount(data.total)} requests
          </div>
        ) : (
          <Pager page={page} total={data.total} busy={list.loading} onPage={setPage} />
        ))}
      {selected && (
        <Modal
          title="Turn inspector"
          sub={
            selectedIndex >= 0
              ? `Request ${selectedIndex + 1} of ${rows.length} on this page`
              : shortId(selected, 24)
          }
          width={900}
          actions={
            selectedIndex >= 0 ? (
              <>
                <button
                  className="btn-quiet"
                  type="button"
                  disabled={!newerId}
                  onClick={() => newerId && onSelect(newerId)}
                >
                  ← Newer
                </button>
                <button
                  className="btn-quiet"
                  type="button"
                  disabled={!olderId}
                  onClick={() => olderId && onSelect(olderId)}
                >
                  Older →
                </button>
              </>
            ) : undefined
          }
          onClose={() => onSelect('')}
        >
          <div className="inspector-modal">
            <TurnInspector
              key={selected}
              id={selected}
              accountName={accountName}
              onOpenSession={onOpenSession}
            />
          </div>
        </Modal>
      )}
    </>
  );
}

function Pager({
  page,
  total,
  busy,
  onPage,
}: {
  page: number;
  total: number;
  busy: boolean;
  onPage: (page: number) => void;
}) {
  const from = total ? page * PAGE + 1 : 0;
  const to = Math.min(total, (page + 1) * PAGE);
  return (
    <div className="pager">
      <span>
        {formatCount(from)}–{formatCount(to)} of {formatCount(total)}
      </span>
      <div className="filter-group">
        <button
          className="btn-quiet"
          type="button"
          disabled={busy || page === 0}
          onClick={() => onPage(page - 1)}
        >
          Newer
        </button>
        <button
          className="btn-quiet"
          type="button"
          disabled={busy || to >= total}
          onClick={() => onPage(page + 1)}
        >
          Older
        </button>
      </div>
    </div>
  );
}

export function RequestTable({
  requests,
  empty,
  now,
  selected,
  accountName,
  onSelect,
}: {
  requests: ObsRequest[];
  empty: string;
  now: number;
  selected: string;
  accountName: (id: string) => string;
  onSelect: (id: string) => void;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Time</th>
          <th>Status</th>
          <th>Model</th>
          <th>User / IP</th>
          <th>Prompt</th>
          <th>Account</th>
          <th>Tokens / cache</th>
          <th>TTFT / total</th>
        </tr>
      </thead>
      <tbody>
        {requests.length === 0 && <EmptyRow columns={8}>{empty}</EmptyRow>}
        {requests.map((r) => (
          <tr
            key={r.request_id}
            className={`clickable${r.request_id === selected ? ' selected' : ''}`}
            onClick={() => onSelect(r.request_id)}
          >
            <td className="mono">
              <button
                className="link mono"
                type="button"
                aria-label={`Open request ${r.request_id}`}
              >
                {formatShortTime(r.ts, now)}
              </button>
              {SOURCE_BADGE[r.source] && (
                <div>
                  <Pill>{SOURCE_BADGE[r.source]}</Pill>
                </div>
              )}
            </td>
            <td>
              <Pill tone={statusTone(r.status_code)}>{r.status_code || '—'}</Pill>
            </td>
            <td className="mono">
              <ProviderDot provider={r.provider} model={r.serving_model} />
              {r.serving_model || r.requested_model || '—'}
            </td>
            <td>
              <ClientName clientIp={r.client_ip} callerScope={r.caller_scope} />
            </td>
            <td>
              <span className="muted prompt-preview" title={r.user_preview || undefined}>
                {r.user_preview || '—'}
              </span>
            </td>
            <td>{r.account_label || (r.auth_id ? accountName(r.auth_id) : '—')}</td>
            <td className="mono">
              {formatTokens(totalTokens(r))}
              <div className="muted">{formatRatio(cacheRatio(r), 0)}</div>
            </td>
            <td className="mono">
              {formatMs(r.ttft_ms)}
              <div className="muted">{formatMs(r.latency_ms)}</div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function ConversationsTab({
  filter,
  range,
  tail,
  now,
  accountName,
  onOpen,
}: {
  filter: Filter;
  range: RangeKey;
  tail: Tail;
  now: number;
  accountName: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const list = useResource(
    useCallback(
      () =>
        observabilityApi.listSessions({
          ...filter,
          from: rangeFrom(range, Date.now()),
          limit: PAGE,
          offset: page * PAGE,
        }),
      [filter, range, page]
    ),
    { pollMs: tailPoll(tail, page) }
  );
  useStreamRefresh(
    tail.stream,
    REQUEST_EVENTS,
    list.reload,
    TAIL_DEBOUNCE_MS,
    tailPoll(tail, page) > 0
  );
  const data = list.data;
  if (data && !data.enabled) return <ObservabilityOff unsupported={data.unsupported} />;
  return (
    <>
      {list.error && <ObservabilityError message={list.error} onRetry={() => void list.reload()} />}
      <div className="table-wrap">
        <ConversationTable
          sessions={data?.sessions ?? []}
          empty={
            data
              ? 'No conversations match these filters'
              : list.error
                ? 'Not loaded'
                : 'Loading conversations…'
          }
          now={now}
          accountName={accountName}
          onOpen={onOpen}
        />
      </div>
      {data && <Pager page={page} total={data.total} busy={list.loading} onPage={setPage} />}
    </>
  );
}

export function ConversationTable({
  sessions,
  empty,
  now,
  accountName,
  onOpen,
}: {
  sessions: ObsSession[];
  empty: string;
  now: number;
  accountName: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <table>
      <thead>
        <tr>
          <th>Project</th>
          <th>Session</th>
          <th>User / IP</th>
          <th>Models</th>
          <th>Accounts</th>
          <th>Turns</th>
          <th>Tokens / cache</th>
          <th>Last user message</th>
          <th>Last active</th>
        </tr>
      </thead>
      <tbody>
        {sessions.length === 0 && <EmptyRow columns={9}>{empty}</EmptyRow>}
        {sessions.map((s) => (
          <SessionHistoryRow
            key={s.session_id}
            session={s}
            now={now}
            accountName={accountName}
            onOpen={onOpen}
          />
        ))}
      </tbody>
    </table>
  );
}

function SessionHistoryRow({
  session: s,
  now,
  accountName,
  onOpen,
}: {
  session: ObsSession;
  now: number;
  accountName: (id: string) => string;
  onOpen: (id: string) => void;
}) {
  return (
    <tr
      className={s.session_id ? 'clickable' : undefined}
      onClick={() => s.session_id && onOpen(s.session_id)}
    >
      <td>{s.project ? <Pill>{s.project}</Pill> : '—'}</td>
      <td>
        {s.session_id ? (
          <button className="link mono" type="button" title={s.session_id}>
            {shortId(s.session_id, 18)}
          </button>
        ) : (
          <span className="muted">No session ID</span>
        )}{' '}
        {s.parent_session_id && <Pill>Subagent</Pill>}
      </td>
      <td>
        <ClientNames ips={s.client_ips} callerScope={s.caller_scope} />
      </td>
      <td className="mono">{s.models.join(', ') || '—'}</td>
      <td>{s.auth_ids.map(accountName).join(', ') || '—'}</td>
      <td className="mono">
        {formatCount(s.request_count)}
        {s.error_count > 0 && <span className="tone-err"> · {s.error_count} failed</span>}
      </td>
      <td className="mono">
        {formatTokens(totalTokens(s))}{' '}
        <span className="muted">{formatRatio(cacheRatio(s), 0)}</span>
      </td>
      <td>
        <span className="clip">{s.last_user_preview || '—'}</span>
      </td>
      <td className="muted">{formatAgo(s.last_ts, now)}</td>
    </tr>
  );
}

function QuotaTab({
  filter,
  range,
  tail,
  now,
  accountName,
  onSession,
}: {
  filter: { model: string; auth_id: string; source: ObsSourceFilter; session_id: string };
  range: RangeKey;
  tail: Tail;
  now: number;
  accountName: (id: string) => string;
  onSession: (id: string) => void;
}) {
  const [page, setPage] = useState(0);
  const list = useResource(
    useCallback(
      () =>
        observabilityApi.listQuota({
          ...filter,
          from: rangeFrom(range, Date.now()),
          limit: PAGE,
          offset: page * PAGE,
        }),
      [filter, range, page]
    ),
    { pollMs: tailPoll(tail, page) }
  );
  useStreamRefresh(
    tail.stream,
    QUOTA_EVENTS,
    list.reload,
    TAIL_DEBOUNCE_MS,
    tailPoll(tail, page) > 0
  );
  const data: ObsQuota | null = list.data;
  if (data && !data.enabled) return <ObservabilityOff unsupported={data.unsupported} />;
  const placeholder = list.error ? 'Not loaded' : 'Loading…';
  return (
    <>
      {list.error && <ObservabilityError message={list.error} onRetry={() => void list.reload()} />}
      <div className="rank-grid">
        <div>
          <SectionHead title="Route events" />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Event</th>
                  <th>Session</th>
                </tr>
              </thead>
              <tbody>
                {!data?.route_events.length && (
                  <EmptyRow columns={3}>{data ? 'No route events here' : placeholder}</EmptyRow>
                )}
                {data?.route_events.map((e, i) => (
                  <tr key={`${e.ts}:${i}`}>
                    <td className="mono muted">{formatShortTime(e.ts, now)}</td>
                    <td>
                      <RouteEventText event={e} accountName={accountName} />
                      {e.model && <div className="mono muted">{e.model}</div>}
                    </td>
                    <td>
                      {e.session_id ? (
                        <button
                          className="link mono"
                          type="button"
                          title={e.session_id}
                          onClick={() => onSession(e.session_id)}
                        >
                          {shortId(e.session_id)}
                        </button>
                      ) : (
                        '—'
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
        <div>
          <SectionHead title="Quota samples" />
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Time</th>
                  <th>Account</th>
                  <th>Window</th>
                  <th>Remaining</th>
                  <th>Resets</th>
                </tr>
              </thead>
              <tbody>
                {!data?.samples.length && (
                  <EmptyRow columns={5}>{data ? 'No quota samples here' : placeholder}</EmptyRow>
                )}
                {data?.samples.map((s, i) => (
                  <tr key={`${s.ts}:${s.auth_id}:${s.window_name}:${i}`}>
                    <td className="mono muted">{formatShortTime(s.ts, now)}</td>
                    <td>
                      <ProviderDot provider={s.provider} />
                      {s.account_label || accountName(s.auth_id)}
                    </td>
                    <td>{s.window_name || '—'}</td>
                    <td className="mono">
                      {formatPercent(s.remaining_percent)}{' '}
                      {s.quota_exhausted ? (
                        <Pill tone="err">Exhausted</Pill>
                      ) : (
                        s.quota_stopped && <Pill tone="warn">Stopped</Pill>
                      )}
                    </td>
                    <td className="mono muted">
                      {s.reset_at ? formatShortTime(s.reset_at, now) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
      {data && (
        <div className="pager">
          <span>Page {page + 1}</span>
          <div className="filter-group">
            <button
              className="btn-quiet"
              type="button"
              disabled={list.loading || page === 0}
              onClick={() => setPage(page - 1)}
            >
              Newer
            </button>
            <button
              className="btn-quiet"
              type="button"
              disabled={
                list.loading || (data.samples.length < PAGE && data.route_events.length < PAGE)
              }
              onClick={() => setPage(page + 1)}
            >
              Older
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Plain gateway log lines, for when request history is off. Loaded only on demand. */
function ServerLogTail() {
  const [open, setOpen] = useState(false);
  const logs = useResource(
    useCallback(() => logsApi.fetchLogs({ limit: 200 }), []),
    { enabled: open }
  );
  return (
    <section>
      <SectionHead title="Server log" sub="Latest gateway log lines (needs logging to file)">
        <button
          className="btn-quiet"
          type="button"
          disabled={logs.loading && open}
          onClick={() => (open ? void logs.reload() : setOpen(true))}
        >
          {open ? 'Refresh' : 'Show latest lines'}
        </button>
      </SectionHead>
      {open &&
        (logs.error ? (
          <Notice tone="warn">Server log is not available: {logs.error}</Notice>
        ) : logs.data ? (
          <pre className="code-well tall">{logs.data.lines.join('\n') || 'The log is empty.'}</pre>
        ) : (
          <p className="muted">Loading…</p>
        ))}
    </section>
  );
}
