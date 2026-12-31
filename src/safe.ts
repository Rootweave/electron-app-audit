// Reading files from untrusted app folders: regular files only (no symbolic links to elsewhere, devices or FIFOs,
// which could hang the audit or read without end), at most `max` bytes, inside `root`.
import { lstatSync, readFileSync, realpathSync } from 'node:fs'
import { sep } from 'node:path'

export function readRegular (file: string, root: string, max: number): Buffer | null {
  try {
    const st = lstatSync(file)
    if (!st.isFile() || st.size > max) return null
    const real = realpathSync(file)
    const base = realpathSync(root)
    if (real !== base && !real.startsWith(base.endsWith(sep) ? base : base + sep)) return null
    return readFileSync(file)
  } catch { return null }
}
