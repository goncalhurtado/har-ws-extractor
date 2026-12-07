import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import { DEFAULT_LANG, LANGUAGES } from './src/i18n/languages';

// The public URL of the site, used for canonical links, hreflang and the sitemap.
// Set it at build time: SITE_URL=https://your.domain npm run build
const site = process.env.SITE_URL ?? 'http://localhost:4321';
if (!process.env.SITE_URL && process.argv.includes('build')) {
  console.warn('[har-ws-extractor] SITE_URL is not set: canonical URLs and the sitemap will point to localhost.');
}

export default defineConfig({
  site,
  trailingSlash: 'always',
  // Emit every asset as a file (no data: URIs), so the strict Content-Security-Policy in nginx.conf holds.
  vite: { build: { assetsInlineLimit: 0 } },
  integrations: [
    sitemap({
      filter: (page) => !page.includes('/404'),
      i18n: {
        defaultLocale: DEFAULT_LANG,
        locales: Object.fromEntries(Object.keys(LANGUAGES).map((code) => [code, code])),
      },
    }),
  ],
});
