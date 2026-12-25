import { Link } from 'react-router-dom';
import { Notice } from '../ui';

/** Shown wherever history is switched off; this is a normal state, not a failure. */
export function ObservabilityOff({ unsupported = false }: { unsupported?: boolean }) {
  return (
    <Notice title="ClickHouse observability disabled">
      {unsupported
        ? 'This gateway version does not record request history. '
        : 'Requests, tokens and quota samples are not being recorded. '}
      <Link className="link" to="/config?tab=yaml">
        Turn it on in Config
      </Link>
    </Notice>
  );
}

export function ObservabilityError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <Notice tone="err" title="History could not be read">
      {message}{' '}
      <button className="link" type="button" onClick={onRetry}>
        Try again
      </button>
    </Notice>
  );
}
