/**
 * Build-time stand-in for `@/i18n` (see the alias in vite.config.ts).
 *
 * The preserved auth store imports the legacy i18n module for one message. prox is
 * English-only, so the bundle gets that message instead of six locale files.
 */
const MESSAGES: Record<string, string> = {
  'portal.logout_failed': 'Signed out here, but the server could not confirm the logout.',
};

export default { t: (key: string): string => MESSAGES[key] ?? key };
