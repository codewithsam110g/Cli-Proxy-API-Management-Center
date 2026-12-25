import { useCallback, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  observabilityApi,
  type ObsAggregate,
  type ObsSummary,
  type ObsTokens,
} from '@/services/api/observability';
import { ObservabilityError, ObservabilityOff } from '../components/ObservabilityNotice';
import { PricingModal } from '../components/PricingModal';
import { UsageChart } from '../components/UsageChart';
import { toast } from '../actions';
import { mapLimited, useNow, useResource } from '../hooks';
import { clientText, useClientLabels } from '../lib/clientLabels';
import {
  formatCount,
  formatMs,
  formatRatio,
  formatTokens,
  formatUsd,
  shortId,
} from '../lib/format';
import {
  blendedRate,
  cacheRatio,
  groupClients,
  isLocalProviderOrModel,
  loadCustomRates,
  LOCAL_PRICE,
  priceModels,
  saveCustomRates,
  splitTokens,
  totalTokens,
  type ClientGroup,
  type RateTable,
} from '../lib/pricing';
import { isRange, rangeBucket, rangeFrom, type RangeKey } from '../lib/ranges';
import { parseSource, sourceFilter, SOURCE_OPTIONS, type SourceKey } from '../lib/source';
import { EmptyRow, Kpi, Notice, ProviderDot, SectionHead, Segmented } from '../ui';

/** Exact per-row dollars need one query per row, so only the top rows get them. */
const RANKED_ROWS = 10;
/** Model rows per ranking key (`account:<id>`, `project:<name>` or a client group key). */
export type Breakdown = Record<string, ObsSummary['by_model'] | undefined>;

export function StatsPage() {
  const navigate = useNavigate();
  const now = useNow(60_000);
  const [params, setParams] = useSearchParams();
  const rangeParam = params.get('range');
  const range: RangeKey = isRange(rangeParam) ? rangeParam : '7d';
  const source = parseSource(params.get('source'));
  const clientIp = params.get('client_ip') ?? '';
  const callerScope = params.get('caller_scope') ?? '';
  const authId = params.get('auth_id') ?? '';
  const project = params.get('project') ?? '';
  const [custom, setCustom] = useState<RateTable>(loadCustomRates);
  const [editing, setEditing] = useState(false);
  const { displayClient, displayGroup } = useClientLabels();

  const setFilter = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const scopeSource = sourceFilter(source);
  const summary = useResource(
    useCallback(
      () =>
        observabilityApi.getSummary({
          from: rangeFrom(range, Date.now()),
          bucket: rangeBucket(range),
          source: scopeSource,
          client_ip: clientIp,
          caller_scope: callerScope,
          auth_id: authId,
          project,
        }),
      [range, scopeSource, clientIp, callerScope, authId, project]
    ),
    { pollMs: 120_000 }
  );
  // Filter choices come from the unfiltered window, so picking one does not hide the rest.
  const options = useResource(
    useCallback(
      () => observabilityApi.getSummary({ from: rangeFrom(range, Date.now()), bucket: 'day' }),
      [range]
    )
  );
  const data = summary.data;
  const breakdown = useResource(
    useCallback(async (): Promise<Breakdown> => {
      if (!data?.enabled) return {};
      const base = {
        from: rangeFrom(range, Date.now()),
        bucket: 'day' as const,
        source: scopeSource,
        client_ip: clientIp,
        caller_scope: callerScope,
        auth_id: authId,
        project,
      };
      const jobs = [
        ...data.by_account
          .filter((a) => a.auth_id)
          .slice(0, RANKED_ROWS)
          .map((a) => ({ key: `account:${a.auth_id}`, params: { ...base, auth_id: a.auth_id } })),
        ...data.by_project
          .filter((p) => p.project)
          .slice(0, RANKED_ROWS)
          .map((p) => ({ key: `project:${p.project}`, params: { ...base, project: p.project } })),
        ...groupClients(data.by_client)
          .filter((c) => c.client_ip || c.caller_scope)
          .slice(0, RANKED_ROWS)
          .map((c) => ({
            key: c.key,
            params: c.client_ip
              ? { ...base, client_ip: c.client_ip }
              : { ...base, caller_scope: c.caller_scope },
          })),
      ];
      const rows = await mapLimited(jobs, 3, (job) => observabilityApi.getSummary(job.params));
      return Object.fromEntries(
        jobs.map((job, i) => [job.key, rows[i]?.enabled ? rows[i]?.by_model : undefined])
      );
    }, [data, range, scopeSource, clientIp, callerScope, authId, project]),
    { enabled: data?.enabled === true }
  );

  const openLogs = (filter: Record<string, string>) =>
    navigate(
      `/logs?${new URLSearchParams({
        range,
        ...(source === 'all' ? {} : { source }),
        ...(clientIp ? { client_ip: clientIp } : {}),
        ...(callerScope ? { caller_scope: callerScope } : {}),
        ...(authId ? { auth_id: authId } : {}),
        ...(project ? { project } : {}),
        ...filter,
      })}`
    );
  const clients = groupClients(options.data?.by_client ?? []).filter(
    (c) => c.client_ip || c.caller_scope
  );
  const clientValue = clientIp ? `ip:${clientIp}` : callerScope ? `scope:${callerScope}` : '';
  const clientsSupported = options.data?.client_filters_supported !== false;
  const projects = (options.data?.by_project ?? []).map((p) => p.project).filter(Boolean);
  const projectsSupported = options.data?.project_filters_supported !== false;

  return (
    <>
      <div className="sec-head">
        <div>
          <h2>Usage statistics &amp; API-equivalent value</h2>
          <span className="sec-sub">What this usage would cost at published API list prices</span>
        </div>
        <div className="filter-group">
          <select
            className="ctrl"
            aria-label="User or IP"
            value={clientValue}
            disabled={!clientsSupported}
            title={clientsSupported ? undefined : 'This gateway cannot filter by client'}
            onChange={(e) =>
              setFilter({
                client_ip: e.target.value.startsWith('ip:') ? e.target.value.slice(3) : '',
                caller_scope: e.target.value.startsWith('scope:') ? e.target.value.slice(6) : '',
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
            aria-label="Account"
            value={authId}
            onChange={(e) => setFilter({ auth_id: e.target.value })}
          >
            <option value="">All accounts</option>
            {authId && !options.data?.by_account.some((a) => a.auth_id === authId) && (
              <option value={authId}>{authId}</option>
            )}
            {options.data?.by_account
              .filter((a) => a.auth_id)
              .map((a) => (
                <option key={a.auth_id} value={a.auth_id}>
                  {a.account_label || a.auth_id}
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
            {project && !projects.includes(project) && <option value={project}>{project}</option>}
            {projects.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
          <Segmented<SourceKey>
            label="Source"
            value={source}
            options={SOURCE_OPTIONS}
            onChange={(value) => setFilter({ source: value === 'all' ? '' : value })}
          />
          <Segmented<RangeKey>
            label="Time window"
            value={range}
            options={[
              { value: '24h', label: '24h' },
              { value: '7d', label: '7d' },
              { value: '30d', label: '30d' },
              { value: 'all', label: 'All' },
            ]}
            onChange={(value) => setFilter({ range: value })}
          />
        </div>
      </div>
      {summary.error && (
        <ObservabilityError message={summary.error} onRetry={() => void summary.reload()} />
      )}
      {!data ? (
        !summary.error && <p className="muted">Loading statistics…</p>
      ) : !data.enabled ? (
        <ObservabilityOff unsupported={data.unsupported} />
      ) : (
        <StatsView
          summary={data}
          range={range}
          now={now}
          custom={custom}
          breakdown={breakdown.data ?? {}}
          clientFilterIgnored={Boolean(clientIp || callerScope) && !data.client_filters_supported}
          projectFilterIgnored={Boolean(project) && !data.project_filters_supported}
          onEditRates={() => setEditing(true)}
          onOpenLogs={openLogs}
        />
      )}
      {editing && (
        <PricingModal
          models={(data?.by_model ?? [])
            .filter((m) => m.model && !isLocalProviderOrModel(m.provider, m.model))
            .map((m) => m.model)}
          custom={custom}
          onClose={() => setEditing(false)}
          onSave={(rates) => {
            setCustom(rates);
            setEditing(false);
            if (saveCustomRates(rates)) toast('Reference rates saved', 'success');
            else toast('Rates apply now but could not be stored in this browser', 'warning');
          }}
        />
      )}
    </>
  );
}

export function StatsView({
  summary,
  range,
  now,
  custom,
  breakdown,
  clientFilterIgnored,
  projectFilterIgnored = false,
  onEditRates,
  onOpenLogs,
}: {
  summary: ObsSummary;
  range: RangeKey;
  now: number;
  custom: RateTable;
  breakdown: Breakdown;
  /** The gateway answered without applying the selected client filter. */
  clientFilterIgnored: boolean;
  projectFilterIgnored?: boolean;
  onEditRates: () => void;
  onOpenLogs: (filter: Record<string, string>) => void;
}) {
  const { totals } = summary;
  const priced = priceModels(summary.by_model, custom);
  const tokens = splitTokens(totals);
  const usd = (value: number) => (priced.known ? formatUsd(value) : '—');
  const rowValue = (key: string): string => {
    const rows = breakdown[key];
    if (!rows) return '—';
    const cost = priceModels(rows, custom);
    if (!cost.known) return '—';
    if (cost.local) return LOCAL_PRICE;
    return `${cost.unpriced.length ? '≥ ' : ''}${formatUsd(cost.value)}`;
  };
  const top = priced.models[0]?.cost?.value ?? 0;
  const { displayGroup } = useClientLabels();
  const clients = groupClients(summary.by_client).map((group) => ({
    group,
    ...displayGroup(group),
  }));
  return (
    <>
      {clientFilterIgnored && (
        <Notice tone="warn" title="Client filter not applied">
          This gateway version ignores the user / IP filter, so these numbers cover everyone.
        </Notice>
      )}
      {projectFilterIgnored && (
        <Notice tone="warn" title="Project filter not applied">
          This gateway version ignores the project filter, so these numbers cover every project.
        </Notice>
      )}
      <div className="hero-kpis">
        <Kpi
          label={`API-equivalent value (${range === 'all' ? 'all time' : range})`}
          value={usd(priced.value)}
          tone="ok"
          sub={`Without caching: ${usd(priced.withoutCache)}`}
        />
        <Kpi
          label="Saved by prompt cache"
          value={usd(priced.saved)}
          tone="accent"
          sub={`${formatRatio(cacheRatio(totals))} cache read ratio`}
        />
        <Kpi
          label="Total tokens processed"
          value={formatTokens(totalTokens(totals))}
          sub={`${formatTokens(tokens.cacheRead)} cache read · ${formatTokens(tokens.cacheWrite)} write · ${formatTokens(tokens.newInput)} new in · ${formatTokens(tokens.output)} out/think`}
        />
        <Kpi
          label="Completed turns"
          value={formatCount(totals.requests - totals.errors)}
          sub={
            totals.requests
              ? `${formatRatio(1 - totals.errors / totals.requests)} success · p95 TTFT ${formatMs(totals.p95_ttft_ms)}`
              : 'No requests in this window'
          }
        />
      </div>
      {priced.unpriced.length > 0 && (
        <Notice>
          No reference price for {priced.unpriced.join(', ')}. These tokens are left out of the
          dollar values.{' '}
          <button className="link" type="button" onClick={onEditRates}>
            Set a rate
          </button>
        </Notice>
      )}
      <UsageChart
        series={summary.series}
        bucket={summary.bucket || rangeBucket(range)}
        range={range}
        rate={blendedRate(summary.by_model, custom)}
        priced={priced.known}
        now={now}
      />
      <section>
        <SectionHead
          title="Model rankings & token breakdown"
          sub="Ranked by API-equivalent value · select a model to open its logs"
        >
          <button className="btn-quiet" type="button" onClick={onEditRates}>
            Edit reference $/1M rates
          </button>
        </SectionHead>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Rank &amp; model</th>
                <th>Turns</th>
                <th>New in</th>
                <th>Cache read</th>
                <th>Cache write</th>
                <th>Out / think</th>
                <th>Cache %</th>
                <th>API-equiv $</th>
                <th>Share</th>
              </tr>
            </thead>
            <tbody className="mono">
              {priced.models.length === 0 && (
                <EmptyRow columns={9}>No requests in this window</EmptyRow>
              )}
              {priced.models.map(({ row, cost, local }, i) => {
                const s = splitTokens(row);
                const share = cost && !local && priced.value > 0 ? cost.value / priced.value : null;
                return (
                  <tr key={`${row.provider}:${row.model}`}>
                    <td>
                      <span className="rank-num">#{i + 1}</span>
                      <ProviderDot provider={row.provider} model={row.model} />
                      {row.model ? (
                        <button
                          className="link mono"
                          type="button"
                          onClick={() => onOpenLogs({ model: row.model })}
                        >
                          {row.model}
                        </button>
                      ) : (
                        <span className="muted">unknown model</span>
                      )}
                    </td>
                    <td>{formatCount(row.requests)}</td>
                    <td>{formatTokens(s.newInput)}</td>
                    <td className="tone-accent">{formatTokens(s.cacheRead)}</td>
                    <td>{formatTokens(s.cacheWrite)}</td>
                    <td>
                      {formatTokens(s.output)}
                      {row.reasoning_tokens > 0 && (
                        <span className="muted"> ({formatTokens(row.reasoning_tokens)} think)</span>
                      )}
                    </td>
                    <td>{formatRatio(cacheRatio(row))}</td>
                    <td className={cost && !local ? 'tone-ok' : 'muted'}>
                      {local ? (
                        LOCAL_PRICE
                      ) : cost ? (
                        <strong>{formatUsd(cost.value)}</strong>
                      ) : (
                        'no rate'
                      )}
                    </td>
                    <td>
                      {share === null ? (
                        '—'
                      ) : (
                        <>
                          {Math.round(share * 100)}%
                          <span className="share-track">
                            <span
                              className="share-fill"
                              style={{
                                width: `${top > 0 ? ((cost?.value ?? 0) / top) * 100 : 0}%`,
                              }}
                            />
                          </span>
                        </>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
      <section className="divided">
        <SectionHead title="Projects ranking" sub="Select a project to open its conversations" />
        <RankTable
          nameHeader="Project"
          empty={
            summary.project_filters_supported
              ? 'No project activity in this window'
              : 'This gateway does not report projects yet'
          }
          rows={summary.by_project
            .filter((p) => p.project)
            .map((p) => ({
              key: `project:${p.project}`,
              name: p.project,
              usage: p,
              value: rowValue(`project:${p.project}`),
              open: () => onOpenLogs({ project: p.project }),
            }))}
        />
      </section>
      <div className="rank-grid divided">
        <div>
          <SectionHead title="Account workload ranking" sub="Select an account to open its logs" />
          <RankTable
            nameHeader="Account"
            empty="No account activity in this window"
            rows={summary.by_account.map((a) => ({
              key: `account:${a.auth_id}`,
              name: a.account_label || a.auth_id || 'No account',
              usage: a,
              value: rowValue(`account:${a.auth_id}`),
              open: a.auth_id ? () => onOpenLogs({ auth_id: a.auth_id }) : undefined,
            }))}
          />
        </div>
        <div>
          <SectionHead
            title="Users & Tailscale IP ranking"
            sub="Select a user to open their logs"
          />
          <RankTable
            nameHeader="User / IP"
            empty={
              summary.client_filters_supported
                ? 'No client activity in this window'
                : 'This gateway does not report clients yet'
            }
            rows={clients.map(({ group: c, primary, secondary }) => ({
              key: c.key,
              name: primary || 'Unknown',
              detail: [secondary, clientDetail(c)].filter(Boolean).join(' · '),
              usage: c,
              value: rowValue(c.key),
              open:
                c.client_ip || c.caller_scope
                  ? () =>
                      onOpenLogs(
                        c.client_ip ? { client_ip: c.client_ip } : { caller_scope: c.caller_scope }
                      )
                  : undefined,
            }))}
          />
        </div>
      </div>
    </>
  );
}

const clientDetail = (c: ClientGroup): string =>
  !c.client_ip || !c.scopes.length
    ? ''
    : c.scopes.length === 1
      ? `key ${shortId(c.scopes[0], 10)}`
      : `${c.scopes.length} keys`;

interface RankRow {
  key: string;
  name: string;
  detail?: string;
  usage: Pick<ObsAggregate, 'requests' | 'errors'> & ObsTokens;
  value: string;
  open?: () => void;
}
function RankTable({
  nameHeader,
  rows,
  empty,
}: {
  nameHeader: string;
  rows: RankRow[];
  empty: string;
}) {
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            <th>{nameHeader}</th>
            <th>Turns</th>
            <th>Tokens</th>
            <th>Cache %</th>
            <th>API-equiv $</th>
            <th>Errors</th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 && <EmptyRow columns={6}>{empty}</EmptyRow>}
          {rows.map((row, i) => (
            <tr key={row.key}>
              <td>
                <span className="rank-num">#{i + 1}</span>
                {row.open ? (
                  <button className="link" type="button" onClick={row.open}>
                    {row.name}
                  </button>
                ) : (
                  <span>{row.name}</span>
                )}
                {row.detail && (
                  <div className="mono muted" style={{ marginLeft: 28 }}>
                    {row.detail}
                  </div>
                )}
              </td>
              <td className="mono">{formatCount(row.usage.requests)}</td>
              <td className="mono">{formatTokens(totalTokens(row.usage))}</td>
              <td className="mono">{formatRatio(cacheRatio(row.usage), 0)}</td>
              <td
                className={`mono ${row.value === '—' ? '' : row.value === LOCAL_PRICE ? 'muted' : 'tone-ok'}`}
              >
                {row.value}
              </td>
              <td className="mono">{formatCount(row.usage.errors)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
