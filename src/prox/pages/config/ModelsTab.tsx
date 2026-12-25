import { useCallback, useState } from 'react';
import { apiKeysApi } from '@/services/api/apiKeys';
import { authFilesApi } from '@/services/api/authFiles';
import { modelsApi } from '@/services/api/models';
import { useAuthStore } from '@/stores/useAuthStore';
import { useResource } from '../../hooks';
import { providerName } from '../../lib/format';
import { EmptyRow, Notice, Pill, ProviderDot, SectionHead } from '../../ui';

export function ModelsTab() {
  const apiBase = useAuthStore((s) => s.apiBase);
  const [query, setQuery] = useState('');
  // /v1/models is a client endpoint, so it takes a client API key, not the management key.
  const models = useResource(
    useCallback(async () => {
      const [key] = await apiKeysApi.list();
      return modelsApi.fetchModels(apiBase, key);
    }, [apiBase])
  );
  const rules = useResource(
    useCallback(async () => {
      const [aliases, excluded] = await Promise.all([
        authFilesApi.getOauthModelAlias(),
        authFilesApi.getOauthExcludedModels(),
      ]);
      return { aliases, excluded };
    }, [])
  );
  const needle = query.trim().toLowerCase();
  const shown = (models.data ?? []).filter((m) =>
    `${m.name} ${m.alias ?? ''}`.toLowerCase().includes(needle)
  );
  const aliases = Object.entries(rules.data?.aliases ?? {}).flatMap(([provider, entries]) =>
    entries.map((entry) => ({ provider, ...entry }))
  );
  const excluded = Object.entries(rules.data?.excluded ?? {}).filter(([, list]) => list.length);
  return (
    <>
      <section>
        <SectionHead
          title="Active models"
          sub={models.data ? `${models.data.length} models served to clients` : undefined}
        >
          <input
            className="ctrl search"
            type="search"
            aria-label="Filter models"
            placeholder="Filter models"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <button
            className="btn-quiet"
            type="button"
            disabled={models.loading}
            onClick={() => {
              void models.reload();
              void rules.reload();
            }}
          >
            Reload
          </button>
        </SectionHead>
        {models.error ? (
          <Notice tone="err" title="Could not load models">
            {models.error}
          </Notice>
        ) : !models.data ? (
          <p className="muted">Loading models…</p>
        ) : shown.length ? (
          <div className="pills" style={{ maxWidth: 'none' }}>
            {shown.map((m) => (
              <span key={m.name} className="pill pill-muted mono" title={m.alias}>
                <ProviderDot provider="" model={m.name} />
                {m.name}
              </span>
            ))}
          </div>
        ) : (
          <p className="muted">
            {needle ? 'No models match' : 'No models yet. Connect an account to serve some.'}
          </p>
        )}
      </section>
      <section className="divided">
        {rules.error && (
          <Notice tone="err" title="Could not load aliases and exclusions">
            {rules.error}
          </Notice>
        )}
        <div className="rank-grid">
          <div>
            <SectionHead title="Model aliases" sub="oauth.model-alias in config.yaml" />
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Client asks for</th>
                    <th>Served as</th>
                  </tr>
                </thead>
                <tbody>
                  {!aliases.length && (
                    <EmptyRow columns={3}>
                      {rules.data ? 'No aliases configured' : rules.error ? 'Not loaded' : '…'}
                    </EmptyRow>
                  )}
                  {aliases.map((a) => (
                    <tr key={`${a.provider}:${a.alias}`}>
                      <td>
                        <ProviderDot provider={a.provider} />
                        {providerName(a.provider)}
                      </td>
                      <td className="mono">{a.alias}</td>
                      <td className="mono">
                        {a.name} {a.fork && <Pill>keeps original</Pill>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <SectionHead
              title="Provider-wide exclusions"
              sub="Apply to every account of a provider"
            />
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Provider</th>
                    <th>Excluded models</th>
                  </tr>
                </thead>
                <tbody>
                  {!excluded.length && (
                    <EmptyRow columns={2}>
                      {rules.data ? 'No exclusions configured' : rules.error ? 'Not loaded' : '…'}
                    </EmptyRow>
                  )}
                  {excluded.map(([provider, list]) => (
                    <tr key={provider}>
                      <td>
                        <ProviderDot provider={provider} />
                        {providerName(provider)}
                      </td>
                      <td>
                        <div className="pills">
                          {list.map((m) => (
                            <span key={m} className="pill pill-muted mono">
                              {m}
                            </span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
