import { useCallback } from 'react';
import { versionApi } from '@/services/api/version';
import { observabilityApi, type ObsHealth, type ObsStorage } from '@/services/api/observability';
import { useAuthStore } from '@/stores/useAuthStore';
import { HEALTH_LABEL, HEALTH_TONE, healthState, useHealth } from '../../health';
import { useNow, useResource } from '../../hooks';
import { formatAgo, formatBytes, formatCount, formatGiB, formatPercent } from '../../lib/format';
import { ObservabilityOff } from '../../components/ObservabilityNotice';
import { EmptyRow, Kpi, Notice, Pill, SectionHead } from '../../ui';

export function ObservabilityTab() {
  const health = useHealth();
  const now = useNow();
  const version = useAuthStore((s) => s.serverVersion);
  const buildDate = useAuthStore((s) => s.serverBuildDate);
  const latest = useResource(
    useCallback(async () => {
      const data = await versionApi.checkLatest();
      const value = data['latest-version'] ?? data.latest_version ?? data.latest;
      return typeof value === 'string' ? value : '';
    }, [])
  );
  const state = healthState(health);
  const reachable = state === 'ok' || state === 'paused';
  const storage = useResource(observabilityApi.getStorage, { enabled: reachable });
  return (
    <>
      <section>
        <SectionHead title="ClickHouse observability">
          <Pill tone={HEALTH_TONE[state]}>{HEALTH_LABEL[state]}</Pill>
          <button
            className="btn-quiet"
            type="button"
            disabled={health.loading}
            onClick={() => {
              void health.reload();
              if (reachable) void storage.reload();
            }}
          >
            Check again
          </button>
        </SectionHead>
        {health.error && (
          <Notice tone="err" title="Status could not be read">
            {health.error}
          </Notice>
        )}
        {health.data &&
          (health.data.enabled ? (
            <HealthDetail health={health.data} now={now} />
          ) : (
            <ObservabilityOff unsupported={health.data.unsupported} />
          ))}
      </section>
      {reachable && storage.data?.enabled && <StorageTables storage={storage.data} />}
      <section className="divided">
        <SectionHead title="Gateway" />
        <dl className="meta-grid">
          <dt>Version</dt>
          <dd className="mono">{version || 'Not reported'}</dd>
          <dt>Built</dt>
          <dd className="mono">{buildDate || 'Not reported'}</dd>
          <dt>Latest release</dt>
          <dd className="mono">
            {latest.data || (latest.loading ? 'Checking…' : 'Could not be checked')}
          </dd>
          <dt>prox</dt>
          <dd className="mono">{__APP_VERSION__}</dd>
        </dl>
      </section>
    </>
  );
}

export function HealthDetail({ health: h, now }: { health: ObsHealth; now: number }) {
  const used = h.max_disk_bytes ? (h.db_bytes_used / h.max_disk_bytes) * 100 : null;
  const usedTone = used === null || used < 75 ? 'ok' : used < 95 ? 'warn' : 'err';
  const gaps = h.dropped_queue_full + h.dropped_disk_limit + h.dropped_write_error;
  return (
    <div className="stack" style={{ gap: 22 }}>
      {h.storage_paused && (
        <Notice tone="warn" title="Recording is paused">
          {h.storage_pause_reason || 'A storage limit was reached.'}
        </Notice>
      )}
      <div className="hero-kpis">
        <Kpi
          label="Database size"
          value={`${formatGiB(h.db_bytes_used)} GiB`}
          sub={
            <>
              {used === null
                ? 'No limit reported'
                : `${formatPercent(used)} of ${formatGiB(h.max_disk_bytes)} GiB`}
              {used !== null && (
                <span className="share-track full">
                  <span
                    className={`share-fill fill-${usedTone}`}
                    style={{ width: `${Math.min(100, used)}%` }}
                  />
                </span>
              )}
            </>
          }
        />
        <Kpi
          label="Host free disk"
          value={h.free_disk_bytes ? `${formatGiB(h.free_disk_bytes)} GiB` : '—'}
          sub={`Pauses below ${formatGiB(h.min_free_disk_bytes)} GiB`}
        />
        <Kpi
          label="Rows written"
          value={formatCount(h.written_total)}
          sub={`${formatCount(h.enqueued_total)} queued since start · ${formatCount(h.queue_depth)} / ${formatCount(h.queue_capacity)} waiting`}
        />
        <Kpi
          label="Gaps (rows lost)"
          value={formatCount(gaps)}
          sub={gaps ? 'Some history is missing' : 'No rows lost since start'}
        />
      </div>
      <dl className="meta-grid">
        <dt>Endpoint</dt>
        <dd className="mono">{h.endpoint || '—'}</dd>
        <dt>Database</dt>
        <dd className="mono">
          {h.database || '—'}
          {!h.schema_ready && <span className="tone-warn"> · tables not ready</span>}
        </dd>
        {h.queue_bytes !== undefined && (
          <>
            <dt>Queue memory</dt>
            <dd className="mono">
              {formatBytes(h.queue_bytes)}
              {h.queue_max_bytes ? ` / ${formatBytes(h.queue_max_bytes)}` : ''}
            </dd>
          </>
        )}
        <dt>Queue full</dt>
        <dd className="mono">{formatCount(h.dropped_queue_full)} rows lost</dd>
        <dt>Disk limit</dt>
        <dd className="mono">{formatCount(h.dropped_disk_limit)} rows lost</dd>
        <dt>Write errors</dt>
        <dd className="mono">{formatCount(h.dropped_write_error)} rows lost</dd>
        <dt>Last write</dt>
        <dd>{h.last_flush_at ? formatAgo(h.last_flush_at, now) : 'None yet'}</dd>
        {h.last_error && (
          <>
            <dt>Last error</dt>
            <dd className="mono tone-err">{h.last_error}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

export function StorageTables({ storage }: { storage: ObsStorage }) {
  return (
    <section className="divided">
      <SectionHead
        title="Storage by table"
        sub={`${formatBytes(storage.total_bytes)} on disk${storage.database ? ` in ${storage.database}` : ''}`}
      />
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Table</th>
              <th>Rows</th>
              <th>On disk</th>
              <th>Uncompressed</th>
              <th>Compression</th>
              <th>Parts</th>
            </tr>
          </thead>
          <tbody className="mono">
            {storage.tables.length === 0 && <EmptyRow columns={6}>No tables stored yet</EmptyRow>}
            {storage.tables.map((t) => (
              <tr key={t.table}>
                <td>{t.table}</td>
                <td>{formatCount(t.rows)}</td>
                <td>{formatBytes(t.bytes_on_disk)}</td>
                <td>{formatBytes(t.data_uncompressed_bytes)}</td>
                <td>
                  {t.data_compressed_bytes && t.data_uncompressed_bytes
                    ? `${(t.data_uncompressed_bytes / t.data_compressed_bytes).toFixed(1)}×`
                    : '—'}
                </td>
                <td>{formatCount(t.parts)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
