// The npm packages an extension ships: every node_modules folder anywhere in it (also server/node_modules and
// client/node_modules of language-server extensions), nested and scoped, by their package.json name and version. An
// extension folder is untrusted input: symbolic links are never followed, the walk is capped, and package roots inside
// tests and fixtures are not counted.

import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export interface ShippedPackage { name: string, version: string, path: string }

// Folders whose node_modules are test data, not shipped code.
const SKIP = /^(?:test|tests|__tests__|fixtures?|__fixtures__|examples?)$/
const NAME = /^(?:@[a-z0-9][a-z0-9._~-]*\/)?[a-z0-9][a-z0-9._~-]*$/i

/** The text of a JSON file without a UTF-8 byte order mark. */
export const stripBom = (text: string): string => (text.charCodeAt(0) === 0xfeff ? text.slice(1) : text)

/** A package root path ("a/node_modules/@s/x/package.json" -> "a/node_modules/@s/x"), or null. */
export function packageRootOf (path: string): string | null {
  const parts = path.split('/')
  if (parts.pop() !== 'package.json') return null
  const nm = parts.lastIndexOf('node_modules')
  if (nm < 0) return null
  const rest = parts.slice(nm + 1)
  const isPkg = (rest.length === 1 && !rest[0]?.startsWith('@')) || (rest.length === 2 && rest[0]?.startsWith('@') === true)
  if (!isPkg || parts.some((p) => SKIP.test(p))) return null
  return parts.join('/')
}

/** Parses a package.json of a package root; null (and a warning) if it has no valid name and version. */
export function packageOf (text: string, path: string, warnings: string[]): ShippedPackage | null {
  let m: { name?: unknown, version?: unknown }
  try { m = JSON.parse(stripBom(text)) } catch { warnings.push(`${path}/package.json: not JSON`); return null }
  if (typeof m !== 'object' || m === null || typeof m.name !== 'string' || typeof m.version !== 'string' || !NAME.test(m.name)) {
    warnings.push(`${path}/package.json: no valid name and version`)
    return null
  }
  return { name: m.name, version: m.version, path }
}

export function shippedPackages (extensionPath: string, warnings: string[] = [], limits: { maxDirs?: number, maxDepth?: number } = {}): ShippedPackage[] {
  const out: ShippedPackage[] = []
  const maxDirs = limits.maxDirs ?? 200_000
  const maxDepth = limits.maxDepth ?? 40
  let dirs = 0
  const walk = (dir: string, depth: number): void => {
    if (depth > maxDepth) { warnings.push(`${dir}: deeper than ${maxDepth} levels; not read`); return }
    if (++dirs > maxDirs) { if (dirs === maxDirs + 1) warnings.push(`${extensionPath}: more than ${maxDirs} folders; the rest not read`); return }
    let entries: string[]
    try { entries = readdirSync(dir) } catch (e) { warnings.push(`${dir}: not readable (${e instanceof Error ? e.message : String(e)})`); return }
    for (const e of entries.sort()) {
      const p = join(dir, e)
      let st
      try { st = lstatSync(p) } catch { continue }
      if (st.isSymbolicLink()) continue
      const rel = relative(extensionPath, p).split(sep).join('/')
      if (st.isFile() && e === 'package.json') {
        const root = packageRootOf(rel)
        if (root !== null && st.size <= 4 * 1024 * 1024) {
          let text: string
          try { text = readFileSync(p, 'utf8') } catch (err) { warnings.push(`${p}: not readable (${err instanceof Error ? err.message : String(err)})`); continue }
          const pkg = packageOf(text, root, warnings)
          if (pkg !== null) out.push(pkg)
        }
        continue
      }
      if (st.isDirectory() && !SKIP.test(e)) walk(p, depth + 1)
    }
  }
  walk(extensionPath, 0)
  return out.sort((a, b) => (a.path < b.path ? -1 : 1))
}
