// ASAR archives (Electron's app.asar): a header (Chromium pickle: [4: 4][4: header pickle size][4: payload size]
// [4: JSON length][JSON]) followed by the files' contents; each file's offset is relative to the end of the header.
// Files marked "unpacked" live next to the archive in app.asar.unpacked/. Read without unpacking anything.
import { closeSync, fstatSync, openSync, readFileSync, readSync } from 'node:fs'
import { join } from 'node:path'

export interface AsarFile { path: string, size: number, offset: number, unpacked: boolean }

type Entry = { files?: Record<string, Entry>, offset?: unknown, size?: unknown, unpacked?: unknown, link?: unknown }

/** At most this much header JSON (real apps: a few MB). */
const MAX_HEADER = 64 * 1024 * 1024

/** The files listed in an ASAR archive's header (symbolic links are skipped), and where its contents start. */
export function asarIndex (archive: string): { files: AsarFile[], base: number } {
  const fd = openSync(archive, 'r')
  try {
    const size = fstatSync(fd).size
    const head = Buffer.alloc(16)
    if (readSync(fd, head, 0, 16, 0) !== 16) throw new Error('not an asar archive (too short)')
    if (head.readUInt32LE(0) !== 4) throw new Error('not an asar archive')
    const headerPickle = head.readUInt32LE(4)
    const jsonLength = head.readUInt32LE(12)
    if (jsonLength > MAX_HEADER || 16 + jsonLength > size || headerPickle < jsonLength + 8) throw new Error('not an asar archive (header size)')
    const json = Buffer.alloc(jsonLength)
    readSync(fd, json, 0, jsonLength, 16)
    let root: Entry
    try { root = JSON.parse(json.toString('utf8')) as Entry } catch { throw new Error('not an asar archive (header is not JSON)') }
    const base = 8 + headerPickle
    const files: AsarFile[] = []
    const walk = (entry: Entry, prefix: string, depth: number): void => {
      if (depth > 64 || typeof entry.files !== 'object' || entry.files === null) return
      for (const [name, child] of Object.entries(entry.files)) {
        // Names are path segments: nothing that could step out of the archive.
        if (name === '' || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) continue
        const path = prefix === '' ? name : `${prefix}/${name}`
        if (typeof child !== 'object' || child === null) continue
        if (child.files !== undefined) { walk(child, path, depth + 1); continue }
        if (child.link !== undefined) continue
        const fileSize = typeof child.size === 'number' && Number.isSafeInteger(child.size) && child.size >= 0 ? child.size : -1
        const offset = typeof child.offset === 'string' && /^\d{1,15}$/.test(child.offset) ? Number(child.offset) : -1
        if (fileSize < 0 || (child.unpacked !== true && offset < 0)) continue
        files.push({ path, size: fileSize, offset, unpacked: child.unpacked === true })
      }
    }
    walk(root, '', 0)
    return { files, base }
  } finally { closeSync(fd) }
}

/** A file's contents from the archive (or from app.asar.unpacked/); null if it lies outside the archive or is larger
 * than `max`. */
export function asarRead (archive: string, index: { base: number }, file: AsarFile, max = 64 * 1024 * 1024): Buffer | null {
  if (file.size > max) return null
  if (file.unpacked) {
    try { const b = readFileSync(join(`${archive}.unpacked`, ...file.path.split('/'))); return b.length > max ? null : b } catch { return null }
  }
  const fd = openSync(archive, 'r')
  try {
    const total = fstatSync(fd).size
    const start = index.base + file.offset
    if (start + file.size > total) return null
    const out = Buffer.alloc(file.size)
    readSync(fd, out, 0, file.size, start)
    return out
  } finally { closeSync(fd) }
}
