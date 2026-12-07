import { useSyncExternalStore } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  isSoundEnabled,
  subscribeSound,
  toggleSound,
} from '../audio/sound'
import { useFieldStore } from '../state/store'

export function SettingsSheet() {
  const settingsOpen = useFieldStore((state) => state.settingsOpen)
  const helpOpen = useFieldStore((state) => state.helpOpen)
  const closeSettings = useFieldStore((state) => state.closeSettings)
  const openHelp = useFieldStore((state) => state.openHelp)
  const soundOn = useSyncExternalStore(
    subscribeSound,
    isSoundEnabled,
    isSoundEnabled,
  )

  // The manual layers over settings; hide the sheet underneath so the two
  // paper cards never read as one stack.
  const visible = settingsOpen && !helpOpen

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="overlay settings-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeSettings()
          }}
        >
          <motion.div
            className="settings-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="settings-title"
            initial={{ opacity: 0, y: 14, scale: 0.97, rotate: 0.4 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0.25 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
          >
            <header className="settings-head">
              <div>
                <span className="settings-kicker">牧场设置</span>
                <h2 id="settings-title">设置</h2>
              </div>
              <button
                type="button"
                className="settings-close"
                onClick={closeSettings}
                aria-label="关闭设置"
              >
                ×
              </button>
            </header>

            <div className="settings-row">
              <div className="settings-copy">
                <strong>声音</strong>
                <p>牧场里的风声、翻纸与牛马叫声，以及屏幕牛马的冒泡声。开关会被记住；最小化只静音牧场窗口。</p>
              </div>
              <button
                type="button"
                className="settings-switch"
                role="switch"
                aria-checked={soundOn}
                aria-label="声音"
                onClick={() => toggleSound()}
              >
                <span className="settings-switch-track" aria-hidden="true">
                  <span className="settings-switch-knob" />
                </span>
                <span className="settings-switch-label" aria-hidden="true">
                  {soundOn ? '开' : '关'}
                </span>
              </button>
            </div>

            <div className="settings-row">
              <div className="settings-copy">
                <strong>使用指南</strong>
                <p>上手步骤、常用操作与小贴士。</p>
              </div>
              <button
                type="button"
                className="paper-btn settings-help-btn"
                onClick={openHelp}
              >
                打开
              </button>
            </div>

            <footer className="settings-foot">
              声音开关随牧场一起自动保存
            </footer>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
