/** Pure quota burn-rate math. Clock-free: `now` is always passed in (epoch ms). */

const HOUR = 3_600_000;
const MINUTE = 60_000;

export interface QuotaPoint {
  t: number;
  remaining: number;
}

export interface ForecastInput {
  /** Observed samples in any order; only the current window is used. */
  samples: QuotaPoint[];
  /** Live reading from the routing snapshot; null = unknown or already reset. */
  remaining: number | null;
  /** When the live reading was taken; null = never observed. */
  observedAt: number | null;
  resetAt: number | null;
  /** null = the backend did not report a reserve. */
  reservePercent: number | null;
  /** The backend already stopped new sessions on this window. */
  stopped?: boolean;
  durationMs: number;
  now: number;
}

export type ForecastStatus =
  'unchecked' | 'exhausted' | 'reserve' | 'insufficient' | 'hits-reserve' | 'safe';

export interface QuotaForecast {
  status: ForecastStatus;
  remaining: number | null;
  /** Ascending, since the latest reset. */
  points: QuotaPoint[];
  /** null = not enough samples; 0 = measured idle. */
  burnPerHour: number | null;
  reserve: number;
  hasReserve: boolean;
  windowStart: number;
  windowEnd: number;
  resetAt: number | null;
  /** When the projection crosses the reserve, if it does before the reset. */
  hitAt: number | null;
  remainingAtReset: number | null;
  /** End of the dashed ray. */
  projection: QuotaPoint | null;
  now: number;
}

/** Readings may wobble upwards slightly; a larger jump means the window was reset. */
const RESET_JUMP_PERCENT = 1;
/** Slower than this is indistinguishable from idle. */
const IDLE_PERCENT_PER_HOUR = 0.01;

export function windowDurationMs(label: string, kind: 'short' | 'long' = 'short'): number {
  if (label === '5-hour') return 5 * HOUR;
  if (label === 'weekly') return 7 * 24 * HOUR;
  if (label === 'monthly') return 30 * 24 * HOUR;
  return kind === 'long' ? 7 * 24 * HOUR : 5 * HOUR;
}

/** Ascending, de-duplicated samples of the current window, starting after the last reset. */
export function currentWindowPoints(
  samples: QuotaPoint[],
  windowStart: number,
  now: number
): QuotaPoint[] {
  const sorted = samples
    .filter(
      (s) =>
        Number.isFinite(s.t) &&
        Number.isFinite(s.remaining) &&
        s.remaining >= 0 &&
        s.remaining <= 100 &&
        s.t >= windowStart &&
        s.t <= now
    )
    .sort((a, b) => a.t - b.t);
  let points: QuotaPoint[] = [];
  for (const sample of sorted) {
    const last = points[points.length - 1];
    if (last && sample.t === last.t) {
      points[points.length - 1] = sample;
      continue;
    }
    if (last && sample.remaining > last.remaining + RESET_JUMP_PERCENT) points = [];
    points.push(sample);
  }
  return points;
}

/**
 * Recency-weighted least-squares slope over the recent part of the window, in percent per
 * hour. null when there are fewer than two samples or they are too close together.
 */
export function burnRatePerHour(points: QuotaPoint[], durationMs: number): number | null {
  if (points.length < 2) return null;
  const end = points[points.length - 1].t;
  const lookback = durationMs * 0.3;
  const minSpan = Math.max(5 * MINUTE, durationMs * 0.005);
  let recent = points.filter((p) => p.t >= end - lookback);
  if (recent.length < 2 || end - recent[0].t < minSpan) recent = points;
  if (end - recent[0].t < minSpan) return null;

  let sw = 0;
  let sx = 0;
  let sy = 0;
  for (const p of recent) {
    const w = Math.exp((p.t - end) / lookback);
    sw += w;
    sx += w * p.t;
    sy += w * p.remaining;
  }
  const mx = sx / sw;
  const my = sy / sw;
  let sxx = 0;
  let sxy = 0;
  for (const p of recent) {
    const w = Math.exp((p.t - end) / lookback);
    sxx += w * (p.t - mx) ** 2;
    sxy += w * (p.t - mx) * (p.remaining - my);
  }
  if (sxx === 0) return null;
  const burn = (-sxy / sxx) * HOUR;
  // Flat or increasing readings are idle, never a negative burn.
  return burn < IDLE_PERCENT_PER_HOUR ? 0 : burn;
}

export function forecastQuota(input: ForecastInput): QuotaForecast {
  const { durationMs, now } = input;
  const resetAt = input.resetAt !== null && input.resetAt > now ? input.resetAt : null;
  const windowStart = (resetAt ?? now) - durationMs;
  const windowEnd = resetAt ?? now + durationMs * 0.25;
  const hasReserve = input.reservePercent !== null;
  const reserve = input.reservePercent ?? 0;

  const samples = [...input.samples];
  if (input.remaining !== null && input.observedAt !== null) {
    // Provider clocks can run slightly ahead of this browser.
    samples.push({ t: Math.min(input.observedAt, now), remaining: input.remaining });
  }
  const points = currentWindowPoints(samples, windowStart, now);
  const remaining = input.remaining;
  const burnPerHour = remaining === null ? null : burnRatePerHour(points, durationMs);

  const base = {
    remaining,
    points,
    burnPerHour,
    reserve,
    hasReserve,
    windowStart,
    windowEnd,
    resetAt,
    hitAt: null,
    remainingAtReset: null,
    projection: null,
    now,
  };
  if (remaining === null) return { ...base, status: 'unchecked' };
  if (remaining <= 0) return { ...base, status: 'exhausted' };
  if (input.stopped || (hasReserve && remaining <= reserve)) return { ...base, status: 'reserve' };
  if (burnPerHour === null) return { ...base, status: 'insufficient' };

  const atEnd = remaining - (burnPerHour * (windowEnd - now)) / HOUR;
  const hitAt = burnPerHour > 0 ? now + ((remaining - reserve) / burnPerHour) * HOUR : Infinity;
  if (hitAt < windowEnd || (resetAt === null && Number.isFinite(hitAt))) {
    return {
      ...base,
      status: 'hits-reserve',
      hitAt,
      projection:
        hitAt <= windowEnd
          ? { t: hitAt, remaining: reserve }
          : { t: windowEnd, remaining: Math.max(0, atEnd) },
    };
  }
  return {
    ...base,
    status: 'safe',
    remainingAtReset: resetAt === null ? null : Math.max(0, atEnd),
    projection: { t: windowEnd, remaining: Math.max(0, atEnd) },
  };
}

export function formatRunway(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / MINUTE));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours}h ${String(minutes % 60).padStart(2, '0')}m`;
  return `${Math.floor(hours / 24)}d ${hours % 24}h`;
}

export type Tone = 'ok' | 'warn' | 'err' | 'muted';

const percentText = (value: number) =>
  `${value < 10 && value % 1 !== 0 ? value.toFixed(1) : Math.round(value)}%`;

export function forecastVerdict(f: QuotaForecast): { tone: Tone; text: string } {
  const reset = f.resetAt === null ? '' : formatRunway(f.resetAt - f.now);
  switch (f.status) {
    case 'unchecked':
      return { tone: 'muted', text: 'Quota not checked yet' };
    case 'exhausted':
      return { tone: 'err', text: reset ? `Exhausted · resets in ${reset}` : 'Exhausted' };
    case 'reserve':
      return {
        tone: 'warn',
        text: `In reserve — no new sessions${reset ? ` · resets in ${reset}` : ''}`,
      };
    case 'insufficient':
      return {
        tone: 'muted',
        text: `Not enough samples yet${reset ? ` · resets in ${reset}` : ''}`,
      };
    case 'hits-reserve': {
      const target = f.hasReserve ? `Hits ${percentText(f.reserve)} reserve` : 'Runs out';
      const eta = formatRunway((f.hitAt ?? f.now) - f.now);
      return {
        tone: 'warn',
        text: reset
          ? `${target} in ${eta} (before ${reset} reset)`
          : `${target} in ${eta} · reset time unknown`,
      };
    }
    case 'safe':
      if (f.remainingAtReset === null) return { tone: 'ok', text: 'Idle · reset time unknown' };
      return {
        tone: 'ok',
        text: `Safe through reset · ~${percentText(f.remainingAtReset)} left at reset`,
      };
  }
}

/** Mean over accounts that are actually burning; 0 when all measured ones are idle. */
export function averageBurn(rates: Array<number | null>): number | null {
  const known = rates.filter((r): r is number => r !== null);
  if (!known.length) return null;
  const active = known.filter((r) => r > 0);
  return active.length ? active.reduce((a, b) => a + b, 0) / active.length : 0;
}
