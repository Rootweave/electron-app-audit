// Builds data/electron-security.json: per stable Electron release its date, Chromium and Node versions, and the
// security fixes its release notes name ("Security: backported fix for CVE-...", GHSA ids, "Backported fix for
// chromium:NNN"); plus which of those CVEs
// CISA lists as known exploited (KEV). Sources: releases.electronjs.org/releases.json, the GitHub releases of
// electron/electron (release notes; GITHUB_TOKEN or `gh auth token` for the API's rate limit), CISA's KEV feed (github.com/cisagov/kev-data).
// Usage: node scripts/build-data.mjs [OUT]
import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync } from 'node:fs'

const out = process.argv[2] ?? new URL('../data/electron-security.json', import.meta.url).pathname
let token = process.env.GITHUB_TOKEN ?? ''
if (token === '') { try { token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim() } catch {} }
const gh = async (url) => {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch(url, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'electron-app-audit-data', ...(token !== '' ? { authorization: `Bearer ${token}` } : {}) } })
    if (res.status === 200) return await res.json()
    if (res.status === 403 || res.status === 429 || res.status >= 500) { await new Promise((r) => setTimeout(r, 5000 * (attempt + 1))); continue }
    throw new Error(`${url}: HTTP ${res.status}`)
  }
  throw new Error(`${url}: gave up`)
}

const STABLE = /^\d+\.\d+\.\d+$/
const releases = (await (await fetch('https://releases.electronjs.org/releases.json')).json()).filter((r) => STABLE.test(r.version))
// Release notes of every stable release (newest first, 100 per page).
const notes = new Map()
for (let page = 1; page < 100; page++) {
  const batch = await gh(`https://api.github.com/repos/electron/electron/releases?per_page=100&page=${page}`)
  if (!Array.isArray(batch) || batch.length === 0) break
  for (const r of batch) { const v = String(r.tag_name ?? '').replace(/^v/, ''); if (STABLE.test(v)) notes.set(v, String(r.body ?? '')) }
}
// Security fixes: CVE and GHSA ids on lines that say "Security" (or in a "Security" section).
const fixesIn = (body) => {
  const ids = new Set()
  let inSecurity = false
  for (const line of body.split(/\r?\n/)) {
    if (/^#{1,4}\s/.test(line)) inSecurity = /security/i.test(line)
    if (inSecurity || /security/i.test(line)) for (const m of line.matchAll(/\b(CVE-\d{4}-\d{4,7}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\b/g)) ids.add(m[1])
    // Newer notes name Chromium bug ids of backported fixes ("Backported fix for chromium:466192044").
    if (/backport/i.test(line)) for (const m of line.matchAll(/\bchromium:(\d{6,10})\b/g)) ids.add(`chromium:${m[1]}`)
  }
  return [...ids].sort()
}
// CISA's own mirror of the KEV feed (the cisa.gov URL refuses some clients).
const kevFeed = await (await fetch('https://raw.githubusercontent.com/cisagov/kev-data/develop/known_exploited_vulnerabilities.json')).json()
const kevAll = new Set((kevFeed.vulnerabilities ?? []).map((v) => v.cveID))
const rows = releases.map((r) => ({ version: r.version, date: r.date, chrome: r.chrome, node: r.node, ...(notes.has(r.version) ? { fixes: fixesIn(notes.get(r.version)) } : {}) }))
const named = new Set(rows.flatMap((r) => r.fixes ?? []))
const data = {
  built: new Date().toISOString().replace(/\.\d+Z$/, 'Z'),
  sources: ['https://releases.electronjs.org/releases.json', 'https://github.com/electron/electron/releases', 'https://github.com/cisagov/kev-data'],
  releases: rows,
  kev: [...named].filter((id) => kevAll.has(id)).sort()
}
// The build time changes only with the content (the daily workflow commits only real changes).
try {
  const old = JSON.parse(readFileSync(out, 'utf8'))
  if (JSON.stringify({ ...old, built: '' }) === JSON.stringify({ ...data, built: '' })) data.built = old.built
} catch {}
writeFileSync(out, JSON.stringify(data) + '\n')
console.log(`${rows.length} stable releases (${rows.filter((r) => r.fixes !== undefined).length} with release notes, ${rows.filter((r) => (r.fixes ?? []).length > 0).length} naming security fixes; ${named.size} ids, ${data.kev.length} in KEV)`)
