import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromiumFixesAfter, chromiumVersionIn, findEmbeddedChromium } from '../dist/index.js'

test('embedded Chromium: CEF and QtWebEngine libraries, macOS CEF framework; version; fixes released after it', () => {
  const d = mkdtempSync(join(tmpdir(), 'eaa-emb-'))
  mkdirSync(join(d, 'spotify'), { recursive: true })
  writeFileSync(join(d, 'spotify', 'libcef.so'), Buffer.from('\0x 153.0.8010.0 \0 156.0.8078.80 \0 156.0.8078.80 \0'))
  mkdirSync(join(d, 'qtapp', 'lib'), { recursive: true })
  writeFileSync(join(d, 'qtapp', 'lib', 'libQt6WebEngineCore.so.6'), Buffer.from('Chrome/134.0.6998.208 134.0.6998.208'))
  const fw = join(d, 'Steam.app', 'Contents', 'Frameworks', 'Chromium Embedded Framework.framework', 'Resources')
  mkdirSync(fw, { recursive: true })
  writeFileSync(join(fw, 'Info.plist'), '<key>CFBundleVersion</key><string>138.0.17+gac9b751+chromium-138.0.7204.97</string>')
  assert.equal(chromiumVersionIn(join(d, 'spotify', 'libcef.so')), '156.0.8078.80')
  const found = findEmbeddedChromium([[d, 4]]).map((e) => [e.kind, e.root.slice(d.length + 1).replace(/\\/g, '/'), e.chromium]).sort()
  assert.deepEqual(found, [['cef', 'Steam.app', '138.0.7204.97'], ['cef', 'spotify', '156.0.8078.80'], ['qtwebengine', 'qtapp/lib', '134.0.6998.208']])
  const data = { built: 'x', kev: ['CVE-2026-1'], releases: [], chrome: [{ version: '156.0.8078.79', date: '2026-10-29', cves: ['CVE-2026-0'] }, { version: '156.0.8078.100', date: '2026-11-11', cves: ['CVE-2026-1', 'CVE-2026-2'] }, { version: '157.0.8100.50', date: '2026-11-20', cves: ['CVE-2026-3'], wild: ['CVE-2026-3'] }] }
  assert.deepEqual(chromiumFixesAfter('156.0.8078.80', data), { fixes: 3, exploited: ['CVE-2026-1', 'CVE-2026-3'], newestChrome: '157.0.8100.50' })
})
