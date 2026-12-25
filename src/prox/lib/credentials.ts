/**
 * Reads routing metadata directly from `GET /credentials` when the gateway includes
 * `excluded_models`. Falls back to downloading the credential document only on older gateways
 * that omit the field; only allowlisted routing fields leave this module, never tokens.
 */
import { authFilesApi, type AuthFileFieldsPatch } from '@/services/api/authFiles';
import type { AuthFileItem } from '@/types/authFile';
import { isRecord } from '@/utils/helpers';

export interface CredentialRouting {
  excludedModels: string[];
  prefix: string;
  proxyUrl: string;
}

export const uniqueModels = (values: string[]): string[] => {
  const seen = new Set<string>();
  return values
    .map((v) => v.trim())
    .filter((v) => {
      const key = v.toLowerCase();
      if (!v || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
};

const str = (value: unknown) => (typeof value === 'string' ? value : '');

/** Returns routing metadata directly from a `GET /credentials` entry when supported by the gateway. */
export function routingFromAuthFile(file: AuthFileItem): CredentialRouting | null {
  const excluded = file['excluded_models'] ?? file['excluded-models'];
  if (!Array.isArray(excluded)) return null;
  return {
    excludedModels: uniqueModels(excluded.filter((v): v is string => typeof v === 'string')),
    prefix: str(file['prefix']),
    proxyUrl: str(file['proxy_url'] ?? file['proxy-url']),
  };
}

export function parseCredentialRouting(document: string): CredentialRouting {
  const json: unknown = JSON.parse(document);
  if (!isRecord(json)) throw new Error('Unreadable credential document');
  const excluded = json.excluded_models ?? json['excluded-models'];
  return {
    excludedModels: Array.isArray(excluded)
      ? uniqueModels(excluded.filter((v): v is string => typeof v === 'string'))
      : [],
    prefix: str(json.prefix),
    proxyUrl: str(json.proxy_url ?? json['proxy-url']),
  };
}

export async function loadCredentialRouting(name: string): Promise<CredentialRouting> {
  const document = await authFilesApi.downloadText(name);
  try {
    return parseCredentialRouting(document);
  } catch {
    // JSON parser messages can quote the document, which contains tokens.
    throw new Error('Unreadable credential document');
  }
}

export interface RoutingForm {
  priority: string;
  weight: string;
  prefix: string;
  note: string;
  proxyUrl: string;
  excludedModels: string[];
}

export function validateRoutingForm(form: RoutingForm): string {
  const integer = /^-?\d+$/;
  if (form.priority.trim() && !integer.test(form.priority.trim()))
    return 'Priority must be a whole number.';
  const weight = form.weight.trim();
  if (weight && (!/^\d+$/.test(weight) || Number(weight) > 1_000_000))
    return 'Weight must be a whole number from 0 to 1000000.';
  return '';
}

/** Only changed fields are sent, so a save cannot overwrite edits made elsewhere. */
export function routingPatch(before: RoutingForm, after: RoutingForm): AuthFileFieldsPatch {
  const patch: AuthFileFieldsPatch = {};
  if (after.priority.trim() !== before.priority.trim())
    patch.priority = Number(after.priority.trim() || 0);
  if (after.weight.trim() !== before.weight.trim())
    patch.weight = after.weight.trim() ? Number(after.weight.trim()) : null;
  if (after.prefix.trim() !== before.prefix.trim()) patch.prefix = after.prefix.trim();
  if (after.note.trim() !== before.note.trim()) patch.note = after.note.trim();
  if (after.proxyUrl.trim() !== before.proxyUrl.trim()) patch.proxy_url = after.proxyUrl.trim();
  const key = (models: string[]) =>
    uniqueModels(models)
      .map((m) => m.toLowerCase())
      .sort()
      .join('\n');
  if (key(after.excludedModels) !== key(before.excludedModels))
    patch.excluded_models = uniqueModels(after.excludedModels);
  return patch;
}

/** Mirrors the backend rule: 12-72 UTF-8 bytes. */
export const PASSWORD_HINT = '12–72 characters';
export const isValidViewerPassword = (password: string): boolean => {
  const bytes = new TextEncoder().encode(password).length;
  return bytes >= 12 && bytes <= 72;
};
export const USERNAME_HINT = '3–64 characters: a–z, 0–9, _ . -, starting with a letter';
export const isValidViewerName = (name: string): boolean =>
  /^[a-z][a-z0-9_.-]{2,63}$/.test(name.trim().toLowerCase());
