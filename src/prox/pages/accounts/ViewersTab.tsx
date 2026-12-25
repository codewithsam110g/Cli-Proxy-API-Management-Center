import { useCallback, useState } from 'react';
import { portalApi, type ViewerUser } from '@/services/api/portal';
import type { ApiError } from '@/types';
import { confirmAction, runAction, toast } from '../../actions';
import { useNow, useResource } from '../../hooks';
import {
  isValidViewerName,
  isValidViewerPassword,
  PASSWORD_HINT,
  USERNAME_HINT,
} from '../../lib/credentials';
import { errorMessage } from '../../lib/errors';
import { formatAgo } from '../../lib/format';
import { EmptyRow, Field, Modal, Notice, Pill, SectionHead } from '../../ui';

export function ViewersTab() {
  const now = useNow();
  const users = useResource(useCallback(async () => (await portalApi.users()).users, []));
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<ViewerUser | null>(null);
  const [busy, setBusy] = useState('');

  const act = async (user: ViewerUser, action: () => Promise<unknown>, ok: string) => {
    setBusy(user.id);
    if (await runAction(action, ok, 'Change failed')) await users.reload();
    setBusy('');
  };
  const disable = (user: ViewerUser) =>
    confirmAction({
      title: `Disable ${user.username}?`,
      message: 'They are signed out everywhere and cannot sign in again until enabled.',
      confirmText: 'Disable',
      danger: true,
      onConfirm: () => act(user, () => portalApi.enable(user.id, false), 'Viewer disabled'),
    });
  const remove = (user: ViewerUser) =>
    confirmAction({
      title: `Delete ${user.username}?`,
      message: 'They are signed out everywhere and the viewer is removed for good.',
      confirmText: 'Delete viewer',
      danger: true,
      onConfirm: () => act(user, () => portalApi.remove(user.id), 'Viewer deleted'),
    });

  return (
    <section>
      <SectionHead
        title="Portal viewers"
        sub="Viewers only see account availability and quota, never logs, keys or conversations"
      >
        <button className="btn-primary" type="button" onClick={() => setAdding(true)}>
          Add viewer
        </button>
      </SectionHead>
      {users.error && (
        <Notice tone="err" title="Could not load viewers">
          {users.error}{' '}
          <button className="link" type="button" onClick={() => void users.reload()}>
            Try again
          </button>
        </Notice>
      )}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Username</th>
              <th>Status</th>
              <th>Active sessions</th>
              <th>Created</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!users.data?.length && (
              <EmptyRow columns={5}>
                {users.data ? 'No viewers yet' : users.error ? 'Not loaded' : 'Loading viewers…'}
              </EmptyRow>
            )}
            {users.data?.map((user) => (
              <tr key={user.id}>
                <td>
                  <strong>{user.username}</strong>
                </td>
                <td>
                  <Pill tone={user.enabled ? 'ok' : 'muted'}>
                    {user.enabled ? 'Enabled' : 'Disabled'}
                  </Pill>
                </td>
                <td className="mono">{user.active_sessions}</td>
                <td className="muted">{formatAgo(user.created_at, now)}</td>
                <td>
                  <div className="filter-group">
                    <button
                      className="btn-quiet"
                      type="button"
                      disabled={busy === user.id}
                      onClick={() => setResetting(user)}
                    >
                      Reset password
                    </button>
                    <button
                      className="btn-quiet"
                      type="button"
                      disabled={busy === user.id}
                      onClick={() =>
                        user.enabled
                          ? disable(user)
                          : void act(user, () => portalApi.enable(user.id, true), 'Viewer enabled')
                      }
                    >
                      {user.enabled ? 'Disable' : 'Enable'}
                    </button>
                    <button
                      className="btn-danger"
                      type="button"
                      disabled={busy === user.id}
                      onClick={() => remove(user)}
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {adding && (
        <ViewerModal
          title="Add viewer"
          submitLabel="Create viewer"
          withUsername
          onClose={() => setAdding(false)}
          onSubmit={async (username, password) => {
            await portalApi.create(username, password);
            toast(`Viewer ${username} created`, 'success');
            void users.reload();
          }}
        />
      )}
      {resetting && (
        <ViewerModal
          title={`Reset password · ${resetting.username}`}
          submitLabel="Reset password"
          note="Their current sessions are signed out."
          onClose={() => setResetting(null)}
          onSubmit={async (_, password) => {
            await portalApi.password(resetting.id, password);
            toast(`Password reset for ${resetting.username}`, 'success');
            void users.reload();
          }}
        />
      )}
    </section>
  );
}

function ViewerModal({
  title,
  submitLabel,
  note,
  withUsername = false,
  onClose,
  onSubmit,
}: {
  title: string;
  submitLabel: string;
  note?: string;
  withUsername?: boolean;
  onClose: () => void;
  onSubmit: (username: string, password: string) => Promise<void>;
}) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const submit = async () => {
    const name = username.trim().toLowerCase();
    if (withUsername && !isValidViewerName(name)) {
      setError(`Username: ${USERNAME_HINT}.`);
      return;
    }
    if (!isValidViewerPassword(password)) {
      setError(`Password: ${PASSWORD_HINT}.`);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSubmit(name, password);
      onClose();
    } catch (failure) {
      setError(
        (failure as Partial<ApiError>).apiCode === 'portal_user_exists'
          ? 'That username already exists.'
          : errorMessage(failure)
      );
      setBusy(false);
    }
  };
  return (
    <Modal title={title} sub={note} width={420} onClose={onClose}>
      <form
        className="stack"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {withUsername && (
          <Field label="Username" hint={USERNAME_HINT}>
            <input
              className="input"
              autoComplete="off"
              autoCapitalize="none"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </Field>
        )}
        <Field label={withUsername ? 'Initial password' : 'New password'} hint={PASSWORD_HINT}>
          <input
            className="input"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <div className="modal-foot">
          <button className="btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
          <button className="btn-primary" type="submit" disabled={busy}>
            {busy ? 'Saving…' : submitLabel}
          </button>
        </div>
      </form>
    </Modal>
  );
}
