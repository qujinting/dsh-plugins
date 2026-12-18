# dsh-vfxsmith

The [VfxSmith](https://vfxsmith.com) pixel-VFX MCP server for DSH, published to every session as `mcp__vfxsmith__<tool>`.

## Why a plugin is needed

VfxSmith speaks Streamable HTTP with OAuth 2.0: dynamic client registration, PKCE, browser consent, and refresh. The harness MCP bridge handles transport but deliberately implements no interactive OAuth. `bridge/proxy.mjs` is exactly that gap — stdio in, HTTP out — written against Node built-ins only, so the plugin has no third-party runtime dependency and references no host-local script or checkout.

## Layout

```
dsh-vfxsmith/
├─ bridge/proxy.mjs      stdio ↔ Streamable HTTP proxy plus OAuth (Node built-ins, no deps)
├─ cordis.patch.yml      inserts @deepseek-ai/dsh-mcp-client pointed at bridge/proxy.mjs
├─ locale/{en,zh}.json   plugin-list title and description
├─ docs/DETAIL.md        plugin detail page
└─ icon.svg              original pixel icon
```

The patch resolves its path from `DSH_PROFILE_DIR` into `node_modules/dsh-vfxsmith` (the junction pnpm creates), so nothing breaks on another machine or another user name.

## First authorization

The grant lives in `%USERPROFILE%\.vfxsmith-mcp\auth.json` — never in this repository or the profile.

- An existing mcp-remote grant under `%USERPROFILE%\.mcp-auth` is adopted and refreshed on first start, so no second consent is needed.
- To re-authorize (expiry, another account, generation scopes), run once outside DSH:

```powershell
node "$env:DSH_PROFILE_DIR\node_modules\dsh-vfxsmith\bridge\proxy.mjs" --authorize
```

Pick scopes, a credit ceiling, and a 1–30 day expiry in the browser. `assets:read offline_access` covers search, previews, free downloads, and exports; generation and asset editing need the write scopes and a ceiling above zero.

## Cost

Library search, previews, free library downloads, and PNG/Godot exports are free. `generate_asset` is usage-based: 0.05 USD per credit, usually 4–8 credits per run, at least 4 to start and up to 16 reserved, billed at twice the actual model cost. Call `account_usage` first and pass an explicit `maxCredits`.

## Configuration

Override the `vfxsmith-mcp` row in the profile's own `cordis.patch.yml` to change the endpoint, timeouts, or make a broken grant block activation. `toolCallTimeoutMs` defaults to 120 s because a generation poll can outlast the 60 s default.

## Limitations

- The harness MCP client has no needs-auth state, so an expired or revoked grant looks like an ordinary connection failure until `--authorize` runs again.
- Download URLs are signed and expire; save exports promptly.
- The server cannot write local files; the agent installs exports with its own file tools.
- This plugin only wires the connection. Local, free effect authoring is the separate `pixelfx` skill.

## License

MIT.
