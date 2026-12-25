import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet } from 'react-router-dom';
import { observabilityApi } from '@/services/api/observability';
import { useAuthStore } from '@/stores/useAuthStore';
import { HealthContext, HEALTH_TONE, healthPill, healthState } from './health';
import { useResource } from './hooks';
import { CommandPalette } from './components/CommandPalette';
import { Wordmark } from './ui';

const NAV = [
  { to: '/live', label: 'Live' },
  { to: '/logs', label: 'Logs' },
  { to: '/stats', label: 'Stats' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/config', label: 'Config' },
];

/** Owner chrome. Never rendered for viewers. */
export function ProxShell() {
  const logout = useAuthStore((s) => s.logout);
  const health = useResource(observabilityApi.getHealth, { pollMs: 60_000 });
  const [palette, setPalette] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPalette((open) => !open);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <HealthContext.Provider value={health}>
      <header className="nav">
        <div className="nav-left">
          <Wordmark />
          <nav className="nav-links" aria-label="Main">
            {NAV.map((item) => (
              <NavLink key={item.to} to={item.to} className="nav-link">
                {item.label}
              </NavLink>
            ))}
          </nav>
        </div>
        <div className="nav-right">
          <Link className="store-pill" to="/config" title="ClickHouse observability storage">
            <span className={`dot dot-${HEALTH_TONE[healthState(health)]}`} />
            <span className="mono">{healthPill(health)}</span>
          </Link>
          <button
            className="btn-quiet mono"
            type="button"
            aria-label="Open command palette"
            onClick={() => setPalette(true)}
          >
            ⌘K
          </button>
          <button className="btn-quiet" type="button" onClick={logout}>
            Sign out
          </button>
        </div>
      </header>
      <main className="body">
        <Outlet />
      </main>
      {palette && <CommandPalette onClose={() => setPalette(false)} />}
    </HealthContext.Provider>
  );
}
