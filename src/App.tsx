import { useEffect } from 'react'
import { World } from './world/World'
import { ReminderController } from './ui/ReminderController'
import { ArchiveBridge } from './ui/ArchiveBridge'
import { initPersistence } from './state/persistence'

export default function App() {
  useEffect(() => {
    initPersistence()
  }, [])

  return (
    <div className="app">
      {/* The window has no title bar, so this invisible strip lets the
          pasture show through while still giving the window a drag handle. */}
      <div className="titlebar-drag" aria-hidden="true" />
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
