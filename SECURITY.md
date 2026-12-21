# Security Policy

## Scope

`trpc-crypto-market-api` queries public, read-only exchange market data and streams public Hyperliquid WebSocket channels. It does not require API keys, wallet private keys, or signing credentials.

## Best practices when extending with authenticated procedures

If you fork or extend this router to add authenticated procedures:
- Enable strict IP whitelists on every centralised exchange API key.
- Grant only the minimum permissions required for your workload (never enable withdrawal permissions for market-data or trading bots).
- On Hyperliquid, use an approved API wallet rather than your main wallet private key.
- Never commit credentials, `.env` files, or private keys to version control.

## Reporting a vulnerability

If you discover a security issue in this repository, please open a private security advisory on GitHub or contact the maintainer before public disclosure so it can be assessed and patched promptly.
