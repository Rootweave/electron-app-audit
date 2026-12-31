# Why: auditing the Electron in installed desktop apps

Status: started 2026-12-31; first release 0.1.0 on 2026-12-31.

## Who needs it, how I know

Everyone with Electron desktop apps installed, and the security teams that inventory developer and office machines.
Electron apps embed their own Chromium and Node.js; a browser update does not fix them, and apps move to new Electron
releases on their own schedule.
- CVE-2023-4863 (libwebp, exploited in the wild) and CVE-2025-10585 (V8, CISA KEV): write-ups show people checking
  their Electron apps' versions by hand (dev.to "KEV V8 CVE-2025-10585 hits Electron apps"; gists "Find all apps using
  Electron and their versions").
- Kaspersky's blog on security issues of Electron apps; USENIX Security 2024 (Inspectron) on Electron app security.

## What exists today

- Hand-written scripts and gists that list Electron apps and versions (no advisory data).
- Snyk and OSV list advisories of the npm package `electron` - for developers building apps, not for installed apps,
  and without the Chromium fixes named in release notes.
- Inspectron, Lectricus, Electronegativity: Electron misconfiguration checks (nodeIntegration, contextIsolation), not
  missing security fixes.
- osquery's apps table: installed apps, not their Electron version.
- No packaged tool found that maps installed apps to the Electron security fixes they lack (web search 2026-12-31).

## Advantage

The installed apps' Electron versions (cross-platform discovery and version detection), the security fixes later
releases of the same line carry and whether any is exploited in the wild (KEV), support status, Electron's own
advisories, and the npm packages the apps ship - in one report, JSON for inventories.

## Measured (2026-12-31, docs/measurements/linux-apps-2026-12-31.jsonl)

Current Linux builds of 18 popular Electron apps: 3 on unsupported Electron lines (Hyper 3.4.1 on Electron 20 - line
ended 2023-02, 33 fixes for vulnerabilities exploited in the wild since; Postman 12.42.3 on Electron 38; Logseq 2.0.4 on
Electron 42); apps on supported lines lacking Chromium security fixes their own Electron line already shipped: Mattermost
420 (one exploited in the wild), Obsidian and Bitwarden 282, Element 51, Insomnia 16, Beekeeper Studio 10; 12 of 18 ship
npm packages with OSV advisories in app.asar. The same results for Logseq's macOS build and VS Code's Windows build.
