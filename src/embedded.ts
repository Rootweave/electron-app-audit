// Chromium embedded without Electron: CEF (libcef.so / libcef.dll / Chromium Embedded Framework.framework: Spotify,
// Steam, OBS) and QtWebEngine (libQt6WebEngineCore / libQt5WebEngineCore). Their Chromium version: macOS framework
// Info.plist ("...+chromium-156.0.8078.80"), else the Chromium version string the library carries most often.
import { closeSync, fstatSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { join } from 'node:path'
import { plistValue } from './electron.js'
import { readRegular } from './safe.js'
import { compareChrome, type SecurityData } from './security.js'

export interface EmbeddedChromium {
  /** The folder holding the library (the app's folder). */
  root: string
  kind: 'cef' | 'qtwebengine'
  library: string
  chromium: string | null
}

const LIB = /^(?:libcef\.(?:so|dll)|libcef\.so\.\d+|libQt[56]WebEngineCore\.so(?:\.\d+)*|Qt[56]WebEngineCore\.dll)$/
const CHROMIUM = /\b(\d{2,3})\.0\.(\d{4})\.(\d{1,4})\b/g

/** The most frequent Chromium-like version (a.0.bbbb.c) in a file, read in chunks. */
export function chromiumVersionIn (file: string): string | null {
  let fd: number
  try { fd = openSync(file, 'r') } catch { return null }
  const counts = new Map<string, number>()
  try {
    const size = fstatSync(fd).size
    const CHUNK = 8 * 1024 * 1024
    const buf = Buffer.alloc(CHUNK + 32)
    for (let pos = 0; pos < size && pos < 512 * 1024 * 1024; pos += CHUNK) {
      const n = readSync(fd, buf, 0, CHUNK + 32, pos)
      if (n <= 0) break
      for (const m of buf.toString('latin1', 0, n).matchAll(CHROMIUM)) if (Number(m[1]) >= 50) counts.set(m[0], (counts.get(m[0]) ?? 0) + 1)
    }
  } finally { closeSync(fd) }
  const best = [...counts].sort((a, b) => b[1] - a[1] || compareChrome(b[0], a[0]))[0]
  return best === undefined ? null : best[0]
}

/** CEF and QtWebEngine libraries under `folders` (each with a search depth), one per folder. */
export function findEmbeddedChromium (folders: Array<[string, number]>): EmbeddedChromium[] {
  const out: EmbeddedChromium[] = []
  const seen = new Set<string>()
  const visit = (dir: string, level: number, depth: number): void => {
    if (level > depth || seen.has(dir)) return
    seen.add(dir)
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { return }
    // macOS: Contents/Frameworks/Chromium Embedded Framework.framework
    if (entries.includes('Chromium Embedded Framework.framework')) {
      const fw = join(dir, 'Chromium Embedded Framework.framework')
      const plist = readRegular(join(fw, 'Resources', 'Info.plist'), fw, 1024 * 1024) ?? readRegular(join(fw, 'Versions', 'A', 'Resources', 'Info.plist'), fw, 1024 * 1024)
      const v = plist === null ? undefined : plistValue(plist, 'CFBundleVersion') ?? plistValue(plist, 'CFBundleShortVersionString')
      const chromium = v === undefined ? null : /chromium-(\d+\.0\.\d+\.\d+)/.exec(v)?.[1] ?? null
      out.push({ root: dir.replace(/[\\/]Contents[\\/]Frameworks$/, ''), kind: 'cef', library: fw, chromium })
      return
    }
    const lib = entries.find((e) => LIB.test(e))
    if (lib !== undefined) {
      const path = join(dir, lib)
      try { if (lstatSync(path).isFile()) out.push({ root: dir, kind: /webengine/i.test(lib) ? 'qtwebengine' : 'cef', library: path, chromium: chromiumVersionIn(path) }) } catch {}
      return
    }
    for (const e of entries.sort()) {
      if (e.startsWith('.') || e === 'node_modules') continue
      const p = join(dir, e)
      try { if (lstatSync(p).isDirectory()) visit(p, level + 1, depth) } catch {}
    }
  }
  for (const [f, d] of folders) visit(f, 0, d)
  return out
}

/** Chrome's security fixes released after `chromium` (any milestone): an upper bound of what it lacks. */
export function chromiumFixesAfter (chromium: string, data: SecurityData): { fixes: number, exploited: string[], newestChrome?: string } {
  const updates = (data.chrome ?? []).filter((u) => compareChrome(u.version, chromium) > 0)
  const kev = new Set(data.kev)
  const wild = new Set((data.chrome ?? []).flatMap((u) => u.wild ?? []))
  const cves = [...new Set(updates.flatMap((u) => u.cves))]
  const newest = [...(data.chrome ?? [])].sort((a, b) => compareChrome(b.version, a.version))[0]?.version
  return { fixes: cves.length, exploited: cves.filter((id) => kev.has(id) || wild.has(id)).sort(), ...(newest !== undefined ? { newestChrome: newest } : {}) }
}
