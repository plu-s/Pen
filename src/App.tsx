import { useEffect } from 'react'
import { World } from './world/World'
import { ReminderController } from './ui/ReminderController'
import { ArchiveBridge } from './ui/ArchiveBridge'
import { SettingsEntry } from './ui/SettingsEntry'
import { initPersistence } from './state/persistence'
import { checkForUpdateNotice } from './state/updateNotice'
import { initSoundBridge } from './audio/sound'
import { desktopApi } from './state/boot'

/** Caption buttons for the undecorated Tauri window. */
function WindowControls() {
  return (
    <div className="window-controls">
      <button
        type="button"
        className="window-control"
        aria-label="最小化"
        title="最小化"
        onClick={() => desktopApi?.minimizeWindow()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path d="M1 5h8" stroke="currentColor" strokeWidth="1.2" />
        </svg>
      </button>
      <button
        type="button"
        className="window-control"
        aria-label="最大化 / 还原"
        title="最大化 / 还原"
        onClick={() => desktopApi?.toggleMaximizeWindow()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <rect
            x="1.2"
            y="1.2"
            width="7.6"
            height="7.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      </button>
      <button
        type="button"
        className="window-control is-close"
        aria-label="关闭"
        title="关闭"
        onClick={() => desktopApi?.closeWindow()}
      >
        <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
          <path
            d="M1 1l8 8M9 1L1 9"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
      </button>
    </div>
  )
}

export default function App() {
  useEffect(() => {
    // Persistence first: acknowledging the version notice should be saved by
    // the same subscription as the rest of the settings.
    initPersistence()
    initSoundBridge()
    checkForUpdateNotice()
  }, [])

  useEffect(() => {
    // The pointer may be over a pinned paper while this window has focus.
    // Report Ctrl from here so the stages can yield the paper to the window
    // below even when the pointer itself never moves. Never preventDefault:
    // Ctrl+F, Ctrl+Enter and copying keep working normally.
    const report = (event: KeyboardEvent) => {
      if (event.key !== 'Control' || event.repeat) return
      desktopApi?.setControlThrough(event.type === 'keydown')
    }
    window.addEventListener('keydown', report, true)
    window.addEventListener('keyup', report, true)
    return () => {
      window.removeEventListener('keydown', report, true)
      window.removeEventListener('keyup', report, true)
    }
  }, [])

  // The drag strip: pointerdown on the strip (outside its no-drag holes)
  // asks the host to start the native window drag.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0) return
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('button, input, textarea, select, a, [data-no-drag]')) {
        return
      }
      if (!target.closest('.titlebar-drag')) return
      event.preventDefault()
      desktopApi?.startWindowDrag()
    }
    window.addEventListener('pointerdown', onPointerDown, true)
    return () => window.removeEventListener('pointerdown', onPointerDown, true)
  }, [])

  return (
    <div className="app">
      {/* The window has no title bar, so this strip doubles as the window
          drag handle. The settings entry carves a no-drag hole in it, and
          the caption buttons sit at its right end. */}
      <div className="titlebar-drag">
        <SettingsEntry />
        <WindowControls />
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
