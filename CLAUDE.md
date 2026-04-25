# opencode-chat — Claude Code Context

## What this is
A VS Code extension that adds a native chat panel for the [opencode](https://opencode.ai) AI coding agent. Think GitHub Copilot Chat, but for opencode.

## Architecture
- **Extension host** (`src/`): TypeScript, compiled by esbuild to `dist/extension.js`
- **Webview** (`src/panel/webview/`): Vanilla TS + CSS, compiled to `dist/webview/`
- **opencode SDK**: `@opencode-ai/sdk` — official HTTP/SSE client for opencode's local server

## Key files
- `src/extension.ts` — activation, registers WebviewViewProvider and commands
- `src/server/client.ts` — opencode server connection, session management, SSE event loop
- `src/server/types.ts` — protocol types shared between host and webview
- `src/context/collector.ts` — reads active file, selection, workspace root, git branch
- `src/panel/ChatViewProvider.ts` — VS Code WebviewViewProvider
- `src/panel/webview/main.ts` — webview-side UI logic
- `src/panel/webview/styles.css` — VS Code variable-based theming

## Build
```
npm run build       # esbuild both targets + copy static assets
npm run watch       # watch mode for development
# Press F5 in VS Code to launch Extension Development Host
```

## opencode server
The extension connects to opencode's local HTTP server (default: `http://localhost:4096`, configurable via `opencodeChat.serverUrl`).
- API docs: `http://localhost:4096/doc` (OpenAPI 3.1)
- SDK: `@opencode-ai/sdk`

## Message protocol
Extension host ↔ webview communicate via `postMessage`. All types defined in `src/server/types.ts`.

Notable deviation from the initial spec: streaming uses `{ type: "part", partID, text }` (full accumulated text per part) rather than raw token deltas. The webview holds a map of `partID → text` and re-renders the in-progress bubble on each update, which keeps UI state trivially consistent across multiple text parts in a single turn.

## Event handling
`client.event.subscribe()` yields bus events for the whole server. We filter to `message.part.updated` events whose `part.sessionID` matches the currently active session and whose `part.type === "text"`. Full part text lives in `part.text`; we ignore the `delta` convenience field to keep webview state idempotent.

## Style rules
- No React in the webview — vanilla TS only
- All colors via VS Code CSS variables (never hardcoded hex)
- Extension host: no UI logic — only VS Code API calls and opencode SDK calls

## Publishing
```
vsce package && vsce publish
```
The GitHub Action in `.github/workflows/publish.yml` triggers on version tags.
