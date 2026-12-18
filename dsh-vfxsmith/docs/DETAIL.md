# dsh-vfxsmith

Publishes the [VfxSmith](https://vfxsmith.com) MCP server to every session in this profile as `mcp__vfxsmith__<tool>`.

## How it works

VfxSmith speaks Streamable HTTP with OAuth 2.0: dynamic client registration, PKCE, and a browser consent page where you choose scopes, a credit ceiling, and an expiry of 1–30 days. `@deepseek-ai/dsh-mcp-client` supports stdio and Streamable HTTP but has no interactive OAuth flow, so this bundle mounts that same bridge over `mcp-remote`, a stdio proxy that owns the OAuth dance, caches the grant under `%USERPROFILE%\.mcp-auth`, and refreshes it automatically.

`mcp-remote` is a dependency of this package. pnpm installs it into the profile, and the patch resolves it from `DSH_PROFILE_DIR`, so the plugin carries everything it needs and references no host-local script, checkout, or workspace path.

## First sign-in

The bridge opens a browser the first time it needs a grant. To trigger it deliberately, run the bundled client once and approve the consent page:

```
node "$env:DSH_PROFILE_DIR/node_modules/mcp-remote/dist/client.js" https://vfxsmith.com/mcp
```

Choose scopes there. `assets:read` plus `offline_access` is enough for library search, previews, free downloads, and exports; generation and asset editing additionally need the write scopes, plus a credit ceiling above zero. Revoke or change the grant at https://vfxsmith.com/agent/. Expiry is 1–30 days, after which the same command re-authorizes.

## Cost

Library search, previews, free library downloads, and Godot/PNG exports cost nothing. `generate_asset` is usage-based: 0.05 USD per credit, usually 4–8 credits per run, at least 4 to start and up to 16 reserved, billed at twice the actual model cost. Always call `account_usage` first and pass an explicit `maxCredits` inside the ceiling you approved.

## Configuration

Everything lives in the profile's own `cordis.patch.yml` if you need to override it: the endpoint, `toolCallTimeoutMs` (default 120 s, raised because a generation poll can outlast the 60 s default), `startupTimeoutMs`, and `failOnStartupError`. Raise the last to `true` when a broken grant should block activation instead of merely logging.

## Limitations

- The harness MCP client has no needs-auth state, so an expired or revoked grant shows up as ordinary connection failures until you re-authorize with the command above.
- Signed download URLs expire, so exports must be saved promptly.
- The server cannot write local files; the agent installs exports with its own file tools.
- This plugin only wires the connection. Effect authoring that runs locally is the separate `pixelfx` skill.
