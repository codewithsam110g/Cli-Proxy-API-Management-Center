import type { ObsSourceFilter } from '@/services/api/observability';

/** The value doubles as the URL and API filter; 'all' sends no filter. */
export type SourceKey = 'all' | 'live' | 'backfill' | 't3_import,agy_sync';

export const SOURCE_OPTIONS: Array<{ value: SourceKey; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'live', label: 'Live' },
  { value: 'backfill', label: 'Backfill' },
  { value: 't3_import,agy_sync', label: 'T3 / Local' },
];

export const parseSource = (value: string | null): SourceKey =>
  SOURCE_OPTIONS.find((option) => option.value === value)?.value ?? 'all';

export const sourceFilter = (key: SourceKey): ObsSourceFilter => (key === 'all' ? '' : key);

/** Row badge; live rows carry none. */
export const SOURCE_BADGE: Record<string, string> = {
  backfill: 'backfill',
  t3_import: 'T3 import',
  agy_sync: 'agy sync',
};
