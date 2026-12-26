import { useCallback, useMemo, useState } from 'react';
import {
  observabilityApi,
  type ObsAttempt,
  type ObsRequestDetail,
  type ObsRequestRecord,
  type ObsRouteEvent,
} from '@/services/api/observability';
import { copyText } from '../actions';
import { useResource } from '../hooks';
import { useClientLabels } from '../lib/clientLabels';
import {
  blockTitle,
  conversationMarkdown,
  parseConversation,
  prettyJson,
  turnStart,
  type Block,
} from '../lib/conversation';
import {
  formatDateTime,
  formatMs,
  formatRatio,
  formatTokens,
  shortId,
  statusTone,
} from '../lib/format';
import { cacheRatio, splitTokens } from '../lib/pricing';
import { Notice, Pill, ProviderDot, Subtabs } from '../ui';

/** Bodies can reach several MiB; only this much is rendered until asked. */
const PREVIEW_CHARS = 100_000;
const RECENT_BLOCKS = 12;

type View = 'conversation' | 'attempts' | 'raw';

export function TurnInspector({
  id,
  accountName,
  onOpenSession,
}: {
  id: string;
  accountName: (authId: string) => string;
  onOpenSession: (sessionId: string) => void;
}) {
  const detail = useResource(useCallback(() => observabilityApi.getRequestDetail(id), [id]));
  if (detail.error)
    return (
      <Notice tone="err" title="Could not load this request">
        {detail.error}{' '}
        <button className="link" type="button" onClick={() => void detail.reload()}>
          Try again
        </button>
      </Notice>
    );
  if (!detail.data) return <p className="muted">Loading request…</p>;
  if (!detail.data.request) return <Notice>This request has no stored detail.</Notice>;
  return (
    <TurnDetail
      detail={detail.data}
      request={detail.data.request}
      accountName={accountName}
      onOpenSession={onOpenSession}
    />
  );
}

export function TurnDetail({
  detail,
  request: r,
  accountName,
  onOpenSession,
}: {
  detail: ObsRequestDetail;
  request: ObsRequestRecord;
  accountName: (authId: string) => string;
  onOpenSession: (sessionId: string) => void;
}) {
  const [view, setView] = useState<View>('conversation');
  const tokens = splitTokens(r);
  const client = useClientLabels().displayClient(r.client_ip, r.caller_scope);
  const fallback =
    r.requested_model !== '' && r.serving_model !== '' && r.requested_model !== r.serving_model;
  return (
    <>
      <div className="sec-head">
        <strong className="mono">
          <ProviderDot provider={r.provider} model={r.serving_model} />
          {r.serving_model || r.requested_model || 'Unknown model'}
        </strong>
        <div className="filter-group">
          <Pill tone={statusTone(r.status_code)}>{r.status_code || 'no status'}</Pill>
          <button
            className="btn-quiet"
            type="button"
            onClick={() => void copyText(conversationMarkdown(r), 'Markdown')}
          >
            Copy MD
          </button>
        </div>
      </div>
      <dl className="meta-grid">
        <dt>Time</dt>
        <dd>{formatDateTime(r.ts)}</dd>
        <dt>Request</dt>
        <dd className="mono">{r.request_id}</dd>
        {r.project && (
          <>
            <dt>Project</dt>
            <dd>{r.project}</dd>
          </>
        )}
        <dt>Session</dt>
        <dd>
          {r.session_id ? (
            <button className="link mono" type="button" onClick={() => onOpenSession(r.session_id)}>
              {r.session_id}
            </button>
          ) : (
            '—'
          )}
        </dd>
        <dt>User / IP</dt>
        <dd className={client.secondary ? undefined : 'mono'}>
          {client.primary || '—'}
          {client.secondary && <span className="mono muted"> · {client.secondary}</span>}
          {r.client_ip && r.caller_scope && (
            <span className="mono muted" title={r.caller_scope}>
              {' '}
              · key {shortId(r.caller_scope, 10)}
            </span>
          )}
        </dd>
        <dt>Model</dt>
        <dd className="mono">
          {fallback ? (
            <>
              {r.requested_model} → <span className="tone-warn">{r.serving_model}</span>{' '}
              <Pill tone="warn">Served by another model</Pill>
            </>
          ) : (
            r.serving_model || r.requested_model || '—'
          )}
        </dd>
        <dt>Account</dt>
        <dd>
          {r.account_label || (r.auth_id && accountName(r.auth_id)) || '—'}
          {r.route_reason && <span className="muted"> · {r.route_reason}</span>}
        </dd>
        <dt>Timing</dt>
        <dd className="mono">
          {formatMs(r.ttft_ms)} TTFT · {formatMs(r.latency_ms)} total
        </dd>
        <dt>Tokens</dt>
        <dd className="mono">
          {formatTokens(tokens.newInput)} new in · {formatTokens(tokens.cacheRead)} cache read ·{' '}
          {formatTokens(tokens.cacheWrite)} cache write · {formatTokens(tokens.output)} out
          {r.reasoning_tokens > 0 && ` (${formatTokens(r.reasoning_tokens)} reasoning)`} ·{' '}
          {formatRatio(cacheRatio(r))} cached
        </dd>
      </dl>
      {r.error_message && (
        <Notice tone="err" title={r.error_class || 'Request failed'}>
          {r.error_message}
        </Notice>
      )}
      <Subtabs<View>
        label="Request detail"
        value={view}
        onChange={setView}
        options={[
          { value: 'conversation', label: 'Conversation' },
          { value: 'attempts', label: `Attempts & route (${detail.attempts.length})` },
          { value: 'raw', label: 'Raw JSON' },
        ]}
      />
      {view === 'conversation' && <ConversationView request={r} />}
      {view === 'attempts' && (
        <AttemptsView
          attempts={detail.attempts}
          events={detail.route_events}
          accountName={accountName}
        />
      )}
      {view === 'raw' && <RawBodies request={r} />}
    </>
  );
}

export function RawBodies({ request }: { request: ObsRequestRecord }) {
  const omittedForSuccess =
    !request.request_body_json &&
    !request.response_body_json &&
    request.status_code > 0 &&
    request.status_code < 400;
  return (
    <>
      {request.body_truncated && (
        <Notice tone="warn">The captured bodies were cut off at the configured size limit.</Notice>
      )}
      {omittedForSuccess && (
        <Notice>
          Raw wire JSON is kept for errors (4xx/5xx) by default to save disk space. Full turn
          messages, thinking, tool calls and answers are in Conversation.
        </Notice>
      )}
      <RawBody title="Request body" body={request.request_body_json} />
      <RawBody title="Response body" body={request.response_body_json} />
    </>
  );
}

export function ConversationView({
  request,
  turnOnly = false,
}: {
  request: ObsRequestRecord;
  /** Start at this turn's own messages instead of the recent history. */
  turnOnly?: boolean;
}) {
  const parsed = useMemo(() => parseConversation(request), [request]);
  const [all, setAll] = useState(false);
  const hidden = all
    ? 0
    : turnOnly
      ? turnStart(parsed.history)
      : Math.max(0, parsed.history.length - RECENT_BLOCKS);
  const empty =
    !parsed.system && !parsed.history.length && !parsed.response.length && !parsed.unparsed;
  if (empty) return <p className="muted">No message content was captured for this request.</p>;
  return (
    <>
      {request.body_truncated && (
        <Notice tone="warn">Part of this conversation was not captured (size limit).</Notice>
      )}
      {parsed.system && (
        <details>
          <summary>System prompt ({formatTokens(parsed.system.length)} characters)</summary>
          <LongText className="code-well" text={parsed.system} />
        </details>
      )}
      {parsed.unparsed && (
        <div className="turn">
          <strong className="muted">Messages (raw)</strong>
          <LongText className="code-well" text={parsed.unparsed} />
        </div>
      )}
      {hidden > 0 && (
        <button className="link" type="button" onClick={() => setAll(true)}>
          Show {hidden} earlier blocks
        </button>
      )}
      {parsed.history.slice(hidden).map((block, i) => (
        <BlockView key={hidden + i} block={block} />
      ))}
      {parsed.response.map((block, i) => (
        <BlockView key={`r${i}`} block={block} />
      ))}
    </>
  );
}

function BlockView({ block }: { block: Block }) {
  const tool = block.kind === 'tool_call' || block.kind === 'tool_result';
  const tone =
    block.kind !== 'text' ? 'tone-muted' : block.role === 'user' ? 'tone-accent' : 'tone-ok';
  return (
    <div className={`turn turn-${block.kind}`}>
      <strong className={tone}>{blockTitle(block)}</strong>
      <LongText className={tool ? 'code-well' : 'turn-text'} text={block.text} />
    </div>
  );
}

function LongText({ text, className }: { text: string; className: string }) {
  const [all, setAll] = useState(false);
  const cut = !all && text.length > PREVIEW_CHARS;
  return (
    <>
      <div className={className}>{cut ? text.slice(0, PREVIEW_CHARS) : text}</div>
      {cut && (
        <button className="link" type="button" onClick={() => setAll(true)}>
          Show all {formatTokens(text.length)} characters
        </button>
      )}
    </>
  );
}

function RawBody({ title, body }: { title: string; body: string }) {
  const pretty = useMemo(() => prettyJson(body), [body]);
  return (
    <div>
      <div className="row">
        <strong className="muted">{title}</strong>
        <button
          className="btn-quiet"
          type="button"
          disabled={!body}
          onClick={() => void copyText(body, title)}
        >
          Copy
        </button>
      </div>
      {body ? (
        <LongText className="code-well tall" text={pretty} />
      ) : (
        <p className="muted">Not captured</p>
      )}
    </div>
  );
}

function AttemptsView({
  attempts,
  events,
  accountName,
}: {
  attempts: ObsAttempt[];
  events: ObsRouteEvent[];
  accountName: (authId: string) => string;
}) {
  return (
    <>
      <div className="stack">
        {attempts.length === 0 && <p className="muted">No upstream attempts recorded.</p>}
        {attempts.map((a) => (
          <div key={`${a.attempt_index}:${a.ts}`}>
            <span className="mono muted">#{a.attempt_index}</span>{' '}
            <Pill tone={statusTone(a.status_code)}>{a.status_code || 'no status'}</Pill>{' '}
            {a.account_label || accountName(a.auth_id)}{' '}
            <span className="mono muted">
              {a.upstream_model} · {formatMs(a.latency_ms)}
              {a.retry_reason && ` · ${a.retry_reason}`}
            </span>
            {a.error_message && <div className="tone-err mono">{a.error_message}</div>}
          </div>
        ))}
      </div>
      <strong className="muted">Route events in this session</strong>
      <div className="stack">
        {events.length === 0 && <p className="muted">No route events recorded.</p>}
        {events.map((e, i) => (
          <div key={`${e.ts}:${i}`}>
            <span className="mono muted">{formatDateTime(e.ts)}</span>{' '}
            <RouteEventText event={e} accountName={accountName} />
          </div>
        ))}
      </div>
    </>
  );
}

const EVENT: Record<string, { label: string; tone: 'ok' | 'warn' | 'err' | 'accent' | 'muted' }> = {
  bind: { label: 'Bound', tone: 'ok' },
  migrate: { label: 'Moved', tone: 'accent' },
  quota_stop: { label: 'Quota stop', tone: 'err' },
  drain: { label: 'Drained', tone: 'warn' },
  undrain: { label: 'Resumed', tone: 'ok' },
  manual_move_requested: { label: 'Move requested', tone: 'accent' },
};
export function RouteEventText({
  event,
  accountName,
}: {
  event: ObsRouteEvent;
  accountName: (authId: string) => string;
}) {
  const kind = EVENT[event.event_type] ?? {
    label: event.event_type || 'Event',
    tone: 'muted' as const,
  };
  const path = [event.from_auth_id, event.to_auth_id].filter(Boolean).map(accountName).join(' → ');
  return (
    <>
      <Pill tone={kind.tone}>{kind.label}</Pill> {path}
      {event.reason && <span className="muted"> · {event.reason}</span>}
    </>
  );
}
