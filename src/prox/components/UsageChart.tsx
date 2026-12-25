import { useState } from 'react';
import type { ObsSeriesPoint } from '@/services/api/observability';
import { formatCount, formatMs, formatRatio, formatTokens, formatUsd } from '../lib/format';
import { cacheRatio, splitTokens, tokenCost, totalTokens, type ModelRate } from '../lib/pricing';
import { bucketLabel, fillSeries, tickLabel, type RangeKey } from '../lib/ranges';
import { Segmented } from '../ui';

export type Metric = 'tokens' | 'cost' | 'cache' | 'ttft';

interface Part {
  className: string;
  value: number;
}
const parts = (point: ObsSeriesPoint, metric: Metric, rate: ModelRate): Part[] => {
  switch (metric) {
    case 'tokens': {
      const s = splitTokens(point);
      return [
        { className: 'b-out', value: s.output },
        { className: 'b-new', value: s.newInput + s.cacheWrite },
        { className: 'b-cache', value: s.cacheRead },
      ];
    }
    case 'cost':
      return [{ className: 'b-new', value: tokenCost(point, rate).value }];
    case 'cache':
      return [{ className: 'b-cache', value: cacheRatio(point) ?? 0 }];
    case 'ttft':
      return [{ className: 'b-out', value: point.p95_ttft_ms ?? 0 }];
  }
};

const describe = (point: ObsSeriesPoint | null, metric: Metric, rate: ModelRate): string => {
  if (!point) return 'no requests';
  const turns = `${formatCount(point.requests)} turns`;
  switch (metric) {
    case 'tokens': {
      const s = splitTokens(point);
      return `${formatTokens(totalTokens(point))} total · ${formatTokens(s.cacheRead)} cache read · ${formatTokens(s.newInput + s.cacheWrite)} new + write · ${formatTokens(s.output)} out · ${turns}`;
    }
    case 'cost':
      return `≈ ${formatUsd(tokenCost(point, rate).value)} · ${turns}`;
    case 'cache':
      return `${formatRatio(cacheRatio(point))} cache read · ${turns}`;
    case 'ttft':
      return `${formatMs(point.p95_ttft_ms)} p95 TTFT · ${turns}`;
  }
};

export function UsageChart({
  series,
  bucket,
  range,
  rate,
  priced,
  now,
}: {
  series: ObsSeriesPoint[];
  bucket: string;
  range: RangeKey;
  /** Average price per token class over the window. */
  rate: ModelRate;
  priced: boolean;
  now: number;
}) {
  const [metric, setMetric] = useState<Metric>('tokens');
  const [selected, setSelected] = useState<number | null>(null);
  const slots = fillSeries(series, bucket, range, now);
  const bars = slots.map(({ point }) => (point ? parts(point, metric, rate) : []));
  const totals = bars.map((bar) => bar.reduce((sum, part) => sum + part.value, 0));
  const max = metric === 'cache' ? 1 : Math.max(...totals, 0);
  const missing =
    (metric === 'ttft' && series.every((p) => p.p95_ttft_ms === null)) ||
    (metric === 'cost' && !priced);
  const current = slots.find((slot) => slot.t === selected);
  const subtitle: Record<Metric, string> = {
    tokens: `Per ${bucket}`,
    cost: `Per ${bucket} · estimated from this window's average model mix`,
    cache: `Cache read share of input per ${bucket}`,
    ttft: `95th percentile time to first token per ${bucket}`,
  };
  // Evenly spaced labels, each centered under its own bar.
  const tickStep = Math.max(1, Math.ceil(slots.length / 8));
  return (
    <div className="chart-panel">
      <div className="sec-head">
        <div>
          <h2>{bucket === 'day' ? 'Daily' : bucket === 'hour' ? 'Hourly' : 'Per-minute'} burn</h2>
          <span className="sec-sub">{subtitle[metric]}</span>
        </div>
        <Segmented<Metric>
          label="Chart metric"
          value={metric}
          options={[
            { value: 'tokens', label: 'Tokens' },
            { value: 'cost', label: 'API-equiv $' },
            { value: 'cache', label: 'Cache %' },
            { value: 'ttft', label: 'TTFT p95' },
          ]}
          onChange={setMetric}
        />
      </div>
      {!slots.length || missing ? (
        <div className="bars" style={{ alignItems: 'center', justifyContent: 'center' }}>
          <span className="muted">
            {!slots.length
              ? 'No requests in this window'
              : metric === 'cost'
                ? 'No reference price for the models used'
                : 'This gateway does not report p95 per bucket'}
          </span>
        </div>
      ) : (
        <>
          <div className="bars" onMouseLeave={() => setSelected(null)}>
            {slots.map((slot, i) => (
              <button
                key={slot.t}
                type="button"
                className="bar"
                aria-label={`${bucketLabel(slot.t, bucket)}: ${describe(slot.point, metric, rate)}`}
                onMouseEnter={() => setSelected(slot.t)}
                onFocus={() => setSelected(slot.t)}
              >
                {bars[i].map(
                  (part) =>
                    part.value > 0 && (
                      <i
                        key={part.className}
                        className={part.className}
                        style={{ height: `${(part.value / max) * 94}%` }}
                      />
                    )
                )}
              </button>
            ))}
          </div>
          <div className="bar-axis" aria-hidden="true">
            {slots.map(
              (slot, i) =>
                (slots.length - 1 - i) % tickStep === 0 && (
                  <span key={slot.t} style={{ left: `${((i + 0.5) / slots.length) * 100}%` }}>
                    {tickLabel(slot.t, bucket)}
                  </span>
                )
            )}
          </div>
          <div className="chart-foot">
            <span className="mono">
              {current
                ? `${bucketLabel(current.t, bucket)} · ${describe(current.point, metric, rate)}`
                : 'Hover a bar for exact values'}
            </span>
            {metric === 'tokens' && (
              <span className="legend">
                <span style={{ '--swatch': 'var(--accent)' } as React.CSSProperties}>
                  Cache read
                </span>
                <span style={{ '--swatch': 'var(--ok)' } as React.CSSProperties}>
                  New input + cache write
                </span>
                <span style={{ '--swatch': 'var(--p-claude)' } as React.CSSProperties}>
                  Output + reasoning
                </span>
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
