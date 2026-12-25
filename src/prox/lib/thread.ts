import {
  observabilityApi,
  type ObsRequest,
  type ObsSession,
  type ObsTokens,
} from '@/services/api/observability';

export const THREAD_TURNS = 100;

export interface Thread {
  enabled: boolean;
  /** Oldest first. */
  turns: ObsRequest[];
  /** Turns stored for the session; can exceed `turns`, which then holds the newest ones. */
  total: number;
  /** Rollup of the whole session, only looked up when `turns` is not all of it. */
  session: ObsSession | null;
}

export async function loadThread(sessionId: string): Promise<Thread> {
  const page = await observabilityApi.listRequests({ session_id: sessionId, limit: THREAD_TURNS });
  let session: ObsSession | null = null;
  if (page.enabled && page.total > page.requests.length) {
    try {
      // There is no session filter; the search also matches session IDs.
      const found = await observabilityApi.listSessions({ q: sessionId, limit: 20 });
      session = found.sessions.find((s) => s.session_id === sessionId) ?? null;
    } catch {
      // The header then says that it covers the loaded turns only.
    }
  }
  return {
    enabled: page.enabled,
    // The backend returns newest first.
    turns: [...page.requests].reverse(),
    total: Math.max(page.total, page.requests.length),
    session,
  };
}

/** Imported usage history carries token counts but no message text. */
export const isTokenOnly = (turn: ObsRequest): boolean =>
  (turn.source === 't3_import' || turn.source === 'agy_sync') &&
  !turn.user_preview &&
  !turn.assistant_preview;

export const sumTokens = (rows: ObsTokens[]): ObsTokens => {
  const sum = (key: keyof ObsTokens) => rows.reduce((acc, row) => acc + row[key], 0);
  return {
    input_tokens: sum('input_tokens'),
    cache_read_tokens: sum('cache_read_tokens'),
    cache_write_tokens: sum('cache_write_tokens'),
    output_tokens: sum('output_tokens'),
    reasoning_tokens: sum('reasoning_tokens'),
  };
};
