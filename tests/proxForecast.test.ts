import { describe, expect, test } from 'bun:test';
import {
  averageBurn,
  burnRatePerHour,
  currentWindowPoints,
  forecastQuota,
  forecastVerdict,
  formatRunway,
  windowDurationMs,
  type ForecastInput,
} from '@/prox/lib/quotaForecast';

const HOUR = 3_600_000;
const NOW = Date.parse('2026-12-25T12:00:00Z');
const FIVE_HOURS = 5 * HOUR;
/** Samples every 15 minutes ending now, falling at `rate` %/h to `end`. */
const falling = (rate: number, end: number, hours = 2) =>
  Array.from({ length: hours * 4 + 1 }, (_, i) => {
    const age = hours - i / 4;
    return { t: NOW - age * HOUR, remaining: end + rate * age };
  });
const input = (over: Partial<ForecastInput> = {}): ForecastInput => ({
  samples: [],
  remaining: 50,
  observedAt: NOW,
  resetAt: NOW + 3 * HOUR,
  reservePercent: 5,
  durationMs: FIVE_HOURS,
  now: NOW,
  ...over,
});

describe('burn rate', () => {
  test('recovers a constant rate exactly', () => {
    expect(burnRatePerHour(falling(11.2, 40), FIVE_HOURS)).toBeCloseTo(11.2, 6);
  });
  test('needs two samples that are far enough apart', () => {
    expect(burnRatePerHour([], FIVE_HOURS)).toBeNull();
    expect(burnRatePerHour([{ t: NOW, remaining: 50 }], FIVE_HOURS)).toBeNull();
    expect(
      burnRatePerHour(
        [
          { t: NOW - 60_000, remaining: 51 },
          { t: NOW, remaining: 50 },
        ],
        FIVE_HOURS
      )
    ).toBeNull();
  });
  test('flat or slightly rising readings are idle, never negative', () => {
    expect(burnRatePerHour(falling(0, 80), FIVE_HOURS)).toBe(0);
    expect(burnRatePerHour(falling(-0.4, 80), FIVE_HOURS)).toBe(0);
  });
  test('follows recent behaviour over old behaviour', () => {
    const idleThenBurning = [
      { t: NOW - 4 * HOUR, remaining: 90 },
      { t: NOW - 3 * HOUR, remaining: 90 },
      { t: NOW - 1 * HOUR, remaining: 90 },
      { t: NOW, remaining: 70 },
    ];
    expect(burnRatePerHour(idleThenBurning, FIVE_HOURS)).toBeCloseTo(20, 6);
  });
});

describe('current window samples', () => {
  test('sorts, drops invalid and foreign samples, and restarts after a reset', () => {
    const points = currentWindowPoints(
      [
        { t: NOW - HOUR, remaining: 99 },
        { t: NOW - 2 * HOUR, remaining: 12 },
        { t: NOW - 9 * HOUR, remaining: 70 },
        { t: NOW + HOUR, remaining: 40 },
        { t: NOW - 0.5 * HOUR, remaining: 140 },
        { t: NOW, remaining: 95 },
      ],
      NOW - FIVE_HOURS,
      NOW
    );
    expect(points.map((p) => p.remaining)).toEqual([99, 95]);
  });
});

describe('forecast', () => {
  test('reaches the reserve before the reset', () => {
    const f = forecastQuota(input({ samples: falling(20, 45), remaining: 45 }));
    expect(f.status).toBe('hits-reserve');
    expect((f.hitAt! - NOW) / HOUR).toBeCloseTo(2, 5);
    expect(f.projection).toEqual({ t: f.hitAt!, remaining: 5 });
    expect(forecastVerdict(f).text).toBe('Hits 5% reserve in 2h 00m (before 3h 00m reset)');
  });
  test('lasts through the reset and reports what is left', () => {
    const f = forecastQuota(input({ samples: falling(4, 46), remaining: 46 }));
    expect(f.status).toBe('safe');
    expect(f.remainingAtReset).toBeCloseTo(34, 5);
    expect(forecastVerdict(f)).toEqual({
      tone: 'ok',
      text: 'Safe through reset · ~34% left at reset',
    });
  });
  test('zero samples and one sample stay honest', () => {
    const unchecked = forecastQuota(input({ remaining: null, observedAt: null }));
    expect(unchecked.status).toBe('unchecked');
    expect(unchecked.burnPerHour).toBeNull();
    expect(unchecked.projection).toBeNull();
    expect(forecastVerdict(unchecked).text).toBe('Quota not checked yet');
    const single = forecastQuota(input());
    expect(single.status).toBe('insufficient');
    expect(single.points).toHaveLength(1);
    expect(single.projection).toBeNull();
    expect(forecastVerdict(single).text).toContain('Not enough samples yet');
  });
  test('an unknown current reading is never replaced by old samples', () => {
    const f = forecastQuota(input({ samples: falling(10, 40), remaining: null }));
    expect(f.status).toBe('unchecked');
    expect(f.burnPerHour).toBeNull();
  });
  test('zero remaining is exhausted, not unknown', () => {
    const f = forecastQuota(input({ remaining: 0 }));
    expect(f.status).toBe('exhausted');
    expect(forecastVerdict(f)).toEqual({ tone: 'err', text: 'Exhausted · resets in 3h 00m' });
  });
  test('at the reserve, or stopped by the backend, takes no new sessions', () => {
    for (const over of [{ remaining: 5 }, { remaining: 40, stopped: true }]) {
      const f = forecastQuota(input({ samples: falling(10, 5), ...over }));
      expect(f.status).toBe('reserve');
      expect(forecastVerdict(f).text).toContain('In reserve — no new sessions');
    }
  });
  test('a missing or past reset time is not invented', () => {
    for (const resetAt of [null, NOW - HOUR]) {
      const f = forecastQuota(input({ samples: falling(10, 45), remaining: 45, resetAt }));
      expect(f.resetAt).toBeNull();
      expect(f.status).toBe('hits-reserve');
      expect(forecastVerdict(f).text).toBe('Hits 5% reserve in 4h 00m · reset time unknown');
      expect(f.projection!.t).toBe(f.windowEnd);
      expect(f.projection!.remaining).toBeCloseTo(32.5, 5);
    }
    const idle = forecastQuota(input({ samples: falling(0, 45), remaining: 45, resetAt: null }));
    expect(idle.remainingAtReset).toBeNull();
    expect(forecastVerdict(idle).text).toBe('Idle · reset time unknown');
  });
  test('without a reported reserve the target is empty, not a guessed reserve', () => {
    const f = forecastQuota(
      input({ samples: falling(20, 40), remaining: 40, reservePercent: null })
    );
    expect(forecastVerdict(f).text).toBe('Runs out in 2h 00m (before 3h 00m reset)');
  });
});

test('window lengths, runway text and average burn', () => {
  expect(windowDurationMs('5-hour')).toBe(5 * HOUR);
  expect(windowDurationMs('weekly', 'long')).toBe(168 * HOUR);
  expect(windowDurationMs('monthly', 'long')).toBe(720 * HOUR);
  expect(formatRunway(42 * 60_000)).toBe('42m');
  expect(formatRunway(125 * 60_000)).toBe('2h 05m');
  expect(formatRunway(75 * HOUR)).toBe('3d 3h');
  expect(averageBurn([null, null])).toBeNull();
  expect(averageBurn([0, null])).toBe(0);
  expect(averageBurn([10, 20, 0, null])).toBe(15);
});
