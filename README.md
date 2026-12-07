# HAR WebSocket Extractor

**See every frame your WebSocket sent and received, untruncated.**
A small browser tool for debugging apps that stream over WebSockets.

**Try it: [har-ws-extractor.goncal.dev](https://har-ws-extractor.goncal.dev)**

![Timeline of WebSocket frames loaded from a HAR file](docs/timeline.png)

## Why

I was building apps that stream LLM responses token by token over a WebSocket. Debugging them meant staring at Chrome's **Messages** tab, which lists frames one at a time and keeps only the last 100. I couldn't see the whole stream, couldn't copy it, and couldn't tell what format the server was actually sending.

So I started exporting a HAR from DevTools and pulling the frames out of it. This is that tool, cleaned up.

## What it does

Drop a `.har` file and get:

- **Timeline**: every frame with its time, the gap since the previous one, direction, type and size. Click one to see it formatted and copy it.
- **Text**: the streamed text joined back together. It detects the field your messages use (`text`, `delta.content`, `choices.0.delta.content`…).
- **JSON / Raw**: all frames as a JSON array, ready to copy or download.
- Filters by connection, direction and message type.

It runs entirely in your browser. The file never leaves your machine.

## Getting a HAR from Chrome

1. Open DevTools, go to **Network**, pick the **WS** filter and start the stream.
2. Click **Export HAR** in the Network toolbar. The default export strips cookies and auth headers but keeps WebSocket messages.
3. Drop the file in the page.

## Run it locally

Needs Node 22.23.4 or newer (`.nvmrc` pins 24).

```bash
npm install
npm run dev
```

Open http://localhost:4321. `npm run build` outputs a static site to `dist/`. Set `SITE_URL` to the public URL when building for production. A `Dockerfile` (nginx) is included.

Built with [Astro](https://astro.build). English lives at `/`, Spanish at `/es/`. To add a language, copy `src/i18n/locales/en.json`, register it in `src/i18n/languages.ts` and `src/i18n/flags.ts`, and run `npm run i18n:check`.

## License

[MIT](LICENSE)
