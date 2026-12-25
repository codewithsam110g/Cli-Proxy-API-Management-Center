import { useCallback, useEffect, useRef, useState } from 'react';
import { apiClient } from '@/services/api/client';
import { errorMessage } from './lib/errors';

export interface Resource<T> {
  data: T | null;
  error: string;
  loading: boolean;
  reload: () => Promise<void>;
}

interface ResourceOptions {
  /** Re-read on this cadence while the tab is visible. */
  pollMs?: number;
  enabled?: boolean;
}

/**
 * Loads data and keeps it fresh. Results are dropped when a newer load started, the
 * component unmounted, or the connection changed. A failed refresh keeps the last data
 * and reports the error next to it.
 *
 * `load` must be referentially stable (useCallback); a new identity means a new query and
 * clears the previous query's data.
 */
export function useResource<T>(
  load: () => Promise<T>,
  { pollMs = 0, enabled = true }: ResourceOptions = {}
): Resource<T> {
  const [state, setState] = useState<{ source: () => Promise<T>; data: T | null; error: string }>({
    source: load,
    data: null,
    error: '',
  });
  const [loading, setLoading] = useState(enabled);
  const token = useRef(0);

  const reload = useCallback(async () => {
    const id = ++token.current;
    const revision = apiClient.getConnectionRevision();
    const current = () => id === token.current && revision === apiClient.getConnectionRevision();
    setLoading(true);
    try {
      const data = await load();
      if (current()) setState({ source: load, data, error: '' });
    } catch (error) {
      if (current())
        setState((prev) => ({
          source: load,
          data: prev.source === load ? prev.data : null,
          error: errorMessage(error),
        }));
    } finally {
      if (current()) setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    const tokens = token;
    if (!enabled) {
      setLoading(false);
      return;
    }
    void reload();
    if (!pollMs)
      return () => {
        tokens.current += 1;
      };
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void reload();
    }, pollMs);
    const onVisible = () => {
      if (document.visibilityState === 'visible') void reload();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      tokens.current += 1;
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [reload, pollMs, enabled]);

  const fresh = state.source === load;
  return {
    data: fresh ? state.data : null,
    error: fresh ? state.error : '',
    loading,
    reload,
  };
}

/** Coarse clock for relative times and countdowns. */
export function useNow(intervalMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), intervalMs);
    return () => window.clearInterval(timer);
  }, [intervalMs]);
  return now;
}

export function useDebounced<T>(value: T, delayMs = 350): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

/** Runs tasks with a small concurrency limit; a failed task yields null. */
export async function mapLimited<T, R>(
  items: T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<Array<R | null>> {
  const results: Array<R | null> = new Array(items.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const index = next++;
        try {
          results[index] = await task(items[index]);
        } catch {
          results[index] = null;
        }
      }
    })
  );
  return results;
}
