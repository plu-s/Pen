import { useEffect } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'

/** Small transient note for blocked pasture actions (full pen budget, no room). */
export function FieldNotice() {
  const notice = useFieldStore((state) => state.notice)
  const dismissNotice = useFieldStore((state) => state.dismissNotice)

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(dismissNotice, 4600)
    return () => window.clearTimeout(timer)
  }, [notice, dismissNotice])

  return (
    <AnimatePresence>
      {notice && (
        <motion.div
          key={notice.id}
          className="field-notice"
          role="status"
          initial={{ opacity: 0, y: 14, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 10, scale: 0.98 }}
          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
          onClick={dismissNotice}
        >
          {notice.message}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
