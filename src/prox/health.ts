import { createContext, useContext } from 'react';
import type { ObsHealth } from '@/services/api/observability';
import type { Resource } from './hooks';
import { formatGiB } from './lib/format';
import type { Tone } from './lib/quotaForecast';

/** Shared ClickHouse health, polled once by the shell. */
export const HealthContext = createContext<Resource<ObsHealth>>({
  data: null,
  error: '',
  loading: false,
  reload: async () => {},
});
export const useHealth = () => useContext(HealthContext);

export type HealthState = 'loading' | 'unknown' | 'off' | 'unreachable' | 'paused' | 'ok';

export function healthState({
  data,
  error,
}: Pick<Resource<ObsHealth>, 'data' | 'error'>): HealthState {
  if (!data) return error ? 'unknown' : 'loading';
  if (!data.enabled) return 'off';
  if (!data.reachable) return 'unreachable';
  if (data.storage_paused) return 'paused';
  return 'ok';
}

export const HEALTH_LABEL: Record<HealthState, string> = {
  loading: 'Checking…',
  unknown: 'Status unavailable',
  off: 'Disabled',
  unreachable: 'Unreachable',
  paused: 'Storage paused',
  ok: 'Connected',
};
export const HEALTH_TONE: Record<HealthState, Tone> = {
  loading: 'muted',
  unknown: 'warn',
  off: 'muted',
  unreachable: 'err',
  paused: 'warn',
  ok: 'ok',
};

export function healthPill(resource: Pick<Resource<ObsHealth>, 'data' | 'error'>): string {
  const state = healthState(resource);
  const { data } = resource;
  if (state === 'ok' && data)
    return data.max_disk_bytes
      ? `${formatGiB(data.db_bytes_used)} / ${formatGiB(data.max_disk_bytes)} GiB`
      : `${formatGiB(data.db_bytes_used)} GiB`;
  if (state === 'off') return 'Obs off';
  if (state === 'paused') return 'Paused';
  return HEALTH_LABEL[state];
}
