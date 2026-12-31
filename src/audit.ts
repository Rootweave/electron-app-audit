// Per installed Electron app: its Electron version and what that version lacks (security.ts), Electron's own
// advisories (OSV, npm package "electron"), and the npm packages the app ships in app.asar or inlines into its code,
// with OSV advisories.
import type { App } from './discover.js'
import { electronVersion, type ElectronVersion } from './electron.js'
import { osvAdvisories, timedFetch, type Fetcher } from './osv.js'
import { appContents } from './packages.js'
import { openAppImage } from './appimage.js'
import { compareVersions, electronStatus, loadSecurityData, type ElectronStatus, type SecurityData } from './security.js'
import { latestAppVersion, type AppUpdate } from './updates.js'
import { chromiumFixesAfter, type EmbeddedChromium } from './embedded.js'

export interface PackageFinding { package: string, version: string, how: 'shipped' | 'inlined', path: string, advisories: string[] }
export interface AppResult {
  app: App
  /** The app's version from its package.json when the platform does not say (Windows, Linux). */
  appVersion?: string
  /** The app's name from its package.json (productName, else name), when the platform does not say. */
  appName?: string
  electron: ElectronVersion | null
  status: ElectronStatus | null
  /** Advisories of Electron itself for this version (OSV: npm package "electron"). */
  electronAdvisories: string[]
  shipped: number
  inlined?: number
  findings: PackageFinding[]
  /** The newest version the app's own update feed offers (electron-builder's app-update.yml), and whether it is newer
   * than the installed one. */
  update?: AppUpdate & { newer: boolean }
}
export interface EmbeddedResult extends EmbeddedChromium { fixesAfter?: { fixes: number, exploited: string[], newestChrome?: string } }
export interface AuditResult { apps: AppResult[], /** Chromium embedded without Electron (CEF, QtWebEngine). */ embedded: EmbeddedResult[], dataBuilt: string, warnings: string[], notes: string[], incomplete: boolean }

type Detect = { detectInlined: (manifest: object, files: Map<string, string>) => Array<{ name: string, version: string | null, evidence: Array<{ file: string }> }> }
const loadDetection = async (): Promise<Detect | null> => { try { return (await import('@rootweave/inlined-dependency-audit' as string)) as Detect } catch { return null } }

export async function auditApps (apps: App[], options: { fetch?: Fetcher, data?: SecurityData, detection?: Detect | null, updates?: boolean, embedded?: EmbeddedChromium[] } = {}): Promise<AuditResult> {
  const fetcher = options.fetch ?? timedFetch
  const data = options.data ?? loadSecurityData()
  const detection = options.detection === undefined ? await loadDetection() : options.detection
  const warnings: string[] = []
  const errors: string[] = []
  const rows = apps.map((app) => {
    let electron: ElectronVersion | null = null
    let contents
    if (app.appImage === true) {
      // Read inside the image (squashfs), closed again right after.
      let opened: ReturnType<typeof openAppImage> = null
      try { opened = openAppImage(app.root) } catch (e) { warnings.push(`${app.root}: ${e instanceof Error ? e.message : String(e)}`) }
      try {
        electron = opened?.app.electron ?? null
        contents = opened?.app.asar !== undefined ? appContents('', warnings, detection !== null, opened.app.asar) : { manifest: {}, shipped: [], files: new Map<string, string>() }
        if (opened !== null && opened.app.name !== app.name) app = { ...app, name: opened.app.name }
      } catch (e) {
        // A damaged image: a warning for this app; the others are audited.
        warnings.push(`${app.root}: ${e instanceof Error ? e.message : String(e)}`)
        contents ??= { manifest: {}, shipped: [], files: new Map<string, string>() }
      } finally { opened?.close() }
    } else {
      electron = electronVersion(app.root)
      contents = appContents(app.resources, warnings, detection !== null)
    }
    if (electron === null) warnings.push(`${app.root}: Electron version not found`)
    const inlined = detection === null ? [] : detection.detectInlined({ name: contents.manifest.name ?? app.name, version: contents.manifest.version ?? '0.0.0' }, contents.files).filter((i) => i.version !== null)
    return { app, electron, contents, inlined }
  })
  const pairs = rows.flatMap((r) => [
    ...(r.electron !== null ? [{ name: 'electron', version: r.electron.electron }] : []),
    ...r.contents.shipped.map((p) => ({ name: p.name, version: p.version })),
    ...r.inlined.map((i) => ({ name: i.name, version: i.version as string }))
  ])
  const adv = await osvAdvisories(pairs, fetcher, errors)
  const ids = (name: string, version: string): string[] => adv.get(`${name}@${version}`) ?? []
  const results: AppResult[] = rows.map(({ app, electron, contents, inlined }) => {
    const findings: PackageFinding[] = [
      ...contents.shipped.flatMap((p) => { const a = ids(p.name, p.version); return a.length > 0 ? [{ package: p.name, version: p.version, how: 'shipped' as const, path: p.path, advisories: a }] : [] }),
      ...inlined.flatMap((i) => { const a = ids(i.name, i.version as string); return a.length > 0 ? [{ package: i.name, version: i.version as string, how: 'inlined' as const, path: i.evidence[0]?.file ?? '', advisories: a }] : [] })
    ]
    return {
      app,
      ...(app.version === undefined && contents.manifest.version !== undefined ? { appVersion: contents.manifest.version } : {}),
      ...(!app.root.endsWith('.app') && app.appImage !== true && (contents.manifest.productName ?? contents.manifest.name) !== undefined ? { appName: contents.manifest.productName ?? contents.manifest.name } : {}),
      electron,
      status: electron !== null ? electronStatus(electron.electron, data, electron.chrome) : null,
      electronAdvisories: electron !== null ? ids('electron', electron.electron) : [],
      shipped: contents.shipped.length,
      ...(detection !== null ? { inlined: inlined.length } : {}),
      findings
    }
  })
  // The apps' own update feeds: is a newer version of the app available?
  const notes: string[] = []
  if (options.updates !== false) {
    for (const r of results) {
      const u = r.app.appImage === true ? null : await latestAppVersion(r.app.resources, fetcher, notes, r.app.platform)
      const installed = r.app.version ?? r.appVersion
      const order = u === null || installed === undefined ? NaN : compareVersions(u.latest, installed)
      // Only versions that compare (odd version strings: no claim).
      if (u !== null && !Number.isNaN(order)) r.update = { ...u, newer: order > 0 }
    }
  }
  // Chromium embedded without Electron (not inside an Electron app found above).
  const electronRoots = new Set(apps.map((a) => a.root))
  const embedded: EmbeddedResult[] = (options.embedded ?? []).filter((e) => !electronRoots.has(e.root)).map((e) => ({ ...e, ...(e.chromium !== null ? { fixesAfter: chromiumFixesAfter(e.chromium, data) } : {}) }))
  return { apps: results, embedded, dataBuilt: data.built, warnings: [...warnings, ...errors], notes, incomplete: errors.length > 0 }
}
