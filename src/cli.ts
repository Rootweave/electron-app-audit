#!/usr/bin/env node
// electron-app-audit: the Electron apps installed on this machine (or in --path folders): Electron version, the
// security fixes it lacks, and the npm packages they ship with OSV advisories (see HELP).
import { existsSync, readFileSync, statSync } from 'node:fs'
import { basename } from 'node:path'
import { appContents, appImageFolders, applicationFolders, auditApps, findAppImages, findApps, findEmbeddedChromium, openAppImage, toCycloneDX, type AppResult } from './index.js'

const clean = (s: string): string => s.replace(/[\u0000-\u0008\u000a-\u001f\u007f-\u009f]/g, '?')
const say = (s: string): void => { console.log(clean(s)) }
const warn = (s: string): void => { console.error(clean(s)) }

const HELP = `Usage: electron-app-audit [--path DIR]... [--json | --cyclonedx] [--all]

Finds the Electron apps installed on this machine (macOS /Applications,
Windows Program Files and %LOCALAPPDATA%, Linux /opt, /usr/lib, /usr/share,
snaps, flatpaks), and reports for each: its Electron and Chromium version,
the security fixes later releases of that Electron line carry (and which are
exploited in the wild, CISA KEV), whether the line is still supported, and
the npm packages the app ships with OSV advisories.

Options:
  --path DIR   look for Electron apps in DIR (the app's folder, a folder
               holding apps, or an AppImage file) instead of the usual
               places; may be repeated
  --json       JSON output
  --all        list every npm package with advisories (default: the 10 with
               the most per app)
  --no-update-check
               do not ask the apps' update feeds for newer versions
  --cyclonedx  CycloneDX 1.6 SBOM: apps with Electron, Chromium and their npm
               packages nested, and their vulnerabilities
  --version    print the version
  --help       print this help

Exit status: 0 nothing found, 1 an app runs an unsupported Electron, lacks
security updates of its Electron line or ships packages with advisories,
2 incomplete or wrong usage.`

// What counts (exit status, summary): an unsupported line, later releases of the line that carry Chromium updates or
// named security fixes, Electron advisories, packages with advisories.
export const counts = (r: AppResult): boolean => (r.status !== null && (!r.status.supported || (r.status.releasesBehind > 0 && (r.status.chromiumUpdates > 0 || r.status.missingFixes.length > 0 || r.status.chromiumMissing.length > 0)))) || r.electronAdvisories.length > 0 || r.findings.length > 0

async function main (argv: string[]): Promise<number> {
  const paths: string[] = []
  let json = false
  let cyclonedx = false
  let updates = true
  let all = false
  for (let k = 0; k < argv.length; k++) {
    const a = argv[k] as string
    if (a === '--help' || a === '-h') { console.log(HELP); return 0 }
    if (a === '--version') { try { console.log(String((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown }).version)) } catch { console.log('unknown') } return 0 }
    if (a === '--json') { json = true; continue }
    if (a === '--cyclonedx') { cyclonedx = true; continue }
    if (a === '--no-update-check') { updates = false; continue }
    if (a === '--all') { all = true; continue }
    if (a === '--path') { const v = argv[k + 1]; if (v === undefined || v.startsWith('--')) { warn('electron-app-audit: --path needs a folder'); return 2 } if (!existsSync(v)) { warn(`electron-app-audit: no folder ${v}`); return 2 } paths.push(v); k++; continue }
    warn(`electron-app-audit: unknown argument ${a} (see --help)`)
    return 2
  }
  const warnings: string[] = []
  const apps = findApps(paths.length > 0 ? paths.filter((p) => !/\.appimage$/i.test(p)).map((p): [string, number] => [p, 4]) : applicationFolders(), warnings)
  // AppImages (Linux): in the given folders, or the usual download folders.
  // --path may also name an AppImage file itself.
  const files = paths.filter((p) => /\.appimage$/i.test(p) && statSync(p).isFile())
  const folders = paths.filter((p) => !files.includes(p))
  if (paths.length > 0 || process.platform === 'linux') for (const file of [...files, ...findAppImages(paths.length > 0 ? folders : appImageFolders())]) apps.push({ root: file, resources: '', name: basename(file), platform: 'linux', appImage: true })
  // Chromium embedded without Electron (CEF, QtWebEngine), in the same places.
  const embedded = findEmbeddedChromium(paths.length > 0 ? paths.filter((p) => !/\.appimage$/i.test(p)).map((p): [string, number] => [p, 4]) : applicationFolders())
  const result = await auditApps(apps, { updates, embedded })
  for (const w of [...warnings, ...result.warnings]) warn(`warning: ${w}`)
  if (cyclonedx) {
    let version = '0.0.0'
    try { version = String((JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { version?: unknown }).version ?? version) } catch {}
    const shippedOf = (a: typeof apps[number]): ReturnType<typeof appContents>['shipped'] => {
      if (a.appImage !== true) return appContents(a.resources).shipped
      // A damaged image (already a warning of the audit): no packages listed.
      let o: ReturnType<typeof openAppImage> = null
      try { o = openAppImage(a.root); return o?.app.asar !== undefined ? appContents('', [], false, o.app.asar).shipped : [] } catch { return [] } finally { o?.close() }
    }
    console.log(JSON.stringify(toCycloneDX(result, new Map(apps.map((a) => [a.root, shippedOf(a)])), version), null, 1))
    return result.incomplete ? 2 : result.apps.some(counts) ? 1 : 0
  }
  if (json) { console.log(JSON.stringify(result, null, 1)); return result.incomplete ? 2 : result.apps.some(counts) ? 1 : 0 }
  for (const r of result.apps) {
    const v = r.app.version ?? r.appVersion
    say(`${r.appName ?? r.app.name}${v !== undefined ? ` ${v}` : ''} (${r.app.root})`)
    if (r.electron === null || r.status === null) { say('  Electron version: not found'); continue }
    const s = r.status
    if (s.newerThanData === true) say(`  Electron ${s.electron}: a line newer than the security data (built ${result.dataBuilt.slice(0, 10)}): a pre-release, or released since; nothing is known about it`)
    say(`  Electron ${s.electron}${r.electron.chrome ?? s.chrome ? ` (Chromium ${r.electron.chrome ?? s.chrome ?? ''})` : ''}${s.released !== undefined ? `, released ${s.released}` : s.known ? '' : ' (not a known stable release)'}`)
    if (s.releasesBehind > 0) say(`  ${s.releasesBehind} later release${s.releasesBehind === 1 ? '' : 's'} of Electron ${s.electron.split('.')[0]} (newest ${s.latestInLine ?? ''}${s.latestChrome !== undefined ? `, Chromium ${s.latestChrome}` : ''}): ${s.chromiumUpdates} Chromium update${s.chromiumUpdates === 1 ? '' : 's'}, ${s.missingFixes.length} named security fix${s.missingFixes.length === 1 ? '' : 'es'}${s.missingKev.length > 0 ? `, exploited in the wild: ${s.missingKev.join(', ')}` : ''}`)
    if (s.chromiumMissing.length > 0) say(`  Chromium security fixes its Electron line has and it lacks: ${s.chromiumMissing.length}${s.chromiumMissingExploited.length > 0 ? `, exploited in the wild: ${s.chromiumMissingExploited.join(', ')}` : ''}`)
    if (s.endOfLife !== undefined) say(`  Electron ${s.electron.split('.')[0]} is no longer supported (last release ${s.endOfLife.lastRelease}); since then ${s.endOfLife.fixesSince.length} named security fixes in supported lines and ${s.endOfLife.chromiumFixesSince} Chromium security fixes${[...new Set([...s.endOfLife.kevSince, ...s.endOfLife.chromiumExploitedSince])].length > 0 ? `; exploited in the wild: ${[...new Set([...s.endOfLife.kevSince, ...s.endOfLife.chromiumExploitedSince])].sort().join(', ')}` : ''}`)
    if (r.electronAdvisories.length > 0) say(`  Electron advisories: ${r.electronAdvisories.join(', ')}`)
    if (r.update?.newer === true) say(`  A newer version of the app is available: ${r.update.latest} (its update feed; whether it moved to a newer Electron is not known until installed)`)
    // The packages with the most advisories first; at most 10 per app unless --all.
    const sorted = [...r.findings].sort((a, b) => b.advisories.length - a.advisories.length || (a.package < b.package ? -1 : 1))
    const shown = all ? sorted : sorted.slice(0, 10)
    if (sorted.length > shown.length) say(`  npm packages with advisories: ${sorted.length} (the ${shown.length} with the most below; --all lists every one)`)
    const ids = (list: string[]): string => (all || list.length <= 6 ? list.join(', ') : `${list.slice(0, 6).join(', ')}, ... (${list.length} advisories)`)
    for (const f of shown) say(`  ${f.package}@${f.version} (${f.how === 'inlined' ? `inlined in ${f.path}` : f.path}): ${ids(f.advisories)}`)
  }
  for (const e of result.embedded) {
    say(`${basename(e.root)} (${e.root}): ${e.kind === 'cef' ? 'Chromium Embedded Framework' : 'QtWebEngine'}, Chromium ${e.chromium ?? 'version not found'}`)
    if (e.fixesAfter !== undefined && e.fixesAfter.fixes > 0) say(`  Chrome security fixes released after this Chromium: ${e.fixesAfter.fixes} (some concern parts it may not use)${e.fixesAfter.exploited.length > 0 ? `; exploited in the wild: ${e.fixesAfter.exploited.join(', ')}` : ''}`)
  }
  say(`${result.apps.length} Electron app${result.apps.length === 1 ? '' : 's'}${result.embedded.length > 0 ? ` and ${result.embedded.length} other embedded Chromium` : ''}; ${result.apps.filter(counts).length} run an unsupported Electron, lack security updates of their Electron line, or ship packages with advisories. Electron data built ${result.dataBuilt.slice(0, 10)}.`)
  return result.incomplete ? 2 : result.apps.some(counts) || result.embedded.some((e) => (e.fixesAfter?.fixes ?? 0) > 0) ? 1 : 0
}

main(process.argv.slice(2)).then((code) => { process.exitCode = code }, (e) => { warn(`electron-app-audit: ${e instanceof Error ? e.message : String(e)}`); process.exitCode = 2 })
