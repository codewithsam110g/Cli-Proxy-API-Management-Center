import { useClientLabels } from '../lib/clientLabels';

/** Friendly name with the address below it, or just the address when it has no label. */
export function ClientName({
  clientIp = '',
  callerScope = '',
  empty = '—',
}: {
  clientIp?: string;
  callerScope?: string;
  empty?: string;
}) {
  const { primary, secondary } = useClientLabels().displayClient(clientIp, callerScope);
  if (!secondary) return <span className="mono">{primary || empty}</span>;
  return (
    <>
      <div>{primary}</div>
      <div className="mono muted">{secondary}</div>
    </>
  );
}

/** Every client of one conversation; several share one line, with the addresses on hover. */
export function ClientNames({ ips, callerScope }: { ips: string[]; callerScope: string }) {
  const { displayClient } = useClientLabels();
  if (ips.length < 2) return <ClientName clientIp={ips[0]} callerScope={callerScope} />;
  const names = ips.map((ip) => displayClient(ip).primary);
  return <span title={ips.join(', ')}>{[...new Set(names)].join(', ')}</span>;
}
