import { useEffect, useLayoutEffect, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'
import { clamp } from '../lib/random'
import { MAX_PEN_RADIUS } from '../world/geometry'

export function PenMenu() {
  const pens = useFieldStore((state) => state.pens)
  const penMenuId = useFieldStore((state) => state.penMenuId)
  const grazingPenIds = useFieldStore((state) => state.grazingPenIds)
  const setPenMenu = useFieldStore((state) => state.setPenMenu)
  const setEditingPen = useFieldStore((state) => state.setEditingPen)
  const expandPen = useFieldStore((state) => state.expandPen)
  const togglePenGrazing = useFieldStore((state) => state.togglePenGrazing)
  const requestDeletePen = useFieldStore((state) => state.requestDeletePen)

  const pen = penMenuId
    ? (pens.find((item) => item.id === penMenuId) ?? null)
    : null
  const grazing = pen ? grazingPenIds.includes(pen.id) : false
  const [position, setPosition] = useState({ left: 0, top: 0 })

  useLayoutEffect(() => {
    if (!penMenuId) return
    const sign = document.querySelector(
      `[data-sign-pen-id="${penMenuId}"]`,
    )
    if (!sign) return
    const rect = sign.getBoundingClientRect()
    const width = 168
    setPosition({
      left: clamp(
        rect.left + rect.width / 2 - width / 2,
        14,
        window.innerWidth - width - 14,
      ),
      top: Math.min(rect.bottom + 12, window.innerHeight - 200),
    })
  }, [penMenuId])

  useEffect(() => {
    if (!penMenuId) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target) return
      if (
        target.closest('.pen-menu') ||
        target.closest('.pen-sign') ||
        target.closest('.sign-editor')
      ) {
        return
      }
      setPenMenu(null)
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [penMenuId, setPenMenu])

  return (
    <AnimatePresence>
      {pen && (
        <motion.div
          key={pen.id}
          className="pen-menu"
          style={{ left: position.left, top: position.top }}
          initial={{ opacity: 0, y: -6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 480, damping: 34 }}
        >
          <span className="pen-menu-rope" aria-hidden="true" />
          <button onClick={() => setEditingPen(pen.id)}>改个名字</button>
          <button
            disabled={!grazing && pen.animals.length === 0}
            onClick={() => togglePenGrazing(pen.id)}
          >
            {grazing
              ? '赶回牛马圈'
              : pen.animals.length === 0
                ? '圈里没有牛马'
                : '放出去吃草'}
          </button>
          <button
            disabled={pen.radius >= MAX_PEN_RADIUS}
            onClick={() => expandPen(pen.id)}
          >
            {pen.radius >= MAX_PEN_RADIUS ? '牛马圈已最大' : '扩大牛马圈'}
          </button>
          <button
            className="is-danger"
            onClick={() => requestDeletePen(pen.id)}
          >
            拆掉牛马圈
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
