import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useNotificationStore } from '@/stores/useNotificationStore';
import type { Tone } from './lib/quotaForecast';
import { providerColor } from './lib/format';

export function Wordmark() {
  return (
    <div className="wordmark">
      <span className="mark" aria-hidden="true" />
      <span>prox</span>
    </div>
  );
}

export function Pill({
  tone = 'muted',
  children,
}: {
  tone?: Tone | 'accent';
  children: ReactNode;
}) {
  return <span className={`pill pill-${tone}`}>{children}</span>;
}

export function ProviderDot({ provider, model }: { provider: string; model?: string }) {
  return (
    <span
      className="pdot"
      style={{ background: providerColor(provider, model) }}
      aria-hidden="true"
    />
  );
}

interface Option<T extends string> {
  value: T;
  label: string;
}
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
  block = false,
}: {
  label: string;
  options: Array<Option<T>>;
  value: T;
  onChange: (value: T) => void;
  block?: boolean;
}) {
  return (
    <div className={`segmented${block ? ' block' : ''}`} role="group" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`seg${option.value === value ? ' active' : ''}`}
          aria-pressed={option.value === value}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Subtabs<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: Array<Option<T>>;
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <nav className="subtabs" aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={`subtab${option.value === value ? ' active' : ''}`}
          aria-current={option.value === value ? 'page' : undefined}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </nav>
  );
}

export function SectionHead({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="sec-head">
      <div>
        <h2>{title}</h2>
        {sub && <span className="sec-sub">{sub}</span>}
      </div>
      {children && <div className="filter-group">{children}</div>}
    </div>
  );
}

export function Kpi({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: ReactNode;
  tone?: 'ok' | 'accent';
}) {
  return (
    <div>
      <div className="hk-label">{label}</div>
      <div className={`hk-val${tone ? ` tone-${tone}` : ''}`}>{value}</div>
      {sub && <div className="hk-sub">{sub}</div>}
    </div>
  );
}

export function Notice({
  title,
  tone = 'muted',
  children,
}: {
  title?: string;
  tone?: Tone;
  children?: ReactNode;
}) {
  return (
    <div className={`notice notice-${tone}`} role={tone === 'err' ? 'alert' : 'status'}>
      {title && <strong>{title}</strong>}
      {children && <div>{children}</div>}
    </div>
  );
}

export function EmptyRow({ columns, children }: { columns: number; children: ReactNode }) {
  return (
    <tr className="empty-row">
      <td colSpan={columns}>{children}</td>
    </tr>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

/** Native <dialog>: focus trap, Escape and focus return come from the platform. */
export function Modal({
  title,
  sub,
  actions,
  onClose,
  width,
  children,
  footer,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
  onClose: () => void;
  width?: number;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      style={width ? { maxWidth: width } : undefined}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === ref.current) onClose();
      }}
    >
      <div className="modal-inner">
        <div className="sec-head">
          <div>
            <h2 id={titleId}>{title}</h2>
            {sub && <span className="sec-sub">{sub}</span>}
          </div>
          <div className="filter-group">
            {actions}
            <button className="btn-quiet" type="button" onClick={onClose}>
              Close
            </button>
          </div>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </dialog>
  );
}

function Toast({ id, message, type, duration }: ToastProps) {
  const remove = useNotificationStore((s) => s.removeNotification);
  useEffect(() => {
    const timer = window.setTimeout(() => remove(id), duration ?? 3000);
    return () => window.clearTimeout(timer);
  }, [id, duration, remove]);
  return (
    <div className={`toast toast-${type}`}>
      <span>{message}</span>
      <button type="button" aria-label="Dismiss" onClick={() => remove(id)}>
        ×
      </button>
    </div>
  );
}
interface ToastProps {
  id: string;
  message: string;
  type: string;
  duration?: number;
}

export function Toasts() {
  const notifications = useNotificationStore((s) => s.notifications);
  return (
    <div className="toasts" aria-live="polite">
      {notifications.slice(-4).map((n) => (
        <Toast key={n.id} {...n} />
      ))}
    </div>
  );
}

export function ConfirmDialog() {
  const { isOpen, isLoading, options } = useNotificationStore((s) => s.confirmation);
  const hide = useNotificationStore((s) => s.hideConfirmation);
  const setLoading = useNotificationStore((s) => s.setConfirmationLoading);
  if (!isOpen || !options) return null;
  const cancel = () => {
    if (isLoading) return;
    options.onCancel?.();
    hide();
  };
  const confirm = async () => {
    setLoading(true);
    try {
      await options.onConfirm();
    } finally {
      hide();
    }
  };
  return (
    <Modal
      title={options.title ?? 'Are you sure?'}
      onClose={cancel}
      width={420}
      footer={
        <>
          <button className="btn-quiet" type="button" disabled={isLoading} onClick={cancel}>
            {options.cancelText ?? 'Cancel'}
          </button>
          <button
            className={options.variant === 'danger' ? 'btn-danger' : 'btn-primary'}
            type="button"
            disabled={isLoading}
            onClick={() => void confirm()}
          >
            {options.confirmText ?? 'Confirm'}
          </button>
        </>
      }
    >
      <div className="modal-text">{options.message}</div>
    </Modal>
  );
}
