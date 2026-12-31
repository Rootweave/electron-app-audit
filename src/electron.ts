// The Electron (and Chromium) version of an installed app: macOS: the Electron Framework's Info.plist; elsewhere: the
// "version" file Electron's distribution carries (when the app kept it), else the "Electron/x.y.z" and "Chrome/..."
// strings of Electron's default user agent in the app's executable (they stay when an app renames its executable).
import { closeSync, lstatSync, openSync, readdirSync, readSync } from 'node:fs'
import { readRegular } from './safe.js'
import { bplistStrings } from './bplist.js'
import { join } from 'node:path'

export interface ElectronVersion {
  electron: string
  /** The Chromium version, when the executable names it. */
  chrome?: string
  /** Where the version was read. */
  from: 'framework-plist' | 'version-file' | 'executable'
  file: string
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/

/** A plist's string value for `key` (XML, or binary "bplist00" with a top-level dictionary). */
export function plistValue (plist: string | Buffer, key: string): string | undefined {
  if (Buffer.isBuffer(plist) && plist.toString('latin1', 0, 8) === 'bplist00') { const v = bplistStrings(plist)?.[key]; return v !== undefined && v.length <= 200 ? v : undefined }
  const xml = Buffer.isBuffer(plist) ? plist.toString('utf8') : plist
  const m = new RegExp(`<key>${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}</key>\\s*<string>([^<]{1,200})</string>`).exec(xml)
  return m?.[1]
}

/** Scans bytes read in chunks (`read(pos, length)`, null at the end) for Electron's user agent strings. */
export function scanChunks (read: (pos: number, length: number) => Buffer | null, maxBytes = 512 * 1024 * 1024): { electron?: string, chrome?: string } {
  const CHUNK = 8 * 1024 * 1024
  const out: { electron?: string, chrome?: string } = {}
  let carry = ''
  for (let pos = 0; pos < maxBytes; pos += CHUNK) {
    const b = read(pos, CHUNK)
    if (b === null || b.length === 0) break
    const text = carry + b.toString('latin1')
    out.electron ??= /Electron\/(\d{1,3}\.\d{1,3}\.\d{1,3}(?:-(?:alpha|beta|nightly)\.[0-9.]+)?)/.exec(text)?.[1]
    out.chrome ??= /Chrome\/(\d{2,4}\.\d+\.\d+\.\d+)/.exec(text)?.[1]
    if (out.electron !== undefined && out.chrome !== undefined) break
    // A string may straddle two chunks.
    carry = text.slice(-64)
    if (b.length < CHUNK) break
  }
  return out
}

/** Scans a file for Electron's user agent strings, in chunks (executables are 100-200 MB). */
export function scanExecutable (file: string, maxBytes = 512 * 1024 * 1024): { electron?: string, chrome?: string } {
  const CHUNK = 8 * 1024 * 1024
  const OVERLAP = 64
  const out: { electron?: string, chrome?: string } = {}
  let fd: number
  try { fd = openSync(file, 'r') } catch { return out }
  try {
    const buf = Buffer.alloc(CHUNK + OVERLAP)
    let pos = 0
    let carry = 0
    while (pos < maxBytes) {
      const n = readSync(fd, buf, carry, CHUNK, pos)
      if (n <= 0) break
      const text = buf.toString('latin1', 0, carry + n)
      out.electron ??= /Electron\/(\d{1,3}\.\d{1,3}\.\d{1,3}(?:-(?:alpha|beta|nightly)\.[0-9.]+)?)/.exec(text)?.[1]
      out.chrome ??= /Chrome\/(\d{2,4}\.\d+\.\d+\.\d+)/.exec(text)?.[1]
      if (out.electron !== undefined && out.chrome !== undefined) break
      // Keep the end of this chunk: a string may straddle two chunks.
      buf.copy(buf, 0, carry + n - OVERLAP, carry + n)
      carry = OVERLAP
      pos += n
    }
  } finally { closeSync(fd) }
  return out
}

/** Files in `dir` that look like the app's executable: large regular files (Electron executables are > 50 MB). */
function executables (dir: string): string[] {
  let entries: string[] = []
  try { entries = readdirSync(dir) } catch { return [] }
  const out: Array<[string, number]> = []
  for (const e of entries) {
    const p = join(dir, e)
    try {
      const st = lstatSync(p)
      if (st.isFile() && st.size > 50 * 1024 * 1024 && !/\.(pak|dat|so|dll|asar|dylib|node|html|txt)$/i.test(e)) out.push([p, st.size])
    } catch {}
  }
  return out.sort((a, b) => b[1] - a[1]).map(([p]) => p)
}

/**
 * The Electron version of the app whose folder is `root` (macOS: the .app folder; elsewhere the folder holding
 * `resources/`). Null if none is found.
 */
export function electronVersion (root: string): ElectronVersion | null {
  // macOS
  for (const plist of [
    join(root, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Versions', 'A', 'Resources', 'Info.plist'),
    join(root, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Resources', 'Info.plist')
  ]) {
    const data = readRegular(plist, root, 1024 * 1024)
    if (data === null) continue
    const v = plistValue(data, 'CFBundleVersion')
    if (v !== undefined && SEMVER.test(v)) return { electron: v, from: 'framework-plist', file: plist }
  }
  // The executable names Chromium too; prefer it when it also names Electron.
  for (const exe of executables(root).slice(0, 3)) {
    const s = scanExecutable(exe)
    if (s.electron !== undefined) return { electron: s.electron, ...(s.chrome !== undefined ? { chrome: s.chrome } : {}), from: 'executable', file: exe }
  }
  const vf = readRegular(join(root, 'version'), root, 1024)
  const v = vf === null ? '' : vf.toString('utf8').trim().replace(/^v/, '')
  if (SEMVER.test(v)) return { electron: v, from: 'version-file', file: join(root, 'version') }
  return null
}
