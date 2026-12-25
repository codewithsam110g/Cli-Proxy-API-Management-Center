import { useCallback, useState } from 'react';
import { authFilesApi } from '@/services/api/authFiles';
import { portalApi, type AccountLabel } from '@/services/api/portal';
import type { AuthFileItem } from '@/types/authFile';
import { toast } from '../actions';
import { useResource } from '../hooks';
import {
  loadCredentialRouting,
  routingFromAuthFile,
  routingPatch,
  uniqueModels,
  validateRoutingForm,
  type RoutingForm,
} from '../lib/credentials';
import { errorMessage } from '../lib/errors';
import { Field, Modal, Notice } from '../ui';

const LABEL_MAX = 64;

export function AccountRoutingModal({
  file,
  name,
  label,
  onClose,
  onSaved,
}: {
  file: AuthFileItem;
  /** Display name for the title. */
  name: string;
  /** undefined = the portal does not list this credential, so it has no label to edit. */
  label: AccountLabel | undefined;
  onClose: () => void;
  onSaved: () => void;
}) {
  const loaded = useResource(
    useCallback(async () => {
      const inline = routingFromAuthFile(file);
      const [routing, models] = await Promise.all([
        inline ? Promise.resolve(inline) : loadCredentialRouting(file.name),
        // The list only helps choosing; saving works without it.
        authFilesApi.getModelsForAuthFile(file.name).catch(() => null),
      ]);
      return { routing, models };
    }, [file])
  );
  return (
    <Modal
      title={`Configure routing · ${name}`}
      sub="Priority, weight and models this account may serve"
      width={600}
      onClose={onClose}
    >
      {loaded.error ? (
        <Notice tone="err" title="Could not load the current settings">
          {loaded.error}. Nothing can be saved until they are known.{' '}
          <button className="link" type="button" onClick={() => void loaded.reload()}>
            Try again
          </button>
        </Notice>
      ) : !loaded.data ? (
        <p className="muted">Loading current settings…</p>
      ) : (
        <RoutingEditor
          file={file}
          label={label}
          initial={{
            priority: file.priority === undefined ? '' : String(file.priority),
            weight: file.weight === undefined ? '' : String(file.weight),
            note: file.note ?? '',
            prefix: loaded.data.routing.prefix,
            proxyUrl: loaded.data.routing.proxyUrl,
            excludedModels: loaded.data.routing.excludedModels,
          }}
          available={loaded.data.models?.map((m) => m.id) ?? null}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </Modal>
  );
}

function RoutingEditor({
  file,
  label,
  initial,
  available,
  onClose,
  onSaved,
}: {
  file: AuthFileItem;
  label: AccountLabel | undefined;
  initial: RoutingForm;
  available: string[] | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  // Currently excluded models are missing from the available list, so both are offered.
  const known = uniqueModels([
    ...(available ?? []),
    ...initial.excludedModels.filter((m) => !m.includes('*')),
  ]).sort();
  const [form, setForm] = useState(initial);
  const [checked, setChecked] = useState(
    () =>
      new Set(initial.excludedModels.filter((m) => !m.includes('*')).map((m) => m.toLowerCase()))
  );
  const [patterns, setPatterns] = useState(
    initial.excludedModels.filter((m) => m.includes('*')).join(', ')
  );
  const [displayLabel, setDisplayLabel] = useState(label?.label ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const set = (key: keyof RoutingForm, value: string) => setForm({ ...form, [key]: value });

  const save = async () => {
    const next: RoutingForm = {
      ...form,
      excludedModels: uniqueModels([
        ...known.filter((m) => checked.has(m.toLowerCase())),
        ...patterns.split(','),
      ]),
    };
    const problem = validateRoutingForm(next);
    if (problem) {
      setError(problem);
      return;
    }
    const patch = routingPatch(initial, next);
    const labelChanged = label !== undefined && displayLabel.trim() !== label.label;
    setSaving(true);
    setError('');
    let saved = false;
    try {
      if (Object.keys(patch).length) {
        await authFilesApi.patchFields(file.name, patch);
        saved = true;
      }
      if (labelChanged) await portalApi.label(label.id, displayLabel.trim());
      toast('Routing rules saved', 'success');
      onSaved();
      onClose();
    } catch (failure) {
      setError(
        `${saved ? 'Routing rules were saved, but the label was not' : 'Not saved'}: ${errorMessage(failure)}`
      );
      if (saved) onSaved();
      setSaving(false);
    }
  };

  return (
    <form
      className="stack"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <div className="grid-3">
        <Field
          label="Display label"
          hint={label ? 'Viewers see this name' : 'Not available for this account'}
        >
          <input
            className="input"
            maxLength={LABEL_MAX}
            disabled={!label}
            value={displayLabel}
            onChange={(e) => setDisplayLabel(e.target.value)}
          />
        </Field>
        <Field label="Priority">
          <input
            className="input mono"
            inputMode="numeric"
            placeholder="0"
            value={form.priority}
            onChange={(e) => set('priority', e.target.value)}
          />
        </Field>
        <Field label="Weight (0 = off)">
          <input
            className="input mono"
            inputMode="numeric"
            placeholder="default"
            value={form.weight}
            onChange={(e) => set('weight', e.target.value)}
          />
        </Field>
      </div>
      <div className="grid-2">
        <Field label="Prefix">
          <input
            className="input mono"
            value={form.prefix}
            onChange={(e) => set('prefix', e.target.value)}
          />
        </Field>
        <Field label="Proxy URL">
          <input
            className="input mono"
            placeholder="e.g. socks5://127.0.0.1:1080"
            value={form.proxyUrl}
            onChange={(e) => set('proxyUrl', e.target.value)}
          />
        </Field>
      </div>
      <Field label="Note">
        <input className="input" value={form.note} onChange={(e) => set('note', e.target.value)} />
      </Field>
      <div className="field">
        <span className="field-label">Excluded models (checked models never use this account)</span>
        {available === null && (
          <Notice tone="warn">
            The model list could not be loaded. Use patterns below to exclude more models.
          </Notice>
        )}
        {known.length ? (
          <div className="model-check-grid">
            {known.map((model) => (
              <label className="mcheck" key={model}>
                <span>{model}</span>
                <input
                  type="checkbox"
                  checked={checked.has(model.toLowerCase())}
                  onChange={(e) => {
                    const next = new Set(checked);
                    if (e.target.checked) next.add(model.toLowerCase());
                    else next.delete(model.toLowerCase());
                    setChecked(next);
                  }}
                />
              </label>
            ))}
          </div>
        ) : (
          available !== null && (
            <span className="field-hint">This account currently serves no models.</span>
          )
        )}
      </div>
      <Field label="Excluded patterns (comma-separated)">
        <input
          className="input mono"
          placeholder="e.g. claude-opus-*, *-1m"
          value={patterns}
          onChange={(e) => setPatterns(e.target.value)}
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
        <button className="btn-primary" type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save routing rules'}
        </button>
      </div>
    </form>
  );
}
