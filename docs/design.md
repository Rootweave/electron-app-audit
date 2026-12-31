# Design notes

## Pipeline

1. **Apps** (`discover.ts`): per platform, application folders with a search depth each (snap 6, flatpak 8, others
   2-3). An app is a folder with `resources/app.asar` or `resources/app/package.json` (macOS: `Contents/Resources`
   and the Electron Framework). snap: only the revision `current` points to; Squirrel (Windows): only the newest
   `app-<version>`; the platform an app is built for (`.app`: darwin, `.exe` next to resources: win32, else linux).
   AppImages (`appimage.ts`, `squashfs.ts`): the squashfs 4.0 image after the ELF runtime, read in place (gzip or
   zstd blocks; block sizes and lengths checked) through the same `Source` interface as the file system.
2. **Electron version** (`electron.ts`): macOS framework `Info.plist` (XML or binary, `bplist.ts`); else the
   executable's user agent strings `Electron/x.y.z` and `Chrome/a.b.c.d` (chunked scan with overlap); else the
   `version` file.
3. **Security data** (`scripts/build-data.mjs`, daily `data.yml`; `data/electron-security.json` ships in the package):
   - Electron releases (releases.electronjs.org): date, Chromium, Node per stable release;
   - Electron release notes (GitHub releases): security fixes named per release - CVE/GHSA on security or backport
     lines, `chromium:NNN` bug ids of backports (`scripts/parse-notes.mjs`);
   - Chrome Releases blog (labels "Stable updates" and "Extended Stable updates"; the feed returns ~20 entries per page
     and its next link skips, so it is paged by count): per desktop update its version, CVEs, bug id -> CVE, and the
     CVEs Google says are exploited in the wild;
   - CISA KEV (github.com/cisagov/kev-data; cisa.gov refuses some clients).
   The build time only changes with the content (the workflow commits only real changes).
4. **Status** (`security.ts`): later releases of the installed version's line; named fixes in them (KEV-flagged);
   Chromium CVEs of Chrome updates in the same milestone between the installed Chromium and the line's newest, minus
   fixes the installed release (or earlier ones of its line) name as backported; supported = among the latest three
   majors (or newer than the data); end of life: Chrome fixes released since the line's last release.
5. **Packages** (`packages.ts`, `asar.ts`): `node_modules/**/package.json` in `app.asar` (read in place; unpacked
   files through `safe.ts`) or `resources/app/`; inlined packages via @rootweave/inlined-dependency-audit; OSV.
6. **Update feeds** (`updates.ts`): electron-builder's `app-update.yml` (github: latest release with a plain version
   tag; generic: latest*.yml for the app's platform, 256 KB cap).
7. **Other Chromium embedders** (`embedded.ts`): CEF (`libcef.so`/`libcef.dll`, `Chromium Embedded Framework.framework`) and
   QtWebEngine (`libQt5/6WebEngineCore`): the Chromium version from their binaries, and the Chrome fixes released since it.
8. **Output**: text (top 10 packages per app unless `--all`), JSON, CycloneDX 1.6.

## Counting (exit status, summary)

An app counts when its Electron line is unsupported, when later releases of its line carry Chromium updates or named
fixes, when Electron itself has advisories for its version, or when it ships packages with advisories. Being behind
without any security content does not count.

## Known limits

Chromium counts are an upper bound (browser-only features); patch releases of odd milestones that Chrome published
neither as stable nor extended stable are counted as "Chromium updates" without CVEs. CEF and QtWebEngine builds
backport fixes the tool cannot see; their counts are Chrome fixes since the Chromium version, not proven missing
fixes.
