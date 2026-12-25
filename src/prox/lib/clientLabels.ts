import { useCallback, useEffect } from 'react';
import { create } from 'zustand';
import { apiClient } from '@/services/api/client';
import { clientLabelsApi } from '@/services/api/observability';
import { errorMessage } from './errors';
import { shortId } from './format';
import { isOwnerSession } from './owner';
import type { ClientGroup } from './pricing';

/** Limits enforced by the gateway. */
export const LABEL_MAX = 64;
export const LABEL_KEY_MAX = 128;

type Labels = Record<string, string>;
interface LabelsState {
  /** Connection the data belongs to; anything else is stale and ignored. */
  revision: number;
  status: 'idle' | 'loading' | 'ready' | 'error';
  labels: Labels;
  /** false until loaded, and on gateways without labels. */
  supported: boolean;
  error: string;
}
const EMPTY: Labels = {};
const blank = { labels: EMPTY, supported: false, error: '' };

export const useClientLabelsStore = create<LabelsState>()(() => ({
  revision: -1,
  status: 'idle',
  ...blank,
}));

/** Loads once per owner connection; a failed load is tried again on the next call. */
export async function loadClientLabels(): Promise<void> {
  if (!isOwnerSession()) return;
  const revision = apiClient.getConnectionRevision();
  const state = useClientLabelsStore.getState();
  if (state.revision === revision && (state.status === 'loading' || state.status === 'ready'))
    return;
  const { setState } = useClientLabelsStore;
  setState({ revision, status: 'loading', ...blank });
  const current = () => useClientLabelsStore.getState().revision === revision;
  try {
    const result = await clientLabelsApi.list();
    if (current()) setState({ ...result, status: 'ready' });
  } catch (error) {
    if (current()) setState({ status: 'error', error: errorMessage(error) });
  }
}

/** Stores a label on the gateway, then shows it everywhere. An empty label clears it. */
export async function saveClientLabel(key: string, label: string): Promise<void> {
  if (!isOwnerSession()) throw new Error('Only the owner can edit labels');
  const revision = apiClient.getConnectionRevision();
  const wanted = label.trim();
  const stored = wanted ? await clientLabelsApi.set(key, wanted) : '';
  if (!wanted) await clientLabelsApi.remove(key);
  if (revision !== apiClient.getConnectionRevision()) return;
  useClientLabelsStore.setState((state) => {
    const labels = { ...(state.revision === revision ? state.labels : EMPTY) };
    if (stored) labels[key] = stored;
    else delete labels[key];
    return { labels };
  });
}

export interface ClientDisplay {
  /** Label, else IP, else short key; '' when the client is unknown. */
  primary: string;
  /** The IP or key behind a label. */
  secondary: string;
}

export const scopeKey = (callerScope: string) => `scope:${callerScope}`;
const shortScope = (callerScope: string) => `Key ${shortId(callerScope, 10)}`;

export function describeClient(labels: Labels, clientIp = '', callerScope = ''): ClientDisplay {
  const address = clientIp || (callerScope && shortScope(callerScope));
  const label = (clientIp && labels[clientIp]) || (callerScope && labels[scopeKey(callerScope)]);
  return label ? { primary: label, secondary: address } : { primary: address, secondary: '' };
}

/** One line, for places that cannot hold markup such as <option>. */
export const clientText = ({ primary, secondary }: ClientDisplay): string =>
  secondary ? `${primary} (${secondary})` : primary;

export function useClientLabels() {
  const state = useClientLabelsStore();
  useEffect(() => {
    void loadClientLabels();
  }, []);
  const fresh = state.revision === apiClient.getConnectionRevision();
  const labels = fresh ? state.labels : EMPTY;
  const displayClient = useCallback(
    (clientIp?: string, callerScope?: string) => describeClient(labels, clientIp, callerScope),
    [labels]
  );
  /** A grouped IP takes its key's label only when a single key used it. */
  const displayGroup = useCallback(
    (c: Pick<ClientGroup, 'client_ip' | 'caller_scope' | 'scopes'>) =>
      describeClient(
        labels,
        c.client_ip,
        c.caller_scope || (c.scopes.length === 1 ? c.scopes[0] : '')
      ),
    [labels]
  );
  return {
    labels,
    supported: fresh && state.supported,
    error: fresh ? state.error : '',
    displayClient,
    displayGroup,
    saveLabel: saveClientLabel,
  };
}
