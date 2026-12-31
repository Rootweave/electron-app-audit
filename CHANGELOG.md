# Changelog

## Unreleased

- Installed Electron apps (macOS, Windows, Linux incl. snaps and flatpaks), their Electron and Chromium version
  (Info.plist, the executable's user agent strings, the version file).
- Security status per Electron version from data/electron-security.json (daily): later releases in the line,
  Chromium updates among them, security fixes named in their release notes, CISA KEV, support status and the fixes
  released since the end of an unsupported line; Electron's own advisories (OSV).
- npm packages in app.asar (read without unpacking) or resources/app/, and inlined ones, with OSV advisories.
- CycloneDX 1.6 output; Squirrel installs (Windows): the newest app-<version> folder only.
