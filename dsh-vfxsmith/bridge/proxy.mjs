#!/usr/bin/env node
/**
 * dsh-vfxsmith bridge: stdio MCP transport in, Streamable HTTP MCP out.
 *
 * The DSH MCP bridge speaks stdio; VfxSmith speaks Streamable HTTP behind an
 * OAuth 2.0 grant (dynamic client registration, PKCE, browser consent, refresh).
 * This file is the whole gap between them, written against Node built-ins only,
 * so the plugin needs no third-party package at run time.
 *
 * Modes:
 *   node bridge/proxy.mjs              serve MCP over stdin/stdout (what the profile runs)
 *   node bridge/proxy.mjs --authorize  run the browser consent once, cache the grant, exit
 *
 * Everything it writes lives in %USERPROFILE%\.vfxsmith-mcp\auth.json. If a
 * grant cached by mcp-remote already exists under %USERPROFILE%\.mcp-auth, it is
 * adopted once so the first start needs no second consent.
 */
import { createHash, randomBytes } from 'node:crypto'
import { spawn } from 'node:child_process'
import { createServer } from 'node:http'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const ENDPOINT = process.env.VFXSMITH_MCP_URL || 'https://vfxsmith.com/mcp'
const SCOPE = process.env.VFXSMITH_SCOPE || 'assets:read offline_access'
const DATA_DIR = process.env.VFXSMITH_DATA_DIR || join(homedir(), '.vfxsmith-mcp')
const STORE_PATH = join(DATA_DIR, 'auth.json')
const LEGACY_DIR = join(homedir(), '.mcp-auth', 'mcp-remote-v1')
const AUTHORIZE_ONLY = process.argv.includes('--authorize')
const AUTHORIZE_TIMEOUT_MS = Number(process.env.VFXSMITH_AUTH_TIMEOUT_MS || 300_000)

const log = (...args) => console.error('[vfxsmith]', ...args)

function base64url(buffer) {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function loadStore() {
  try {
    return JSON.parse(readFileSync(STORE_PATH, 'utf8'))
  } catch {
    return {}
  }
}

function saveStore(store) {
  mkdirSync(DATA_DIR, { recursive: true })
  writeFileSync(STORE_PATH, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 })
}

async function getJson(url, what) {
  const response = await fetch(url, { headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error(`${what} failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
  return response.json()
}

async function discover(store) {
  if (store.authorizationEndpoint && store.tokenEndpoint) return store
  const resource = await getJson(new URL('/.well-known/oauth-protected-resource', ENDPOINT), 'resource metadata')
  const issuer = resource.authorization_servers?.[0] ?? new URL(ENDPOINT).origin
  const meta = await getJson(new URL('/.well-known/oauth-authorization-server', issuer), 'authorization server metadata')
  store.issuer = meta.issuer ?? issuer
  store.authorizationEndpoint = meta.authorization_endpoint
  store.tokenEndpoint = meta.token_endpoint
  store.registrationEndpoint = meta.registration_endpoint
  return store
}

/** Adopt an mcp-remote grant once, so an already-approved connection keeps working. */
function importLegacyGrant(store) {
  try {
    const files = readdirSync(LEGACY_DIR)
    const clientFile = files.find(name => name.endsWith('_client_info.json'))
    const tokenFile = files.find(name => name.endsWith('_tokens.json'))
    if (!clientFile || !tokenFile) return false
    const client = JSON.parse(readFileSync(join(LEGACY_DIR, clientFile), 'utf8'))
    const tokens = JSON.parse(readFileSync(join(LEGACY_DIR, tokenFile), 'utf8'))
    store.clientId = client.client_id
    store.issuer = client.issuer ?? store.issuer
    store.accessToken = tokens.access_token
    store.refreshToken = tokens.refresh_token
    store.expiresAt = tokens.expires_at ?? Date.now() + (tokens.expires_in ?? 900) * 1000
    store.scope = tokens.scope ?? SCOPE
    log(`adopted an existing grant (scope: ${store.scope})`)
    saveStore(store)
    return true
  } catch (error) {
    log(`no adoptable grant: ${error.message}`)
    return false
  }
}

function applyToken(store, tokens) {
  store.accessToken = tokens.access_token
  if (tokens.refresh_token) store.refreshToken = tokens.refresh_token
  store.expiresAt = Date.now() + (tokens.expires_in ?? 900) * 1000
  if (tokens.scope) store.scope = tokens.scope
  saveStore(store)
}

async function refreshGrant(store) {
  await discover(store)
  if (!store.refreshToken) throw new Error('no refresh token cached')
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: store.refreshToken,
    client_id: store.clientId,
  })
  const response = await fetch(store.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body,
  })
  if (!response.ok) throw new Error(`refresh failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
  applyToken(store, await response.json())
  log('access token refreshed')
}

function openBrowser(url) {
  const platform = process.platform
  const [command, args] =
    platform === 'win32'
      ? ['cmd', ['/c', 'start', '', url]]
      : platform === 'darwin'
        ? ['open', [url]]
        : ['xdg-open', [url]]
  try {
    const child = spawn(command, args, { detached: true, stdio: 'ignore', windowsHide: true })
    child.unref()
  } catch (error) {
    log(`could not open a browser: ${error.message}`)
  }
}

function startCallbackServer() {
  return new Promise(resolve => {
    let settle
    const code = new Promise((resolveCode, rejectCode) => {
      settle = { resolveCode, rejectCode }
    })
    const server = createServer((request, response) => {
      const url = new URL(request.url ?? '/', 'http://127.0.0.1')
      if (!url.pathname.startsWith('/oauth/callback')) {
        response.writeHead(404).end()
        return
      }
      response
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
        .end('<h1>VfxSmith authorized</h1><p>You can close this tab and return to DSH.</p>')
      const error = url.searchParams.get('error')
      const value = url.searchParams.get('code')
      if (value) settle.resolveCode(value)
      else settle.rejectCode(new Error(error ?? 'authorization returned no code'))
    })
    server.listen(0, '127.0.0.1', () => {
      resolve({
        port: server.address().port,
        waitForCode: () => code,
        close: () => server.close(),
      })
    })
  })
}

async function authorize(store) {
  await discover(store)
  const callback = await startCallbackServer()
  const redirectUri = `http://127.0.0.1:${callback.port}/oauth/callback`

  if (!store.clientId) {
    if (!store.registrationEndpoint) throw new Error('server advertises no registration endpoint')
    const response = await fetch(store.registrationEndpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        client_name: 'DSH VfxSmith bridge',
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        scope: SCOPE,
      }),
    })
    if (!response.ok) throw new Error(`client registration failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
    store.clientId = (await response.json()).client_id
  }

  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  const target = new URL(store.authorizationEndpoint)
  target.searchParams.set('response_type', 'code')
  target.searchParams.set('client_id', store.clientId)
  target.searchParams.set('redirect_uri', redirectUri)
  target.searchParams.set('scope', SCOPE)
  target.searchParams.set('code_challenge', challenge)
  target.searchParams.set('code_challenge_method', 'S256')
  target.searchParams.set('state', base64url(randomBytes(16)))
  target.searchParams.set('resource', ENDPOINT)

  log('browser consent required:')
  log(target.toString())
  openBrowser(target.toString())

  const timeout = new Promise((_, reject) =>
    setTimeout(() => reject(new Error('authorization timed out')), AUTHORIZE_TIMEOUT_MS).unref(),
  )
  const code = await Promise.race([callback.waitForCode(), timeout]).finally(() => callback.close())

  const response = await fetch(store.tokenEndpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
      client_id: store.clientId,
      code_verifier: verifier,
    }),
  })
  if (!response.ok) throw new Error(`token exchange failed: HTTP ${response.status} ${(await response.text()).slice(0, 200)}`)
  applyToken(store, await response.json())
  log(`authorized (scope: ${store.scope})`)
}

async function ensureAuth(store) {
  if (!store.accessToken && !importLegacyGrant(store)) {
    await discover(store)
    await authorize(store)
    return store
  }
  await discover(store)
  const expiresSoon = typeof store.expiresAt === 'number' && store.expiresAt - Date.now() < 60_000
  if (expiresSoon || !store.accessToken) {
    try {
      await refreshGrant(store)
    } catch (error) {
      log(`refresh failed (${error.message}); re-running browser consent`)
      await authorize(store)
    }
  }
  return store
}

function readSse(text) {
  const messages = []
  for (const block of text.split(/\r?\n\r?\n/)) {
    const data = block
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
      .join('\n')
    if (!data) continue
    try {
      messages.push(JSON.parse(data))
    } catch {
      // not a JSON payload; ignore
    }
  }
  return messages
}

async function post(payload, store, state, retried = false) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${store.accessToken}`,
  }
  if (state.sessionId) headers['mcp-session-id'] = state.sessionId
  if (state.protocolVersion) headers['mcp-protocol-version'] = state.protocolVersion

  const response = await fetch(ENDPOINT, { method: 'POST', headers, body: JSON.stringify(payload) })

  const sessionId = response.headers.get('mcp-session-id')
  if (sessionId) state.sessionId = sessionId

  if (response.status === 401 && !retried) {
    await response.body?.cancel()
    await refreshGrant(store)
    return post(payload, store, state, true)
  }

  if (response.status === 202 || response.status === 204) {
    await response.body?.cancel()
    return { messages: [] }
  }

  const contentType = response.headers.get('content-type') ?? ''
  const text = await response.text()

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 400)}`)
  }
  if (contentType.includes('text/event-stream')) {
    return { messages: readSse(text) }
  }
  if (!text.trim()) return { messages: [] }
  try {
    return { messages: [JSON.parse(text)] }
  } catch {
    return { messages: readSse(text) }
  }
}

function write(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

async function serve() {
  const store = loadStore()
  const state = { sessionId: undefined, protocolVersion: undefined }
  await ensureAuth(store)

  const queue = []
  let working = false

  const drain = async () => {
    if (working) return
    working = true
    while (queue.length > 0) {
      const message = queue.shift()
      try {
        if (message.method === 'initialize') {
          state.protocolVersion = message.params?.protocolVersion
        }
        const { messages } = await post(message, store, state)
        if (message.id === undefined) {
          for (const notification of messages) write(notification)
          continue
        }
        const reply = messages.find(entry => entry.id === message.id) ?? messages[0]
        if (reply) {
          write(reply)
        } else {
          write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: 'empty response from server' } })
        }
      } catch (error) {
        if (message.id !== undefined) {
          write({ jsonrpc: '2.0', id: message.id, error: { code: -32603, message: error.message } })
        } else {
          log(`notification failed: ${error.message}`)
        }
      }
    }
    working = false
  }

  let buffer = ''
  process.stdin.setEncoding('utf8')
  process.stdin.on('data', chunk => {
    buffer += chunk
    let newline
    while ((newline = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, newline).trim()
      buffer = buffer.slice(newline + 1)
      if (!line) continue
      let message
      try {
        message = JSON.parse(line)
      } catch {
        log(`ignoring a non-JSON line: ${line.slice(0, 120)}`)
        continue
      }
      queue.push(message)
      void drain()
    }
  })
  process.stdin.on('end', () => {
    // A probe (or a reload) closes stdin while requests may still be in flight.
    // Drain them, then leave; never answer by exiting mid-response.
    const deadline = Date.now() + 10_000
    const settle = () => {
      if ((!working && queue.length === 0) || Date.now() > deadline) process.exit(0)
      else setTimeout(settle, 100).unref()
    }
    settle()
  })
  log(`connected to ${ENDPOINT}`)
}

const store = loadStore()
if (AUTHORIZE_ONLY) {
  await ensureAuth(store)
  log('grant cached; the profile can start the bridge without a browser')
  process.exit(0)
} else {
  await serve()
}
