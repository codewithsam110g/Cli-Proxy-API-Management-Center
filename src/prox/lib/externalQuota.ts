import type { ObsQuotaSample } from '@/services/api/observability';
import type { RoutingAccount, RoutingWindow } from '@/services/api/routingSessions';

/** Read-only account the gateway does not route to; its quota is pushed by a local sync. */
export interface ExternalAccount extends RoutingAccount {
  /** `auth_id` in the quota history. `id` also names the pool, so it is unique per panel. */
  authId: string;
}

const DAY_MS = 86_400_000;
const SHORT = /(?<![a-z0-9])(?:(?:5|five)[\s_-]*h(?:ours?|rs?)?|hourly)(?![a-z0-9])/i;
const LONG = /(?<![a-z0-9])(?:week(?:ly)?|month(?:ly)?|(?:7|seven)[\s_-]*d(?:ays?)?)(?![a-z0-9])/i;
const FILLER = /(?:[\s_-]+(?:limit|remaining|window|quota))+[\s)_-]*$/i;
const EDGES = /^[\s·:|/()_-]+|[\s·:|/()_-]+$/g;

/** Splits a name like "Gemini Models · 5-hour" into its pool and window length. */
export function splitWindowName(
  name: string,
  resetInMs: number
): { kind: 'short' | 'long'; pool: string } {
  const match = SHORT.test(name) ? SHORT : LONG.test(name) ? LONG : null;
  // A bare pool name says nothing about the length, but a reset days away does.
  if (!match) return { kind: resetInMs > DAY_MS ? 'long' : 'short', pool: name.trim() };
  return {
    kind: match === SHORT ? 'short' : 'long',
    pool: ` ${name.replace(match, '')}`.replace(FILLER, '').replace(EDGES, ''),
  };
}

/** One entry per pool, built from the newest sample of each of its windows. */
export function externalAccounts(
  samples: ObsQuotaSample[],
  gatewayAccounts: RoutingAccount[],
  now: number
): ExternalAccount[] {
  const gateway = new Set(gatewayAccounts.map((a) => a.id));
  const pools = new Map<string, { pool: string; newest: Map<string, ObsQuotaSample> }>();
  for (const sample of samples) {
    // Other unknown ids are credentials that were removed from the gateway.
    if (sample.source !== 'agy_sync' || !sample.auth_id || !sample.ts) continue;
    if (gateway.has(sample.auth_id)) continue;
    const { kind, pool } = splitWindowName(
      sample.window_name,
      Date.parse(sample.reset_at) - Date.parse(sample.ts)
    );
    const id = pool ? `${sample.auth_id}#${pool}` : sample.auth_id;
    const entry = pools.get(id) ?? { pool, newest: new Map<string, ObsQuotaSample>() };
    const seen = entry.newest.get(kind);
    if (!seen || Date.parse(sample.ts) > Date.parse(seen.ts)) entry.newest.set(kind, sample);
    pools.set(id, entry);
  }
  return [...pools]
    .map(([id, { pool, newest }]): ExternalAccount => {
      const windows = (['short', 'long'] as const).flatMap((kind): RoutingWindow[] => {
        const sample = newest.get(kind);
        if (!sample) return [];
        // After the reset the last reading no longer describes the current window.
        const expired = sample.reset_at !== '' && Date.parse(sample.reset_at) <= now;
        return [
          {
            kind,
            label: sample.window_name,
            remainingPercent: expired ? null : sample.remaining_percent,
            resetAt: expired ? '' : sample.reset_at,
            reservePercent: null,
            stopped: false,
          },
        ];
      });
      const latest = [...newest.values()].reduce((a, b) =>
        Date.parse(b.ts) > Date.parse(a.ts) ? b : a
      );
      const known = windows
        .map((w) => w.remainingPercent)
        .filter((value): value is number => value !== null);
      const name = latest.account_label || latest.auth_id;
      return {
        id,
        authId: latest.auth_id,
        label: pool ? `${name} · ${pool}` : name,
        provider: latest.provider,
        disabled: false,
        draining: false,
        recentSessions: 0,
        remainingPercent: known.length ? Math.min(...known) : null,
        observedAt: latest.ts,
        quotaStopped: false,
        quotaStopReason: '',
        quotaExhausted: known.some((value) => value <= 0),
        windows,
        lastPollAt: '',
        lastPollSuccessAt: '',
        lastPollError: '',
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}
