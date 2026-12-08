import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { bootstrap } from '../state/boot'
import { getSettings } from '../state/settings'
import { useFieldStore } from '../state/store'
import { dismissUpdateNotice } from '../state/updateNotice'
import {
  UPDATE_NOTICE_BASELINE,
  updateReleasesFor,
  type UpdateRelease,
} from './updateContent'

/**
 * A one-time version-difference reminder. It is not part of onboarding: it
 * lists what changed since the 3.1.0 baseline when the running app version has
 * not been acknowledged on this data file yet.
 */
export function UpdateNotice() {
  const open = useFieldStore((state) => state.whatsNewOpen)
  /**
   * Snapshot the notes once. Dismissing marks the version as seen, and the
   * exit animation must keep showing the content that was just read.
   */
  const [releases] = useState<UpdateRelease[]>(() =>
    updateReleasesFor(bootstrap.version, getSettings().lastSeenVersion),
  )
  const close = () => dismissUpdateNotice()

  return (
    <AnimatePresence>
      {open && releases.length > 0 && (
        <motion.div
          className="overlay update-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) close()
          }}
        >
          <motion.div
            className="update-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="update-title"
            initial={{ opacity: 0, y: 16, scale: 0.98, rotate: 0.3 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0 }}
            exit={{ opacity: 0, y: 10, scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          >
            <header className="update-head">
              <div>
                <span className="update-kicker">版本差异提醒</span>
                <h2 id="update-title">Pen {bootstrap.version}</h2>
              </div>
              <button
                type="button"
                className="settings-close"
                onClick={close}
                aria-label="关闭版本更新说明"
              >
                ×
              </button>
            </header>

            <p className="update-intro">
              从 v{UPDATE_NOTICE_BASELINE} 之后累积的版本变化。已确认过的版本不会重复列出，每个版本第一次启动时显示一次。
            </p>

            <div className="update-body">
              {releases.map((release) => (
                <section key={release.version} className="update-release">
                  <div className="update-release-head">
                    <span className="update-version">v{release.version}</span>
                    <strong>{release.title}</strong>
                  </div>
                  <ul>
                    {release.items.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </section>
              ))}
            </div>

            <footer className="update-foot">
              <span className="update-foot-note">
                关闭后只会记住你已经看过这个版本。
              </span>
              <button
                type="button"
                className="paper-btn update-confirm"
                autoFocus
                onClick={close}
              >
                知道了
              </button>
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
