// The single list of languages. To add one:
//   1. copy src/i18n/locales/en.json to src/i18n/locales/<code>.json and translate the values
//   2. add an entry below, and its flag in src/i18n/flags.ts
//   3. run `npm run i18n:check`
// The page for the new language is generated at /<code>/ automatically.

export const DEFAULT_LANG = 'en';

export const LANGUAGES = {
  en: { name: 'English', short: 'EN', ogLocale: 'en_US' },
  es: { name: 'Español', short: 'ES', ogLocale: 'es_AR' },
} as const;

export type Lang = keyof typeof LANGUAGES;
