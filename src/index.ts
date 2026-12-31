// @rootweave/electron-app-audit: installed Electron apps, their Electron version, the security fixes it lacks, and the
// npm packages they ship. Not released yet; see README.md.
export { asarIndex, asarRead, type AsarFile } from './asar.js'
export { applicationFolders, findApps, resourcesOf, type App } from './discover.js'
export { electronVersion, plistValue, scanExecutable, type ElectronVersion } from './electron.js'
export { appContents, type AppContents } from './packages.js'
export { compareVersions, electronStatus, loadSecurityData, type ElectronStatus, type ReleaseRow, type SecurityData } from './security.js'
export { auditApps, type AppResult, type AuditResult, type PackageFinding } from './audit.js'
export { osvAdvisories, type Fetcher } from './osv.js'
export { toCycloneDX } from './cyclonedx.js'
export { shippedPackages, type ShippedPackage } from './shipped.js'
export { latestAppVersion, updateConfig, type AppUpdate } from './updates.js'
export { appImageFolders, findAppImages, openAppImage, type AppImageApp } from './appimage.js'
export { appImageOffset, SquashFS } from './squashfs.js'
