import { useEffect, useRef, useState } from 'react'
import type { DragPreviewBeast } from '@shared/protocol'
import { CowArt, HorseArt } from '../world/AnimalArt'
import { temperLevelOf } from '../lib/temper'

/** How long the last carried pose lingers while the released beast fades in. */
const LINGER_MS = 450

/**
 * Full-copy rendering of the pasture beast while it is carried out of the
 * app window. The main window clips at its own bounds; this layer is the
 * always-on-top transparent stage, so the beast stays visible for the whole
 * drag. It never receives the pointer and never affects the drag itself.
 */
export function DragPreview() {
  const [preview, setPreview] = useState<DragPreviewBeast | null>(null)
  const [leaving, setLeaving] = useState(false)
  const lingerTimerRef = useRef<number | undefined>(undefined)

  useEffect(() => {
    const unsubscribe = window.penOverlay?.onDragPreview((update) => {
      window.clearTimeout(lingerTimerRef.current)
      lingerTimerRef.current = undefined
      if (update.active) {
        setPreview(update)
        setLeaving(false)
        return
      }
      // The release snapshot and the normal grazing beast arrive right
      // after this; hold the pose briefly so the handoff does not flicker.
      setLeaving(true)
      lingerTimerRef.current = window.setTimeout(() => {
        lingerTimerRef.current = undefined
        setPreview(null)
        setLeaving(false)
      }, LINGER_MS)
    })
    return () => {
      unsubscribe?.()
      window.clearTimeout(lingerTimerRef.current)
    }
  }, [])

  if (!preview || !preview.outside) return null

  const variant = preview.seed % 5
  const variantClass =
    preview.kind === 'horse'
      ? `horse-variant-${variant}`
      : `animal-variant-${variant}`
  const localX = preview.x - window.screenX
  const localY = preview.y - window.screenY

  return (
    <div
      className={`drag-preview-beast animal animal-kind-${preview.kind} ${variantClass}${
        preview.done ? ' is-done' : ''
      }${leaving ? ' is-leaving' : ''}`}
      data-mode="idle"
      data-temper={temperLevelOf(preview.temper)}
      aria-hidden="true"
      style={{
        // While the pose lingers, the CSS class takes over the size so the
        // copy can ease into the stage's standard beast size as it fades.
        width: leaving ? undefined : `${preview.width}px`,
        height: leaving ? undefined : `${preview.height}px`,
        transform: `translate3d(${localX}px, ${localY}px, 0) translate(-50%, -50%)`,
      }}
    >
      <div
        className="drag-preview-facing"
        style={{ transform: preview.facing < 0 ? 'scaleX(-1)' : 'scaleX(1)' }}
      >
        {preview.kind === 'horse' ? (
          <HorseArt variant={variant} seed={preview.seed} />
        ) : (
          <CowArt variant={variant} seed={preview.seed} />
        )}
      </div>
    </div>
  )
}
