import { useAuthStore } from '@/stores/useAuthStore';

/** Gate for owner-only calls, checked before any request is built. */
export function isOwnerSession(): boolean {
  const { principal, managementKey } = useAuthStore.getState();
  return principal?.role === 'admin' && managementKey !== '';
}
