// Checks that every language has exactly the keys of English, with the same {{placeholders}},
// and that every key used in the code exists. Run: npm run i18n:check
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const localesDir = join(root, 'src/i18n/locales');
const REF = 'en';
const read = (f) => JSON.parse(readFileSync(join(localesDir, f), 'utf8'));
const vars = (s) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort().join(',');

const ref = read(`${REF}.json`);
const refKeys = Object.keys(ref);
const errors = [];

for (const file of readdirSync(localesDir).filter((f) => f.endsWith('.json') && f !== `${REF}.json`)) {
  const dict = read(file);
  for (const k of refKeys) {
    if (!(k in dict)) errors.push(`${file}: missing "${k}"`);
    else if (vars(dict[k]) !== vars(ref[k])) errors.push(`${file}: "${k}" placeholders differ from ${REF}`);
  }
  for (const k of Object.keys(dict)) if (!(k in ref)) errors.push(`${file}: extra "${k}" (not in ${REF})`);
}

// Keys referenced in code as t('some.key') must exist.
const codeFiles = ['src/components/Tool.astro', 'src/layouts/Layout.astro', 'src/scripts/tool.js'];
for (const f of codeFiles) {
  const src = readFileSync(join(root, f), 'utf8');
  for (const m of src.matchAll(/\bt\('([\w.]+)'/g)) {
    if (!(m[1] in ref)) errors.push(`${f}: uses unknown key "${m[1]}"`);
  }
}

// Languages registered in languages.ts must have a file, and vice versa.
const registered = [...readFileSync(join(root, 'src/i18n/languages.ts'), 'utf8').matchAll(/^\s+(\w+): \{ name:/gm)].map((m) => m[1]);
const files = readdirSync(localesDir).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', ''));
for (const l of registered) if (!files.includes(l)) errors.push(`languages.ts lists "${l}" but src/i18n/locales/${l}.json is missing`);
for (const l of files) if (!registered.includes(l)) errors.push(`src/i18n/locales/${l}.json exists but "${l}" is not in languages.ts`);

// Every language needs a flag in flags.ts.
const flagsSrc = readFileSync(join(root, 'src/i18n/flags.ts'), 'utf8');
for (const l of registered) if (!new RegExp(`^\\s+${l}: \\w+,`, 'm').test(flagsSrc)) errors.push(`src/i18n/flags.ts has no flag for "${l}"`);

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`i18n OK: ${files.length} languages, ${refKeys.length} keys each.`);
