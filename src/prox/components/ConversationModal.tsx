import { useCallback, useEffect, useRef, useState } from 'react';
import { observabilityApi, type ObsRequest } from '@/services/api/observability';
import { useResource } from '../hooks';
import { formatCount, formatDateTime, formatMs, formatRatio, formatTokens } from '../lib/format';
import { cacheRatio, totalTokens } from '../lib/pricing';
import { SOURCE_BADGE } from '../lib/source';
import { isTokenOnly, loadThread, sumTokens, type Thread } from '../lib/thread';
import { Modal, Notice, Pill, ProviderDot } from '../ui';
import { ClientNames } from './ClientName';
import { ObservabilityOff } from './ObservabilityNotice';
import { ConversationView, RawBodies } from './TurnInspector';

interface ThreadActions {
  accountName: (id: string) => string;
  /** Opens one request in the full turn inspector. */
  onInspect: (requestId: string) => void;
}

export function ConversationModal({
  sessionId,
  onClose,
  onRequests,
  ...actions
}: ThreadActions & {
  sessionId: string;
  onClose: () => void;
  onRequests: () => void;
}) {
  const thread = useResource(useCallback(() => loadThread(sessionId), [sessionId]));
  return (
    <Modal
      title="Conversation"
      sub={<span className="mono">{sessionId}</span>}
      width={920}
      actions={
        <button className="btn-quiet" type="button" onClick={onRequests}>
          View raw requests
        </button>
      }
      onClose={onClose}
    >
      {thread.error ? (
        <Notice tone="err" title="Could not load this conversation">
          {thread.error}{' '}
          <button className="link" type="button" onClick={() => void thread.reload()}>
            Try again
          </button>
        </Notice>
      ) : !thread.data ? (
        <p className="muted">Loading conversation…</p>
      ) : !thread.data.enabled ? (
        <ObservabilityOff />
      ) : (
        <ConversationThread thread={thread.data} {...actions} />
      )}
    </Modal>
  );
}

const unique = (values: string[]) => [...new Set(values.filter(Boolean))];

export function ConversationThread({
  thread: { turns, total, session },
  accountName,
  onInspect,
}: ThreadActions & { thread: Thread }) {
  const scroller = useRef<HTMLOListElement>(null);
  const newestFirst = [...turns].reverse();
  const latest = newestFirst.find((t) => t.request_id && !isTokenOnly(t))?.request_id ?? '';
  const [open, setOpen] = useState(() => new Set(latest ? [latest] : []));

  // Long threads start at the newest exchange, like any chat.
  const showLatest = useCallback(() => {
    const list = scroller.current;
    const item = list?.querySelector<HTMLElement>('[data-latest]') ?? list?.lastElementChild;
    if (list && item)
      list.scrollTop += item.getBoundingClientRect().top - list.getBoundingClientRect().top;
  }, []);
  useEffect(showLatest, [showLatest]);

  if (!turns.length) return <Notice>No turns are stored for this session.</Notice>;

  const usage = session ?? sumTokens(turns);
  const partial = total > turns.length;
  const project = session?.project || (newestFirst.find((t) => t.project)?.project ?? '');
  const models = session?.models ?? turns.map((t) => t.serving_model || t.requested_model);
  const labels = new Map(turns.map((t) => [t.auth_id, t.account_label]));
  const accounts = (session?.auth_ids ?? turns.map((t) => t.auth_id)).map(
    (id) => labels.get(id) || (id && accountName(id))
  );
  const clientIps = unique(session?.client_ips ?? newestFirst.map((t) => t.client_ip));
  const callerScope =
    session?.caller_scope || (newestFirst.find((t) => t.caller_scope)?.caller_scope ?? '');
  const imported = turns.filter(isTokenOnly).length;
  const toggle = (id: string) =>
    setOpen((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <>
      <dl className="meta-grid">
        {project && (
          <>
            <dt>Project</dt>
            <dd>
              <Pill>{project}</Pill>
            </dd>
          </>
        )}
        {(clientIps.length > 0 || callerScope) && (
          <>
            <dt>User / IP</dt>
            <dd>
              <ClientNames ips={clientIps} callerScope={callerScope} />
            </dd>
          </>
        )}
        <dt>Models</dt>
        <dd className="mono">{unique(models).join(', ') || '—'}</dd>
        <dt>Accounts</dt>
        <dd>{unique(accounts).join(', ') || '—'}</dd>
        <dt>Usage</dt>
        <dd className="mono">
          {formatCount(total)} turn{total === 1 ? '' : 's'} · {formatTokens(totalTokens(usage))}{' '}
          tokens · {formatRatio(cacheRatio(usage), 0)} cached
          {partial && !session && (
            <span className="muted"> (tokens of the latest {turns.length} turns)</span>
          )}
        </dd>
      </dl>
      {imported === turns.length && (
        <Notice title="Imported usage history — token & model metrics only">
          Message text was not stored for these turns.
        </Notice>
      )}
      {partial && (
        <p className="thread-note">
          Showing the latest {turns.length} of {formatCount(total)} turns. Raw requests has the
          earlier ones.
        </p>
      )}
      <ol className="thread" ref={scroller} tabIndex={0} aria-label="Turns, oldest first">
        {turns.map((turn, i) => (
          <ThreadTurn
            key={`${turn.request_id}:${i}`}
            turn={turn}
            number={total - turns.length + i + 1}
            latest={turn.request_id !== '' && turn.request_id === latest}
            open={open.has(turn.request_id)}
            onToggle={() => toggle(turn.request_id)}
            onLoaded={showLatest}
            onInspect={onInspect}
          />
        ))}
      </ol>
    </>
  );
}

function ThreadTurn({
  turn,
  number,
  latest,
  open,
  onToggle,
  onLoaded,
  onInspect,
}: {
  turn: ObsRequest;
  number: number;
  latest: boolean;
  open: boolean;
  onToggle: () => void;
  onLoaded: () => void;
  onInspect: (requestId: string) => void;
}) {
  const settled = useRef(false);
  const tokenOnly = isTokenOnly(turn);
  const failed = turn.status_code >= 400;
  const facts = (
    <>
      <span className="thread-num">#{number}</span>
      <span>{formatDateTime(turn.ts)}</span>
      <span className="thread-model">
        <ProviderDot provider={turn.provider} model={turn.serving_model} />
        {turn.serving_model || turn.requested_model || 'unknown model'}
      </span>
      <span>
        {formatTokens(totalTokens(turn))} tokens · {formatRatio(cacheRatio(turn), 0)} cached
      </span>
      {turn.latency_ms > 0 && <span>{formatMs(turn.latency_ms)}</span>}
      {failed && <Pill tone="err">{turn.status_code}</Pill>}
      {SOURCE_BADGE[turn.source] && <Pill>{SOURCE_BADGE[turn.source]}</Pill>}
    </>
  );
  // Without stored text there is nothing to expand.
  if (tokenOnly || !turn.request_id)
    return (
      <li className="thread-turn">
        <div className="thread-head">{facts}</div>
      </li>
    );
  return (
    <li className="thread-turn" data-latest={latest || undefined}>
      <button className="thread-head" type="button" aria-expanded={open} onClick={onToggle}>
        {facts}
        <span className="thread-toggle">{open ? 'Collapse' : 'Expand'}</span>
      </button>
      {open ? (
        <TurnBody
          id={turn.request_id}
          onInspect={onInspect}
          // Only the first load of the newest turn may move the reader.
          onLoaded={() => {
            if (latest && !settled.current) onLoaded();
            settled.current = true;
          }}
        />
      ) : (
        <div className="thread-preview">
          <p>
            <strong className="tone-accent">User</strong> {turn.user_preview || '—'}
          </p>
          {turn.assistant_preview && (
            <p>
              <strong className="tone-ok">Assistant</strong> {turn.assistant_preview}
            </p>
          )}
          {failed && turn.error_message && <p className="tone-err">{turn.error_message}</p>}
        </div>
      )}
    </li>
  );
}

function TurnBody({
  id,
  onInspect,
  onLoaded,
}: {
  id: string;
  onInspect: (requestId: string) => void;
  onLoaded: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const detail = useResource(useCallback(() => observabilityApi.getRequestDetail(id), [id]));
  const request = detail.data?.request;
  const loaded = useRef(onLoaded);
  useEffect(() => {
    if (request) loaded.current();
  }, [request]);

  if (detail.error)
    return (
      <Notice tone="err" title="Could not load this turn">
        {detail.error}{' '}
        <button className="link" type="button" onClick={() => void detail.reload()}>
          Try again
        </button>
      </Notice>
    );
  if (!detail.data) return <p className="muted">Loading turn…</p>;
  if (!request) return <Notice>This turn has no stored detail.</Notice>;
  return (
    <div className="thread-body">
      <div className="filter-group">
        <button
          className="btn-quiet"
          type="button"
          aria-pressed={raw}
          onClick={() => setRaw((v) => !v)}
        >
          {raw ? 'Show conversation' : 'Raw JSON'}
        </button>
        <button className="btn-quiet" type="button" onClick={() => onInspect(id)}>
          Open in inspector
        </button>
      </div>
      {request.error_message && (
        <Notice tone="err" title={request.error_class || 'Request failed'}>
          {request.error_message}
        </Notice>
      )}
      {raw ? <RawBodies request={request} /> : <ConversationView request={request} turnOnly />}
    </div>
  );
}
