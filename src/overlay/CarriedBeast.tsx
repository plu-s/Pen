import { useEffect, useRef, useState } from 'react'
import type { CarriedBeastPose, OverlayStageInfo } from '@shared/protocol'
import { DRAG_OUT_EDGE_PX, isPointAtOuterEdge } from '@shared/displays'
import { CowArt, HorseArt } from '../world/AnimalArt'
import { temperLevelOf } from '../lib/temper'

/** How long the last carried pose lingers while the landed beast fades in. */
const LINGER_MS = 450

/**
 * A beast being dragged by *another* display's stage. The source stage keeps
 * the pointer capture and streams a screen-space pose through the main
 * process; each other stage draws that same body while it lies inside its
 * own display. This is what makes a monitor boundary a seamless hand-off
 * rather than a screen edge that throws the animal back to its pen.
 */
export function CarriedBeast() {
  const [pose, setPose] = useState<CarriedBeastPose | null>(null)
  const [leaving, setLeaving] = useState(false)
  const [outside, setOutside] = useState(false)
  /** The newest pose, whether or not React has rendered it yet. */
  const poseRef = useRef<CarriedBeastPose | null>(null)
  const leavingRef = useRef(false)
  const outsideRef = useRef(false)
  const stageInfoRef = useRef<OverlayStageInfo | null>(null)
  const lingerTimerRef = useRef<number | undefined>(undefined)
  const beastRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const refreshOutside = () => {
      const info = stageInfoRef.current
      const current = poseRef.current
      const next = Boolean(
        info &&
          current &&
          isPointAtOuterEdge(
            current.pointerX,
            current.pointerY,
            info.bounds,
            info.outerEdges,
            DRAG_OUT_EDGE_PX,
          ),
      )
      if (next === outsideRef.current) return
      outsideRef.current = next
      setOutside(next)
    }

    const unsubscribeInfo = window.penOverlay?.onStageInfo((info) => {
      stageInfoRef.current = info
      refreshOutside()
    })
    const unsubscribeCarry = window.penOverlay?.onCarryState((update) => {
      window.clearTimeout(lingerTimerRef.current)
      lingerTimerRef.current = undefined
      if (update) {
        const previous = poseRef.current
        // Only a change in the beast's look (or reappearing after a linger)
        // needs a React render; pure pointer movement is written straight to
        // the element, the way the stage animals move.
        const lookChanged =
          leavingRef.current ||
          !previous ||
          previous.key !== update.key ||
          previous.kind !== update.kind ||
          previous.seed !== update.seed ||
          previous.temper !== update.temper ||
          previous.width !== update.width ||
          previous.height !== update.height ||
          previous.facing !== update.facing
        if (lookChanged) {
          setPose(update)
        } else if (previous.x !== update.x || previous.y !== update.y) {
          beastRef.current?.style.setProperty(
            'transform',
            `translate3d(${update.x - window.screenX}px, ${
              update.y - window.screenY
            }px, 0) translate(-50%, -50%)`,
          )
        }
        poseRef.current = update
        refreshOutside()
        if (leavingRef.current) {
          leavingRef.current = false
          setLeaving(false)
        }
        return
      }
      if (!poseRef.current && !leavingRef.current) return
      // The drop snapshot and the landed beast arrive right after the carry
      // ends; hold the pose briefly so the hand-off does not flicker.
      if (poseRef.current) setPose(poseRef.current)
      leavingRef.current = true
      setLeaving(true)
      lingerTimerRef.current = window.setTimeout(() => {
        lingerTimerRef.current = undefined
        poseRef.current = null
        outsideRef.current = false
        setOutside(false)
        setPose(null)
        setLeaving(false)
      }, LINGER_MS)
    })
    return () => {
      unsubscribeInfo?.()
      unsubscribeCarry?.()
      window.clearTimeout(lingerTimerRef.current)
    }
  }, [])

  if (!pose) return null

  const variant = pose.seed % 5
  const variantClass =
    pose.kind === 'horse'
      ? `horse-variant-${variant}`
      : `animal-variant-${variant}`

  return (
    <div
      ref={beastRef}
      className={`drag-preview-beast animal animal-kind-${pose.kind} ${variantClass}${
        outside ? ' is-outside' : ''
      }${leaving ? ' is-leaving' : ''}`}
      data-mode="idle"
      data-temper={temperLevelOf(pose.temper)}
      aria-hidden="true"
      style={{
        // While the pose lingers, the CSS class takes over the size so the
        // copy can ease into this stage's standard beast size as it fades.
        width: leaving ? undefined : `${pose.width}px`,
        height: leaving ? undefined : `${pose.height}px`,
        transform: `translate3d(${pose.x - window.screenX}px, ${
          pose.y - window.screenY
        }px, 0) translate(-50%, -50%)`,
      }}
    >
      <div
        className="drag-preview-facing"
        style={{ transform: pose.facing < 0 ? 'scaleX(-1)' : 'scaleX(1)' }}
      >
        {pose.kind === 'horse' ? (
          <HorseArt variant={variant} seed={pose.seed} />
        ) : (
          <CowArt variant={variant} seed={pose.seed} />
        )}
      </div>
    </div>
  )
}
