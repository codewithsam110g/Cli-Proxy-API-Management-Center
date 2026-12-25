import { LegacyBackendError } from '@/services/api/legacyBackendProbe';
import type { ApiError } from '@/types';

export const errorMessage = (error: unknown, fallback = 'Something went wrong'): string =>
  error instanceof Error && error.message ? error.message : fallback;

export function loginErrorMessage(error: unknown, mode: 'owner' | 'viewer'): string {
  if (error instanceof LegacyBackendError)
    return 'This gateway only supports the old management API. Update it to use prox.';
  const { status, code } = error as Partial<ApiError>;
  const message = error instanceof Error ? error.message : '';
  if (status === 401)
    return mode === 'owner' ? 'Wrong management key.' : 'Wrong username or password.';
  if (status === 403) return 'The gateway refused this sign-in. Remote management may be off.';
  if (status === 404)
    return mode === 'viewer'
      ? 'This gateway does not support viewer sign-in.'
      : 'No management API found at this address.';
  if (status === 429) return 'Too many attempts. Wait a moment and try again.';
  if (status && status >= 500) return `The gateway returned an error (HTTP ${status}).`;
  if (code === 'ECONNABORTED') return 'The gateway did not answer in time.';
  if (code === 'ERR_NETWORK' || /network error/i.test(message))
    return 'Cannot reach the gateway. Check the address and your network.';
  return message || 'Sign-in failed.';
}
