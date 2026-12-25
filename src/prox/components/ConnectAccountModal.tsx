import { useEffect, useRef, useState } from 'react';
import { resolveCallbackUrl } from '@/features/oauth/callbackUrl';
import { validateDevinCallback } from '@/features/oauth/devinOAuth';
import { createOAuthAttempts, type OAuthAttempt } from '@/features/oauth/oauthAttempts';
import { authFilesApi } from '@/services/api/authFiles';
import { oauthApi } from '@/services/api/oauth';
import { copyText } from '../actions';
import { errorMessage } from '../lib/errors';
import { Field, Modal, Notice } from '../ui';

const PROVIDERS = [
  { id: 'anthropic', label: 'Claude', callback: true },
  { id: 'codex', label: 'Codex', callback: true },
  { id: 'antigravity', label: 'Antigravity', callback: true },
  { id: 'xai', label: 'xAI', callback: true },
  { id: 'devin', label: 'Devin', callback: true },
  { id: 'kimi', label: 'Kimi (kimi.com)', callback: false },
  { id: 'kimi-ai', label: 'Kimi (kimi.ai)', callback: false },
  { id: 'meta', label: 'Muse (Meta)', callback: false },
];
const POLL_MS = 3000;

interface Flow {
  provider: string;
  url: string;
  state: string;
  userCode: string;
  status: 'starting' | 'waiting' | 'done' | 'error';
  error: string;
}

export function ConnectAccountModal({
  onClose,
  onConnected,
}: {
  onClose: () => void;
  onConnected: () => void;
}) {
  const [provider, setProvider] = useState('anthropic');
  const [flow, setFlow] = useState<Flow | null>(null);
  const [callback, setCallback] = useState('');
  const [callbackNote, setCallbackNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [upload, setUpload] = useState<{ busy: boolean; text: string; failed: boolean }>({
    busy: false,
    text: '',
    failed: false,
  });
  const [attempts] = useState(() =>
    createOAuthAttempts({
      setTimeout: (run, delay) => window.setTimeout(run, delay),
      clearTimeout: (timer) => window.clearTimeout(timer),
    })
  );
  const pending = useRef('');
  useEffect(
    () => () => {
      attempts.invalidateAll();
      // Leaves no half-finished login waiting on the gateway.
      if (pending.current) void oauthApi.cancelSession(pending.current).catch(() => undefined);
      pending.current = '';
    },
    [attempts]
  );
  const card = PROVIDERS.find((p) => p.id === provider) ?? PROVIDERS[0];

  const poll = (state: string, attempt: OAuthAttempt) =>
    attempt.poll(
      () => oauthApi.getAuthStatus(state, attempt.signal),
      (result) => {
        if (result.status === 'wait') return true;
        pending.current = '';
        if (result.status === 'ok') {
          setFlow((f) => f && { ...f, status: 'done', error: '' });
          onConnected();
        } else {
          setFlow((f) => f && { ...f, status: 'error', error: result.error || 'Sign-in failed' });
        }
        return false;
      },
      (failure) => setFlow((f) => f && { ...f, error: errorMessage(failure) }),
      POLL_MS
    );

  const start = async () => {
    if (pending.current) {
      void oauthApi.cancelSession(pending.current).catch(() => undefined);
      pending.current = '';
    }
    const attempt = attempts.begin('login');
    const base = { provider, url: '', state: '', userCode: '', error: '' };
    setCallback('');
    setCallbackNote('');
    setFlow({ ...base, status: 'starting' });
    try {
      const result = await oauthApi.startAuth(provider, attempt.signal);
      if (!attempt.isCurrent()) return;
      if (!result.state) throw new Error('The gateway did not return a sign-in session');
      pending.current = result.state;
      setFlow({
        ...base,
        url: result.url,
        state: result.state,
        userCode: result.user_code ?? '',
        status: 'waiting',
      });
      poll(result.state, attempt);
    } catch (failure) {
      if (attempt.isCurrent()) setFlow({ ...base, status: 'error', error: errorMessage(failure) });
    }
  };

  const submit = async () => {
    const attempt = attempts.get('login');
    if (!flow || !attempt?.isCurrent()) return;
    const input = callback.trim();
    const url = input ? resolveCallbackUrl(flow.provider, input, flow.state) : null;
    if (!url || (flow.provider === 'devin' && validateDevinCallback(input, flow.state))) {
      setCallbackNote('Paste the complete address of the page you were redirected to.');
      return;
    }
    setSubmitting(true);
    setCallbackNote('');
    try {
      await oauthApi.submitCallback(flow.provider, url, attempt.signal);
      if (!attempt.isCurrent()) return;
      setCallbackNote('Received. Waiting for the gateway to finish…');
      setFlow((f) => f && { ...f, error: '' });
      if (!attempt.isPolling()) poll(flow.state, attempt);
    } catch (failure) {
      if (attempt.isCurrent()) setCallbackNote(`Not accepted: ${errorMessage(failure)}`);
    } finally {
      setSubmitting(false);
    }
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    setUpload({ busy: true, text: '', failed: false });
    try {
      const result = await authFilesApi.uploadFiles(files);
      setUpload({
        busy: false,
        failed: result.failed.length > 0,
        text: [
          `${result.uploaded} uploaded`,
          ...result.failed.map((f) => `${f.name || 'File'}: ${f.error}`),
        ].join(' · '),
      });
      if (result.uploaded) onConnected();
    } catch (failure) {
      setUpload({ busy: false, failed: true, text: errorMessage(failure) });
    }
  };

  return (
    <Modal
      title="Connect OAuth account"
      sub="Sign in with the provider, or upload a credential file"
      onClose={onClose}
    >
      <div className="row">
        <select
          className="input"
          aria-label="Provider"
          value={provider}
          disabled={flow?.status === 'starting' || flow?.status === 'waiting'}
          onChange={(e) => {
            setProvider(e.target.value);
            setFlow(null);
          }}
        >
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
        <button
          className="btn-primary"
          type="button"
          disabled={flow?.status === 'starting'}
          onClick={() => void start()}
        >
          {flow?.status === 'starting' ? 'Starting…' : flow ? 'Start again' : 'Start sign-in'}
        </button>
      </div>
      {flow?.status === 'waiting' && (
        <div className="stack">
          <div className="filter-group">
            <a className="btn-quiet" href={flow.url} target="_blank" rel="noopener noreferrer">
              Open {card.label} sign-in
            </a>
            <button
              className="btn-quiet"
              type="button"
              onClick={() => void copyText(flow.url, 'Sign-in link')}
            >
              Copy link
            </button>
            {!flow.error && <span className="muted">Waiting for sign-in…</span>}
          </div>
          {flow.userCode && (
            <Notice title="Enter this code on the sign-in page">
              <span className="mono">{flow.userCode}</span>
            </Notice>
          )}
          {card.callback && (
            <>
              <Field
                label="Redirect address"
                hint="Only needed if the page cannot reach the gateway after you sign in."
              >
                <input
                  className="input mono"
                  placeholder="http://localhost:…/callback?code=…"
                  value={callback}
                  onChange={(e) => setCallback(e.target.value)}
                />
              </Field>
              <div>
                <button
                  className="btn-quiet"
                  type="button"
                  disabled={submitting}
                  onClick={() => void submit()}
                >
                  {submitting ? 'Submitting…' : 'Submit address'}
                </button>
              </div>
              {callbackNote && <p className="muted">{callbackNote}</p>}
            </>
          )}
        </div>
      )}
      {flow?.status === 'done' && <Notice tone="ok" title={`${card.label} account connected`} />}
      {flow?.error && (
        <Notice
          tone="err"
          title={flow.status === 'error' ? 'Sign-in failed' : 'Status check failed'}
        >
          {flow.error}
        </Notice>
      )}
      <Field label="Or upload credential files (.json)">
        <input
          className="input"
          type="file"
          accept=".json,application/json"
          multiple
          disabled={upload.busy}
          onChange={(e) => {
            void uploadFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
      </Field>
      {upload.text && <Notice tone={upload.failed ? 'err' : 'ok'}>{upload.text}</Notice>}
    </Modal>
  );
}
