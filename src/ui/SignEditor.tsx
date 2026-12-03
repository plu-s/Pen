import { useEffect, useRef, useState } from 'react'
import { useFieldStore } from '../state/store'

export function SignEditor() {
  const pens = useFieldStore((state) => state.pens)
  const editingPenId = useFieldStore((state) => state.editingPenId)
  const renamePen = useFieldStore((state) => state.renamePen)
  const setEditingPen = useFieldStore((state) => state.setEditingPen)

  const pen = editingPenId
    ? (pens.find((item) => item.id === editingPenId) ?? null)
    : null
  const [value, setValue] = useState('')
  const wrapRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const cancelled = useRef(false)

  useEffect(() => {
    if (!pen) return
    setValue(pen.name)
    cancelled.current = false
    const timer = window.setTimeout(() => {
      const input = inputRef.current
      if (!input) return
      input.focus()
      if (pen.name) input.select()
      else input.setSelectionRange(0, 0)
    }, 40)
    return () => window.clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pen?.id])

  useEffect(() => {
    if (!pen) return
    let frame = 0
    const follow = () => {
      const sign = document.querySelector(
        `[data-sign-pen-id="${pen.id}"]`,
      )
      const wrap = wrapRef.current
      if (sign && wrap) {
        const rect = sign.getBoundingClientRect()
        const width = 238
        const height = wrap.offsetHeight || 96
        wrap.style.left = `${Math.min(
          Math.max(rect.left + rect.width / 2, width / 2 + 14),
          window.innerWidth - width / 2 - 14,
        )}px`
        // The paper hangs above the sign (translateY(-100%)), so its `top`
        // is the bottom edge. Keep that edge far enough down for the whole
        // paper — and the focused input — to stay on screen.
        wrap.style.top = `${Math.min(
          Math.max(rect.top - 4, height + 14),
          window.innerHeight - 14,
        )}px`
      }
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [pen])

  if (!pen) return null

  const commit = () => {
    if (cancelled.current) return
    renamePen(pen.id, value.trim())
  }

  return (
    <div
      ref={wrapRef}
      className="sign-editor"
      data-ui="true"
      onPointerDown={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <input
        ref={inputRef}
        value={value}
        onChange={(event) => setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          event.stopPropagation()
          if (event.nativeEvent.isComposing) return
          if (event.key === 'Enter') {
            event.preventDefault()
            commit()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            cancelled.current = true
            setEditingPen(null)
          }
        }}
        maxLength={40}
        spellCheck={false}
        aria-label="牛马圈名字"
      />
    </div>
  )
}
