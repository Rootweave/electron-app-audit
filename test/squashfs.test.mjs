import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeSquashfs } from './helpers.mjs'
import { SquashFS, appImageOffset } from '../dist/index.js'

test('squashfs: listing (with a folder), multi-block files (zstd and stored blocks), ranges', () => {
  const d = mkdtempSync(join(tmpdir(), 'eaa-sq-'))
  const big = Buffer.alloc(10000, 'ab'); big.write('Electron/37.2.0 Chrome/138.0.7204.97', 4090, 'latin1')
  writeSquashfs(join(d, 'img'), { 'app.desktop': Buffer.from('[Desktop Entry]\nName=App\n'), 'myapp': big, 'resources/app.asar': Buffer.from('asar bytes') })
  const fs = new SquashFS(join(d, 'img'))
  const list = fs.list()
  assert.deepEqual(list.map((e) => [e.path, e.type, e.size]).sort(), [['app.desktop', 'file', 25], ['myapp', 'file', 10000], ['resources', 'dir', 0], ['resources/app.asar', 'file', 10]])
  const exe = list.find((e) => e.path === 'myapp')
  assert.ok(fs.readFile(exe).equals(big))
  assert.equal(fs.readFile(exe, 4090, 15).toString('latin1'), 'Electron/37.2.0')
  assert.equal(fs.readFile(list.find((e) => e.path === 'resources/app.asar')).toString(), 'asar bytes')
  fs.close()
  writeFileSync(join(d, 'not'), 'nope, not an image at all, long enough to read a superblock from it'.repeat(3))
  assert.throws(() => new SquashFS(join(d, 'not')), /not a squashfs image/)
  assert.equal(appImageOffset(join(d, 'not')), null)
})

test('squashfs: corrupted images fail cleanly (an error or a result, quickly)', async () => {
  const { readFileSync } = await import('node:fs')
  const d = mkdtempSync(join(tmpdir(), 'eaa-sqf-'))
  writeSquashfs(join(d, 'img'), { a: Buffer.alloc(9000, 'x'), 'r/b': Buffer.from('bb') })
  const good = readFileSync(join(d, 'img'))
  const t0 = Date.now()
  for (let k = 0; k < 300; k++) {
    const bad = Buffer.from(good)
    for (let j = 0; j < 3; j++) bad[Math.floor(Math.random() * bad.length)] = Math.floor(Math.random() * 256)
    writeFileSync(join(d, 'bad'), bad)
    try {
      const fs = new SquashFS(join(d, 'bad'))
      try { for (const e of fs.list(1000)) if (e.type === 'file' && e.size < 1e6) fs.readFile(e) } finally { fs.close() }
    } catch {}
  }
  assert.ok(Date.now() - t0 < 20000)
})
