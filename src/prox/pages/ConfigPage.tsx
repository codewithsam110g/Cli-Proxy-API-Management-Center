import { useCallback, useEffect, useState } from 'react';
import { useBlocker, useSearchParams } from 'react-router-dom';
import { configFileApi } from '@/services/api/configFile';
import { useConfigStore } from '@/stores/useConfigStore';
import { confirmAction, runAction } from '../actions';
import { useHealth } from '../health';
import { useResource } from '../hooks';
import { Modal, Subtabs } from '../ui';
import { ModelsTab } from './config/ModelsTab';
import { ObservabilityTab } from './config/ObservabilityTab';
import { YamlTab } from './config/YamlTab';

type Tab = 'observability' | 'models' | 'yaml';

export function ConfigPage() {
  const health = useHealth();
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = raw === 'models' || raw === 'yaml' ? raw : 'observability';
  // The draft lives here so switching tabs keeps unsaved edits.
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const file = useResource(
    useCallback(() => configFileApi.fetchConfigYaml(), []),
    { enabled: tab === 'yaml' || draft !== null }
  );
  const [saved, setSaved] = useState<string | null>(null);
  const original = saved ?? file.data;
  const dirty = draft !== null && original !== null && draft !== original;

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname
  );

  const discard = () => {
    setDraft(null);
    setSaved(null);
    void file.reload();
  };
  const reload = () => {
    if (!dirty) {
      discard();
      return;
    }
    confirmAction({
      title: 'Discard your changes?',
      message: 'Reloading replaces your unsaved edits with the file on the gateway.',
      confirmText: 'Discard and reload',
      danger: true,
      onConfirm: discard,
    });
  };
  const write = async (content: string) => {
    setSaving(true);
    const done = await runAction(
      () => configFileApi.saveConfigYaml(content),
      'config.yaml saved',
      'Save failed'
    );
    if (done) {
      setSaved(content);
      useConfigStore.getState().clearCache();
      void health.reload();
    }
    setSaving(false);
  };
  const save = async () => {
    if (draft === null || original === null) return;
    const content = draft;
    let current = original;
    setSaving(true);
    const read = await runAction(
      async () => {
        current = await configFileApi.fetchConfigYaml();
      },
      '',
      'Could not check the current file'
    );
    setSaving(false);
    if (!read) return;
    if (current === original) {
      await write(content);
      return;
    }
    confirmAction({
      title: 'config.yaml changed on the gateway',
      message:
        'Someone or something else edited the file since you loaded it. Saving now overwrites those changes.',
      confirmText: 'Overwrite',
      danger: true,
      onConfirm: () => write(content),
    });
  };

  return (
    <>
      <Subtabs<Tab>
        label="Config views"
        value={tab}
        onChange={(value) => setParams(value === 'observability' ? {} : { tab: value })}
        options={[
          { value: 'observability', label: 'Observability & Storage' },
          { value: 'models', label: 'Models & Aliases' },
          { value: 'yaml', label: dirty ? 'config.yaml •' : 'config.yaml' },
        ]}
      />
      {tab === 'observability' && <ObservabilityTab />}
      {tab === 'models' && <ModelsTab />}
      {tab === 'yaml' && (
        <YamlTab
          value={draft ?? original}
          error={file.error}
          loading={file.loading}
          dirty={dirty}
          saving={saving}
          onChange={setDraft}
          onReload={reload}
          onSave={() => void save()}
        />
      )}
      {blocker.state === 'blocked' && (
        <Modal
          title="Leave without saving?"
          width={420}
          onClose={() => blocker.reset()}
          footer={
            <>
              <button className="btn-quiet" type="button" onClick={() => blocker.reset()}>
                Keep editing
              </button>
              <button className="btn-danger" type="button" onClick={() => blocker.proceed()}>
                Discard changes
              </button>
            </>
          }
        >
          <p className="modal-text">Your changes to config.yaml are not saved.</p>
        </Modal>
      )}
    </>
  );
}
