// Offline smoke test: manifest, patch wiring, locales, detail document, bridge syntax.
// Run: node test/smoke.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = dirname(dirname(fileURLToPath(import.meta.url)))
const failures = []

function check(name, condition, detail = '') {
  if (condition) {
    console.log(`ok    ${name}`)
  } else {
    console.log(`FAIL  ${name}${detail ? ` — ${detail}` : ''}`)
    failures.push(name)
  }
}

const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
check('manifest declares a bundle patch', manifest.dsh?.bundle?.patch === './cordis.patch.yml')
check('files ships the bridge', (manifest.files ?? []).some(entry => entry.startsWith('bridge/')))
check('files ships locales', (manifest.files ?? []).some(entry => entry.startsWith('locale/')))
check('no third-party runtime dependency', Object.keys(manifest.dependencies ?? {}).length === 0)

const patch = readFileSync(join(root, 'cordis.patch.yml'), 'utf8')
check('patch inserts the MCP bridge', patch.includes("name: '@deepseek-ai/dsh-mcp-client'"))
check('patch names the server', patch.includes('serverName: vfxsmith'))
check('patch points at the bundled bridge', patch.includes('bridge/proxy.mjs'))
check('patch resolves through the profile', patch.includes('DSH_PROFILE_DIR'))
check('patch uses the harness node', patch.includes('process.execPath'))

for (const locale of ['en', 'zh']) {
  const meta = JSON.parse(readFileSync(join(root, 'locale', `${locale}.json`), 'utf8')).meta
  check(`${locale} title and description`, Boolean(meta?.title && meta?.description))
  check(`${locale} detail path`, meta?.detail === 'docs/DETAIL.md')
}

check('detail document exists', existsSync(join(root, 'docs', 'DETAIL.md')))
check('icon exists', existsSync(join(root, 'icon.svg')))

const bridge = join(root, 'bridge', 'proxy.mjs')
check('bridge exists', existsSync(bridge))
try {
  execFileSync(process.execPath, ['--check', bridge], { stdio: 'pipe' })
  check('bridge parses', true)
} catch (error) {
  check('bridge parses', false, error.stderr?.toString().slice(0, 200))
}

if (failures.length > 0) {
  console.log(`\n${failures.length} failed: ${failures.join(', ')}`)
  process.exit(1)
}
console.log('\nall checks passed')
