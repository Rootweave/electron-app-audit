// Parsing of Electron release notes and Chrome release posts (used by build-data.mjs; tested in test/).

// Security fixes: CVE and GHSA ids on lines that say "Security" (or in a "Security" section).
export const fixesIn = (body) => {
  const ids = new Set()
  let inSecurity = false
  for (const line of body.split(/\r?\n/)) {
    if (/^#{1,4}\s/.test(line)) inSecurity = /security/i.test(line)
    // Security sections and lines, and "Backported fix for CVE-..." lines anywhere (also under "Fixes"); not reverts.
    if (/\brevert/i.test(line)) continue
    if (inSecurity || /security|backport/i.test(line)) for (const m of line.matchAll(/\b(CVE-\d{4}-\d{4,7}|GHSA(?:-[23456789cfghjmpqrvwx]{4}){3})\b/g)) ids.add(m[1])
    // Newer notes name Chromium bug ids of backported fixes ("Backported fix for chromium:466192044").
    if (/backport/i.test(line)) for (const m of line.matchAll(/\bchromium:(\d{6,10})\b/g)) ids.add(`chromium:${m[1]}`)
  }
  return [...ids].sort()
}

// Every CVE id in a sentence that says "in the wild" ("an exploit for X exists", "exploits for X and Y exist",
// "knowledge of X exists in the wild").
export const wildIn = (text) => [...new Set(text.split(/(?<=[.!?])\s+/).filter((sentence) => /in the wild/i.test(sentence)).flatMap((sentence) => [...sentence.matchAll(/\bCVE-\d{4}-\d{4,7}\b/g)].map((m) => m[0])))].sort()

// Chromium bug id -> CVE in a Chrome release post ("[$5000][ 589815779 ] Critical CVE-2026-155242: ...").
export const bugsIn = (text) => {
  const out = {}
  for (const m of text.matchAll(/\[\s*(\d{6,10})\s*\]\s{0,20}(?:Critical|High|Medium|Low|TBD)?\s{0,20}(CVE-\d{4}-\d{4,7})/g)) out[m[1]] = m[2]
  return out
}
