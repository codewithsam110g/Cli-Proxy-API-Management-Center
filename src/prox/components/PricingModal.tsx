import { useState } from 'react';
import { DEFAULT_RATES, resolveRate, type ModelRate, type RateTable } from '../lib/pricing';
import { Modal } from '../ui';

const KEYS = ['input', 'cacheRead', 'cacheWrite', 'output'] as const;
type Draft = Record<(typeof KEYS)[number], string>;
const toDraft = (rate: ModelRate | null): Draft => ({
  input: rate ? String(rate.input) : '',
  cacheRead: rate ? String(rate.cacheRead) : '',
  cacheWrite: rate ? String(rate.cacheWrite) : '',
  output: rate ? String(rate.output) : '',
});
const sameRate = (a: ModelRate, b: ModelRate | null) => !!b && KEYS.every((k) => a[k] === b[k]);

export function PricingModal({
  models,
  custom,
  onSave,
  onClose,
}: {
  /** Models used in the current window. */
  models: string[];
  custom: RateTable;
  onSave: (rates: RateTable) => void;
  onClose: () => void;
}) {
  const initialRows = (rates: RateTable) =>
    [...new Set([...models.map((m) => m.toLowerCase()), ...Object.keys(rates)])].map((model) => ({
      model,
      draft: toDraft(resolveRate(model, rates)),
    }));
  const [rows, setRows] = useState(() => initialRows(custom));
  const [added, setAdded] = useState('');
  const [error, setError] = useState('');

  const add = () => {
    const model = added.trim().toLowerCase();
    if (!model || rows.some((r) => r.model === model)) return;
    setRows([...rows, { model, draft: toDraft(resolveRate(model, custom)) }]);
    setAdded('');
  };
  const save = () => {
    const next: RateTable = {};
    for (const { model, draft } of rows) {
      const filled = KEYS.filter((k) => draft[k].trim());
      if (!filled.length) continue;
      const rate = Object.fromEntries(
        KEYS.map((k) => [k, Number(draft[k])])
      ) as unknown as ModelRate;
      if (
        filled.length !== KEYS.length ||
        !KEYS.every((k) => Number.isFinite(rate[k]) && rate[k] >= 0)
      ) {
        setError(`Fill in all four rates for ${model} with numbers of 0 or more.`);
        return;
      }
      // Only real overrides are stored, so published defaults can still be updated.
      if (!sameRate(rate, resolveRate(model))) next[model] = rate;
    }
    onSave(next);
  };

  return (
    <Modal
      title="Reference $/1M rates"
      sub="Published API list prices, standard tier. Changes are stored in this browser."
      width={760}
      onClose={onClose}
      footer={
        <>
          <button
            className="btn-quiet"
            type="button"
            onClick={() => {
              setRows(initialRows({}));
              setError('');
            }}
          >
            Reset defaults
          </button>
          <button className="btn-primary" type="button" onClick={save}>
            Save rates
          </button>
        </>
      }
    >
      <div className="table-wrap" style={{ maxHeight: 420, overflowY: 'auto' }}>
        <table className="rate-table">
          <thead>
            <tr>
              <th>Model</th>
              <th>Input</th>
              <th>Cache read</th>
              <th>Cache write</th>
              <th>Output</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ model, draft }, i) => (
              <tr key={model}>
                <td className="mono">
                  {model}
                  {!resolveRate(model) && <div className="muted">no published price</div>}
                </td>
                {KEYS.map((key) => (
                  <td key={key}>
                    <input
                      className="input mono"
                      inputMode="decimal"
                      aria-label={`${model} ${key}`}
                      placeholder="—"
                      value={draft[key]}
                      onChange={(e) =>
                        setRows(
                          rows.map((row, j) =>
                            j === i
                              ? { ...row, draft: { ...row.draft, [key]: e.target.value } }
                              : row
                          )
                        )
                      }
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="row">
        <input
          className="input mono"
          list="known-models"
          aria-label="Add a model"
          placeholder="Add a model name"
          value={added}
          onChange={(e) => setAdded(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') add();
          }}
        />
        <datalist id="known-models">
          {Object.keys(DEFAULT_RATES).map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>
        <button className="btn-quiet" type="button" onClick={add}>
          Add model
        </button>
      </div>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </Modal>
  );
}
