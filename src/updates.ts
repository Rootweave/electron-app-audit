// The newest version of an app from its own update feed: electron-builder apps ship resources/app-update.yml naming
// it (provider github: the repository's latest release; provider generic: a URL with latest.yml / latest-mac.yml /
// latest-linux.yml). Other providers are not read.
import { join } from 'node:path'
import { timedFetch as defaultFetcher, type Fetcher } from './osv.js'
import { readRegular } from './safe.js'

export interface AppUpdate {
  provider: 'github' | 'generic'
  /** Where the newest version was read. */
  source: string
  latest: string
}

/** The flat "key: value" pairs of app-update.yml (all electron-builder writes). */
export function updateConfig (resources: string): Record<string, string> | null {
  const data = readRegular(join(resources, 'app-update.yml'), resources, 64 * 1024)
  if (data === null) return null
  const out: Record<string, string> = {}
  for (const line of data.toString('utf8').split(/\r?\n/)) {
    const m = /^([A-Za-z][\w-]{0,40}):\s*['"]?([^'"#]{1,500}?)['"]?\s*$/.exec(line)
    if (m !== null) out[m[1] as string] = m[2] as string
  }
  return out
}

const VERSION = /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/

/** The newest version the app's update feed offers; null if there is none or it cannot be read (reason in notes). */
export async function latestAppVersion (resources: string, fetcher: Fetcher, notes: string[], platform: NodeJS.Platform = process.platform, token = process.env.GITHUB_TOKEN ?? '', get?: (url: string, fetcher: Fetcher) => Promise<string | null>): Promise<AppUpdate | null> {
  const c = updateConfig(resources)
  if (c === null) return null
  try {
    // GitHub's naming rules (owner: letters, digits, hyphens; repository: not "." or ".."); not GitHub Enterprise hosts.
    if (c.provider === 'github' && c.host === undefined && /^[A-Za-z0-9-]{1,39}$/.test(c.owner ?? '') && /^[\w.-]{1,100}$/.test(c.repo ?? '') && c.repo !== '.' && c.repo !== '..') {
      const url = `https://api.github.com/repos/${c.owner as string}/${c.repo as string}/releases/latest`
      const res = await fetcher(url, { headers: { accept: 'application/vnd.github+json', ...(token !== '' ? { authorization: `Bearer ${token}` } : {}) } })
      if (res.status !== 200) { notes.push(`${url}: HTTP ${res.status}${res.status === 403 ? ' (GitHub API rate limit; GITHUB_TOKEN raises it)' : ''}`); return null }
      const tag = String((JSON.parse(await res.text()) as { tag_name?: unknown }).tag_name ?? '')
      // Plain version tags only (a monorepo's "cli-v2026.12.1" is another product's release).
      const v = VERSION.exec(tag)?.[1]
      return v === undefined ? null : { provider: 'github', source: url, latest: v }
    }
    if (c.provider === 'generic' && typeof c.url === 'string' && /^https:\/\/[^\s]{1,400}$/.test(c.url)) {
      const file = platform === 'darwin' ? 'latest-mac.yml' : platform === 'win32' ? 'latest.yml' : 'latest-linux.yml'
      const url = `${c.url.replace(/\/+$/, '')}/${c.channel !== undefined && c.channel !== 'latest' && /^[\w-]{1,40}$/.test(c.channel) ? file.replace('latest', c.channel) : file}`
      const body = await (get ?? cappedGet)(url, fetcher)
      if (body === null) { notes.push(`${url}: not read`); return null }
      const v = /^version:\s*['"]?v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)['"]?\s*$/m.exec(body)?.[1]
      return v === undefined ? null : { provider: 'generic', source: url, latest: v }
    }
  } catch (e) { notes.push(`${resources}: update feed not read (${e instanceof Error ? e.message : String(e)})`) }
  return null
}

/** A feed file from an app-chosen URL: at most 256 KB (the default fetch; with an injected fetcher, its text). */
async function cappedGet (url: string, fetcher: Fetcher): Promise<string | null> {
  if (fetcher !== defaultFetcher) { const r = await fetcher(url); return r.status === 200 ? (await r.text()).slice(0, 256 * 1024) : null }
  const res = await fetch(url, { headers: { 'user-agent': 'electron-app-audit' }, signal: AbortSignal.timeout(30_000) })
  if (!res.ok || res.body === null) return null
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > 256 * 1024) { await reader.cancel(); return null }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString('utf8')
}
