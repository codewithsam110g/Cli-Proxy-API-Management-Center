import { apiClient } from '@/services/api/client';
import { useNotificationStore } from '@/stores/useNotificationStore';
import { copyToClipboard } from '@/utils/clipboard';
import { errorMessage } from './lib/errors';

type ToastType = 'info' | 'success' | 'warning' | 'error';
export const toast = (message: string, type: ToastType = 'info') =>
  useNotificationStore.getState().showNotification(message, type);

export function confirmAction(options: {
  title: string;
  message: string;
  confirmText: string;
  danger?: boolean;
  onConfirm: () => void | Promise<unknown>;
}): void {
  const revision = apiClient.getConnectionRevision();
  useNotificationStore.getState().showConfirmation({
    title: options.title,
    message: options.message,
    confirmText: options.confirmText,
    variant: options.danger ? 'danger' : 'primary',
    onConfirm: async () => {
      if (revision === apiClient.getConnectionRevision()) await options.onConfirm();
    },
  });
}

/** Runs a mutation, reports the outcome, and stays silent if the connection changed. */
export async function runAction(
  action: () => Promise<unknown>,
  success: string,
  failure: string
): Promise<boolean> {
  const revision = apiClient.getConnectionRevision();
  const current = () => revision === apiClient.getConnectionRevision();
  try {
    await action();
    if (current() && success) toast(success, 'success');
    return current();
  } catch (error) {
    if (current()) toast(`${failure}: ${errorMessage(error)}`, 'error');
    return false;
  }
}

export async function copyText(text: string, label: string): Promise<void> {
  const copied = await copyToClipboard(text);
  toast(copied ? `${label} copied` : 'Copy failed', copied ? 'success' : 'error');
}
