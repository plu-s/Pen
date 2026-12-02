import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'

export function ConfirmSheet() {
  const confirm = useFieldStore((state) => state.confirm)
  const confirmDelete = useFieldStore((state) => state.confirmDelete)
  const cancelConfirm = useFieldStore((state) => state.cancelConfirm)

  return (
    <AnimatePresence>
      {confirm && (
        <motion.div
          className="overlay confirm-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) cancelConfirm()
          }}
        >
          <motion.div
            className="confirm-sheet"
            role="alertdialog"
            aria-modal="true"
            aria-label={confirm.title}
            initial={{ opacity: 0, y: 16, scale: 0.96, rotate: 0.5 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: 0.35 }}
            exit={{ opacity: 0, y: 10, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
          >
            <span className="confirm-tear" aria-hidden="true" />
            <h2 style={{ fontFamily: '"KaiTi", serif' }}>{confirm.title}</h2>
            <p>{confirm.message}</p>
            <div className="confirm-actions">
              <button
                className="paper-btn"
                autoFocus
                onClick={cancelConfirm}
              >
                {confirm.cancelLabel ?? '再想想'}
              </button>
              <button className="stamp stamp--red" onClick={confirmDelete}>
                {confirm.confirmLabel}
              </button>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
