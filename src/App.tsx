import { useEffect } from 'react'
import { MotionConfig } from 'framer-motion'
import { World } from './world/World'
import { useFieldStore } from './state/store'
import { initFileSync } from './state/fileSync'
import { subscribePersistError } from './state/persistStorage'

export default function App() {
  const relayout = useFieldStore((state) => state.relayout)

  useEffect(() => {
    relayout()
  }, [relayout])

  useEffect(() => {
    initFileSync()
    // Best-effort: ask for persistent storage so the browser is less likely
    // to evict localStorage under pressure.
    try {
      navigator.storage?.persist?.().catch(() => undefined)
    } catch {
      // Insecure contexts may not expose storage.persist.
    }

    let lastNotice = 0
    return subscribePersistError(() => {
      const now = Date.now()
      if (now - lastNotice < 30_000) return
      lastNotice = now
      useFieldStore
        .getState()
        .showNotice('浏览器本地存储写入失败，请尽快连接数据文件或检查存储空间')
    })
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
