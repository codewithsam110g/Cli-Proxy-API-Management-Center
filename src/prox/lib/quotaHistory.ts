import { OBS_MAX_LIMIT, observabilityApi } from '@/services/api/observability';
import type { RoutingAccount, RoutingWindow } from '@/services/api/routingSessions';
import {
  forecastQuota,
  windowDurationMs,
  type QuotaForecast,
  type QuotaPoint,
} from './quotaForecast';

/** Newest rows come first, so a capped history still covers the recent burn. */
const MAX_PAGES = 4;

const ms = (iso: string): number | null => {
  const value = Date.parse(iso);
  return Number.isNaN(value) ? null : value;
};

export const accountWindow = (
  account: RoutingAccount,
  kind: 'short' | 'long'
): RoutingWindow | undefined => account.windows.find((w) => w.kind === kind);

export interface WindowRef {
  accountId: string;
  kind: 'short' | 'long';
  label: string;
}

/**
 * Samples of the last window length; the forecast trims them to the current window.
 * null = history is switched off.
 */
export async function loadWindowSamples(
  window: WindowRef,
  now: number
): Promise<QuotaPoint[] | null> {
  const from = new Date(now - windowDurationMs(window.label, window.kind)).toISOString();
  const points: QuotaPoint[] = [];
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const result = await observabilityApi.listQuota({
      auth_id: window.accountId,
      window_name: window.label,
      from,
      limit: OBS_MAX_LIMIT,
      offset: page * OBS_MAX_LIMIT,
    });
    if (!result.enabled) return null;
    for (const sample of result.samples) {
      const t = ms(sample.ts);
      if (t !== null && sample.remaining_percent !== null)
        points.push({ t, remaining: sample.remaining_percent });
    }
    if (result.samples.length < OBS_MAX_LIMIT) break;
  }
  return points;
}

export function accountForecast(
  account: RoutingAccount,
  window: RoutingWindow,
  samples: QuotaPoint[],
  now: number
): QuotaForecast {
  return forecastQuota({
    samples,
    remaining: window.remainingPercent,
    observedAt: ms(account.observedAt) ?? ms(account.lastPollSuccessAt),
    resetAt: ms(window.resetAt),
    reservePercent: window.reservePercent,
    stopped: window.stopped,
    durationMs: windowDurationMs(window.label, window.kind),
    now,
  });
}
