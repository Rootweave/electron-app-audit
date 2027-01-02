# Changelog

## 0.1.1 (2027-01-02)

- Chromium embedded without Electron: CEF (libcef, Chromium Embedded Framework.framework) and QtWebEngine; their
  Chromium version (framework Info.plist, or the library's version strings) and Chrome's security fixes released since.

## 0.1.0 (2026-12-31)

First release.

- Installed Electron apps (macOS, Windows, Linux incl. snaps and flatpaks), their Electron and Chromium version
  (Info.plist, the executable's user agent strings, the version file).
- Security status per Electron version from data/electron-security.json (daily): later releases in the line,
  Chromium updates among them, security fixes named in their release notes, CISA KEV, support status and the fixes
  released since the end of an unsupported line; Electron's own advisories (OSV).
- npm packages in app.asar (read without unpacking) or resources/app/, and inlined ones, with OSV advisories.
- CycloneDX 1.6 output; Squirrel installs (Windows): the newest app-<version> folder only.
- Safe reads of app files (no symbolic links, devices or FIFOs); snaps: only the current revision; pre-releases and
  lines newer than the data; release notes: backported CVEs in any section; Chrome posts: every CVE in an "in the wild"
  sentence.
- Newer app versions from the apps' own update feeds (app-update.yml: github, generic); `--no-update-check`.
- Backported CVEs (also named as Chromium bug ids, mapped through Chrome's release posts) are not counted as missing;
  update feeds: plain version tags only, GitHub names checked, feed files capped at 256 KB, the app's platform; SemVer
  pre-release comparison.
- Binary property lists (macOS Info.plist in bplist00 form).
- AppImages: found in the usual folders and read in place (squashfs 4.0, gzip/zstd): Electron version from the image's
  executable, app.asar (and app.asar.unpacked) inside it.
