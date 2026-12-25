import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuthStore } from '@/stores/useAuthStore';
import { detectApiBaseFromLocation, normalizeApiBase } from '@/utils/connection';
import { Field, Segmented, Wordmark } from './ui';
import { loginErrorMessage } from './lib/errors';

type Mode = 'owner' | 'viewer';
const VIEWER_MODE_KEY = 'portal-viewer-mode';

const initialMode = (): Mode => {
  try {
    return sessionStorage.getItem(VIEWER_MODE_KEY) === '1' ||
      localStorage.getItem(VIEWER_MODE_KEY) === '1'
      ? 'viewer'
      : 'owner';
  } catch {
    return 'owner';
  }
};
const hostOf = (base: string) => base.replace(/^https?:\/\//i, '');

export function ProxLoginPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const storedBase = useAuthStore((s) => s.apiBase);
  const detected = useMemo(() => detectApiBaseFromLocation(), []);
  const [mode, setMode] = useState<Mode>(initialMode);
  const [base, setBase] = useState('');
  const [showBase, setShowBase] = useState(false);
  const [key, setKey] = useState('');
  const [remember, setRemember] = useState(false);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const from = (location.state as { from?: { pathname?: string; search?: string } } | null)?.from;
  const target = `${from?.pathname ?? '/'}${from?.search ?? ''}`;

  useEffect(() => {
    // A saved session may still be valid when /login is opened directly.
    void useAuthStore.getState().restoreSession();
  }, []);

  if (isAuthenticated && !busy) return <Navigate to={target} replace />;

  const gateway = normalizeApiBase(base) || storedBase || detected;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (mode === 'owner' ? !key.trim() : !username.trim() || !password) {
      setError(mode === 'owner' ? 'Enter the management key.' : 'Enter username and password.');
      return;
    }
    setBusy(true);
    setError('');
    const store = useAuthStore.getState();
    const attempt =
      mode === 'owner'
        ? store.login({ apiBase: gateway, managementKey: key, rememberPassword: remember })
        : store.loginViewer(gateway, username, password);
    try {
      await attempt;
      navigate(mode === 'owner' ? target : '/', { replace: true });
    } catch (failure) {
      // A 401 also signs the store out, so the connection revision says nothing here. The
      // form is locked while busy, so this failure always belongs to the visible attempt.
      setError(loginErrorMessage(failure, mode));
    } finally {
      setPassword('');
      setBusy(false);
    }
  };

  return (
    <main className="auth-wrap">
      <div className="auth-box">
        <div className="row">
          <Wordmark />
          <span className="mono muted">{hostOf(gateway)}</span>
        </div>
        <Segmented<Mode>
          block
          label="Sign in as"
          value={mode}
          options={[
            { value: 'owner', label: 'Owner (Management key)' },
            { value: 'viewer', label: 'Viewer (Portal)' },
          ]}
          onChange={(next) => {
            if (busy) return;
            setMode(next);
            setKey('');
            setPassword('');
            setError('');
          }}
        />
        <form onSubmit={(event) => void submit(event)}>
          {mode === 'owner' ? (
            <Field label="Management key">
              <input
                className="input mono"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={key}
                onChange={(e) => setKey(e.target.value)}
              />
            </Field>
          ) : (
            <>
              <Field label="Username">
                <input
                  className="input"
                  autoComplete="username"
                  autoCapitalize="none"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                />
              </Field>
              <Field label="Password">
                <input
                  className="input"
                  type="password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </Field>
            </>
          )}
          {showBase && (
            <Field label="Gateway URL" hint="Leave empty to use the address of this page.">
              <input
                className="input mono"
                inputMode="url"
                placeholder={detected}
                value={base}
                onChange={(e) => setBase(e.target.value)}
              />
            </Field>
          )}
          <div className="row">
            {mode === 'owner' ? (
              <label className="check">
                <input
                  type="checkbox"
                  checked={remember}
                  onChange={(e) => setRemember(e.target.checked)}
                />
                Remember on this device
              </label>
            ) : (
              <span />
            )}
            <button
              className="link"
              type="button"
              aria-expanded={showBase}
              onClick={() => setShowBase((v) => !v)}
            >
              Gateway URL
            </button>
          </div>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          <button className="btn-primary wide" type="submit" disabled={busy}>
            {busy
              ? 'Signing in…'
              : mode === 'owner'
                ? 'Sign in as owner'
                : 'Sign in to viewer portal'}
          </button>
        </form>
      </div>
    </main>
  );
}
