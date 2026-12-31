// AppImages (Linux): an ELF runtime followed by a squashfs image holding the app (usr/... or the app's files at the
// image root, resources/app.asar). Found in the usual download folders; read in place (squashfs.ts).
import { lstatSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { Source } from './asar.js'
import { scanChunks, type ElectronVersion } from './electron.js'
import { appImageOffset, SquashFS, type SquashEntry } from './squashfs.js'

/** Folders where AppImages are kept (existing ones; searched one level deep). */
export function appImageFolders (home = homedir()): string[] {
  return [join(home, 'Applications'), join(home, 'AppImages'), join(home, '.local', 'bin'), join(home, 'Downloads'), join(home, 'Desktop'), '/opt'].filter((d) => { try { return lstatSync(d).isDirectory() } catch { return false } })
}

/** AppImage files in `folders` (and their subfolders, one level). */
export function findAppImages (folders: string[]): string[] {
  const out: string[] = []
  const look = (dir: string, depth: number): void => {
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch { return }
    for (const e of entries.sort()) {
      const p = join(dir, e)
      let st
      try { st = lstatSync(p) } catch { continue }
      if (st.isFile() && /\.appimage$/i.test(e)) out.push(p)
      else if (st.isDirectory() && depth < 1 && !e.startsWith('.')) look(p, depth + 1)
    }
  }
  for (const f of folders) look(f, 0)
  return out
}

export interface AppImageApp {
  file: string
  name: string
  electron: ElectronVersion | null
  /** The app.asar inside the image, as a Source for asar.ts. */
  asar?: { label: string, source: Source }
}

/** Opens an AppImage: its name (.desktop), Electron version (the largest executable at the image's root) and app.asar. */
export function openAppImage (file: string): { app: AppImageApp, close: () => void } | null {
  const offset = appImageOffset(file)
  if (offset === null) return null
  const fs = new SquashFS(file, offset)
  try { return openedAppImage(file, fs) } catch (e) { fs.close(); throw e }
}

function openedAppImage (file: string, fs: SquashFS): { app: AppImageApp, close: () => void } {
  const entries = fs.list()
  const root = entries.filter((e) => e.type === 'file' && !e.path.includes('/'))
  const desktop = root.find((e) => e.path.endsWith('.desktop'))
  const name = desktop !== undefined && desktop.size < 64 * 1024 ? /^Name=(.{1,200})$/m.exec(fs.readFile(desktop).toString('utf8'))?.[1] ?? basename(file) : basename(file)
  // The executable: the largest file at the root that is not a resource (Electron executables are > 50 MB).
  const exe = root.filter((e) => e.size > 50 * 1024 * 1024 && !/\.(pak|dat|so|html|txt|bin|asar)$/i.test(e.path)).sort((a, b) => b.size - a.size)[0]
  let electron: ElectronVersion | null = null
  if (exe !== undefined) {
    const s = scanChunks((pos, length) => (pos >= exe.size ? null : fs.readFile(exe, pos, length)))
    if (s.electron !== undefined) electron = { electron: s.electron, ...(s.chrome !== undefined ? { chrome: s.chrome } : {}), from: 'executable', file: `${file}:${exe.path}` }
  }
  const asarEntry: SquashEntry | undefined = entries.find((e) => e.type === 'file' && /(^|\/)resources\/app\.asar$/.test(e.path))
  const byPath = new Map(entries.filter((e) => e.type === 'file').map((e) => [e.path, e]))
  const unpacked = (path: string, max: number): Buffer | null => { const e = asarEntry === undefined ? undefined : byPath.get(`${asarEntry.path}.unpacked/${path}`); return e === undefined || e.size > max ? null : fs.readFile(e) }
  const app: AppImageApp = { file, name, electron, ...(asarEntry !== undefined ? { asar: { label: `${file}:${asarEntry.path}`, source: { size: asarEntry.size, read: (o, l) => fs.readFile(asarEntry, o, l), unpacked } } } : {}) }
  return { app, close: () => fs.close() }
}
