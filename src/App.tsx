import { useEffect } from 'react'
import { MotionConfig } from 'framer-motion'
import { World } from './world/World'
import { initPersistence } from './state/persistence'

export default function App() {
  useEffect(() => {
    initPersistence()
  }, [])

  return (
    <div className="app">
      {/* "user" honours prefers-reduced-motion for every framer animation
          (journal, sidebar, menus) the same way the CSS layer already does. */}
      <MotionConfig reducedMotion="user">
        <World />
      </MotionConfig>
    </div>
  )
}
