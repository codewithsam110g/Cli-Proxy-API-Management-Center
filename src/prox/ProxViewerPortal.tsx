import { portalApi, type PortalStatus, type PortalWindow } from '@/services/api/portal';
import { useAuthStore } from '@/stores/useAuthStore';
import { useNow, useResource } from './hooks';
import { formatAgo, formatPercent, formatShortTime, providerName } from './lib/format';
import { formatRunway, type Tone } from './lib/quotaForecast';
import { EmptyRow, Notice, Pill, ProviderDot, SectionHead, Wordmark } from './ui';

const AVAILABILITY: Record<string, { label: string; tone: Tone }> = {
  ready: { label: 'Available', tone: 'ok' },
  draining: { label: 'Draining', tone: 'warn' },
  cooling: { label: 'Cooling down', tone: 'warn' },
  quota_exhausted: { label: 'Quota exhausted', tone: 'err' },
  unavailable: { label: 'Unavailable', tone: 'err' },
  disabled: { label: 'Disabled', tone: 'muted' },
};

/**
 * The whole viewer application. It may only call /portal/session, /portal/status and
 * /portal/logout; nothing from the owner pages is imported here.
 */
export function ProxViewerPortal() {
  const principal = useAuthStore((s) => s.principal);
  const logout = useAuthStore((s) => s.logout);
  const { data, error, loading, reload } = useResource(portalApi.status, { pollMs: 30_000 });
  const now = useNow();
  const allowed = principal?.role === 'viewer' && principal.capabilities.includes('status:read');
  return (
    <>
      <header className="nav">
        <div className="nav-left">
          <Wordmark />
          <Pill>Read-only viewer</Pill>
          <span className="muted">{principal?.username}</span>
        </div>
        <div className="nav-right">
          <button
            className="btn-quiet"
            type="button"
            disabled={loading}
            onClick={() => void reload()}
          >
            Refresh
          </button>
          <button className="btn-quiet" type="button" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="body">
        {!allowed ? (
          <Notice tone="err" title="Access denied" />
        ) : (
          <section>
            {error && (
              <Notice tone="err" title="Status is unavailable">
                {data ? 'Showing the last status received.' : 'Trying again automatically.'}
              </Notice>
            )}
            {data ? (
              <ViewerStatus status={data} now={now} />
            ) : (
              !error && <p className="muted">Loading status…</p>
            )}
          </section>
        )}
      </main>
    </>
  );
}

export function ViewerStatus({ status, now }: { status: PortalStatus; now: number }) {
  return (
    <>
      <SectionHead
        title="Live account availability"
        sub={`Updated ${formatAgo(status.server_time, now)}`}
      />
      {!status.available && <Notice tone="warn" title="Status is unavailable right now" />}
      {status.truncated && <Notice tone="warn">Some accounts are not shown in this list.</Notice>}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Account</th>
              <th>Provider</th>
              <th>Status</th>
              <th>Models</th>
              <th>5-hour window</th>
              <th>Weekly window</th>
            </tr>
          </thead>
          <tbody>
            {status.available && status.accounts.length === 0 && (
              <EmptyRow columns={6}>No accounts</EmptyRow>
            )}
            {status.accounts.map((account) => {
              const state = AVAILABILITY[account.availability] ?? {
                label: 'Unknown',
                tone: 'muted' as const,
              };
              return (
                <tr key={account.id}>
                  <td>
                    <strong>{account.label}</strong>
                  </td>
                  <td>
                    <ProviderDot provider={account.provider} />
                    {providerName(account.provider)}
                  </td>
                  <td>
                    <Pill tone={state.tone}>{state.label}</Pill>
                  </td>
                  <td className="mono">{account.model_count ?? '—'}</td>
                  <td>
                    <WindowCell
                      window={account.windows.find((w) => w.kind === 'session')}
                      now={now}
                    />
                  </td>
                  <td>
                    <WindowCell
                      window={account.windows.find((w) => w.kind === 'weekly')}
                      now={now}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}

function WindowCell({ window, now }: { window: PortalWindow | undefined; now: number }) {
  if (!window || window.remaining_percent === null)
    return (
      <span className="muted">
        — <span className="mono">Not checked yet</span>
      </span>
    );
  const remaining = window.remaining_percent;
  const reset = window.resets_at ? Date.parse(window.resets_at) : NaN;
  const tone = remaining <= 5 ? 'err' : remaining <= 30 ? 'warn' : 'ok';
  return (
    <div className="mono">
      {formatPercent(remaining)}
      {reset > now && (
        <span className="muted" title={formatShortTime(window.resets_at ?? '', now)}>
          {' '}
          · resets in {formatRunway(reset - now)}
        </span>
      )}
      {window.freshness !== 'fresh' && (
        <span className="tone-warn">
          {' '}
          · {window.freshness === 'stale' ? 'stale' : 'age unknown'}
          {window.observed_at && ` (${formatAgo(window.observed_at, now)})`}
        </span>
      )}
      <span className="share-track full">
        <span className={`share-fill fill-${tone}`} style={{ width: `${remaining}%` }} />
      </span>
    </div>
  );
}
