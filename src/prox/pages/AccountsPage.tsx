import { useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Subtabs } from '../ui';
import { ApiKeysTab } from './accounts/ApiKeysTab';
import { ProviderAccountsTab } from './accounts/ProviderAccountsTab';
import { ViewersTab } from './accounts/ViewersTab';

type Tab = 'accounts' | 'keys' | 'viewers';

export function AccountsPage() {
  const [params, setParams] = useSearchParams();
  const raw = params.get('tab');
  const tab: Tab = raw === 'keys' || raw === 'viewers' ? raw : 'accounts';
  const clearConfigure = useCallback(
    () =>
      setParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          next.delete('configure');
          return next;
        },
        { replace: true }
      ),
    [setParams]
  );
  return (
    <>
      <Subtabs<Tab>
        label="Account views"
        value={tab}
        onChange={(value) => setParams(value === 'accounts' ? {} : { tab: value })}
        options={[
          { value: 'accounts', label: 'Provider accounts' },
          { value: 'keys', label: 'Users & API keys' },
          { value: 'viewers', label: 'Portal viewers' },
        ]}
      />
      {tab === 'accounts' && (
        <ProviderAccountsTab
          configureId={params.get('configure') ?? ''}
          highlightId={params.get('account') ?? ''}
          onConfigureClosed={clearConfigure}
        />
      )}
      {tab === 'keys' && <ApiKeysTab />}
      {tab === 'viewers' && <ViewersTab />}
    </>
  );
}
