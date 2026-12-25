/**
 * ClickHouse observability history (`/observability/history/*`).
 *
 * Fields keep the backend's snake_case names. Two backend conventions matter to callers:
 * `input_tokens` already contains cache reads and cache writes, and `output_tokens`
 * already contains reasoning tokens. Never add those parts to their totals again.
 */
import { apiClient } from './client';
import { isRecord } from '@/utils/helpers';

export type ObsSource = 'live' | 'backfill' | 't3_import' | 'agy_sync';
/** One source or a comma-separated list; '' = every source. */
export type ObsSourceFilter = ObsSource | `${ObsSource},${string}` | '';
export type ObsBucket = 'minute' | 'hour' | 'day';

/** The backend clamps larger limits to this value. */
export const OBS_MAX_LIMIT = 500;

interface ObsEnvelope {
  /** false = switched off in config, or the gateway predates the feature. */
  enabled: boolean;
  /** The gateway has no history endpoints at all. */
  unsupported?: boolean;
}

export interface ObsHealth extends ObsEnvelope {
  reachable: boolean;
  schema_ready: boolean;
  storage_paused: boolean;
  storage_pause_reason: string;
  endpoint: string;
  database: string;
  db_bytes_used: number;
  max_disk_bytes: number;
  free_disk_bytes: number;
  min_free_disk_bytes: number;
  queue_depth: number;
  queue_capacity: number;
  /** Memory held by waiting rows; absent when the gateway does not report it. */
  queue_bytes?: number;
  queue_max_bytes?: number;
  enqueued_total: number;
  written_total: number;
  dropped_queue_full: number;
  dropped_disk_limit: number;
  dropped_write_error: number;
  /** '' when nothing was flushed yet. */
  last_flush_at: string;
  last_error: string;
  /** Oldest live row; absent when there is none or the gateway does not report it. */
  first_live_ts?: string;
}

export interface ObsTableStorage {
  table: string;
  rows: number;
  bytes_on_disk: number;
  data_compressed_bytes: number;
  data_uncompressed_bytes: number;
  parts: number;
}
export interface ObsStorage extends ObsEnvelope {
  database: string;
  total_bytes: number;
  tables: ObsTableStorage[];
}

export type ObsStreamEventType = 'request' | 'route_event' | 'quota_sample';
/** Compact change notice from `/observability/history/stream`; never carries bodies. */
export interface ObsStreamEvent {
  type: ObsStreamEventType;
  ts: string;
  source: string;
  request_id?: string;
  session_id?: string;
  project?: string;
  client_ip?: string;
  provider?: string;
  model?: string;
  auth_id?: string;
  account_label?: string;
  status_code?: number;
  event_type?: string;
  window_name?: string;
  remaining_percent?: number;
}

export interface ObsTokens {
  input_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  output_tokens: number;
  reasoning_tokens: number;
}

export interface ObsAggregate extends ObsTokens {
  requests: number;
  errors: number;
  cache_hit_ratio: number;
  avg_latency_ms: number;
  avg_ttft_ms: number;
}

export interface ObsTotals extends ObsAggregate {
  p50_latency_ms: number;
  p95_latency_ms: number;
  p50_ttft_ms: number;
  p95_ttft_ms: number;
}
export interface ObsModelRow extends ObsAggregate {
  model: string;
  provider: string;
}
export interface ObsAccountRow extends ObsAggregate {
  auth_id: string;
  account_label: string;
  provider: string;
}
export interface ObsClientRow extends ObsAggregate {
  client_ip: string;
  caller_scope: string;
}
export interface ObsProjectSummary extends ObsAggregate {
  project: string;
}
export interface ObsSeriesPoint extends ObsAggregate {
  bucket: string;
  /** null when the gateway does not report it. */
  p95_ttft_ms: number | null;
}
export interface ObsSummary extends ObsEnvelope {
  bucket: string;
  totals: ObsTotals;
  by_model: ObsModelRow[];
  by_account: ObsAccountRow[];
  by_client: ObsClientRow[];
  by_project: ObsProjectSummary[];
  series: ObsSeriesPoint[];
  /**
   * Gateways that omit `by_client` also ignore `client_ip` / `caller_scope`, so a filtered
   * query would silently return everyone's numbers.
   */
  client_filters_supported: boolean;
  /** Same rule for `by_project` and the `project` filter. */
  project_filters_supported: boolean;
}

export interface ObsSession extends ObsTokens {
  /** '' when unknown. */
  project: string;
  session_id: string;
  parent_session_id: string;
  caller_scope: string;
  client_ips: string[];
  first_ts: string;
  last_ts: string;
  request_count: number;
  error_count: number;
  models: string[];
  providers: string[];
  auth_ids: string[];
  cache_hit_ratio: number;
  last_user_preview: string;
  last_assistant_preview: string;
}
export interface ObsSessions extends ObsEnvelope {
  sessions: ObsSession[];
  total: number;
  limit: number;
  offset: number;
}

export interface ObsRequest extends ObsTokens {
  ts: string;
  source: string;
  /** '' when unknown. */
  project: string;
  request_id: string;
  session_id: string;
  parent_session_id: string;
  caller_scope: string;
  client_ip: string;
  endpoint: string;
  protocol: string;
  stream: boolean;
  requested_model: string;
  serving_model: string;
  provider: string;
  auth_id: string;
  account_label: string;
  route_reason: string;
  status_code: number;
  error_class: string;
  error_message: string;
  latency_ms: number;
  /** 0 = not measured. */
  ttft_ms: number;
  attempt_count: number;
  usage_quality: string;
  user_preview: string;
  assistant_preview: string;
  body_truncated: boolean;
}
export interface ObsRequests extends ObsEnvelope {
  requests: ObsRequest[];
  total: number;
  limit: number;
  offset: number;
}
export interface ObsRequestRecord extends ObsRequest {
  system_prompt: string;
  messages_json: string;
  response_text: string;
  response_thinking: string;
  response_tool_calls_json: string;
  request_body_json: string;
  response_body_json: string;
}
export interface ObsAttempt extends ObsTokens {
  ts: string;
  attempt_index: number;
  provider: string;
  auth_id: string;
  account_label: string;
  upstream_model: string;
  serving_model: string;
  status_code: number;
  latency_ms: number;
  ttft_ms: number;
  retry_reason: string;
  error_message: string;
}
export interface ObsRouteEvent {
  ts: string;
  source: string;
  session_id: string;
  parent_session_id: string;
  model: string;
  provider: string;
  event_type: string;
  from_auth_id: string;
  to_auth_id: string;
  reason: string;
}
export interface ObsRequestDetail extends ObsEnvelope {
  request: ObsRequestRecord | null;
  attempts: ObsAttempt[];
  route_events: ObsRouteEvent[];
}
export interface ObsQuotaSample {
  ts: string;
  source: string;
  auth_id: string;
  account_label: string;
  provider: string;
  window_name: string;
  /** null when the row carries no valid percentage. */
  remaining_percent: number | null;
  reset_at: string;
  quota_stopped: boolean;
  quota_exhausted: boolean;
  stop_reason: string;
}
export interface ObsQuota extends ObsEnvelope {
  samples: ObsQuotaSample[];
  route_events: ObsRouteEvent[];
  limit: number;
  offset: number;
}

interface ObsRange {
  from?: string;
  to?: string;
}
interface ObsScope extends ObsRange {
  provider?: string;
  model?: string;
  auth_id?: string;
  client_ip?: string;
  caller_scope?: string;
  project?: string;
  source?: ObsSourceFilter;
}
interface ObsPage {
  limit?: number;
  offset?: number;
}
export interface ObsSummaryParams extends ObsScope {
  bucket?: ObsBucket;
}
export interface ObsSessionsParams extends ObsScope, ObsPage {
  q?: string;
}
export interface ObsRequestsParams extends ObsScope, ObsPage {
  session_id?: string;
  /** One exact status code; the backend has no status classes. */
  status?: number;
  q?: string;
  min_ttft_ms?: number;
  /** 0..1 */
  max_cache_ratio?: number;
}
export interface ObsQuotaParams extends ObsRange, ObsPage {
  auth_id?: string;
  provider?: string;
  window_name?: string;
  session_id?: string;
  model?: string;
  event_type?: string;
  source?: ObsSourceFilter;
}

type Raw = Record<string, unknown>;
const text = (value: unknown) => (typeof value === 'string' ? value : '');
/** ClickHouse encodes 64-bit integers as strings in some paths. */
const num = (value: unknown): number => {
  const parsed = typeof value === 'string' && value.trim() ? Number(value) : value;
  return typeof parsed === 'number' && Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
};
const flag = (value: unknown) => value === true || value === 1;
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter(isRecord) : []);
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string' && v !== '') : [];
/** Go's zero time and unparsable values both mean "never". */
const time = (value: unknown): string => {
  const raw = text(value).trim();
  return !raw || raw.startsWith('0001-') || Number.isNaN(Date.parse(raw)) ? '' : raw;
};
const tokens = (r: Raw): ObsTokens => ({
  input_tokens: num(r.input_tokens),
  cache_read_tokens: num(r.cache_read_tokens),
  cache_write_tokens: num(r.cache_write_tokens),
  output_tokens: num(r.output_tokens),
  reasoning_tokens: num(r.reasoning_tokens),
});
const aggregate = (r: Raw): ObsAggregate => ({
  ...tokens(r),
  requests: num(r.requests),
  errors: num(r.errors),
  cache_hit_ratio: num(r.cache_hit_ratio),
  avg_latency_ms: num(r.avg_latency_ms),
  avg_ttft_ms: num(r.avg_ttft_ms),
});
const request = (r: Raw): ObsRequest => ({
  ...tokens(r),
  ts: time(r.ts),
  source: text(r.source),
  project: text(r.project),
  request_id: text(r.request_id),
  session_id: text(r.session_id),
  parent_session_id: text(r.parent_session_id),
  caller_scope: text(r.caller_scope),
  client_ip: text(r.client_ip),
  endpoint: text(r.endpoint),
  protocol: text(r.protocol),
  stream: flag(r.stream),
  requested_model: text(r.requested_model),
  serving_model: text(r.serving_model),
  provider: text(r.provider),
  auth_id: text(r.auth_id),
  account_label: text(r.account_label),
  route_reason: text(r.route_reason),
  status_code: num(r.status_code),
  error_class: text(r.error_class),
  error_message: text(r.error_message),
  latency_ms: num(r.latency_ms),
  ttft_ms: num(r.ttft_ms),
  attempt_count: num(r.attempt_count),
  usage_quality: text(r.usage_quality),
  user_preview: text(r.user_preview),
  assistant_preview: text(r.assistant_preview),
  body_truncated: flag(r.body_truncated),
});
const routeEvent = (r: Raw): ObsRouteEvent => ({
  ts: time(r.ts),
  source: text(r.source),
  session_id: text(r.session_id),
  parent_session_id: text(r.parent_session_id),
  model: text(r.model),
  provider: text(r.provider),
  event_type: text(r.event_type),
  from_auth_id: text(r.from_auth_id),
  to_auth_id: text(r.to_auth_id),
  reason: text(r.reason),
});

const normalizeHealth = (r: Raw): ObsHealth => ({
  enabled: r.enabled === true,
  reachable: r.reachable === true,
  schema_ready: r.schema_ready === true,
  storage_paused: r.storage_paused === true,
  storage_pause_reason: text(r.storage_pause_reason),
  endpoint: text(r.endpoint),
  database: text(r.database),
  db_bytes_used: num(r.db_bytes_used),
  max_disk_bytes: num(r.max_disk_bytes),
  free_disk_bytes: num(r.free_disk_bytes),
  min_free_disk_bytes: num(r.min_free_disk_bytes),
  queue_depth: num(r.queue_depth),
  queue_capacity: num(r.queue_capacity),
  ...(r.queue_bytes === undefined ? {} : { queue_bytes: num(r.queue_bytes) }),
  ...(r.queue_max_bytes === undefined ? {} : { queue_max_bytes: num(r.queue_max_bytes) }),
  enqueued_total: num(r.enqueued_total),
  written_total: num(r.written_total),
  dropped_queue_full: num(r.dropped_queue_full),
  dropped_disk_limit: num(r.dropped_disk_limit),
  dropped_write_error: num(r.dropped_write_error),
  last_flush_at: time(r.last_flush_at),
  last_error: text(r.last_error),
  ...(time(r.first_live_ts) ? { first_live_ts: time(r.first_live_ts) } : {}),
});

const normalizeStorage = (r: Raw): ObsStorage => ({
  enabled: r.enabled === true,
  database: text(r.database),
  total_bytes: num(r.total_bytes),
  tables: list(r.tables).map((t) => ({
    table: text(t.table),
    rows: num(t.rows),
    bytes_on_disk: num(t.bytes_on_disk),
    data_compressed_bytes: num(t.data_compressed_bytes),
    data_uncompressed_bytes: num(t.data_uncompressed_bytes),
    parts: num(t.parts),
  })),
});

const normalizeSummary = (r: Raw): ObsSummary => {
  const totals = isRecord(r.totals) ? r.totals : {};
  return {
    enabled: r.enabled === true,
    bucket: text(r.bucket),
    totals: {
      ...aggregate(totals),
      p50_latency_ms: num(totals.p50_latency_ms),
      p95_latency_ms: num(totals.p95_latency_ms),
      p50_ttft_ms: num(totals.p50_ttft_ms),
      p95_ttft_ms: num(totals.p95_ttft_ms),
    },
    by_model: list(r.by_model).map((m) => ({
      ...aggregate(m),
      model: text(m.model),
      provider: text(m.provider),
    })),
    by_account: list(r.by_account).map((a) => ({
      ...aggregate(a),
      auth_id: text(a.auth_id),
      account_label: text(a.account_label),
      provider: text(a.provider),
    })),
    by_client: list(r.by_client).map((c) => ({
      ...aggregate(c),
      client_ip: text(c.client_ip),
      caller_scope: text(c.caller_scope),
    })),
    by_project: list(r.by_project).map((p) => ({ ...aggregate(p), project: text(p.project) })),
    series: list(r.series).map((s) => ({
      ...aggregate(s),
      bucket: time(s.bucket),
      p95_ttft_ms: s.p95_ttft_ms === undefined ? null : num(s.p95_ttft_ms),
    })),
    client_filters_supported: Array.isArray(r.by_client),
    project_filters_supported: Array.isArray(r.by_project),
  };
};

const normalizeSessions = (r: Raw): ObsSessions => ({
  enabled: r.enabled === true,
  sessions: list(r.sessions).map((s) => ({
    ...tokens(s),
    project: text(s.project),
    session_id: text(s.session_id),
    parent_session_id: text(s.parent_session_id),
    caller_scope: text(s.caller_scope),
    client_ips: strings(s.client_ips),
    first_ts: time(s.first_ts),
    last_ts: time(s.last_ts),
    request_count: num(s.request_count),
    error_count: num(s.error_count),
    models: strings(s.models),
    providers: strings(s.providers),
    auth_ids: strings(s.auth_ids),
    cache_hit_ratio: num(s.cache_hit_ratio),
    last_user_preview: text(s.last_user_preview),
    last_assistant_preview: text(s.last_assistant_preview),
  })),
  total: num(r.total),
  limit: num(r.limit),
  offset: num(r.offset),
});

const normalizeRequests = (r: Raw): ObsRequests => ({
  enabled: r.enabled === true,
  requests: list(r.requests).map(request),
  total: num(r.total),
  limit: num(r.limit),
  offset: num(r.offset),
});

const normalizeDetail = (r: Raw): ObsRequestDetail => ({
  enabled: r.enabled === true,
  request: isRecord(r.request)
    ? {
        ...request(r.request),
        system_prompt: text(r.request.system_prompt),
        messages_json: text(r.request.messages_json),
        response_text: text(r.request.response_text),
        response_thinking: text(r.request.response_thinking),
        response_tool_calls_json: text(r.request.response_tool_calls_json),
        request_body_json: text(r.request.request_body_json),
        response_body_json: text(r.request.response_body_json),
      }
    : null,
  attempts: list(r.attempts).map((a) => ({
    ...tokens(a),
    ts: time(a.ts),
    attempt_index: num(a.attempt_index),
    provider: text(a.provider),
    auth_id: text(a.auth_id),
    account_label: text(a.account_label),
    upstream_model: text(a.upstream_model),
    serving_model: text(a.serving_model),
    status_code: num(a.status_code),
    latency_ms: num(a.latency_ms),
    ttft_ms: num(a.ttft_ms),
    retry_reason: text(a.retry_reason),
    error_message: text(a.error_message),
  })),
  route_events: list(r.route_events).map(routeEvent),
});

const normalizeQuota = (r: Raw): ObsQuota => ({
  enabled: r.enabled === true,
  samples: list(r.samples).map((s) => ({
    ts: time(s.ts),
    source: text(s.source),
    auth_id: text(s.auth_id),
    account_label: text(s.account_label),
    provider: text(s.provider),
    window_name: text(s.window_name),
    remaining_percent:
      typeof s.remaining_percent === 'number' &&
      s.remaining_percent >= 0 &&
      s.remaining_percent <= 100
        ? s.remaining_percent
        : null,
    reset_at: time(s.reset_at),
    quota_stopped: flag(s.quota_stopped),
    quota_exhausted: flag(s.quota_exhausted),
    stop_reason: text(s.stop_reason),
  })),
  route_events: list(r.route_events).map(routeEvent),
  limit: num(r.limit),
  offset: num(r.offset),
});

/** Drops unset filters; keeps 0, which is a real bound for TTFT and cache ratio. */
export const cleanObsParams = (params: object): Record<string, string | number> =>
  Object.fromEntries(
    Object.entries(params).filter(
      ([, value]) =>
        (typeof value === 'number' && Number.isFinite(value)) ||
        (typeof value === 'string' && value.trim() !== '')
    )
  ) as Record<string, string | number>;

const errorBody = (error: unknown): Raw => {
  if (!isRecord(error) && !(error instanceof Error)) return {};
  const details = (error as { details?: unknown }).details;
  return isRecord(details) ? details : {};
};

/**
 * 503 covers two different things: `enabled: false` is a configured-off feature (a normal
 * result here), `enabled: true` is a failed query (still thrown).
 */
async function fetchHistory<T>(
  path: string,
  normalize: (raw: Raw) => T,
  params: object = {}
): Promise<T> {
  try {
    const data = await apiClient.get<unknown>(`/observability/history/${path}`, {
      params: cleanObsParams(params),
    });
    if (!isRecord(data)) throw new Error('Invalid observability response');
    return normalize(data);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 503 && errorBody(error).enabled === false) return normalize({ enabled: false });
    if (status === 404 && !path.startsWith('requests/')) {
      return { ...normalize({ enabled: false }), unsupported: true };
    }
    throw error;
  }
}

export const observabilityApi = {
  getHealth: () => fetchHistory('health', normalizeHealth),
  /** Table sizes are a nicety: any 503 means "not available now", never a failure. */
  getStorage: async (): Promise<ObsStorage> => {
    try {
      return await fetchHistory('storage', normalizeStorage);
    } catch (error) {
      if ((error as { status?: number }).status === 503) return normalizeStorage({});
      throw error;
    }
  },
  getSummary: (params: ObsSummaryParams = {}) => fetchHistory('summary', normalizeSummary, params),
  listSessions: (params: ObsSessionsParams = {}) =>
    fetchHistory('sessions', normalizeSessions, params),
  listRequests: (params: ObsRequestsParams = {}) =>
    fetchHistory('requests', normalizeRequests, params),
  getRequestDetail: (id: string) =>
    fetchHistory(`requests/${encodeURIComponent(id)}`, normalizeDetail),
  listQuota: (params: ObsQuotaParams = {}) => fetchHistory('quota', normalizeQuota, params),
};

export interface ClientLabels {
  /** Keyed by client IP or `scope:<caller_scope>`. */
  labels: Record<string, string>;
  /** false = the gateway predates labels. */
  supported: boolean;
}

const labelPath = (key: string) => `/client-labels/${encodeURIComponent(key)}`;

export const clientLabelsApi = {
  list: async (): Promise<ClientLabels> => {
    try {
      const data = await apiClient.get<unknown>('/client-labels');
      if (!isRecord(data) || !isRecord(data.labels)) throw new Error('Invalid labels response');
      const labels = Object.entries(data.labels).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''
      );
      return { labels: Object.fromEntries(labels), supported: true };
    } catch (error) {
      if ((error as { status?: number }).status === 404) return { labels: {}, supported: false };
      throw error;
    }
  },
  /** Returns the label as stored. */
  set: async (key: string, label: string): Promise<string> => {
    const data = await apiClient.put<unknown>(labelPath(key), { label });
    return isRecord(data) && typeof data.label === 'string' ? data.label : label;
  },
  remove: async (key: string): Promise<void> => {
    await apiClient.delete(labelPath(key));
  },
};
