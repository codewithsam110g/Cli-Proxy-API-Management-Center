import type { RoutingAccount } from '@/services/api/routingSessions';
import { formatAgo, formatPercent, formatShortTime, providerName } from '../lib/format';
import { forecastVerdict, type QuotaForecast } from '../lib/quotaForecast';
import { ACCOUNT_STATE_LABEL, accountState } from '../lib/routing';
import { ProviderDot } from '../ui';
import { QuotaForecastGraph } from './QuotaForecastGraph';

const burnText = (burn: number | null) => {
  if (burn === null) return 'rate unknown';
  if (burn === 0) return 'idle';
  return `−${burn < 1 ? burn.toFixed(2) : burn.toFixed(1)}%/hr`;
};

const secondaryTone = (f: QuotaForecast): 'err' | 'warn' | 'accent' | 'muted' => {
  if (f.remaining === null) return 'muted';
  if (f.status === 'exhausted' || f.remaining <= 10) return 'err';
  if (f.status === 'reserve' || f.status === 'hits-reserve' || f.remaining <= 20) return 'warn';
  return 'accent';
};

const formatResetIn = (resetAt: number | null, now: number): string => {
  if (resetAt === null) return 'reset unknown';
  const mins = Math.max(0, Math.round((resetAt - now) / 60_000));
  if (mins < 60) return `resets in ${mins}m`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `resets in ${hours}h ${mins % 60}m`;
  return `resets ${formatShortTime(new Date(resetAt).toISOString(), now)}`;
};

export function AccountForecastPanel({
  account,
  active,
  forecast,
  secondaryForecast,
  windowName,
  secondaryTag,
  now,
  syncedVia,
  busy = false,
  onFlipWindow,
  onDrain,
  onRefresh,
  onConfigure,
}: {
  account: RoutingAccount;
  /** Conversations active right now. */
  active: number;
  /** null = this account reports no such window. */
  forecast: QuotaForecast | null;
  /** Companion window (e.g. weekly 7d while viewing 5h) overlaid in graph + slim bar below. */
  secondaryForecast?: QuotaForecast | null;
  windowName: string;
  secondaryTag?: string;
  now: number;
  /** Set for accounts outside the gateway: names the sync and leaves out the controls. */
  syncedVia?: string;
  busy?: boolean;
  onFlipWindow?: () => void;
  onDrain?: () => void;
  onRefresh?: () => void;
  onConfigure?: () => void;
}) {
  const state = accountState(account);
  const name = account.label || account.id;
  const primaryVerdict = forecast
    ? syncedVia && forecast.remaining === null
      ? { tone: 'muted' as const, text: 'Waiting for the next sync' }
      : forecastVerdict(forecast)
    : {
        tone: 'muted' as const,
        text: account.windows.length
          ? `No ${windowName} window reported`
          : account.observedAt || account.lastPollAt
            ? 'This account reports no quota windows'
            : 'Quota not checked yet',
      };
  const secTag = secondaryTag || '7d';
  const secTone = secondaryForecast ? secondaryTone(secondaryForecast) : 'muted';
  const secTight = Boolean(
    secondaryForecast &&
      secondaryForecast.remaining !== null &&
      (secondaryForecast.status === 'exhausted' ||
        secondaryForecast.status === 'reserve' ||
        secondaryForecast.status === 'hits-reserve' ||
        (secondaryForecast.remaining <= 20 &&
          (forecast?.remaining === null ||
            forecast?.remaining === undefined ||
            secondaryForecast.remaining < forecast.remaining)))
  );
  const secVerdict = secondaryForecast ? forecastVerdict(secondaryForecast) : null;
  const verdict =
    secTight && secVerdict
      ? {
          tone: secTone === 'err' ? ('err' as const) : ('warn' as const),
          text: `${secTag} ${secVerdict.text.charAt(0).toLowerCase()}${secVerdict.text.slice(1)}`,
        }
      : primaryVerdict;

  const tone =
    forecast?.status === 'exhausted'
      ? 'err'
      : primaryVerdict.tone === 'warn' || primaryVerdict.tone === 'ok'
        ? primaryVerdict.tone
        : 'muted';
  const status = [
    providerName(account.provider),
    syncedVia ? `Synced via ${syncedVia}` : `${active} active`,
    ...(state === 'ready' ? [] : [ACCOUNT_STATE_LABEL[state].toLowerCase()]),
    ...(account.observedAt ? [`checked ${formatAgo(account.observedAt, now)}`] : []),
  ].join(' · ');
  const panelClass = secTight
    ? `acct-panel ${secTone === 'err' ? 'acct-panel-err' : 'acct-panel-warn'}`
    : 'acct-panel';

  return (
    <article className={panelClass} aria-label={name}>
      <div className="acct-head">
        <div>
          <div className="acct-name">
            <ProviderDot provider={account.provider} />
            {name}
          </div>
          <div className="acct-meta">{status}</div>
        </div>
        <div className="pct-side">
          <div className="pct-pair">
            <span className={`pct-big tone-${tone}`}>
              {formatPercent(forecast?.remaining ?? null)}
            </span>
            {secondaryForecast && secondaryForecast.remaining !== null && (
              <span className={`pct-sec mono tone-${secTone}`}>
                {secTag} {formatPercent(secondaryForecast.remaining)}
              </span>
            )}
          </div>
          {forecast && forecast.remaining !== null && (
            <div className="mono muted">{burnText(forecast.burnPerHour)}</div>
          )}
        </div>
      </div>
      {forecast ? (
        <QuotaForecastGraph
          forecast={forecast}
          secondary={secondaryForecast}
          label={`${name} ${windowName} quota`}
        />
      ) : (
        <div className="graph-box">
          <div className="graph-empty">No quota data</div>
        </div>
      )}
      {secondaryForecast && secondaryForecast.remaining !== null && (
        <button
          className="sec-bar-strip"
          type="button"
          onClick={onFlipWindow}
          disabled={!onFlipWindow}
          title={`Switch primary graph to ${secTag}`}
        >
          <span className="mono muted">{secTag}</span>
          <span className="sec-bar-track">
            <span
              className={`sec-bar-fill sec-fill-${secTone}`}
              style={{ width: `${Math.max(0, Math.min(100, secondaryForecast.remaining))}%` }}
            />
            {secondaryForecast.hasReserve && secondaryForecast.reserve > 0 && (
              <span
                className="sec-bar-reserve"
                style={{ left: `${Math.min(100, secondaryForecast.reserve)}%` }}
              />
            )}
          </span>
          <span className={`mono ${secTight ? `tone-${secTone}` : 'muted'}`}>
            {formatResetIn(secondaryForecast.resetAt, now)}
          </span>
        </button>
      )}
      <div className="acct-foot">
        <span className={`tone-${verdict.tone}`}>
          {verdict.text}
          {account.lastPollError && (
            <span className="tone-err"> · last check failed: {account.lastPollError}</span>
          )}
        </span>
        {!syncedVia && (
          <div className="filter-group">
            <button className="link" type="button" onClick={onConfigure}>
              Configure
            </button>
            <button
              className="btn-quiet"
              type="button"
              disabled={busy || account.disabled}
              onClick={onRefresh}
            >
              Refresh
            </button>
            <button
              className="btn-quiet"
              type="button"
              disabled={busy || account.disabled}
              onClick={onDrain}
            >
              {account.draining ? 'Resume' : 'Drain'}
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
