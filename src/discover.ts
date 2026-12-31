// Installed Electron apps: folders holding Electron's resources (resources/app.asar or resources/app/, macOS
// Contents/Resources/...), under each platform's application folders, a few levels deep (Squirrel installs on Windows
// keep app-<version>/ folders; snaps and flatpaks nest the app under their own folders).
import { existsSync, lstatSync, readdirSync, readlinkSync } from 'node:fs'
import { readRegular } from './safe.js'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { plistValue } from './electron.js'

export interface App {
  /** The app's folder (macOS: the .app folder). */
  root: string
  /** Its resources folder (where app.asar or app/ is). */
  resources: string
  name: string
  /** The app's own version (macOS Info.plist, or the package.json in app.asar / app/), if known. */
  version?: string
  /** The platform the app is built for (a .app: darwin; .exe files next to resources/: win32; else linux). */
  platform: 'darwin' | 'win32' | 'linux'
  /** An AppImage file (root is the file; the app is read inside it). */
  appImage?: true
}

/** The application folders to search on this platform (existing ones only), each with how deep to search it. */
export function applicationFolders (platform: NodeJS.Platform = process.platform, env: Record<string, string | undefined> = process.env, home = homedir()): Array<[string, number]> {
  const list: Array<[string, number]> = platform === 'darwin'
    ? [['/Applications', 2], [join(home, 'Applications'), 2]]
    : platform === 'win32'
      // Squirrel installs: %LOCALAPPDATA%\App\app-1.2.3\resources
      ? [[env.LOCALAPPDATA !== undefined ? join(env.LOCALAPPDATA, 'Programs') : '', 3], [env.LOCALAPPDATA ?? '', 3], [env.ProgramFiles ?? '', 3], [env['ProgramFiles(x86)'] ?? '', 3]]
      // snap: /snap/<name>/<revision>/usr/share/<app>/resources; flatpak: <id>/<arch>/<branch>/<commit>/files/...
      : [['/opt', 3], ['/usr/lib', 2], ['/usr/share', 2], ['/usr/local/lib', 2], ['/snap', 6], ['/var/lib/flatpak/app', 8], [join(home, '.local', 'share', 'flatpak', 'app'), 8], [join(home, '.local', 'lib'), 2], [join(home, 'Applications'), 2]]
  const seen = new Set<string>()
  return list.filter(([d]) => d !== '' && existsSync(d) && !seen.has(d) && seen.add(d) !== undefined)
}

const cmp = (a: string, b: string): number => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 3; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d } return 0 }
const isDir = (p: string): boolean => { try { return lstatSync(p).isDirectory() } catch { return false } }

/** The resources folder of an Electron app at `root`, if it is one. */
export function resourcesOf (root: string): string | null {
  for (const r of [join(root, 'Contents', 'Resources'), join(root, 'resources')]) {
    if (existsSync(join(r, 'app.asar')) || (isDir(join(r, 'app')) && existsSync(join(r, 'app', 'package.json')))) {
      // macOS: an Electron app has the Electron Framework; elsewhere the resources folder sits next to the executable.
      if (r.endsWith(join('Contents', 'Resources')) && !existsSync(join(root, 'Contents', 'Frameworks', 'Electron Framework.framework'))) return null
      return r
    }
  }
  return null
}

/** The Electron apps under `folders` (each with how many folder levels below it are searched). */
export function findApps (folders: Array<[string, number]>, warnings: string[] = []): App[] {
  const out: App[] = []
  const seen = new Set<string>()
  let depth = 0
  const visit = (dir: string, level: number): void => {
    if (level > depth || seen.has(dir)) return
    seen.add(dir)
    const resources = resourcesOf(dir)
    if (resources !== null) { out.push(describe(dir, resources)); return }
    // Inside an .app that is not Electron, or a resources folder: nothing below.
    if (/\.app$/i.test(dir) || basename(dir) === 'resources' || basename(dir) === 'node_modules') return
    let entries: string[] = []
    try { entries = readdirSync(dir) } catch (e) { if (level === 0) warnings.push(`${dir}: not readable (${e instanceof Error ? e.message : String(e)})`); return }
    // snap keeps earlier revisions next to the one "current" points to: only that one is installed.
    let only: string | null = null
    if (entries.includes('current')) { try { if (lstatSync(join(dir, 'current')).isSymbolicLink()) only = basename(readlinkSync(join(dir, 'current'))) } catch {} }
    for (const e of entries.sort()) {
      if (e.startsWith('.')) continue
      if (only !== null && e !== only) continue
      const p = join(dir, e)
      // No symbolic links (snap's current/ is one: the revision folder next to it is searched instead).
      if (isDir(p)) visit(p, level + 1)
    }
  }
  for (const [f, d] of folders) { depth = d; visit(f, 0) }
  // Squirrel installs (Windows) keep app-<version> folders; older ones can remain after an update until the next
  // start: only the newest one per install folder is the app.
  const squirrel = (a: App): [string, string] | null => { const m = /^(.*)[\\/]app-(\d+\.\d+\.\d+)$/.exec(a.root); return m === null ? null : [m[1] as string, m[2] as string] }
  const newest = new Map<string, string>()
  for (const a of out) { const s = squirrel(a); if (s !== null && (newest.get(s[0]) === undefined || cmp(s[1], newest.get(s[0]) as string) > 0)) newest.set(s[0], s[1]) }
  return out.filter((a) => { const s = squirrel(a); return s === null || newest.get(s[0]) === s[1] }).map((a) => { const s = squirrel(a); return s !== null && a.version === undefined ? { ...a, name: basename(s[0]), version: s[1] } : a })
}

function describe (root: string, resources: string): App {
  let name = basename(root).replace(/\.app$/i, '')
  let version: string | undefined
  const plist = readRegular(join(root, 'Contents', 'Info.plist'), root, 1024 * 1024)
  if (plist !== null) {
    name = plistValue(plist, 'CFBundleName') ?? name
    version = plistValue(plist, 'CFBundleShortVersionString')
  }
  let platform: App['platform'] = /\.app$/i.test(root) ? 'darwin' : 'linux'
  if (platform === 'linux') { try { if (readdirSync(root).some((e) => /\.exe$/i.test(e))) platform = 'win32' } catch {} }
  return { root, resources, name, ...(version !== undefined ? { version } : {}), platform }
}
