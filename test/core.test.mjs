import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeAsar } from './helpers.mjs'
import { appContents, asarIndex, asarRead, electronStatus, electronVersion, findApps, scanExecutable } from '../dist/index.js'

const tmp = () => mkdtempSync(join(tmpdir(), 'eaa-'))

test('asar: index and contents; names that would leave the archive are skipped', () => {
  const d = tmp()
  const file = join(d, 'app.asar')
  writeAsar(file, { 'package.json': '{"name":"app","version":"1.2.3"}', 'node_modules/lodash/package.json': '{"name":"lodash","version":"4.17.20"}', 'dist/main.js': 'x' })
  const i = asarIndex(file)
  assert.deepEqual(i.files.map((f) => f.path).sort(), ['dist/main.js', 'node_modules/lodash/package.json', 'package.json'])
  assert.equal(asarRead(file, i, i.files.find((f) => f.path === 'package.json')).toString(), '{"name":"app","version":"1.2.3"}')
  writeAsar(file, { '../evil': 'x', ok: 'y' })
  assert.deepEqual(asarIndex(file).files.map((f) => f.path), ['ok'])
  writeFileSync(file, 'not an archive at all')
  assert.throws(() => asarIndex(file), /not an asar archive/)
})

test('app contents: shipped packages and the app manifest from app.asar', () => {
  const d = tmp()
  writeAsar(join(d, 'app.asar'), { 'package.json': '{"name":"app","version":"1.2.3"}', 'node_modules/lodash/package.json': '{"name":"lodash","version":"4.17.20"}', 'node_modules/@s/x/package.json': '{"name":"@s/x","version":"1.0.0"}', 'node_modules/lodash/fp/package.json': '{"name":"nope","version":"9.9.9"}', 'main.js': 'code' })
  const c = appContents(d, [], true)
  assert.deepEqual(c.manifest, { name: 'app', version: '1.2.3' })
  assert.deepEqual(c.shipped.map((p) => `${p.name}@${p.version}`).sort(), ['@s/x@1.0.0', 'lodash@4.17.20'])
  assert.deepEqual([...c.files.keys()].sort(), ['main.js', 'package.json'])
})

test('Electron version: Info.plist (macOS), executable strings, version file', () => {
  const mac = join(tmp(), 'App.app')
  mkdirSync(join(mac, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Resources'), { recursive: true })
  writeFileSync(join(mac, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Resources', 'Info.plist'), '<plist><dict><key>CFBundleVersion</key><string>30.5.1</string></dict></plist>')
  assert.deepEqual(electronVersion(mac)?.electron, '30.5.1')
  const lin = tmp()
  const exe = Buffer.alloc(51 * 1024 * 1024)
  // Across a chunk boundary (8 MB): the scanner keeps an overlap.
  exe.write('Mozilla/5.0 Chrome/114.0.5735.289 Electron/25.8.1 Safari', 8 * 1024 * 1024 - 20, 'latin1')
  writeFileSync(join(lin, 'myapp'), exe)
  assert.deepEqual(scanExecutable(join(lin, 'myapp')), { electron: '25.8.1', chrome: '114.0.5735.289' })
  assert.deepEqual(electronVersion(lin), { electron: '25.8.1', chrome: '114.0.5735.289', from: 'executable', file: join(lin, 'myapp') })
  const v = tmp()
  writeFileSync(join(v, 'version'), 'v28.1.0\n')
  assert.equal(electronVersion(v)?.from, 'version-file')
  assert.equal(electronVersion(tmp()), null)
})

test('discovery: resources/app.asar folders; macOS only with the Electron Framework', () => {
  const d = tmp()
  mkdirSync(join(d, 'Slack', 'resources'), { recursive: true }); writeFileSync(join(d, 'Slack', 'resources', 'app.asar'), 'x')
  mkdirSync(join(d, 'vendor', 'tool', 'resources', 'app'), { recursive: true }); writeFileSync(join(d, 'vendor', 'tool', 'resources', 'app', 'package.json'), '{}')
  mkdirSync(join(d, 'Native.app', 'Contents', 'Resources'), { recursive: true }); writeFileSync(join(d, 'Native.app', 'Contents', 'Resources', 'app.asar'), 'x')
  mkdirSync(join(d, 'E.app', 'Contents', 'Resources'), { recursive: true }); writeFileSync(join(d, 'E.app', 'Contents', 'Resources', 'app.asar'), 'x')
  mkdirSync(join(d, 'E.app', 'Contents', 'Frameworks', 'Electron Framework.framework'), { recursive: true })
  writeFileSync(join(d, 'E.app', 'Contents', 'Info.plist'), '<key>CFBundleName</key><string>Editor</string><key>CFBundleShortVersionString</key><string>2.0</string>')
  const apps = findApps([[d, 3]])
  assert.deepEqual(apps.map((a) => [a.name, a.version ?? null]).sort(), [['Editor', '2.0'], ['Slack', null], ['tool', null]])
})

test('security status: later releases in the line, named fixes, KEV, end of life', () => {
  const data = {
    built: 'x',
    kev: ['CVE-2023-4863'],
    releases: [
      { version: '40.0.0', date: '2026-01-01', chrome: '1.0.0.1' }, { version: '41.0.0', date: '2026-03-01', chrome: '2.0.0.1' }, { version: '42.0.0', date: '2026-05-01', chrome: '3.0.0.1', fixes: ['CVE-2026-1'] },
      { version: '39.0.0', date: '2025-10-01', chrome: '0.9.0.1' }, { version: '39.0.1', date: '2025-10-15', chrome: '0.9.0.2', fixes: ['CVE-2023-4863'] }, { version: '39.0.2', date: '2025-11-01', chrome: '0.9.0.2', fixes: ['CVE-2025-9'] }
    ]
  }
  const s = electronStatus('39.0.0', data)
  assert.deepEqual([s.releasesBehind, s.chromiumUpdates, s.missingFixes, s.missingKev, s.supported, s.latestInLine, s.latest], [2, 1, ['CVE-2023-4863', 'CVE-2025-9'], ['CVE-2023-4863'], false, '39.0.2', '42.0.0'])
  assert.deepEqual(s.endOfLife, { lastRelease: '2025-11-01', fixesSince: ['CVE-2026-1'], kevSince: [], chromiumFixesSince: 0, chromiumExploitedSince: [] })
  const t = electronStatus('42.0.0', data)
  assert.deepEqual([t.releasesBehind, t.supported, t.endOfLife], [0, true, undefined])
  assert.equal(electronStatus('99.0.0', data).known, false)
})

test('Chromium fixes: same milestone, after the installed Chromium, up to the line\'s newest; exploited ones; end of life', () => {
  const data = {
    built: 'x',
    kev: ['CVE-2025-1'],
    chrome: [
      { version: '138.0.7204.100', date: '2025-07-01', cves: ['CVE-2025-1', 'CVE-2025-2'] },
      { version: '138.0.7204.157', date: '2025-07-20', cves: ['CVE-2025-3'], wild: ['CVE-2025-3'] },
      { version: '138.0.7204.300', date: '2025-09-01', cves: ['CVE-2025-4'] },
      { version: '139.0.7258.66', date: '2025-08-05', cves: ['CVE-2025-5'], wild: ['CVE-2025-5'] }
    ],
    releases: [
      { version: '37.0.0', date: '2025-06-24', chrome: '138.0.7204.35' }, { version: '37.2.0', date: '2025-07-02', chrome: '138.0.7204.97' }, { version: '37.3.0', date: '2025-07-25', chrome: '138.0.7204.168' },
      { version: '40.0.0', date: '2025-10-01', chrome: '141.0.0.1' }, { version: '41.0.0', date: '2025-11-01', chrome: '142.0.0.1' }, { version: '42.0.0', date: '2025-12-01', chrome: '143.0.0.1' }
    ]
  }
  const s = electronStatus('37.2.0', data)
  assert.deepEqual([s.chromiumMissing, s.chromiumMissingExploited], [['CVE-2025-1', 'CVE-2025-2', 'CVE-2025-3'], ['CVE-2025-1', 'CVE-2025-3']])
  // The installed executable's Chromium wins over the data's.
  assert.deepEqual(electronStatus('37.2.0', data, '138.0.7204.120').chromiumMissing, ['CVE-2025-3'])
  // End of life: Chrome fixes after the line's last release (any milestone), exploited ones listed.
  assert.deepEqual([s.endOfLife.chromiumFixesSince, s.endOfLife.chromiumExploitedSince], [2, ['CVE-2025-5']])
})

test('discovery: Squirrel installs keep only the newest app-<version> folder', () => {
  const d = tmp()
  for (const v of ['4.40.1', '4.41.105', '4.9.0']) { mkdirSync(join(d, 'slack', `app-${v}`, 'resources'), { recursive: true }); writeFileSync(join(d, 'slack', `app-${v}`, 'resources', 'app.asar'), 'x') }
  assert.deepEqual(findApps([[d, 3]]).map((a) => [a.name, a.version]), [['slack', '4.41.105']])
})

test('CycloneDX: app with Electron, Chromium and packages nested; vulnerabilities linked', async () => {
  const { toCycloneDX } = await import('../dist/index.js')
  const app = { root: '/opt/X', resources: '/opt/X/resources', name: 'X' }
  const result = { dataBuilt: 'x', warnings: [], incomplete: false, apps: [{ app, appVersion: '1.0.0', electron: { electron: '37.2.0', chrome: '138.0.7204.97', from: 'executable', file: '/opt/X/x' }, status: { missingFixes: ['CVE-2025-9', 'chromium:123'], chromiumMissing: ['CVE-2025-1'] }, electronAdvisories: ['GHSA-aaaa-bbbb-cccc'], shipped: 1, findings: [{ package: 'lodash', version: '4.17.20', how: 'shipped', path: 'node_modules/lodash', advisories: ['GHSA-xxxx-yyyy-zzzz'] }] }] }
  const bom = toCycloneDX(result, new Map([['/opt/X', [{ name: 'lodash', version: '4.17.20', path: 'node_modules/lodash' }]]]), '0.0.0')
  const nested = bom.components[0].components
  assert.deepEqual(nested.map((c) => c.purl), ['pkg:npm/electron@37.2.0', 'pkg:generic/chromium@138.0.7204.97', 'pkg:npm/lodash@4.17.20'])
  const byId = Object.fromEntries(bom.vulnerabilities.map((v) => [v.id, v.affects.map((a) => a.ref)]))
  assert.deepEqual(Object.keys(byId).sort(), ['CVE-2025-1', 'CVE-2025-9', 'GHSA-aaaa-bbbb-cccc', 'GHSA-xxxx-yyyy-zzzz'])
  assert.deepEqual(byId['CVE-2025-1'], [nested[1]['bom-ref']])
})
