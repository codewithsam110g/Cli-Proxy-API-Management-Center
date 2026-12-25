import { useState, type MouseEvent } from 'react';
import { formatPercent, formatShortTime } from '../lib/format';
import type { QuotaForecast, QuotaPoint } from '../lib/quotaForecast';

const W = 420;
const H = 86;
const TOP = 6;
const BOTTOM = 82;

const LINE_COLOR: Record<QuotaForecast['status'], string> = {
  unchecked: 'var(--ink-3)',
  insufficient: 'var(--ink-2)',
  exhausted: 'var(--err)',
  reserve: 'var(--warn)',
  'hits-reserve': 'var(--warn)',
  safe: 'var(--ok)',
};

const SECONDARY_COLOR: Record<QuotaForecast['status'], string> = {
  unchecked: 'var(--ink-3)',
  insufficient: 'var(--accent)',
  exhausted: 'var(--err)',
  reserve: 'var(--warn)',
  'hits-reserve': 'var(--warn)',
  safe: 'var(--accent)',
};

/** Remaining % over the current window: observed curve, even pace, reserve, projection, and optional secondary window overlay. */
export function QuotaForecastGraph({
  forecast: f,
  secondary,
  label,
}: {
  forecast: QuotaForecast;
  secondary?: QuotaForecast | null;
  label: string;
}) {
  const [hover, setHover] = useState<QuotaPoint | null>(null);
  const span = f.windowEnd - f.windowStart;
  const x = (t: number) => ((t - f.windowStart) / span) * W;
  const y = (remaining: number) => BOTTOM - (remaining / 100) * (BOTTOM - TOP);
  const color = LINE_COLOR[f.status];
  const last = f.points[f.points.length - 1];

  const hasSec = Boolean(secondary && (secondary.remaining !== null || secondary.points.length > 0));
  const secSpan = secondary ? Math.max(1, secondary.windowEnd - secondary.windowStart) : 1;
  const sx = (t: number) => (secondary ? ((t - secondary.windowStart) / secSpan) * W : 0);
  const secColor = secondary ? SECONDARY_COLOR[secondary.status] : 'var(--accent)';
  const secLast = secondary?.points[secondary.points.length - 1];
  const secPath =
    secondary && secondary.points.length > 1
      ? secondary.points.map((p, i) => `${i ? 'L' : 'M'}${sx(p.t)},${y(p.remaining)}`).join(' ')
      : '';

  if (f.remaining === null && !last && !hasSec)
    return (
      <div className="graph-box">
        <div className="graph-empty">No quota reading for this window</div>
      </div>
    );

  const path = f.points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t)},${y(p.remaining)}`).join(' ');
  const onMove = (event: MouseEvent<HTMLDivElement>) => {
    if (!f.points.length) return;
    const box = event.currentTarget.getBoundingClientRect();
    const t = f.windowStart + ((event.clientX - box.left) / box.width) * span;
    setHover(f.points.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a)));
  };
  const dot = (leftPct: number, topPct: number, background: string, className = '') => (
    <span
      className={`graph-dot ${className}`}
      style={{
        left: `${leftPct}%`,
        top: `${topPct}%`,
        background,
      }}
    />
  );
  const time = (t: number) => formatShortTime(new Date(t).toISOString(), f.now);

  return (
    <div>
      <div className="graph-box" onMouseMove={onMove} onMouseLeave={() => setHover(null)}>
        <svg
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={`${label}: ${formatPercent(f.remaining)} remaining, ${f.points.length} samples in this window`}
        >
          {f.hasReserve && (
            <line
              className="g-reserve"
              x1="0"
              x2={W}
              y1={y(f.reserve)}
              y2={y(f.reserve)}
              stroke="rgba(224,118,133,0.35)"
              strokeDasharray="3 4"
            />
          )}
          {f.resetAt !== null && (
            <line
              className="g-pace"
              x1="0"
              y1={y(100)}
              x2={W}
              y2={y(0)}
              stroke="rgba(255,255,255,0.15)"
              strokeDasharray="2 4"
            />
          )}
          {secPath && (
            <path
              className="g-secondary-observed"
              d={secPath}
              fill="none"
              stroke={secColor}
              strokeWidth="1.5"
              strokeOpacity="0.78"
            />
          )}
          {secondary?.projection && secondary.remaining !== null && (
            <line
              className="g-secondary-projection"
              x1={sx(secondary.now)}
              y1={y(secondary.remaining)}
              x2={sx(secondary.projection.t)}
              y2={y(secondary.projection.remaining)}
              stroke={secColor}
              strokeWidth="1.3"
              strokeDasharray="2 3"
              strokeOpacity="0.68"
            />
          )}
          {f.points.length > 1 && (
            <path className="g-observed" d={path} fill="none" stroke={color} strokeWidth="2" />
          )}
          {f.projection && f.remaining !== null && (
            <line
              className="g-projection"
              x1={x(f.now)}
              y1={y(f.remaining)}
              x2={x(f.projection.t)}
              y2={y(f.projection.remaining)}
              stroke={color}
              strokeWidth="1.7"
              strokeDasharray="5 4"
            />
          )}
          {hover && (
            <line x1={x(hover.t)} x2={x(hover.t)} y1="0" y2={H} stroke="var(--hairline-strong)" />
          )}
        </svg>
        {secLast &&
          dot((sx(secLast.t) / W) * 100, (y(secLast.remaining) / H) * 100, secColor, 'secondary')}
        {last && dot((x(last.t) / W) * 100, (y(last.remaining) / H) * 100, color)}
        {f.status === 'hits-reserve' &&
          f.projection &&
          dot((x(f.projection.t) / W) * 100, (y(f.projection.remaining) / H) * 100, 'var(--err)', 'end')}
        {hover && dot((x(hover.t) / W) * 100, (y(hover.remaining) / H) * 100, 'var(--ink)')}
        {hover && (
          <span className="graph-tip">
            {time(hover.t)} · {formatPercent(hover.remaining)}
          </span>
        )}
      </div>
      <div className="axis graph-axis">
        <span>{time(f.windowStart)}</span>
        <span>{f.resetAt === null ? 'reset time unknown' : `resets ${time(f.resetAt)}`}</span>
      </div>
    </div>
  );
}
