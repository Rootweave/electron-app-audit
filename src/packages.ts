// The npm packages an Electron app ships: node_modules/**/package.json in app.asar (and app.asar.unpacked), or in an
// unpacked resources/app/ folder; and the app's own package.json (its name and version).
import { existsSync, statSync } from 'node:fs'
import { readRegular } from './safe.js'
import { join } from 'node:path'
import { asarIndex, asarRead, type Source } from './asar.js'
import { packageOf, packageRootOf, shippedPackages, stripBom, type ShippedPackage } from './shipped.js'

export interface AppContents {
  /** The app's own package.json fields, if readable. */
  manifest: { name?: string, productName?: string, version?: string, repository?: unknown }
  shipped: ShippedPackage[]
  /** The app's own code files (outside node_modules: .js, .cjs, .mjs, .map, package.json), for inlined detection. */
  files: Map<string, string>
}

const ROOT = /(?:^|\/)node_modules\/((?:@[^/]+\/)?[^/@][^/]*)\/package\.json$/
const CODE = /\.(c|m)?js(\.map)?$|(^|\/)package\.json$/
const MAX_TOTAL = 256 * 1024 * 1024

export function appContents (resources: string, warnings: string[] = [], withFiles = false, inner?: { label: string, source: Source }): AppContents {
  const asar = inner?.label ?? join(resources, 'app.asar')
  const files = new Map<string, string>()
  let manifest: AppContents['manifest'] = {}
  const parseManifest = (text: string): void => {
    try {
      const m = JSON.parse(stripBom(text)) as Record<string, unknown>
      if (typeof m === 'object' && m !== null) manifest = { ...(typeof m.name === 'string' ? { name: m.name } : {}), ...(typeof m.productName === 'string' ? { productName: m.productName } : {}), ...(typeof m.version === 'string' ? { version: m.version } : {}), ...(m.repository !== undefined ? { repository: m.repository } : {}) }
    } catch {}
  }
  if (inner !== undefined || (existsSync(asar) && statSync(asar).isFile())) {
    const source: string | Source = inner?.source ?? asar
    let index
    try { index = asarIndex(source) } catch (e) { warnings.push(`${asar}: ${e instanceof Error ? e.message : String(e)}`); return { manifest, shipped: [], files } }
    const shipped: ShippedPackage[] = []
    let total = 0
    for (const f of index.files) {
      // Package roots as for unpacked folders (shipped.ts: test/, fixtures/, examples/ are skipped).
      const root = f.path.endsWith('/package.json') && ROOT.test(f.path) ? packageRootOf(f.path) : null
      if (root !== null) {
        const data = asarRead(source, index, f, 4 * 1024 * 1024)
        if (data === null) { warnings.push(`${asar}: ${f.path} not readable`); continue }
        const pkg = packageOf(data.toString('utf8'), root, warnings)
        if (pkg !== null) shipped.push(pkg)
        continue
      }
      if (f.path === 'package.json') { const d = asarRead(source, index, f, 4 * 1024 * 1024); if (d !== null) parseManifest(d.toString('utf8')) }
      if (withFiles && CODE.test(f.path) && !/(^|\/)node_modules\//.test(f.path)) {
        if (total + f.size > MAX_TOTAL) continue
        const d = asarRead(source, index, f)
        if (d === null) { warnings.push(`${asar}: ${f.path} larger than 64 MB or not readable`); continue }
        files.set(f.path, d.toString('utf8'))
        total += f.size
      }
    }
    return { manifest, shipped: shipped.sort((a, b) => (a.path < b.path ? -1 : 1)), files }
  }
  // Unpacked: resources/app/
  const app = join(resources, 'app')
  const pj = readRegular(join(app, 'package.json'), app, 4 * 1024 * 1024)
  if (pj !== null) parseManifest(pj.toString('utf8'))
  return { manifest, shipped: shippedPackages(app, warnings), files }
}
