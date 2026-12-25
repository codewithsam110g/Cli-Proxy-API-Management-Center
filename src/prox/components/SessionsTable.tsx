import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  cacheReadPercent,
  type RoutingAccount,
  type RoutingSession,
} from '@/services/api/routingSessions';
import { useClientLabels } from '../lib/clientLabels';
import { formatAgo, formatPercent, shortId } from '../lib/format';
import {
  ACCOUNT_STATE_LABEL,
  ACCOUNT_STATE_TONE,
  accountState,
  lowestRemaining,
  moveTargets,
  orderSessions,
} from '../lib/routing';
import { EmptyRow, Modal, Pill, ProviderDot } from '../ui';

export function SessionsTable({
  sessions,
  accounts,
  clientIps,
  now,
  empty,
  onMove,
}: {
  sessions: RoutingSession[];
  accounts: RoutingAccount[];
  /** Latest recorded client IP by session ID. */
  clientIps: Map<string, string>;
  now: number;
  empty: string;
  onMove: (session: RoutingSession, authId: string) => Promise<unknown>;
}) {
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const { displayClient } = useClientLabels();
  const [movingId, setMovingId] = useState('');
  const movingSession = movingId ? sessions.find((s) => s.id === movingId) : undefined;
  return (
    <>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Session</th>
              <th>User / IP</th>
              <th>Model</th>
              <th>Account</th>
              <th>Turns &amp; cache</th>
              <th>Last active</th>
              <th>Action</th>
            </tr>
          </thead>
          <tbody>
            {sessions.length === 0 && <EmptyRow columns={7}>{empty}</EmptyRow>}
            {orderSessions(sessions).map(({ session, nested }) => {
              const account = byId.get(session.authId);
              const target = byId.get(session.pendingAuthId);
              const ip = session.lastClientIp || clientIps.get(session.sessionId) || '';
              const client = displayClient(ip, session.callerScope);
              const clientDetail =
                client.secondary || (ip && session.callerScope && shortId(session.callerScope, 10));
              const cache = cacheReadPercent(session);
              const targets = moveTargets(session, accounts);
              return (
                <tr key={session.id}>
                  <td>
                    <span className={nested ? 'nested' : ''}>
                      <Link
                        className="link mono"
                        to={`/logs?${new URLSearchParams({ session_id: session.sessionId, range: 'all' })}`}
                        title={session.sessionId}
                      >
                        {shortId(session.sessionId, 18)}
                      </Link>
                    </span>{' '}
                    {session.parentSessionId && <Pill>Subagent</Pill>}{' '}
                    {session.pendingAuthId && (
                      <Pill tone="accent">
                        Moving → {target?.label || shortId(session.pendingAuthId)}
                      </Pill>
                    )}
                  </td>
                  <td title={session.callerScope || undefined}>
                    <div className={client.secondary ? undefined : 'mono'}>
                      {client.primary || '—'}
                    </div>
                    {clientDetail && <div className="mono muted">{clientDetail}</div>}
                  </td>
                  <td className="mono">{session.model || '—'}</td>
                  <td>
                    <ProviderDot provider={account?.provider ?? session.provider} />
                    {account?.label || shortId(session.authId, 24)}
                  </td>
                  <td className="mono">
                    {session.successes}
                    {session.failures > 0 && (
                      <span className="tone-err"> · {session.failures} failed</span>
                    )}
                    <span className="muted">
                      {' '}
                      · {cache === null ? 'cache —' : `${formatPercent(cache)} cached`}
                    </span>
                  </td>
                  <td className="muted">{formatAgo(session.lastSeen, now)}</td>
                  <td>
                    {targets.length ? (
                      <button
                        className="btn-quiet"
                        type="button"
                        aria-label={`Move session ${session.sessionId}`}
                        onClick={() => setMovingId(session.id)}
                      >
                        {session.pendingAuthId ? 'Change move' : 'Move'}
                      </button>
                    ) : (
                      <span className="muted">—</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {movingSession && (
        <MoveSessionModal
          session={movingSession}
          currentAccount={byId.get(movingSession.authId)}
          targets={moveTargets(movingSession, accounts)}
          onClose={() => setMovingId('')}
          onMove={async (authId) => {
            await onMove(movingSession, authId);
            setMovingId('');
          }}
        />
      )}
    </>
  );
}

function MoveSessionModal({
  session,
  currentAccount,
  targets,
  onClose,
  onMove,
}: {
  session: RoutingSession;
  currentAccount: RoutingAccount | undefined;
  targets: RoutingAccount[];
  onClose: () => void;
  onMove: (authId: string) => Promise<void>;
}) {
  const [busyId, setBusyId] = useState('');
  return (
    <Modal
      title="Move conversation"
      sub={`Applies on the next safe turn for ${shortId(session.sessionId, 20)}`}
      width={480}
      onClose={onClose}
    >
      <dl className="meta-grid">
        <dt>Model</dt>
        <dd className="mono">{session.model || '—'}</dd>
        <dt>Current</dt>
        <dd>
          <ProviderDot provider={currentAccount?.provider ?? session.provider} />
          {currentAccount?.label || shortId(session.authId, 24)}
        </dd>
      </dl>
      <div className="move-list">
        {targets.map((a) => {
          const state = accountState(a);
          const pct = lowestRemaining(a);
          return (
            <button
              key={a.id}
              className="move-option"
              type="button"
              disabled={busyId !== ''}
              onClick={() => {
                setBusyId(a.id);
                void onMove(a.id).finally(() => setBusyId(''));
              }}
            >
              <span>
                <ProviderDot provider={a.provider} />
                <strong>{a.label || shortId(a.id, 24)}</strong>
              </span>
              <span className="filter-group">
                <Pill tone={ACCOUNT_STATE_TONE[state]}>{ACCOUNT_STATE_LABEL[state]}</Pill>
                <span className="mono">{formatPercent(pct)}</span>
                <span className="muted">{busyId === a.id ? 'Moving…' : '→'}</span>
              </span>
            </button>
          );
        })}
      </div>
    </Modal>
  );
}
