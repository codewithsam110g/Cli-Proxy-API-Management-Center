/** Turns captured provider payloads (Claude, OpenAI, Gemini) into displayable blocks. */
import type { ObsRequestRecord } from '@/services/api/observability';
import { isRecord } from '@/utils/helpers';

export type BlockKind = 'text' | 'thinking' | 'tool_call' | 'tool_result' | 'attachment';
export interface Block {
  role: string;
  kind: BlockKind;
  text: string;
  name?: string;
}

const str = (value: unknown) => (typeof value === 'string' ? value : '');
export const prettyJson = (value: unknown): string => {
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string') {
    try {
      return JSON.stringify(JSON.parse(value), null, 2);
    } catch {
      return value;
    }
  }
  return JSON.stringify(value, null, 2);
};

const contentText = (value: unknown): string => {
  if (typeof value === 'string') return value;
  if (Array.isArray(value))
    return value
      .map((item) =>
        isRecord(item) && typeof item.text === 'string' ? item.text : prettyJson(item)
      )
      .join('\n');
  return prettyJson(value);
};

function partBlocks(role: string, part: unknown): Block[] {
  if (typeof part === 'string') return part ? [{ role, kind: 'text', text: part }] : [];
  if (!isRecord(part)) return [];
  // Gemini parts have no `type`.
  if (isRecord(part.functionCall))
    return [
      {
        role,
        kind: 'tool_call',
        name: str(part.functionCall.name),
        text: prettyJson(part.functionCall.args),
      },
    ];
  if (isRecord(part.functionResponse))
    return [
      {
        role,
        kind: 'tool_result',
        name: str(part.functionResponse.name),
        text: prettyJson(part.functionResponse.response),
      },
    ];
  switch (part.type) {
    case 'thinking':
      return part.thinking ? [{ role, kind: 'thinking', text: str(part.thinking) }] : [];
    case 'tool_use':
    case 'server_tool_use':
      return [{ role, kind: 'tool_call', name: str(part.name), text: prettyJson(part.input) }];
    case 'tool_result':
      return [
        {
          role,
          kind: 'tool_result',
          name: str(part.tool_use_id),
          text: contentText(part.content),
        },
      ];
  }
  if (typeof part.text === 'string')
    return part.text
      ? [{ role, kind: part.thought === true ? 'thinking' : 'text', text: part.text }]
      : [];
  const omitted =
    (isRecord(part.source) && typeof part.source.data === 'string' && part.source.data.startsWith('[omitted:')
      ? part.source.data
      : '') ||
    (isRecord(part.image_url) && typeof part.image_url.url === 'string' && part.image_url.url.startsWith('[omitted:')
      ? part.image_url.url
      : '') ||
    (isRecord(part.inlineData) && typeof part.inlineData.data === 'string' && part.inlineData.data.startsWith('[omitted:')
      ? part.inlineData.data
      : '') ||
    (isRecord(part.inline_data) && typeof part.inline_data.data === 'string' && part.inline_data.data.startsWith('[omitted:')
      ? part.inline_data.data
      : '');
  return [{ role, kind: 'attachment', text: omitted || str(part.type) || 'attachment' }];
}

function messageBlocks(message: unknown): Block[] {
  if (!isRecord(message)) return [];
  const role = str(message.role) || 'user';
  // The system prompt has its own section.
  if (role === 'system' || role === 'developer') return [];
  // OpenAI Responses items.
  if (message.type === 'function_call' || message.type === 'custom_tool_call')
    return [
      {
        role: 'assistant',
        kind: 'tool_call',
        name: str(message.name),
        text: prettyJson(message.arguments ?? message.input),
      },
    ];
  if (message.type === 'function_call_output' || message.type === 'custom_tool_call_output')
    return [
      {
        role: 'tool',
        kind: 'tool_result',
        name: str(message.call_id),
        text: contentText(message.output),
      },
    ];
  if (message.type === 'reasoning') {
    const text = contentText(message.summary ?? []);
    return text ? [{ role: 'assistant', kind: 'thinking', text }] : [];
  }
  if (role === 'tool')
    return [
      {
        role,
        kind: 'tool_result',
        name: str(message.tool_call_id),
        text: contentText(message.content),
      },
    ];
  const content = message.content ?? message.parts;
  const blocks = Array.isArray(content)
    ? content.flatMap((part) => partBlocks(role, part))
    : partBlocks(role, content);
  if (Array.isArray(message.tool_calls)) blocks.push(...toolCallBlocks(message.tool_calls));
  return blocks;
}

function toolCallBlocks(calls: unknown[]): Block[] {
  return calls.filter(isRecord).map((call) => {
    const fn = isRecord(call.function) ? call.function : call;
    return {
      role: 'assistant',
      kind: 'tool_call' as const,
      name: str(fn.name),
      text: prettyJson(fn.arguments ?? fn.input ?? fn.args),
    };
  });
}

export interface Conversation {
  system: string;
  history: Block[];
  response: Block[];
  /** The captured message list was cut off or is not valid JSON; shown as raw text. */
  unparsed: string;
}

export function parseConversation(request: ObsRequestRecord): Conversation {
  let history: Block[] = [];
  let unparsed = '';
  if (request.messages_json) {
    try {
      const messages: unknown = JSON.parse(request.messages_json);
      history = (Array.isArray(messages) ? messages : [messages]).flatMap(messageBlocks);
    } catch {
      unparsed = request.messages_json;
    }
  }
  const response: Block[] = [];
  if (request.response_thinking)
    response.push({ role: 'assistant', kind: 'thinking', text: request.response_thinking });
  if (request.response_text)
    response.push({ role: 'assistant', kind: 'text', text: request.response_text });
  if (request.response_tool_calls_json) {
    try {
      const calls: unknown = JSON.parse(request.response_tool_calls_json);
      response.push(...toolCallBlocks(Array.isArray(calls) ? calls : [calls]));
    } catch {
      response.push({
        role: 'assistant',
        kind: 'tool_call',
        text: request.response_tool_calls_json,
      });
    }
  }
  return { system: request.system_prompt, history, response, unparsed };
}

/**
 * Every request repeats the whole history. This is where the newest turn starts: right after
 * the last assistant block, or at the last user block when the history ends with a prefill.
 */
export function turnStart(history: Block[]): number {
  const last = (match: (block: Block) => boolean) => history.map(match).lastIndexOf(true);
  const start = last((b) => b.role === 'assistant' || b.role === 'model') + 1;
  return start < history.length
    ? start
    : Math.max(
        0,
        last((b) => b.role === 'user')
      );
}

const KIND_TITLE: Record<BlockKind, string> = {
  text: '',
  thinking: 'thinking',
  tool_call: 'tool call',
  tool_result: 'tool result',
  attachment: 'attachment',
};
export const blockTitle = (block: Block): string => {
  const role = block.role === 'model' ? 'assistant' : block.role;
  const label = role.charAt(0).toUpperCase() + role.slice(1);
  if (block.kind === 'text') return label;
  if (block.kind === 'thinking') return 'Thinking';
  const kind = KIND_TITLE[block.kind];
  return `${kind.charAt(0).toUpperCase()}${kind.slice(1)}${block.name ? ` · ${block.name}` : ''}`;
};

export function conversationMarkdown(request: ObsRequestRecord): string {
  const { system, history, response, unparsed } = parseConversation(request);
  const sections = [`# ${request.serving_model || request.requested_model} · ${request.ts}`];
  if (system) sections.push(`## System\n\n${system}`);
  if (unparsed) sections.push(`## Messages (raw)\n\n${unparsed}`);
  for (const block of [...history, ...response]) {
    const body = block.kind.startsWith('tool') ? `\`\`\`\n${block.text}\n\`\`\`` : block.text;
    sections.push(`## ${blockTitle(block)}\n\n${body}`);
  }
  return sections.join('\n\n');
}
