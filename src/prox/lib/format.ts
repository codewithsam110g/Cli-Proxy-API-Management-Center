const trimZero = (value: string) => value.replace(/\.0$/, '');

export function formatTokens(value: number): string {
  if (value >= 1e9) return `${trimZero((value / 1e9).toFixed(1))}B`;
  if (value >= 1e6) return `${trimZero((value / 1e6).toFixed(1))}M`;
  if (value >= 1e3) return `${trimZero((value / 1e3).toFixed(1))}k`;
  return String(Math.round(value));
}

export const formatCount = (value: number): string => Math.round(value).toLocaleString('en-US');

export const formatUsd = (value: number): string =>
  value.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

/** Takes a 0..1 ratio; null renders as unknown, never as 0%. */
export const formatRatio = (ratio: number | null, digits = 1): string =>
  ratio === null ? '—' : `${(ratio * 100).toFixed(digits)}%`;

export function formatPercent(value: number | null): string {
  if (value === null) return '—';
  return `${value > 0 && value < 10 && value % 1 !== 0 ? value.toFixed(1) : Math.round(value)}%`;
}

/** 0 means "not measured" in the history tables. */
export function formatMs(value: number | null): string {
  if (!value) return '—';
  if (value < 1000) return `${Math.round(value)}ms`;
  if (value < 60_000) return `${(value / 1000).toFixed(value < 10_000 ? 2 : 1)}s`;
  return `${Math.floor(value / 60_000)}m ${Math.round((value % 60_000) / 1000)}s`;
}

export function formatBytes(bytes: number): string {
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${unit ? trimZero(value.toFixed(1)) : Math.round(value)} ${units[unit]}`;
}

export const formatGiB = (bytes: number): string => {
  const gib = bytes / 1024 ** 3;
  return gib >= 10 ? trimZero(gib.toFixed(1)) : gib.toFixed(2);
};

export function formatAgo(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const seconds = Math.max(0, Math.round((now - t) / 1000));
  if (seconds < 10) return 'now';
  if (seconds < 60) return `${seconds}s ago`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86_400)}d ago`;
}

export function formatDateTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  return new Date(t).toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

/** Time only for today, otherwise date and time. */
export function formatShortTime(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return '—';
  const date = new Date(t);
  const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
  if (new Date(now).toDateString() === date.toDateString()) return time;
  return `${date.toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })} ${time}`;
}

export const shortId = (id: string, length = 12): string =>
  id.length > length + 2 ? `${id.slice(0, length)}…` : id;

export function maskKey(key: string): string {
  return key.length <= 10 ? '••••••••' : `${key.slice(0, 3)}•••${key.slice(-4)}`;
}

const PROVIDER_NAMES: Record<string, string> = {
  claude: 'Claude',
  anthropic: 'Claude',
  codex: 'Codex',
  openai: 'OpenAI',
  gemini: 'Gemini',
  antigravity: 'Antigravity',
  xai: 'xAI',
  kimi: 'Kimi',
  devin: 'Devin',
  meta: 'Meta',
  other: 'Other',
};
export const providerName = (provider: string): string =>
  PROVIDER_NAMES[provider.toLowerCase()] ?? (provider || 'Unknown');

const familyColor = (text: string): string | null => {
  if (/claude|anthropic/.test(text)) return 'var(--p-claude)';
  if (/codex|gpt|openai/.test(text)) return 'var(--p-codex)';
  if (/gemini|antigravity|vertex|aistudio/.test(text)) return 'var(--p-gemini)';
  return null;
};
/** The model decides when it names a family; otherwise the provider does. */
export const providerColor = (provider: string, model = ''): string =>
  familyColor(model.toLowerCase()) ?? familyColor(provider.toLowerCase()) ?? 'var(--ink-3)';

export const statusTone = (status: number): 'ok' | 'warn' | 'err' | 'muted' =>
  status >= 200 && status < 300 ? 'ok' : status === 429 ? 'warn' : status >= 400 ? 'err' : 'muted';
