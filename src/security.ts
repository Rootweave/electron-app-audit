// What an installed Electron version lacks, from data/electron-security.json (scripts/build-data.mjs): the later
// releases of its major line (each may carry Chromium security updates), the security fixes their release notes name
// (CVE, GHSA and Chromium bug ids; KEV = known exploited), and whether its major line still gets releases (Electron
// supports the latest three stable major lines).
import { readFileSync } from 'node:fs'

export interface ReleaseRow { version: string, date: string, chrome?: string, node?: string, fixes?: string[] }
export interface ChromeUpdate { version: string, date: string, cves: string[], wild?: string[], /** Chromium bug id -> CVE. */ bugs?: Record<string, string> }
export interface SecurityData { built: string, releases: ReleaseRow[], chrome?: ChromeUpdate[], kev: string[] }

export interface ElectronStatus {
  electron: string
  /** Known to the data (a stable release). */
  known: boolean
  chrome?: string
  node?: string
  released?: string
  /** The newest release of the same major line, and how many releases came after the installed one. */
  latestInLine?: string
  releasesBehind: number
  /** How many of those later releases moved to a newer Chromium (Chromium's security updates), and the Chromium version
   * of the newest release of the line. */
  chromiumUpdates: number
  latestChrome?: string
  /** Security fixes named in the release notes of those later releases. */
  missingFixes: string[]
  /** Of those, the ones CISA lists as exploited in the wild. */
  missingKev: string[]
  /** Chromium security fixes the app lacks although its Electron line has them: CVEs of Chrome's desktop security
   * updates in the same Chromium milestone, after the app's Chromium version and up to the newest one of its Electron
   * line; and of those, the ones exploited in the wild (Google's release notes or CISA KEV). */
  chromiumMissing: string[]
  chromiumMissingExploited: string[]
  /** Whether the major line is among the latest three (Electron's supported versions). */
  supported: boolean
  /** The version's major line is newer than the data (released after it was built): nothing is known about it. */
  newerThanData?: true
  /** For unsupported lines: the date of the line's last release, and the security fixes named in the supported lines'
   * releases since then (not backported to this line; likely affecting it). */
  endOfLife?: { lastRelease: string, fixesSince: string[], kevSince: string[], chromiumFixesSince: number, chromiumExploitedSince: string[] }
  /** The newest stable release overall. */
  latest: string
}

const STABLE = /^\d+\.\d+\.\d+$/
/** SemVer precedence of x.y.z[-pre] (build metadata ignored); NaN if either is not such a version. */
export const compareVersions = (a: string, b: string): number => {
  const re = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+.*)?$/
  const x = re.exec(a); const y = re.exec(b)
  if (x === null || y === null) return NaN
  for (let i = 1; i <= 3; i++) { const d = Number(x[i]) - Number(y[i]); if (d !== 0) return d }
  const px = x[4]; const py = y[4]
  if (px === undefined || py === undefined) return px === py ? 0 : px === undefined ? 1 : -1
  const ix = px.split('.'); const iy = py.split('.')
  for (let i = 0; i < Math.max(ix.length, iy.length); i++) {
    const u = ix[i]; const v = iy[i]
    if (u === undefined || v === undefined) return u === undefined ? -1 : 1
    const nu = /^\d+$/.test(u); const nv = /^\d+$/.test(v)
    if (nu && nv) { const d = Number(u) - Number(v); if (d !== 0) return d; continue }
    if (nu !== nv) return nu ? -1 : 1
    if (u !== v) return u < v ? -1 : 1
  }
  return 0
}
const majorOf = (v: string): number => Number(v.split('.')[0])
/** Chromium versions: a.b.c.d compared numerically. */
export const compareChrome = (a: string, b: string): number => { const x = a.split('.').map(Number); const y = b.split('.').map(Number); for (let i = 0; i < 4; i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d !== 0) return d } return 0 }
const milestone = (v: string): string => v.split('.')[0] ?? ''

export function loadSecurityData (file: string | URL = new URL('../data/electron-security.json', import.meta.url)): SecurityData {
  return JSON.parse(readFileSync(file, 'utf8')) as SecurityData
}

export function electronStatus (version: string, data: SecurityData, installedChrome?: string): ElectronStatus {
  const stable = data.releases.filter((r) => STABLE.test(r.version)).sort((a, b) => compareVersions(a.version, b.version))
  const kev = new Set(data.kev)
  const latest = (stable[stable.length - 1] as ReleaseRow).version
  const majors = [...new Set(stable.map((r) => majorOf(r.version)))].sort((a, b) => b - a)
  const base = version.split('-')[0] ?? version
  // A pre-release (x.y.z-beta.n) comes before x.y.z: x.y.z itself counts among the later releases.
  const preRelease = base !== version
  const me = preRelease ? undefined : stable.find((r) => r.version === base)
  const major = majorOf(base)
  // Supported: the latest three major lines; a line newer than the data (released after it was built) is too.
  const newerThanData = major > (majors[0] ?? 0)
  const supported = newerThanData || major >= (majors[2] ?? majors[majors.length - 1] ?? 0)
  const line = stable.filter((r) => majorOf(r.version) === major)
  const later = line.filter((r) => (preRelease ? compareVersions(r.version, base) >= 0 : compareVersions(r.version, base) > 0))
  const missing = [...new Set(later.flatMap((r) => r.fixes ?? []))].sort()
  const updates = data.chrome ?? []
  const exploited = new Set([...kev, ...updates.flatMap((u) => u.wild ?? [])])
  const myChrome = installedChrome ?? me?.chrome
  const lineChrome = line.length > 0 ? (line[line.length - 1] as ReleaseRow).chrome : undefined
  // Fixes the installed release already has by backport (named in its own or earlier release notes of the line, as CVE
  // or as Chromium bug id): not missing, whatever its Chromium version says.
  const bugToCve = new Map(updates.flatMap((u) => Object.entries(u.bugs ?? {})))
  const backported = new Set(line.filter((r) => compareVersions(r.version, base) <= 0 && !(preRelease && r.version === base)).flatMap((r) => r.fixes ?? []).map((id) => (id.startsWith('chromium:') ? bugToCve.get(id.slice(9)) ?? id : id)))
  const chromiumMissing = myChrome !== undefined && lineChrome !== undefined
    ? [...new Set(updates.filter((u) => milestone(u.version) === milestone(myChrome) && compareChrome(u.version, myChrome) > 0 && compareChrome(u.version, lineChrome) <= 0).flatMap((u) => u.cves))].filter((id) => !backported.has(id)).sort()
    : []
  const status: ElectronStatus = {
    electron: version,
    known: me !== undefined,
    ...(me?.chrome !== undefined ? { chrome: me.chrome } : {}),
    ...(me?.node !== undefined ? { node: me.node } : {}),
    ...(me !== undefined ? { released: me.date } : {}),
    ...(line.length > 0 ? { latestInLine: (line[line.length - 1] as ReleaseRow).version } : {}),
    releasesBehind: later.length,
    chromiumUpdates: later.filter((r, k) => r.chrome !== undefined && r.chrome !== (k === 0 ? me?.chrome : later[k - 1]?.chrome)).length,
    ...(line.length > 0 && (line[line.length - 1] as ReleaseRow).chrome !== undefined ? { latestChrome: (line[line.length - 1] as ReleaseRow).chrome } : {}),
    missingFixes: missing,
    missingKev: missing.filter((id) => kev.has(id)),
    chromiumMissing,
    chromiumMissingExploited: chromiumMissing.filter((id) => exploited.has(id)),
    supported,
    ...(newerThanData ? { newerThanData: true } : {}),
    latest
  }
  if (!status.supported && line.length > 0) {
    const last = line[line.length - 1] as ReleaseRow
    // Fixes this line received itself (in any of its releases) are not counted again.
    const lineFixes = new Set(line.flatMap((r) => r.fixes ?? []))
    const since = [...new Set(stable.filter((r) => majorOf(r.version) > major && r.date > last.date).flatMap((r) => r.fixes ?? []))].filter((id) => !lineFixes.has(id)).sort()
    // Chrome's security fixes since the line's last release (any milestone): not in this line, likely affecting it.
    const chromeSince = [...new Set(updates.filter((u) => u.date > last.date).flatMap((u) => u.cves))].filter((id) => !chromiumMissing.includes(id))
    status.endOfLife = { lastRelease: last.date, fixesSince: since, kevSince: since.filter((id) => kev.has(id)), chromiumFixesSince: chromeSince.length, chromiumExploitedSince: chromeSince.filter((id) => exploited.has(id)).sort() }
  }
  return status
}
