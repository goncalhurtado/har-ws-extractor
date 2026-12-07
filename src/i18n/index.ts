import { DEFAULT_LANG, LANGUAGES, type Lang } from './languages';

export type Dict = Record<string, string>;

const files = import.meta.glob<Dict>('./locales/*.json', { eager: true, import: 'default' });

export const dictionaries = Object.fromEntries(
  Object.entries(files).map(([path, dict]) => [path.match(/([\w-]+)\.json$/)![1], dict]),
) as Record<Lang, Dict>;

export function translate(dict: Dict, fallback: Dict, key: string, vars?: Record<string, string | number>) {
  let str = dict[key] ?? fallback[key] ?? key;
  if (vars) str = str.replace(/\{\{(\w+)\}\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
  return str;
}

export function useTranslations(lang: Lang) {
  const dict = dictionaries[lang];
  const fallback = dictionaries[DEFAULT_LANG as Lang];
  return (key: string, vars?: Record<string, string | number>) => translate(dict, fallback, key, vars);
}

// Path of the page for a language, relative to the site base: "" for English, "es/" for Spanish.
export function langPath(lang: Lang) {
  return lang === DEFAULT_LANG ? '' : `${lang}/`;
}

export const langs = Object.keys(LANGUAGES) as Lang[];
