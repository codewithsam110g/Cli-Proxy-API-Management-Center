import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { routingSessionsApi } from '@/services/api/routingSessions';
import { runAction } from '../actions';
import { useResource } from '../hooks';
import { providerName } from '../lib/format';

interface Command {
  id: string;
  label: string;
  hint: string;
  run: () => void;
}
const PAGES = ['live', 'logs', 'stats', 'accounts', 'config'];
const IP = /^(?:\d{1,3}\.){3}\d{1,3}$|^[0-9a-f]*:[0-9a-f:]+$/i;

export function CommandPalette({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const { data } = useResource(useCallback(() => routingSessionsApi.list(), []));

  useEffect(() => {
    const element = dialog.current;
    if (element && !element.open) element.showModal();
    return () => element?.close();
  }, []);

  const go = (path: string, params: Record<string, string> = {}) => {
    const search = new URLSearchParams(params).toString();
    navigate(search ? `${path}?${search}` : path);
  };
  const text = query.trim();
  const matches = (value: string) => value.toLowerCase().includes(text.toLowerCase());
  const commands: Command[] = [
    ...PAGES.map((page) => ({
      id: `page-${page}`,
      label: page.charAt(0).toUpperCase() + page.slice(1),
      hint: 'Page',
      run: () => go(`/${page}`),
    })),
    ...(data?.accounts ?? []).map((account) => ({
      id: `account-${account.id}`,
      label: account.label || account.id,
      hint: `${providerName(account.provider)} account`,
      run: () => go('/accounts', { account: account.id }),
    })),
    {
      id: 'refresh-quota',
      label: 'Refresh all quotas',
      hint: 'Action',
      run: () =>
        void runAction(
          () => routingSessionsApi.refreshQuota(),
          'Quotas refreshed',
          'Quota refresh failed'
        ),
    },
  ].filter((command) => !text || matches(command.label) || matches(command.hint));
  if (text) {
    commands.push({
      id: 'search',
      label: `Search logs for “${text}”`,
      hint: 'Logs',
      run: () => go('/logs', { q: text, range: 'all' }),
    });
    if (IP.test(text))
      commands.push({
        id: 'ip',
        label: `Show logs from ${text}`,
        hint: 'Client IP',
        run: () => go('/logs', { client_ip: text }),
      });
    else if (!/\s/.test(text) && text.length >= 8)
      commands.push({
        id: 'session',
        label: `Open session ${text}`,
        hint: 'Session ID',
        run: () => go('/logs', { session_id: text, range: 'all' }),
      });
  }
  const selected = Math.min(index, commands.length - 1);
  const execute = (command: Command | undefined) => {
    if (!command) return;
    onClose();
    command.run();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setIndex((selected + step + commands.length) % Math.max(1, commands.length));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      execute(commands[selected]);
    }
  };

  return (
    <dialog
      ref={dialog}
      className="modal palette"
      aria-label="Command palette"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        if (event.target === dialog.current) onClose();
      }}
    >
      <input
        autoFocus
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-list"
        aria-activedescendant={commands[selected] ? `palette-${selected}` : undefined}
        placeholder="Jump to a page or account, or search logs"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setIndex(0);
        }}
        onKeyDown={onKeyDown}
      />
      <ul id="palette-list" role="listbox">
        {commands.map((command, i) => (
          <li
            key={command.id}
            id={`palette-${i}`}
            role="option"
            aria-selected={i === selected}
            onMouseMove={() => setIndex(i)}
            onClick={() => execute(command)}
          >
            <span>{command.label}</span>
            <span className="muted">{command.hint}</span>
          </li>
        ))}
      </ul>
    </dialog>
  );
}
