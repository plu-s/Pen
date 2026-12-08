import { bootstrap } from './boot'
import { getSettings, setLastSeenVersion } from './settings'
import { useFieldStore } from './store'
import { compareVersions, updateReleasesFor } from '../ui/updateContent'

/**
 * Remember the running version as acknowledged. Never move the marker
 * backwards: running an older build on newer data must not make the page
 * reappear when the user upgrades again.
 */
function markUpdateNoticeSeen(version: string): void {
  const lastSeen = getSettings().lastSeenVersion
  if (lastSeen === version) return
  if (lastSeen && compareVersions(version, lastSeen) < 0) return
  setLastSeenVersion(version)
}

/**
 * Decide whether this launch should open the version-difference page. This is
 * deliberately independent of the onboarding guide: it is a reminder of what
 * changed since an earlier app version, so a fresh pasture receives it too.
 * Called once after persistence is initialized.
 */
export function checkForUpdateNotice(): void {
  const version = bootstrap.version
  const settings = getSettings()
  const releases = updateReleasesFor(version, settings.lastSeenVersion)
  if (releases.length === 0) return
  useFieldStore.getState().openWhatsNew()
}

/** Close the page (button, backdrop or Escape) and mark this version seen. */
export function dismissUpdateNotice(): void {
  useFieldStore.getState().closeWhatsNew()
  markUpdateNoticeSeen(bootstrap.version)
}
