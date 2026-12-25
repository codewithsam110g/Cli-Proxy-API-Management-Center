import { useCallback, useId, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  apiKeyNameFingerprint,
  readApiKeyNames,
  saveApiKeyName,
} from '@/features/config/apiKeyNames';
import { apiKeysApi } from '@/services/api/apiKeys';
import { guardConfigConnection } from '@/services/api/configValue';
import { observabilityApi } from '@/services/api/observability';
import { useAuthStore } from '@/stores/useAuthStore';
import { generateSecureApiKey } from '@/utils/apiKey';
import { confirmAction, copyText, runAction } from '../../actions';
import { ClientName } from '../../components/ClientName';
import { ObservabilityOff } from '../../components/ObservabilityNotice';
import { useResource } from '../../hooks';
import { LABEL_KEY_MAX, LABEL_MAX, scopeKey, useClientLabels } from '../../lib/clientLabels';
import { formatCount, formatRatio, formatTokens, maskKey, shortId } from '../../lib/format';
import { cacheRatio, groupClients, totalTokens, type ClientGroup } from '../../lib/pricing';
import { rangeFrom } from '../../lib/ranges';
import { EmptyRow, Field, Modal, Notice, SectionHead } from '../../ui';

/** Re-reads the list right before writing, so keys added elsewhere survive. */
async function editKeys(change: (keys: string[]) => string[]): Promise<void> {
  const assertConnection = guardConfigConnection();
  const keys = await apiKeysApi.list();
  assertConnection();
  await apiKeysApi.replace(change(keys));
}

export function ApiKeysTab() {
  const apiBase = useAuthStore((s) => s.apiBase);
  const keys = useResource(useCallback(() => apiKeysApi.list(), []));
  const clients = useResource(
    useCallback(
      () => observabilityApi.getSummary({ from: rangeFrom('7d', Date.now()), bucket: 'day' }),
      []
    )
  );
  const [names, setNames] = useState(() => readApiKeyNames(apiBase));
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [adding, setAdding] = useState(false);
  const { labels, supported, error: labelsError, saveLabel } = useClientLabels();
  /** Label key being edited; '' = a new label, null = closed. */
  const [labelling, setLabelling] = useState<string | null>(null);

  const nameOf = (key: string) => names[apiKeyNameFingerprint(apiBase, key)] ?? '';
  const remove = (key: string) =>
    confirmAction({
      title: `Delete ${nameOf(key) || maskKey(key)}?`,
      message: 'Clients that use this key lose access immediately.',
      confirmText: 'Delete key',
      danger: true,
      onConfirm: async () => {
        const done = await runAction(
          () =>
            editKeys((current) => {
              if (!current.includes(key)) throw new Error('This key was already removed');
              return current.filter((k) => k !== key);
            }),
          'API key deleted',
          'Delete failed'
        );
        if (done) saveApiKeyName(apiBase, key, '');
        void keys.reload();
      },
    });
  const groups = groupClients(clients.data?.by_client ?? []);
  const rows = groups.map((c) => ({
    key: c.key,
    labelKey: c.client_ip || (c.caller_scope && scopeKey(c.caller_scope)),
    clientIp: c.client_ip,
    callerScope: c.caller_scope,
    usage: c as ClientGroup | null,
  }));
  // Labels stay editable when their device was not seen lately.
  const seen = new Set(rows.map((row) => row.labelKey));
  for (const key of Object.keys(labels).sort()) {
    if (seen.has(key)) continue;
    const callerScope = key.startsWith(scopeKey('')) ? key.slice(scopeKey('').length) : '';
    const clientIp = callerScope ? '' : key;
    rows.push({ key: `label:${key}`, labelKey: key, clientIp, callerScope, usage: null });
  }
  const historyOff = clients.data?.enabled === false;
  const suggestions = [
    ...new Set(
      groups.flatMap((c) => [c.client_ip, ...c.scopes.map(scopeKey)]).filter((k) => k && !labels[k])
    ),
  ];

  return (
    <>
      <section>
        <SectionHead title="Client API keys" sub="Names are kept in this browser only">
          <button className="btn-primary" type="button" onClick={() => setAdding(true)}>
            Add API key
          </button>
        </SectionHead>
        {keys.error && (
          <Notice tone="err" title="Could not load API keys">
            {keys.error}{' '}
            <button className="link" type="button" onClick={() => void keys.reload()}>
              Try again
            </button>
          </Notice>
        )}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Key</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {!keys.data?.length && (
                <EmptyRow columns={3}>
                  {keys.data
                    ? 'No client API keys configured'
                    : keys.error
                      ? 'Not loaded'
                      : 'Loading keys…'}
                </EmptyRow>
              )}
              {keys.data?.map((key) => (
                <tr key={key}>
                  <td>{nameOf(key) || <span className="muted">Unnamed</span>}</td>
                  <td className="mono" style={{ overflowWrap: 'anywhere' }}>
                    {revealed.has(key) ? key : maskKey(key)}
                  </td>
                  <td>
                    <div className="filter-group">
                      <button
                        className="btn-quiet"
                        type="button"
                        onClick={() => {
                          const next = new Set(revealed);
                          if (!next.delete(key)) next.add(key);
                          setRevealed(next);
                        }}
                      >
                        {revealed.has(key) ? 'Hide' : 'Reveal'}
                      </button>
                      <button
                        className="btn-quiet"
                        type="button"
                        onClick={() => void copyText(key, 'API key')}
                      >
                        Copy
                      </button>
                      <button className="btn-danger" type="button" onClick={() => remove(key)}>
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="divided">
        <SectionHead title="Observed users & Tailscale IPs" sub="Last 7 days">
          {supported && (
            <button className="btn-quiet" type="button" onClick={() => setLabelling('')}>
              Add device label
            </button>
          )}
        </SectionHead>
        {labelsError && (
          <Notice tone="warn">Device labels could not be loaded: {labelsError}</Notice>
        )}
        {historyOff && <ObservabilityOff unsupported={clients.data?.unsupported} />}
        {(!historyOff || rows.length > 0) && (
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>User / IP</th>
                  <th>Keys used</th>
                  <th>Turns</th>
                  <th>Tokens</th>
                  <th>Cache %</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {!rows.length && (
                  <EmptyRow columns={6}>
                    {clients.error
                      ? `Not available: ${clients.error}`
                      : !clients.data
                        ? 'Loading…'
                        : clients.data.client_filters_supported
                          ? 'No client activity in the last 7 days'
                          : 'This gateway does not report clients yet'}
                  </EmptyRow>
                )}
                {rows.map(({ key, labelKey, clientIp, callerScope, usage }) => {
                  const link: Record<string, string> = clientIp
                    ? { client_ip: clientIp, range: '7d' }
                    : { caller_scope: callerScope, range: '7d' };
                  return (
                    <tr key={key}>
                      <td>
                        <ClientName
                          clientIp={clientIp}
                          callerScope={callerScope}
                          empty="No IP recorded"
                        />
                      </td>
                      <td className="mono muted">
                        {usage?.scopes
                          .map((s) => labels[scopeKey(s)] || shortId(s, 10))
                          .join(', ') || '—'}
                      </td>
                      <td className="mono">{usage ? formatCount(usage.requests) : '—'}</td>
                      <td className="mono">{usage ? formatTokens(totalTokens(usage)) : '—'}</td>
                      <td className="mono">{usage ? formatRatio(cacheRatio(usage), 0) : '—'}</td>
                      <td>
                        {labelKey && (
                          <div className="filter-group">
                            {supported && (
                              <button
                                className="btn-quiet"
                                type="button"
                                aria-label={`Edit label for ${labelKey}`}
                                onClick={() => setLabelling(labelKey)}
                              >
                                Edit label
                              </button>
                            )}
                            {usage && (
                              <>
                                <Link className="link" to={`/logs?${new URLSearchParams(link)}`}>
                                  View logs
                                </Link>
                                <Link className="link" to={`/stats?${new URLSearchParams(link)}`}>
                                  View stats
                                </Link>
                              </>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {labelling !== null && (
        <LabelModal
          labelKey={labelling}
          labels={labels}
          suggestions={suggestions}
          onClose={() => setLabelling(null)}
          onSave={saveLabel}
        />
      )}
      {adding && (
        <AddKeyModal
          onClose={() => setAdding(false)}
          onAdd={async (key, name) => {
            await editKeys((current) => {
              if (current.includes(key)) throw new Error('This key already exists');
              return [...current, key];
            });
            if (name) {
              saveApiKeyName(apiBase, key, name);
              setNames(readApiKeyNames(apiBase));
            }
            void keys.reload();
          }}
        />
      )}
    </>
  );
}

function AddKeyModal({
  onClose,
  onAdd,
}: {
  onClose: () => void;
  onAdd: (key: string, name: string) => Promise<void>;
}) {
  const [key, setKey] = useState(generateSecureApiKey);
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    if (key.trim().length < 8 || /\s/.test(key.trim())) {
      setError('Use at least 8 characters without spaces.');
      return;
    }
    setBusy(true);
    try {
      await onAdd(key.trim(), name.trim());
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not add the key');
      setBusy(false);
    }
  };
  return (
    <Modal title="Add API key" width={520} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <Field label="Name (optional)">
          <input
            className="input"
            placeholder="e.g. laptop"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </Field>
        <Field label="Key" hint="Generated in this browser. You can paste your own.">
          <input className="input mono" value={key} onChange={(e) => setKey(e.target.value)} />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          <button
            className="btn-quiet"
            type="button"
            onClick={() => setKey(generateSecureApiKey())}
          >
            Generate again
          </button>
          <button
            className="btn-quiet"
            type="button"
            onClick={() => void copyText(key.trim(), 'API key')}
          >
            Copy
          </button>
          <button className="btn-primary" type="submit" disabled={busy}>
            {busy ? 'Adding…' : 'Add key'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function LabelModal({
  labelKey,
  labels,
  suggestions,
  onClose,
  onSave,
}: {
  /** '' = ask which device to label. */
  labelKey: string;
  labels: Record<string, string>;
  suggestions: string[];
  onClose: () => void;
  onSave: (key: string, label: string) => Promise<void>;
}) {
  const listId = useId();
  const [device, setDevice] = useState(labelKey);
  const [label, setLabel] = useState(labels[labelKey] ?? '');
  const [busy, setBusy] = useState(false);
  const save = async (value: string) => {
    const key = device.trim();
    setBusy(true);
    const done = await runAction(
      () => onSave(key, value),
      value.trim() ? 'Label saved' : 'Label cleared',
      'Label could not be saved'
    );
    if (done) onClose();
    else setBusy(false);
  };
  return (
    <Modal
      title={labelKey ? 'Edit label' : 'Add device label'}
      sub={labelKey ? <span className="mono">{labelKey}</span> : undefined}
      width={460}
      onClose={onClose}
    >
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void save(label);
        }}
      >
        {!labelKey && (
          <Field label="Device" hint="Client IP or host name, or scope:… for an API key">
            <input
              className="input mono"
              required
              pattern=".*\S.*"
              maxLength={LABEL_KEY_MAX}
              list={listId}
              placeholder="100.64.0.1"
              value={device}
              onChange={(e) => setDevice(e.target.value)}
            />
            <datalist id={listId}>
              {suggestions.map((key) => (
                <option key={key} value={key} />
              ))}
            </datalist>
          </Field>
        )}
        <Field label="Label" hint="Shown above the address on every owner page">
          <input
            className="input"
            required={!labelKey}
            maxLength={LABEL_MAX}
            placeholder="e.g. office-laptop"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </Field>
        <div className="modal-foot">
          {labels[labelKey] && (
            <button
              className="btn-quiet"
              type="button"
              disabled={busy}
              onClick={() => void save('')}
            >
              Clear label
            </button>
          )}
          <button className="btn-primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : 'Save label'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
