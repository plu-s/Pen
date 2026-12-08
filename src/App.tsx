import { useEffect } from 'react'
import { World } from './world/World'
import { ReminderController } from './ui/ReminderController'
import { ArchiveBridge } from './ui/ArchiveBridge'
import { SettingsEntry } from './ui/SettingsEntry'
import { initPersistence } from './state/persistence'
import { checkForUpdateNotice } from './state/updateNotice'

export default function App() {
  useEffect(() => {
    // Persistence first: acknowledging the version notice should be saved by
    // the same subscription as the rest of the settings.
    initPersistence()
    checkForUpdateNotice()
  }, [])

  return (
    <div className="app">
      {/* The window has no title bar, so this strip doubles as the window
          drag handle. The settings entry carves a no-drag hole in it, and
          native caption buttons float over its right end. */}
      <div className="titlebar-drag">
        <SettingsEntry />
      </div>
      {/* Motion is part of the product; the app deliberately does not
          downgrade animations when the OS asks for reduced motion. */}
      <World />
      {/* Keeps the reminder clock and publishes snapshots to the
          transparent screen overlay. */}
      <ReminderController />
      {/* Serves the on-screen archive with data and applies its edits. */}
      <ArchiveBridge />
    </div>
  )
}
