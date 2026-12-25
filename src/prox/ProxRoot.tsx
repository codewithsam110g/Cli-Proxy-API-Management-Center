import { useEffect, useState } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { apiClient } from '@/services/api/client';
import { useAuthStore } from '@/stores/useAuthStore';
import { ProxShell } from './ProxShell';
import { ProxViewerPortal } from './ProxViewerPortal';
import { ConfirmDialog, Toasts } from './ui';

export function ProxFrame() {
  return (
    <>
      <Outlet />
      <Toasts />
      <ConfirmDialog />
    </>
  );
}

/**
 * Chooses the application by role. Owner pages render only through ProxShell's outlet, so
 * no route can mount them for a viewer. The key drops all page state on a new connection.
 */
export function ProxRoot() {
  const location = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const principal = useAuthStore((s) => s.principal);
  const [checking, setChecking] = useState(!isAuthenticated);
  useEffect(() => {
    if (isAuthenticated) return;
    let mounted = true;
    void useAuthStore
      .getState()
      .restoreSession()
      .finally(() => {
        if (mounted) setChecking(false);
      });
    return () => {
      mounted = false;
    };
  }, [isAuthenticated]);

  if (!isAuthenticated)
    return checking ? (
      <p className="auth-wrap muted">Connecting…</p>
    ) : (
      <Navigate to="/login" replace state={{ from: location }} />
    );
  const revision = apiClient.getConnectionRevision();
  if (principal?.role === 'admin') return <ProxShell key={revision} />;
  return <ProxViewerPortal key={revision} />;
}
