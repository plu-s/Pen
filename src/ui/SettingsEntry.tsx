import { desktopPlatform } from '../state/boot'
import { useFieldStore } from '../state/store'

/**
 * The window's caption buttons are native (titleBarOverlay on Windows and
 * Linux). On those platforms this entry sits just left of the minimize
 * button; macOS keeps its traffic lights elsewhere, so it anchors flush.
 */
export function SettingsEntry() {
  const openSettings = useFieldStore((state) => state.openSettings)
  const settingsOpen = useFieldStore((state) => state.settingsOpen)
  const helpOpen = useFieldStore((state) => state.helpOpen)

  return (
    <button
      type="button"
      className="settings-entry"
      data-platform={desktopPlatform}
      onClick={openSettings}
      aria-label="设置"
      title="设置"
      aria-haspopup="dialog"
      aria-expanded={settingsOpen || helpOpen}
    >
      <svg
        viewBox="0 0 24 24"
        width="15"
        height="15"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M4 7h16M4 12h16M4 17h16" />
      </svg>
    </button>
  )
}
