import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiClient } from '@/services/api/client';
import type { ObsStreamEvent, ObsStreamEventType } from '@/services/api/observability';
import { useAuthStore } from '@/stores/useAuthStore';
import { isRecord } from '@/utils/helpers';
import { isOwnerSession } from './owner';

const STREAM_PATH = '/observability/history/stream';
const RETRY_MIN_MS = 2_000;
const RETRY_MAX_MS = 10_000;
/** The gateway sends a keepalive every 25 s; three missed ones mean a dead connection. */
const SILENCE_MS = 80_000;
/**
 * Events are sent when a row is queued, but the gateway writes queued rows in batches
 * (every 2 s by default). A second refresh picks up what the first one was too early for.
 */
const SETTLE_MS = 2_500;

export type StreamState = 'connected' | 'reconnecting' | 'off';

export interface SseFrame {
  event: string;
  data: string;
}

/** Incremental `text/event-stream` parser; feed it decoded chunks split at any position. */
export function createSseParser(onFrame: (frame: SseFrame) => void): (chunk: string) => void {
  let buffer = '';
  let event = '';
  let data: string[] = [];
  let skipLf = false;
  const takeLine = (line: string) => {
    if (!line) {
      if (data.length) onFrame({ event: event || 'message', data: data.join('\n') });
      event = '';
      data = [];
      return;
    }
    const colon = line.indexOf(':');
    if (colon === 0) return; // Comment, such as ": keepalive".
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value;
    else if (field === 'data') data.push(value);
  };
  return (chunk) => {
    // A CRLF may be cut in half by a chunk boundary.
    buffer += skipLf && chunk.startsWith('\n') ? chunk.slice(1) : chunk;
    if (chunk) skipLf = chunk.endsWith('\r');
    const lines = buffer.split(/\r\n|\n|\r/);
    buffer = lines.pop() ?? '';
    lines.forEach(takeLine);
  };
}

const EVENT_TYPES: readonly string[] = ['request', 'route_event', 'quota_sample'];

const parseJson = (value: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : null;
  } catch {
    return null;
  }
};

export function parseStreamEvent({ event, data }: SseFrame): ObsStreamEvent | null {
  if (!EVENT_TYPES.includes(event)) return null;
  const payload = parseJson(data);
  return payload ? ({ ...payload, type: event } as ObsStreamEvent) : null;
}

/** A refusal that trying again cannot change: old gateway, switched off, or not allowed. */
async function isFinal(response: Response): Promise<boolean> {
  if (response.ok)
    return !response.body || !response.headers.get('content-type')?.includes('text/event-stream');
  if (response.status === 503)
    return parseJson(await response.text().catch(() => ''))?.enabled === false;
  return response.status < 500 && response.status !== 408 && response.status !== 429;
}

/**
 * Follows the owner-only history stream until the returned function is called or the
 * connection changes. Drops are retried with a bounded backoff; 'off' is final.
 */
export function subscribeObservabilityStream({
  onEvent,
  onState,
}: {
  onEvent: (event: ObsStreamEvent) => void;
  onState: (state: StreamState) => void;
}): () => void {
  if (!isOwnerSession()) {
    onState('off');
    return () => {};
  }
  const revision = apiClient.getConnectionRevision();
  let stopped = false;
  let attempt: AbortController | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let delay = RETRY_MIN_MS;

  const stop = () => {
    stopped = true;
    clearTimeout(retry);
    unsubscribe();
    attempt?.abort();
  };
  const finish = () => {
    if (stopped) return;
    stop();
    onState('off');
  };
  const unsubscribe = useAuthStore.subscribe(() => {
    if (apiClient.getConnectionRevision() !== revision) finish();
  });
  const active = () => {
    if (!stopped && apiClient.getConnectionRevision() !== revision) finish();
    return !stopped;
  };

  /** Resolves when the connection ended; true = do not connect again. */
  const follow = async (controller: AbortController): Promise<boolean> => {
    const { url, headers } = apiClient.streamRequest(STREAM_PATH);
    let silence = setTimeout(() => controller.abort(), SILENCE_MS);
    try {
      const response = await fetch(url, { headers, signal: controller.signal, cache: 'no-store' });
      if (await isFinal(response)) return true;
      if (!response.ok || !response.body) return false;
      const openedAt = Date.now();
      let disabled = false;
      const parse = createSseParser((frame) => {
        if (stopped) return;
        if (frame.event === 'ready') {
          disabled = parseJson(frame.data)?.enabled === false;
          if (!disabled) onState('connected');
          return;
        }
        const event = parseStreamEvent(frame);
        if (event) onEvent(event);
      });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      for (;;) {
        const { done, value } = await reader.read();
        if (!active() || done) return false;
        clearTimeout(silence);
        silence = setTimeout(() => controller.abort(), SILENCE_MS);
        parse(decoder.decode(value, { stream: true }));
        if (disabled) return true;
        // Only a connection that lasted earns a quick retry.
        if (Date.now() - openedAt > RETRY_MAX_MS) delay = RETRY_MIN_MS;
      }
    } finally {
      clearTimeout(silence);
      controller.abort();
    }
  };

  const connect = async () => {
    if (!active()) return;
    attempt = new AbortController();
    let final = false;
    try {
      final = await follow(attempt);
    } catch {
      // Network drop or silence: retried below.
    }
    if (!active()) return;
    if (final) {
      finish();
      return;
    }
    onState('reconnecting');
    retry = setTimeout(() => void connect(), delay);
    delay = Math.min(delay * 2, RETRY_MAX_MS);
  };
  void connect();
  return stop;
}

type Listener = (event: ObsStreamEvent) => void;
export interface ObsStream {
  state: StreamState;
  listen: (listener: Listener) => () => void;
}

/** One stream per page; its parts attach with `useStreamRefresh`. */
export function useObservabilityStream(enabled: boolean): ObsStream {
  const [state, setState] = useState<StreamState>('off');
  const listeners = useRef(new Set<Listener>());
  useEffect(() => {
    if (!enabled) return;
    const stop = subscribeObservabilityStream({
      onEvent: (event) => listeners.current.forEach((listener) => listener(event)),
      onState: setState,
    });
    return () => {
      stop();
      setState('off');
    };
  }, [enabled]);
  const listen = useCallback((listener: Listener) => {
    const { current } = listeners;
    current.add(listener);
    return () => {
      current.delete(listener);
    };
  }, []);
  return useMemo(() => ({ state, listen }), [state, listen]);
}

/**
 * Turns bursts of events into few refreshes: one `delayMs` after the first event, one more
 * once the last row is written. Runs never overlap, because a newer load discards the
 * result of an older one and steady traffic would then never show anything.
 */
export function createRefresher(
  refresh: () => Promise<unknown>,
  delayMs: number,
  settleMs = SETTLE_MS
): { notify: () => void; stop: () => void } {
  let soon: ReturnType<typeof setTimeout> | undefined;
  let settle: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let again = false;
  let stopped = false;
  const schedule = () => {
    soon ??= setTimeout(() => {
      soon = undefined;
      void run();
    }, delayMs);
  };
  const run = async () => {
    if (running) {
      again = true;
      return;
    }
    running = true;
    try {
      await refresh();
    } catch {
      // The resource reports its own errors.
    }
    running = false;
    if (again && !stopped) schedule();
    again = false;
  };
  return {
    notify: () => {
      if (stopped) return;
      schedule();
      clearTimeout(settle);
      settle = setTimeout(() => void run(), delayMs + settleMs);
    },
    stop: () => {
      stopped = true;
      clearTimeout(soon);
      clearTimeout(settle);
    },
  };
}

/** `types` and `refresh` must be referentially stable. */
export function useStreamRefresh(
  { listen }: ObsStream,
  types: readonly ObsStreamEventType[],
  refresh: () => Promise<unknown>,
  delayMs: number,
  enabled = true
): void {
  useEffect(() => {
    if (!enabled) return;
    const refresher = createRefresher(async () => {
      // A hidden tab catches up through its poll when it is shown again.
      if (document.visibilityState === 'visible') await refresh();
    }, delayMs);
    const detach = listen((event) => {
      if (types.includes(event.type)) refresher.notify();
    });
    return () => {
      detach();
      refresher.stop();
    };
  }, [listen, types, refresh, delayMs, enabled]);
}
