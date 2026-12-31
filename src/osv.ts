// OSV advisories for (npm package, version) pairs: querybatch (500 queries a request), paginated answers asked again.
export type Fetcher = (url: string, init?: { method?: string, body?: string, headers?: Record<string, string> }) => Promise<{ status: number, text: () => Promise<string> }>

/** Advisory ids per "name@version"; null for a pair whose answer could not be read (reported in `errors`). */
export async function osvAdvisories (pairs: Array<{ name: string, version: string }>, fetcher: Fetcher, errors: string[]): Promise<Map<string, string[] | null>> {
  const out = new Map<string, string[] | null>()
  const ask = async (queries: unknown[]): Promise<Array<{ vulns?: Array<{ id: string }>, next_page_token?: string }> | null> => {
    let res
    try {
      res = await fetcher('https://api.osv.dev/v1/querybatch', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ queries }) })
    } catch (e) { errors.push(`OSV: ${e instanceof Error ? e.message : String(e)}`); return null }
    if (res.status !== 200) { errors.push(`OSV: HTTP ${res.status}`); return null }
    let results: unknown
    try { results = (JSON.parse(await res.text()) as { results?: unknown }).results } catch { errors.push('OSV: not JSON'); return null }
    // One result per query, or the answer is not usable (a short answer would read as "no advisories").
    if (!Array.isArray(results) || results.length !== queries.length) { errors.push(`OSV: ${Array.isArray(results) ? results.length : 'no'} results for ${queries.length} queries`); return null }
    return results as Array<{ vulns?: Array<{ id: string }>, next_page_token?: string }>
  }
  // Only plausible npm names and semver versions are asked: OSV reads "" as any version (every advisory of the package),
  // and one huge string can fail a whole batch. The others are reported, not looked up.
  const SEMVER = /^v?\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/
  const NAME = /^(?:@[a-z0-9][\w.~-]*\/)?[a-z0-9_.~-][\w.~-]*$/i
  const valid = (p: { name: string, version: string }): boolean => p.name.length <= 214 && p.version.length <= 256 && NAME.test(p.name) && SEMVER.test(p.version)
  for (const p of pairs) {
    if (valid(p)) continue
    const key = `${p.name}@${p.version}`
    if (!out.has(key)) { out.set(key, null); errors.push(`not looked up (not an npm name and semver version): ${JSON.stringify(key.slice(0, 120))}`) }
  }
  const unique = [...new Map(pairs.filter(valid).map((p) => [`${p.name}@${p.version}`, p])).values()]
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500)
    const queries = chunk.map((p) => ({ package: { name: p.name, ecosystem: 'npm' }, version: p.version }))
    const results = await ask(queries)
    for (let j = 0; j < chunk.length; j++) {
      const key = `${(chunk[j] as { name: string }).name}@${(chunk[j] as { version: string }).version}`
      if (results === null) { out.set(key, null); continue }
      const ids = new Set((results[j]?.vulns ?? []).map((v) => v.id))
      let token = results[j]?.next_page_token
      let failed = false
      for (let page = 0; token && page < 20; page++) {
        const more = await ask([{ ...queries[j], page_token: token }])
        if (more === null) { failed = true; break }
        for (const v of more[0]?.vulns ?? []) ids.add(v.id)
        token = more[0]?.next_page_token
      }
      if (token && !failed) { errors.push(`OSV: more than 20 pages of advisories for ${key}`); failed = true }
      out.set(key, failed ? null : [...ids].sort())
    }
  }
  return out
}

/** fetch with a time limit per request (a stalled connection must not hang the audit; it fails, and the result says
 * the audit is incomplete). */
export const timedFetch: Fetcher = async (url, init) => await (globalThis.fetch as unknown as (u: string, i: object) => Promise<{ status: number, text: () => Promise<string> }>)(url, { ...(init ?? {}), headers: { 'user-agent': 'electron-app-audit', ...(init?.headers ?? {}) }, signal: AbortSignal.timeout(60_000) })
