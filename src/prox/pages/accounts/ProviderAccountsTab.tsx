import { useCallback, useState } from 'react';
import { authFilesApi } from '@/services/api/authFiles';
import { portalApi } from '@/services/api/portal';
import { routingSessionsApi, type RoutingAccount } from '@/services/api/routingSessions';
import type { AuthFileItem } from '@/types/authFile';
import { downloadBlob } from '@/utils/download';
import { confirmAction, runAction, toast } from '../../actions';
import { AccountRoutingModal } from '../../components/AccountRoutingModal';
import { ConnectAccountModal } from '../../components/ConnectAccountModal';
import { mapLimited, useResource } from '../../hooks';
import { loadCredentialRouting, routingFromAuthFile } from '../../lib/credentials';
import { providerName } from '../../lib/format';
import { ACCOUNT_STATE_LABEL, ACCOUNT_STATE_TONE, accountState } from '../../lib/routing';
import { EmptyRow, Notice, Pill, ProviderDot, SectionHead } from '../../ui';

const fileId = (file: AuthFileItem): string => (typeof file.id === 'string' ? file.id : file.name);
const indexOf = (file: AuthFileItem) =>
  file.authIndex === undefined || file.authIndex === null ? undefined : String(file.authIndex);

/** Excluded models by credential name; null = could not be read. */
function useExclusions(namesKey: string) {
  return useResource(
    useCallback(async () => {
      const names = JSON.parse(namesKey) as string[];
      const results = await mapLimited(names, 4, loadCredentialRouting);
      return new Map(names.map((name, i) => [name, results[i]?.excludedModels ?? null]));
    }, [namesKey]),
    { enabled: namesKey !== '[]' }
  );
}

export function ProviderAccountsTab({
  configureId,
  highlightId,
  onConfigureClosed,
}: {
  configureId: string;
  highlightId: string;
  onConfigureClosed: () => void;
}) {
  const [configuring, setConfiguring] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [busy, setBusy] = useState('');

  const files = useResource(
    useCallback(async () => (await authFilesApi.list()).files, []),
    { pollMs: 60_000 }
  );
  const routing = useResource(
    useCallback(() => routingSessionsApi.list(), []),
    { pollMs: 30_000 }
  );
  const labels = useResource(useCallback(async () => (await portalApi.labels()).accounts, []));
  // Prefer sanitized routing metadata directly from GET /credentials; only fall back to
  // downloading documents for credentials returned by older gateways that omit excluded_models.
  const readable = (files.data ?? []).filter((f) => !f.runtimeOnly && f.source === 'file');
  const fallbackNames = readable.filter((f) => routingFromAuthFile(f) === null).map((f) => f.name);
  const namesKey = JSON.stringify(fallbackNames);
  const exclusions = useExclusions(namesKey);

  const reload = () => {
    void files.reload();
    void routing.reload();
    void labels.reload();
    void exclusions.reload();
  };
  const act = async (key: string, action: () => Promise<unknown>, ok: string, fail: string) => {
    setBusy(key);
    if (await runAction(action, ok, fail)) reload();
    setBusy('');
  };
  const labelOf = (file: AuthFileItem) => labels.data?.find((l) => l.auth_id === fileId(file));
  const nameOf = (file: AuthFileItem) =>
    labelOf(file)?.label ||
    (typeof file.label === 'string' && file.label) ||
    file.email ||
    file.name;

  const refreshAll = () =>
    act(
      'all',
      async () => {
        const results = await authFilesApi.requestAllManualRefresh();
        const failed = results.filter((r) => !r.success);
        if (failed.length)
          toast(`${failed.length} of ${results.length} could not refresh`, 'warning');
        else toast(`${results.length} accounts refreshed`, 'success');
      },
      '',
      'Refresh failed'
    );
  const remove = (file: AuthFileItem) =>
    confirmAction({
      title: `Delete ${nameOf(file)}?`,
      message: `This removes ${file.name} from the gateway. Its conversations move to other accounts. Download it first if you may need it again.`,
      confirmText: 'Delete account',
      danger: true,
      onConfirm: () =>
        act(
          file.name,
          async () => {
            const result = await authFilesApi.deleteFile(file.name);
            if (result.failed.length) throw new Error(result.failed[0].error);
          },
          'Account deleted',
          'Delete failed'
        ),
    });
  const toggle = (file: AuthFileItem) => {
    const disable = !file.disabled;
    const run = () =>
      act(
        file.name,
        () => authFilesApi.setStatus(file.name, disable, indexOf(file)),
        disable ? 'Account disabled' : 'Account enabled',
        'Change failed'
      );
    if (!disable) {
      void run();
      return;
    }
    confirmAction({
      title: `Disable ${nameOf(file)}?`,
      message: 'It stops serving requests until you enable it again.',
      confirmText: 'Disable',
      danger: true,
      onConfirm: run,
    });
  };

  const openId = configuring || configureId;
  const open = files.data?.find((f) => fileId(f) === openId);
  const close = () => {
    setConfiguring('');
    if (configureId) onConfigureClosed();
  };

  return (
    <section>
      <SectionHead
        title="Provider accounts"
        sub="Routing rules, status and credentials for each account"
      >
        <button
          className="btn-quiet"
          type="button"
          disabled={busy !== '' || !files.data?.length}
          onClick={() => void refreshAll()}
        >
          {busy === 'all' ? 'Refreshing…' : 'Refresh all'}
        </button>
        <button className="btn-primary" type="button" onClick={() => setConnecting(true)}>
          Connect OAuth account
        </button>
      </SectionHead>
      {files.error && (
        <Notice tone="err" title="Could not load accounts">
          {files.error}{' '}
          <button className="link" type="button" onClick={() => void files.reload()}>
            Try again
          </button>
        </Notice>
      )}
      {routing.error && files.data && (
        <Notice tone="warn">Live quota state is unavailable: {routing.error}</Notice>
      )}
      {openId && files.data && !open && (
        <Notice tone="warn">
          This account has no credential file, so its routing is set in config.yaml.{' '}
          <button className="link" type="button" onClick={close}>
            Dismiss
          </button>
        </Notice>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Account &amp; label</th>
              <th>Provider</th>
              <th>Status</th>
              <th>Priority / weight</th>
              <th>Excluded models</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!files.data?.length && (
              <EmptyRow columns={6}>
                {files.data
                  ? 'No accounts yet. Connect one to start routing.'
                  : files.error
                    ? 'Not loaded'
                    : 'Loading accounts…'}
              </EmptyRow>
            )}
            {files.data?.map((file) => {
              const name = nameOf(file);
              const isBusy = busy === file.name || busy === 'all';
              const provider = file.provider || file.type || '';
              return (
                <tr
                  key={`${file.name}:${indexOf(file) ?? ''}`}
                  className={fileId(file) === highlightId ? 'selected' : undefined}
                >
                  <td>
                    <strong>{name}</strong>
                    {name !== file.name && <div className="mono muted">{file.name}</div>}
                    {file.note && <div className="muted clip">{file.note}</div>}
                  </td>
                  <td>
                    <ProviderDot provider={provider} />
                    {providerName(provider)}
                  </td>
                  <td>
                    <AccountStatus
                      file={file}
                      account={routing.data?.accounts.find((a) => a.id === fileId(file))}
                    />
                  </td>
                  <td className="mono">
                    {file.priority ?? 0} / {file.weight === 0 ? 'off' : (file.weight ?? 'default')}
                  </td>
                  <td>
                    {(() => {
                      const inline = routingFromAuthFile(file);
                      return (
                        <Exclusions
                          loading={!inline && exclusions.loading && !exclusions.data}
                          readable={readable.includes(file)}
                          models={
                            inline
                              ? inline.excludedModels
                              : (exclusions.data?.get(file.name) ?? null)
                          }
                        />
                      );
                    })()}
                  </td>
                  <td>
                    <div className="filter-group">
                      <button
                        className="btn-quiet"
                        type="button"
                        disabled={isBusy || !readable.includes(file)}
                        onClick={() => setConfiguring(fileId(file))}
                      >
                        Configure routing
                      </button>
                      <button
                        className="btn-quiet"
                        type="button"
                        disabled={isBusy}
                        onClick={() => toggle(file)}
                      >
                        {file.disabled ? 'Enable' : 'Disable'}
                      </button>
                      <button
                        className="btn-quiet"
                        type="button"
                        disabled={isBusy || !readable.includes(file)}
                        onClick={() =>
                          void runAction(
                            async () =>
                              downloadBlob({
                                filename: file.name,
                                blob: await authFilesApi.download(file.name),
                              }),
                            '',
                            'Download failed'
                          )
                        }
                      >
                        Download
                      </button>
                      <button
                        className="btn-danger"
                        type="button"
                        disabled={isBusy || !readable.includes(file)}
                        onClick={() => remove(file)}
                      >
                        Delete
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {open && (labels.data || labels.error) && (
        <AccountRoutingModal
          key={fileId(open)}
          file={open}
          name={nameOf(open)}
          label={labelOf(open)}
          onClose={close}
          onSaved={reload}
        />
      )}
      {connecting && (
        <ConnectAccountModal onClose={() => setConnecting(false)} onConnected={reload} />
      )}
    </section>
  );
}

function AccountStatus({
  file,
  account,
}: {
  file: AuthFileItem;
  account: RoutingAccount | undefined;
}) {
  const state = file.disabled ? 'disabled' : account ? accountState(account) : 'ready';
  const problem = !file.disabled && file.unavailable === true && state === 'ready';
  return (
    <>
      {problem ? (
        <Pill tone="err">Unavailable</Pill>
      ) : (
        <Pill tone={ACCOUNT_STATE_TONE[state]}>{ACCOUNT_STATE_LABEL[state]}</Pill>
      )}
      {file.statusMessage && <div className="muted clip">{file.statusMessage}</div>}
    </>
  );
}

function Exclusions({
  models,
  loading,
  readable,
}: {
  /** null = could not be read. */
  models: string[] | null;
  loading: boolean;
  readable: boolean;
}) {
  if (!readable) return <span className="muted">Set in config</span>;
  if (loading) return <span className="muted">…</span>;
  if (models === null) return <span className="muted">Unknown</span>;
  if (!models.length) return <span className="muted">None</span>;
  return (
    <div className="pills">
      {models.map((model) => (
        <span key={model} className="pill pill-muted mono">
          {model}
        </span>
      ))}
    </div>
  );
}
