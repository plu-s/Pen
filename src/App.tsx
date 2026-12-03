import { useEffect } from 'react'
import { MotionConfig } from 'framer-motion'
import { World } from './world/World'
import { ReminderController } from './ui/ReminderController'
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
      {/* "user" honours prefers-reduced-motion for every framer animation
          (journal, sidebar, menus) the same way the CSS layer already does. */}
      <MotionConfig reducedMotion="user">
        <World />
      </MotionConfig>
      {/* Keeps the reminder clock and publishes snapshots to the
          transparent screen overlay. */}
      <ReminderController />
    </div>
  )
}
