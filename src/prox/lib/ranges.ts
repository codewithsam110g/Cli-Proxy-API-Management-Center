import type { ObsBucket } from '@/services/api/observability';

export type RangeKey = '1h' | '24h' | '7d' | '30d' | 'all';
const HOUR = 3_600_000;
const SPAN: Record<Exclude<RangeKey, 'all'>, number> = {
  '1h': HOUR,
  '24h': 24 * HOUR,
  '7d': 7 * 24 * HOUR,
  '30d': 30 * 24 * HOUR,
};

export const isRange = (value: string | null): value is RangeKey =>
  value === 'all' || (value !== null && Object.prototype.hasOwnProperty.call(SPAN, value));

export const rangeFrom = (range: RangeKey, now: number): string | undefined =>
  range === 'all' ? undefined : new Date(now - SPAN[range]).toISOString();

export const rangeBucket = (range: RangeKey): ObsBucket =>
  range === '1h' ? 'minute' : range === '24h' ? 'hour' : 'day';

const STEP: Record<string, number> = { minute: 60_000, hour: HOUR, day: 24 * HOUR };

/** Inserts null for buckets without rows, so gaps stay visible on the time axis. */
export function fillSeries<T extends { bucket: string }>(
  series: T[],
  bucket: string,
  range: RangeKey,
  now: number
): Array<{ t: number; point: T | null }> {
  const step = STEP[bucket] ?? STEP.day;
  const byTime = new Map<number, T>();
  for (const point of series) {
    const t = Date.parse(point.bucket);
    if (!Number.isNaN(t)) byTime.set(Math.floor(t / step) * step, point);
  }
  if (!byTime.size) return [];
  const first = Math.min(...byTime.keys());
  const start =
    range === 'all' ? first : Math.min(first, Math.floor((now - SPAN[range]) / step) * step);
  const end = Math.max(Math.floor(now / step) * step, ...byTime.keys());
  // A bar per bucket stops being readable long before this.
  const from = Math.max(start, end - 399 * step);
  const result: Array<{ t: number; point: T | null }> = [];
  for (let t = from; t <= end; t += step) result.push({ t, point: byTime.get(t) ?? null });
  return result;
}

/** Day buckets are UTC days; shorter buckets are shown in local time. */
export function bucketLabel(t: number, bucket: string): string {
  const date = new Date(t);
  if (bucket === 'day')
    return date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', timeZone: 'UTC' });
  return date.toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Compact axis form: a date for day buckets, a time otherwise. */
export const tickLabel = (t: number, bucket: string): string =>
  bucket === 'day'
    ? bucketLabel(t, bucket)
    : new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
