import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeAsar } from './helpers.mjs'
import { appContents, electronStatus, findApps } from '../dist/index.js'
import { fixesIn, wildIn } from '../scripts/parse-notes.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'eaa-r1-'))

test('release notes: backported CVEs under Fixes, Security sections, chromium ids; reverts left out', () => {
  const body = '## Fixes\n* Backported fix for CVE-2022-2294. [#1]\n* Reverted fix for CVE-2022-9999.\n## Other Changes\n* Security: backported fix for CVE-2023-4863.\n* Backported fix for chromium:466192044.\n* Fixed a crash in CVE-like parsing.\n## Security\n* GHSA-23cf-ghjm-pqrv\n'
  assert.deepEqual(fixesIn(body), ['CVE-2022-2294', 'CVE-2023-4863', 'GHSA-23cf-ghjm-pqrv', 'chromium:466192044'])
})

test('Chrome posts: every CVE in an "in the wild" sentence', () => {
  const text = 'Google is aware that exploits for CVE-2024-7971 and CVE-2024-7965 exist in the wild. Google is aware that knowledge of CVE-2025-4664 exists in the wild. CVE-2025-1 is fixed.'
  assert.deepEqual(wildIn(text), ['CVE-2024-7965', 'CVE-2024-7971', 'CVE-2025-4664'])
})

test('unpacked files: a symbolic link (to a device or outside) is not read', { skip: process.platform === 'win32' }, () => {
  const d = tmp()
  writeAsar(join(d, 'app.asar'), { 'node_modules/x/package.json': { unpacked: true }, 'node_modules/y/package.json': { unpacked: true } })
  mkdirSync(join(d, 'app.asar.unpacked', 'node_modules', 'x'), { recursive: true })
  symlinkSync('/dev/zero', join(d, 'app.asar.unpacked', 'node_modules', 'x', 'package.json'))
  mkdirSync(join(d, 'app.asar.unpacked', 'node_modules', 'y'), { recursive: true })
  writeFileSync(join(d, 'app.asar.unpacked', 'node_modules', 'y', 'package.json'), '{"name":"y","version":"1.0.0"}')
  const warnings = []
  assert.deepEqual(appContents(d, warnings).shipped.map((p) => p.name), ['y'])
  assert.equal(warnings.length, 1)
})

test('app.asar: package roots under test/ and fixtures/ are not shipped packages', () => {
  const d = tmp()
  writeAsar(join(d, 'app.asar'), { 'node_modules/foo/package.json': '{"name":"foo","version":"1.0.0"}', 'node_modules/foo/test/fixtures/node_modules/bar/package.json': '{"name":"bar","version":"0.0.1"}' })
  assert.deepEqual(appContents(d).shipped.map((p) => p.name), ['foo'])
})

test('status: a major newer than the data is supported and unknown; a pre-release counts x.y.z itself as later', () => {
  const data = { built: 'x', kev: [], releases: [{ version: '43.0.0', date: '2026-01-01' }, { version: '44.0.0', date: '2026-03-01' }, { version: '45.0.0', date: '2026-05-01', fixes: ['CVE-1'] }, { version: '45.0.1', date: '2026-05-10' }, { version: '42.0.0', date: '2025-11-01' }] }
  const n = electronStatus('46.0.0-beta.8', data)
  assert.deepEqual([n.known, n.supported, n.newerThanData, n.releasesBehind], [false, true, true, 0])
  const p = electronStatus('45.0.0-beta.1', data)
  assert.deepEqual([p.known, p.releasesBehind, p.missingFixes], [false, 2, ['CVE-1']])
  assert.equal(electronStatus('43.0.0', data).supported, true)
  assert.equal(electronStatus('42.0.0', data).supported, false)
})

test('snap: only the revision "current" points to', { skip: process.platform === 'win32' }, () => {
  const d = tmp()
  for (const rev of ['120', '121']) { mkdirSync(join(d, 'slack', rev, 'usr', 'lib', 'slack', 'resources'), { recursive: true }); writeFileSync(join(d, 'slack', rev, 'usr', 'lib', 'slack', 'resources', 'app.asar'), 'x') }
  symlinkSync('121', join(d, 'slack', 'current'))
  assert.deepEqual(findApps([[d, 6]]).map((a) => a.root), [join(d, 'slack', '121', 'usr', 'lib', 'slack')])
})

test('update feeds: github latest release and generic latest-*.yml; other providers ignored', async () => {
  const { latestAppVersion } = await import('../dist/index.js')
  const d = tmp()
  writeFileSync(join(d, 'app-update.yml'), 'owner: acme\nrepo: desk\nprovider: github\n')
  const fetcher = async (url) => (url === 'https://api.github.com/repos/acme/desk/releases/latest' ? { status: 200, text: async () => JSON.stringify({ tag_name: 'v2.1.0' }) } : url === 'https://dl.example.com/app/latest-linux.yml' ? { status: 200, text: async () => 'version: 3.4.5\nfiles: []\n' } : { status: 404, text: async () => '' })
  assert.deepEqual(await latestAppVersion(d, fetcher, [], 'linux', ''), { provider: 'github', source: 'https://api.github.com/repos/acme/desk/releases/latest', latest: '2.1.0' })
  writeFileSync(join(d, 'app-update.yml'), 'provider: generic\nurl: https://dl.example.com/app\n')
  assert.equal((await latestAppVersion(d, fetcher, [], 'linux', ''))?.latest, '3.4.5')
  writeFileSync(join(d, 'app-update.yml'), 'provider: keygen\naccount: x\n')
  assert.equal(await latestAppVersion(d, fetcher, [], 'linux', ''), null)
})

test('review 2: backported CVEs (also as Chromium bug ids) are not missing; semver pre-releases; feed tags and names; platform', async () => {
  const { compareVersions, latestAppVersion } = await import('../dist/index.js')
  const data = {
    built: 'x', kev: ['CVE-2025-5419'],
    chrome: [{ version: '136.0.7103.100', date: '2025-06-01', cves: ['CVE-2025-5419', 'CVE-2025-7'], bugs: { 420636529: 'CVE-2025-7' } }],
    releases: [{ version: '36.3.0', date: '2025-05-20', chrome: '136.0.7103.93' }, { version: '36.4.0', date: '2025-06-03', chrome: '136.0.7103.93', fixes: ['CVE-2025-5419', 'chromium:420636529'] }, { version: '36.5.0', date: '2025-06-10', chrome: '136.0.7103.115' }]
  }
  assert.deepEqual(electronStatus('36.4.0', data).chromiumMissing, [])
  assert.deepEqual(electronStatus('36.3.0', data).chromiumMissing, ['CVE-2025-5419', 'CVE-2025-7'])
  assert.ok(compareVersions('1.2.4', '1.2.3-beta.1') > 0)
  assert.ok(compareVersions('1.2.3', '1.2.3-beta.2') > 0)
  assert.ok(compareVersions('1.3.0-rc.1', '1.2.9') > 0)
  assert.ok(Number.isNaN(compareVersions('2026.11', '1.0.0')))
  const d = tmp()
  const gh = (tag) => async (url) => (url.startsWith('https://api.github.com/repos/') ? { status: 200, text: async () => JSON.stringify({ tag_name: tag }) } : { status: 404, text: async () => '' })
  writeFileSync(join(d, 'app-update.yml'), 'owner: bitwarden\nrepo: clients\nprovider: github\n')
  assert.equal(await latestAppVersion(d, gh('cli-v2026.12.1'), [], 'linux', ''), null)
  writeFileSync(join(d, 'app-update.yml'), 'owner: ..\nrepo: ..\nprovider: github\n')
  const asked = []
  assert.equal(await latestAppVersion(d, async (url) => { asked.push(url); return { status: 404, text: async () => '' } }, [], 'linux', 'tok'), null)
  assert.deepEqual(asked, [])
  writeFileSync(join(d, 'app-update.yml'), 'provider: generic\nurl: https://dl.example.com/a\n')
  const files = []
  await latestAppVersion(d, async (url) => { files.push(url); return { status: 404, text: async () => '' } }, [], 'darwin', '')
  assert.deepEqual(files, ['https://dl.example.com/a/latest-mac.yml'])
  const w = tmp()
  mkdirSync(join(w, 'App', 'resources'), { recursive: true }); writeFileSync(join(w, 'App', 'resources', 'app.asar'), 'x'); writeFileSync(join(w, 'App', 'App.exe'), 'x')
  assert.equal(findApps([[w, 2]])[0].platform, 'win32')
})

test('binary plists: top-level string values (ASCII and UTF-16); malformed input yields nothing, never a crash', async () => {
  const { plistValue } = await import('../dist/index.js')
  const b = Buffer.from('YnBsaXN0MDDVAQIDBAUGBwgJClxDRkJ1bmRsZU5hbWVfEBpDRkJ1bmRsZVNob3J0VmVyc2lvblN0cmluZ18QD0NGQnVuZGxlVmVyc2lvbl8QFkxTTWluaW11bVN5c3RlbVZlcnNpb25TTnVtaADJAGQAaQB0ACAAQQBwAHBVMi4wLjFWMzAuNS4xVDExLjAQBQgTID1PaGx9g4qPAAAAAAAAAQEAAAAAAAAACwAAAAAAAAAAAAAAAAAAAJE=', 'base64')
  assert.deepEqual([plistValue(b, 'CFBundleVersion'), plistValue(b, 'CFBundleName'), plistValue(b, 'CFBundleShortVersionString'), plistValue(b, 'Num')], ['30.5.1', 'Édit App', '2.0.1', undefined])
  for (let k = 0; k < 300; k++) {
    const r = Buffer.from(b)
    for (let j = 0; j < 4; j++) r[8 + Math.floor(Math.random() * (r.length - 8))] = Math.floor(Math.random() * 256)
    plistValue(r, 'CFBundleVersion')
    plistValue(r.subarray(0, Math.floor(Math.random() * r.length)), 'CFBundleVersion')
  }
})
