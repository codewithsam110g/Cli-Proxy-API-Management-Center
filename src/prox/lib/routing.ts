import type { RoutingAccount, RoutingSession } from '@/services/api/routingSessions';

/** A conversation counts as active when it sent a turn within this window. */
export const ACTIVE_WINDOW_MS = 30 * 60_000;

export const isActiveSession = (session: RoutingSession, now: number): boolean => {
  const seen = Date.parse(session.lastSeen);
  return !Number.isNaN(seen) && now - seen <= ACTIVE_WINDOW_MS;
};

export type AccountState = 'disabled' | 'exhausted' | 'draining' | 'reserve' | 'ready';

export function accountState(account: RoutingAccount): AccountState {
  if (account.disabled) return 'disabled';
  if (account.quotaExhausted) return 'exhausted';
  if (account.draining) return 'draining';
  if (account.quotaStopped) return 'reserve';
  return 'ready';
}

export const ACCOUNT_STATE_LABEL: Record<AccountState, string> = {
  ready: 'Active',
  draining: 'Draining',
  reserve: 'In reserve',
  exhausted: 'Exhausted',
  disabled: 'Disabled',
};
export const ACCOUNT_STATE_TONE: Record<AccountState, 'ok' | 'warn' | 'err' | 'muted'> = {
  ready: 'ok',
  draining: 'warn',
  reserve: 'warn',
  exhausted: 'err',
  disabled: 'muted',
};

/** Lowest known remaining share across the account's windows. */
export function lowestRemaining(account: RoutingAccount): number | null {
  const known = account.windows
    .map((w) => w.remainingPercent)
    .filter((value): value is number => value !== null);
  return known.length ? Math.min(...known) : account.remainingPercent;
}

/** Accounts the backend could accept for a manual move of this session. */
export const moveTargets = (session: RoutingSession, accounts: RoutingAccount[]) =>
  accounts.filter(
    (a) =>
      a.id !== session.authId &&
      a.provider === session.provider &&
      !a.disabled &&
      !a.draining &&
      !a.quotaExhausted
  );

export interface SessionRow {
  session: RoutingSession;
  nested: boolean;
}

/** Newest first, subagents directly below their parent when the parent is listed. */
export function orderSessions(sessions: RoutingSession[]): SessionRow[] {
  const byRecency = [...sessions].sort(
    (a, b) => (Date.parse(b.lastSeen) || 0) - (Date.parse(a.lastSeen) || 0)
  );
  const listed = new Set(sessions.map((s) => s.sessionId));
  const isChild = (s: RoutingSession) =>
    s.parentSessionId !== '' && s.parentSessionId !== s.sessionId && listed.has(s.parentSessionId);
  const rows: SessionRow[] = [];
  const placed = new Set<string>();
  const place = (session: RoutingSession, nested: boolean) => {
    if (placed.has(session.id)) return;
    placed.add(session.id);
    rows.push({ session, nested });
    for (const child of byRecency)
      if (isChild(child) && child.parentSessionId === session.sessionId) place(child, true);
  };
  for (const session of byRecency) if (!isChild(session)) place(session, false);
  // Parent cycles must not hide sessions.
  for (const session of byRecency) place(session, false);
  return rows;
}
