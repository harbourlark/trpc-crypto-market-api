# Contributing

Contributions are welcome.

## Development workflow

1. Fork the repository and create a branch from `main`.
2. Install dependencies with `npm install`.
3. Keep exchange integrations routed through the official Siebly SDKs (no hardcoded exchange REST/WebSocket URLs or raw `fetch` calls).
4. Run the full verification suite before opening a pull request:
   ```bash
   npm run typecheck
   npm run build
   npm run smoke
   ```
5. Keep changes focused, strictly typed, and backwards compatible for existing router callers.
