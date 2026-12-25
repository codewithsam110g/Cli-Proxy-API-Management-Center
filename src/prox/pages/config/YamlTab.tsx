import { yaml } from '@codemirror/lang-yaml';
import CodeMirror, { EditorView, Prec } from '@uiw/react-codemirror';
import { Notice, Pill, SectionHead } from '../../ui';

const proxTheme = EditorView.theme(
  {
    '&': { backgroundColor: '#0d0f13', color: '#e4e7ef', fontSize: '12.5px' },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
    '.cm-gutters': {
      backgroundColor: '#12151b',
      color: '#636b7a',
      borderRight: '1px solid rgba(255,255,255,0.07)',
    },
    '.cm-activeLine': { backgroundColor: 'rgba(255,255,255,0.032)' },
    '.cm-activeLineGutter': { backgroundColor: '#171b23', color: '#949cab' },
    '.cm-cursor': { borderLeftColor: '#82a0f7' },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground':
      { backgroundColor: 'rgba(130,160,247,0.2)' },
    '.cm-panels': { backgroundColor: '#171b23', color: '#e4e7ef' },
  },
  { dark: true }
);
// The bundled dark theme supplies syntax colors; these surfaces must win over its own.
const EXTENSIONS = [yaml(), Prec.highest(proxTheme), EditorView.lineWrapping];

export function YamlTab({
  value,
  error,
  loading,
  dirty,
  saving,
  onChange,
  onReload,
  onSave,
}: {
  value: string | null;
  error: string;
  loading: boolean;
  dirty: boolean;
  saving: boolean;
  onChange: (value: string) => void;
  onReload: () => void;
  onSave: () => void;
}) {
  return (
    <section>
      <SectionHead title="config.yaml" sub="The gateway checks the file before applying it">
        {dirty && <Pill tone="warn">Unsaved changes</Pill>}
        <button className="btn-quiet" type="button" disabled={loading || saving} onClick={onReload}>
          Reload
        </button>
        <button
          className="btn-primary"
          type="button"
          disabled={!dirty || saving || loading}
          onClick={onSave}
        >
          {saving ? 'Saving…' : 'Save config.yaml'}
        </button>
      </SectionHead>
      {error && (
        <Notice tone="err" title="Could not load config.yaml">
          {error}
        </Notice>
      )}
      {value === null ? (
        !error && <p className="muted">Loading config.yaml…</p>
      ) : (
        <div className="yaml-editor">
          <CodeMirror
            value={value}
            onChange={onChange}
            theme="dark"
            extensions={EXTENSIONS}
            editable={!saving}
            height="calc(100vh - 260px)"
            minHeight="320px"
            aria-label="config.yaml"
          />
        </div>
      )}
    </section>
  );
}
