// CycloneDX 1.6: one component per installed app (type "application"), with Electron (pkg:npm/electron), its
// Chromium (pkg:generic/chromium) and the npm packages it ships nested; vulnerabilities: Electron's advisories, the
// security fixes later releases of its Electron line carry (named in release notes, and Chromium's from Chrome's
// security updates), and the packages' OSV advisories.
import { randomUUID } from 'node:crypto'
import type { AuditResult } from './audit.js'
import type { ShippedPackage } from './shipped.js'

const purl = (name: string, version: string): string => `pkg:npm/${name.startsWith('@') ? `%40${name.slice(1)}` : name}@${encodeURIComponent(version)}`

export function toCycloneDX (result: AuditResult, shipped: Map<string, ShippedPackage[]>, toolVersion: string): object {
  const vulns = new Map<string, Set<string>>()
  const used = new Set<string>()
  const unique = (ref: string): string => { let r = ref; for (let n = 2; used.has(r); n++) r = `${ref}:${n}`; used.add(r); return r }
  const affect = (id: string, ref: string): void => { const s = vulns.get(id) ?? new Set<string>(); s.add(ref); vulns.set(id, s) }
  const components = result.apps.map((r) => {
    const host = unique(`app:${r.app.root}`)
    const nested: object[] = []
    if (r.electron !== null) {
      const ref = unique(`${host}#electron`)
      nested.push({ type: 'framework', 'bom-ref': ref, name: 'electron', version: r.electron.electron, purl: purl('electron', r.electron.electron) })
      for (const id of r.electronAdvisories) affect(id, ref)
      for (const id of r.status?.missingFixes ?? []) if (/^(CVE|GHSA)-/.test(id)) affect(id, ref)
      const chrome = r.electron.chrome ?? r.status?.chrome
      if (chrome !== undefined) {
        const cref = unique(`${host}#chromium`)
        nested.push({ type: 'library', 'bom-ref': cref, name: 'chromium', version: chrome, purl: `pkg:generic/chromium@${encodeURIComponent(chrome)}` })
        for (const id of r.status?.chromiumMissing ?? []) affect(id, cref)
      }
    }
    const refs = new Map<string, string[]>()
    for (const p of shipped.get(r.app.root) ?? []) {
      const ref = unique(`${host}#${p.path}`)
      refs.set(`${p.name}@${p.version}`, [...(refs.get(`${p.name}@${p.version}`) ?? []), ref])
      nested.push({ type: 'library', 'bom-ref': ref, name: p.name, version: p.version, purl: purl(p.name, p.version), properties: [{ name: 'eaa:path', value: p.path }] })
    }
    for (const f of r.findings) for (const ref of (f.how === 'shipped' ? refs.get(`${f.package}@${f.version}`) : undefined) ?? []) for (const id of f.advisories) affect(id, ref)
    const version = r.app.version ?? r.appVersion
    return { type: 'application', 'bom-ref': host, name: r.appName ?? r.app.name, ...(version !== undefined ? { version } : {}), properties: [{ name: 'eaa:path', value: r.app.root }], ...(nested.length > 0 ? { components: nested } : {}) }
  })
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.6',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: { timestamp: new Date().toISOString(), tools: { components: [{ type: 'application', name: 'electron-app-audit', version: toolVersion }] }, component: { type: 'device', 'bom-ref': 'machine', name: 'installed Electron apps' } },
    components,
    ...(vulns.size > 0 ? { vulnerabilities: [...vulns].map(([id, refs]) => ({ id, source: id.startsWith('GHSA-') ? { name: 'GitHub', url: `https://github.com/advisories/${id}` } : { name: 'NVD', url: `https://nvd.nist.gov/vuln/detail/${id}` }, affects: [...refs].map((ref) => ({ ref })) })) } : {})
  }
}
