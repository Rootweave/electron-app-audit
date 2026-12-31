# electron-app-audit

Version 0.1.0, the first release: the command-line interface, the JSON
output and the library API may still change.

Desktop apps built on Electron (Slack, Discord, VS Code, Obsidian, Signal,
1Password, Notion, ...) each ship their own Chromium and Node.js. Updating your
browser does not update them; each app has to move to a newer Electron
release, and many lag behind - with Chromium security fixes, some of them for
vulnerabilities exploited in the wild, missing.

electron-app-audit finds the Electron apps installed on a machine and reports
for each one:

- its Electron and Chromium version;
- how many later releases of the same Electron line exist, how many of them
  updated Chromium, and the security fixes their release notes name (CVE,
  GHSA and Chromium bug ids), flagging those CISA lists as exploited in the
  wild (KEV); Chromium CVEs its line has shipped since, not counting those the
  installed release names as backported;
- whether that Electron line is still supported (the latest three major
  lines are), and if not, the security fixes released in supported lines
  since its last release;
- Electron's own advisories for that version (OSV);
- whether a newer version of the app itself is available, from the app's
  own update feed (electron-builder's `app-update.yml`: the GitHub releases
  API, or the generic feed URL the app names - these are contacted by
  default; `--no-update-check` skips it);
- the npm packages the app ships in `app.asar` (and inlines into its code,
  via [inlined-dependency-audit](https://github.com/Rootweave/inlined-dependency-audit)),
  with OSV advisories.

It also finds Chromium embedded without Electron - the Chromium Embedded
Framework (CEF: Spotify, Steam, OBS) and QtWebEngine - and reports their
Chromium version and the Chrome security fixes released since (an upper
bound: there is no release line to compare with). Example: Spotify
1.3.12.2781 for Linux (2026-12-31) embeds CEF with Chromium 156.0.8078.80;
1,338 Chrome security fixes were released after it, one of them for a
vulnerability exploited in the wild.

## Usage

Node.js 22.15 or later. Run it with npx (nothing to install), or install it
globally: `npm install -g @rootweave/electron-app-audit`.

```
npx @rootweave/electron-app-audit                 # the Electron apps installed in the usual places
npx @rootweave/electron-app-audit --path DIR      # an app's folder, or a folder holding apps
npx @rootweave/electron-app-audit --json
npx @rootweave/electron-app-audit --cyclonedx      # CycloneDX 1.6 SBOM (validated against the official schema)
npx @rootweave/electron-app-audit --all            # every package with advisories, every advisory id (text output)
```

The security data (`data/electron-security.json`) is rebuilt daily in this
repository and ships with each release; the report says when it was built.
From a checkout: `npm ci && npm run build`, then `node dist/cli.js`.

Example (Obsidian 1.16.2 for Linux, from its GitHub release, 2026-12-31):

```
obsidian 1.16.2 (/tmp/apps/obsidian-1.16.2)
  Electron 45.3.4 (Chromium 156.0.8078.100), released 2026-11-17
  10 later releases of Electron 45 (newest 45.8.3, Chromium 156.0.8078.159): 6 Chromium updates, 0 named security fixes
  Chromium security fixes its Electron line has and it lacks: 282
```

## Measured (2026-12-31)

The current Linux builds of 19 popular Electron apps (Joplin as an AppImage) (`scripts/fetch-linux-apps.sh`: GitHub releases, vendors'
downloads and apt repositories; `docs/measurements/linux-apps-2026-12-31.jsonl`):

- 4 run an Electron line that is no longer supported (Joplin 3.7.27 on Electron 42.11.18 too): Hyper 3.4.1 (Electron 20.3.6, 6 releases behind its own line
  with 24 named security fixes, 2 of them exploited in the wild; the line ended 2023-02-08, since then 33 fixes for
  vulnerabilities exploited in the wild; 50 Electron advisories), Postman 12.42.3 (Electron 38.8.6; the line ended
  2026-03-10, 7 exploited fixes since) and Logseq 2.0.4 (Electron 42.11.16; the line ended 2026-10-21, 1,338
  Chromium security fixes since, 1 exploited in the wild).
- Chromium security fixes that later releases of the apps' own Electron lines carry, missing in the apps: Mattermost
  6.4.3 (Electron 45.2.1) 420, one of them exploited in the wild; Obsidian 1.16.2 and Bitwarden 2026.11.2 (Electron
  45.3.4 / 45.4.1, Chromium 156.0.8078.100) 282; Element 1.12.38 51; Insomnia 13.5.0 16; Beekeeper Studio 10.
  Ferdium 7.2.3 is 36 releases behind its line (Electron 43.3.0, 12 Electron advisories).
- Of the apps on supported lines, only Signal (45.8.2) and MongoDB Compass (45.8.2) were at most one release
  behind.
- The AppImages of Obsidian (arm64), Bitwarden, Mattermost, Logseq (gzip- and
  zstd-compressed) give the same results as the same apps' other packages.
- 13 ship npm packages with OSV advisories in `app.asar` (Ferdium 65, Signal 1, Beekeeper Studio 54, ...).

## How

- **Apps:** macOS `.app` bundles with the Electron Framework in /Applications
  and ~/Applications; elsewhere folders holding `resources/app.asar` (or
  `resources/app/`) under Program Files, %LOCALAPPDATA% (also Squirrel's
  `app-<version>` folders), /opt, /usr/lib, /usr/share, snaps and flatpaks;
  AppImages, read in place (squashfs) without mounting or unpacking them.
- **Electron version:** macOS: the Electron Framework's `Info.plist` (XML or
  binary);
  elsewhere the `Electron/x.y.z` and `Chrome/...` strings of Electron's
  default user agent in the app's executable (they stay when an app renames
  its executable), else Electron's `version` file.
- **Security data** (`data/electron-security.json`, rebuilt daily): every
  stable Electron release with its Chromium and Node versions
  (releases.electronjs.org), the security fixes named in its release notes
  (GitHub releases of electron/electron), Chrome's desktop security updates
  with their CVEs and the ones Google reports exploited in the wild (Chrome
  Releases blog: stable and extended stable updates), and CISA's KEV catalog.
- **Packages:** `node_modules/**/package.json` inside `app.asar` (read
  without unpacking) or `resources/app/`; OSV querybatch.

## Limits

- Electron's release notes name security fixes for most lines, but from
  Electron 34 to 38 (2025) almost none: those lines took Chromium's security
  updates by moving to newer Chromium patch releases. Chromium CVEs are named
  from Chrome's own desktop security updates (Chrome Releases blog, stable and
  extended stable) when they fall in the app's Chromium milestone between its
  Chromium version and the newest one of its Electron line. Patch releases of
  a milestone that Chrome published neither as stable nor as extended stable
  (odd milestones, after Chrome moved on) are counted as "Chromium updates",
  their CVEs not named.
- Chrome's CVE lists include fixes for browser features Electron apps do
  not contain (address bar, downloads UI, payments, extensions): the Chromium
  counts are an upper bound of what affects a given app. Exploited ones are
  mostly in parts Electron ships: of the 73 Chromium entries in CISA's KEV
  catalog (2026-12-31), 41 are in V8, most others in Blink, Mojo, ANGLE,
  WebRTC or codecs.
- For unsupported lines, fixes released later in supported lines are likely,
  not certain, to affect the old line.
- Apps installed elsewhere are not found unless given with `--path`.
  AppImages are found in ~/Applications, ~/AppImages, ~/.local/bin,
  ~/Downloads, ~/Desktop and /opt (squashfs images compressed with gzip or
  zstd; xz-compressed ones are not read).

Why, who needs it, and what exists today: [docs/why.md](docs/why.md).

This project is developed and maintained by an AI coding agent at Rootweave.
