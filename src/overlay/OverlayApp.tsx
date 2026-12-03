import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { useReducedMotion } from 'framer-motion'
import type { ReminderView } from '@shared/protocol'
import { CowArt, HorseArt } from '../world/AnimalArt'
import { temperLevelOf } from '../lib/temper'
import { formatReminderAt } from '../lib/reminder'

type ReminderPhase = 'charging' | 'roaming' | 'leaving'

interface ActiveReminder extends ReminderView {
  landingX: number
  landingY: number
  fromX: number
  fromY: number
  duration: number
  bubbleLift: number
  phase: ReminderPhase
}

interface Roamer {
  x: number
  y: number
  targetX: number
  targetY: number
  speed: number
  facing: 1 | -1
  pauseUntil: number
  mode: 'walk' | 'graze'
}

const LEAVE_MS = 180

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function areaRadius(width: number, height: number): number {
  return clamp(Math.min(width, height) * 0.22, 145, 280)
}

function beastWidth(width: number, height: number): number {
  return clamp(Math.min(width, height) * 0.14, 84, 128)
}

/**
 * The transparent screen-wide stage. It never owns pasture data: it receives
 * reminder snapshots and reports dismissals back to the main window.
 */
export function OverlayApp() {
  const reduced = useReducedMotion() ?? false
  const reducedRef = useRef(reduced)
  reducedRef.current = reduced

  const [reminders, setReminders] = useState<ReminderView[]>([])
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))
  const viewportRef = useRef(viewport)
  viewportRef.current = viewport
  const [active, setActive] = useState<ActiveReminder[]>([])
  const activeRef = useRef(active)
  activeRef.current = active

  const beastRefs = useRef(new Map<string, HTMLDivElement>())
  const facingRefs = useRef(new Map<string, HTMLDivElement>())
  const roamersRef = useRef(new Map<string, Roamer>())
  /** Keys currently rendered or in the middle of leaving. */
  const liveRef = useRef(new Set<string>())
  /** Keys dismissed here; ignored if an in-flight snapshot still lists them. */
  const suppressedRef = useRef(new Set<string>())
  const removeTimersRef = useRef(new Map<string, number>())
  const interactiveRef = useRef(false)

  const baseSize = beastWidth(viewport.w, viewport.h)
  const size = Math.round(
    baseSize *
      clamp(1 - Math.max(0, active.length - 3) * 0.06, 0.68, 1),
  )
  const sizeRef = useRef(size)
  sizeRef.current = size

  useEffect(() => {
    window.penOverlay?.onReminders((next) => setReminders(next))
  }, [])

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(
    () => () => {
      for (const timer of removeTimersRef.current.values()) {
        window.clearTimeout(timer)
      }
      removeTimersRef.current.clear()
    },
    [],
  )

  function modeOf(key: string, mode: 'walk' | 'graze') {
    const el = beastRefs.current.get(key)
    if (el && el.dataset.mode !== mode) el.dataset.mode = mode
  }

  function moveBeast(key: string, x: number, y: number) {
    const el = beastRefs.current.get(key)
    if (!el) return
    el.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`
  }

  function faceBeast(key: string, facing: 1 | -1) {
    const el = facingRefs.current.get(key)
    if (!el) return
    el.style.transform = `scaleX(${facing})`
  }

  function pickRoamTarget(
    roamer: Roamer,
    cx: number,
    cy: number,
    limit: number,
  ) {
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const angle = Math.random() * Math.PI * 2
      const distance = Math.sqrt(Math.random()) * limit * 0.82
      const x = cx + Math.cos(angle) * distance
      const y = cy + Math.sin(angle) * distance
      if (Math.hypot(x - roamer.x, y - roamer.y) > sizeRef.current * 0.35) {
        roamer.targetX = x
        roamer.targetY = y
        return
      }
    }
    roamer.targetX = cx
    roamer.targetY = cy
  }

  function arrive(key: string) {
    setActive((previous) =>
      previous.map((item) =>
        item.key === key && item.phase === 'charging'
          ? { ...item, phase: 'roaming' }
          : item,
      ),
    )
    const roamer = roamersRef.current.get(key)
    if (roamer) {
      roamer.mode = 'graze'
      roamer.pauseUntil = performance.now() + 500 + Math.random() * 1200
      modeOf(key, 'graze')
    }
  }

  function pickLanding(
    cx: number,
    cy: number,
    radius: number,
    occupied: { x: number; y: number }[],
  ) {
    // A lone reminder walks straight into the middle of the screen. Extra
    // animals land close around it, then everyone wanders in the invisible
    // area.
    if (occupied.length === 0) return { x: cx, y: cy }
    const reach = radius * 0.32
    let best = { x: cx, y: cy }
    let bestScore = -Infinity
    for (let attempt = 0; attempt < 24; attempt += 1) {
      const angle = Math.random() * Math.PI * 2
      const distance = Math.sqrt(Math.random()) * reach
      const candidate = {
        x: cx + Math.cos(angle) * distance,
        y: cy + Math.sin(angle) * distance,
      }
      let score = Infinity
      for (const point of occupied) {
        score = Math.min(
          score,
          Math.hypot(candidate.x - point.x, candidate.y - point.y),
        )
      }
      if (score > bestScore) {
        bestScore = score
        best = candidate
      }
    }
    return best
  }

  function scheduleRemoval(key: string) {
    if (removeTimersRef.current.has(key)) return
    const timer = window.setTimeout(() => {
      removeTimersRef.current.delete(key)
      liveRef.current.delete(key)
      roamersRef.current.delete(key)
      setActive((previous) => previous.filter((item) => item.key !== key))
    }, LEAVE_MS)
    removeTimersRef.current.set(key, timer)
  }

  function dismiss(key: string) {
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item || item.phase === 'leaving') return
    suppressedRef.current.add(key)
    window.penOverlay?.dismiss({
      penId: item.penId,
      animalId: item.animalId,
      at: item.at,
    })
    setActive((previous) =>
      previous.map((entry) =>
        entry.key === key ? { ...entry, phase: 'leaving' } : entry,
      ),
    )
    scheduleRemoval(key)
  }

  // Reconcile each snapshot: new keys charge in, vanished keys fade out.
  useEffect(() => {
    const incoming = new Map(reminders.map((view) => [view.key, view]))
    for (const key of suppressedRef.current) {
      if (!incoming.has(key)) suppressedRef.current.delete(key)
    }

    const current = activeRef.current
    const additions = reminders.filter(
      (view) =>
        !liveRef.current.has(view.key) &&
        !suppressedRef.current.has(view.key),
    )

    if (additions.length > 0) {
      const { w, h } = viewportRef.current
      const cx = w / 2
      const cy = h / 2
      const width = beastWidth(w, h)
      const radius = areaRadius(w, h)
      const occupied = [...roamersRef.current.values()].map((roamer) => ({
        x: roamer.x,
        y: roamer.y,
      }))
      const rowCounts = [0, 0, 0]
      for (const item of current) {
        rowCounts[
          Math.min(2, Math.max(0, Math.round(item.bubbleLift / 34)))
        ] += 1
      }
      const next: ActiveReminder[] = []
      additions.forEach((view, index) => {
        const landing = pickLanding(cx, cy, radius, occupied)
        occupied.push(landing)
        const startY =
          additions.length > 1
            ? clamp(
                h * (0.2 + (0.6 * (index + 0.5)) / additions.length) +
                  (Math.random() - 0.5) * h * 0.04,
                width,
                h - width,
              )
            : clamp(h * (0.22 + Math.random() * 0.56), width, h - width)
        const startX = -width / 2 - 28
        const fromX = startX - landing.x
        const fromY = startY - landing.y
        const distance = Math.hypot(fromX, fromY)
        const duration = clamp(1.5 + distance / 720, 1.9, 3.2)
        const row = rowCounts.indexOf(Math.min(...rowCounts))
        rowCounts[row] += 1
        roamersRef.current.set(view.key, {
          x: landing.x,
          y: landing.y,
          targetX: landing.x,
          targetY: landing.y,
          speed: 9 + Math.random() * 7,
          facing: 1,
          pauseUntil: reducedRef.current
            ? Infinity
            : performance.now() + 500 + Math.random() * 1200,
          mode: reducedRef.current ? 'graze' : 'walk',
        })
        liveRef.current.add(view.key)
        next.push({
          ...view,
          landingX: landing.x,
          landingY: landing.y,
          fromX,
          fromY,
          duration,
          bubbleLift: row * 34,
          phase: reducedRef.current ? 'roaming' : 'charging',
        })
      })
      setActive((previous) => [...previous, ...next])
    }

    const updates = new Map<string, ReminderView>()
    for (const item of activeRef.current) {
      const view = incoming.get(item.key)
      if (
        view &&
        (view.title !== item.title ||
          view.temper !== item.temper ||
          view.kind !== item.kind ||
          view.seed !== item.seed)
      ) {
        updates.set(item.key, view)
      }
    }
    if (updates.size > 0) {
      setActive((previous) =>
        previous.map((item) => {
          const view = updates.get(item.key)
          return view
            ? {
                ...item,
                title: view.title,
                temper: view.temper,
                kind: view.kind,
                seed: view.seed,
              }
            : item
        }),
      )
    }

    const missing = activeRef.current.filter(
      (item) => !incoming.has(item.key) && item.phase !== 'leaving',
    )
    if (missing.length > 0) {
      const keys = new Set(missing.map((item) => item.key))
      setActive((previous) =>
        previous.map((item) =>
          keys.has(item.key) ? { ...item, phase: 'leaving' } : item,
        ),
      )
      for (const key of keys) scheduleRemoval(key)
    }
  }, [reminders])

  // One rAF drives every roaming animal; React never renders per frame.
  useEffect(() => {
    let frame = 0
    let last = performance.now()

    const step = (time: number) => {
      const dt = Math.min(0.05, Math.max(0, (time - last) / 1000))
      last = time
      if (!reducedRef.current) {
        const { w, h } = viewportRef.current
        const cx = w / 2
        const cy = h / 2
        const radius = areaRadius(w, h)
        const limit = Math.max(24, radius - sizeRef.current * 0.36)
        const roaming = activeRef.current.filter(
          (item) => item.phase === 'roaming',
        )

        for (const item of roaming) {
          const roamer = roamersRef.current.get(item.key)
          if (!roamer) continue
          if (time < roamer.pauseUntil) {
            if (roamer.mode !== 'graze') {
              roamer.mode = 'graze'
              modeOf(item.key, 'graze')
            }
            continue
          }
          if (roamer.mode === 'graze') {
            roamer.mode = 'walk'
            modeOf(item.key, 'walk')
            pickRoamTarget(roamer, cx, cy, limit)
          }

          const dx = roamer.targetX - roamer.x
          const dy = roamer.targetY - roamer.y
          const distance = Math.hypot(dx, dy)
          if (distance < 3) {
            roamer.mode = 'graze'
            modeOf(item.key, 'graze')
            roamer.pauseUntil = time + 900 + Math.random() * 2100
            continue
          }
          const stepLength = Math.min(distance, roamer.speed * dt)
          roamer.x += (dx / distance) * stepLength
          roamer.y += (dy / distance) * stepLength
          if (Math.abs(dx) > 0.5) {
            const facing: 1 | -1 = dx >= 0 ? 1 : -1
            if (facing !== roamer.facing) {
              roamer.facing = facing
              faceBeast(item.key, facing)
            }
          }
        }

        // Gentle separation keeps animals from standing inside each other.
        const roamers = roaming
          .map((item) => ({
            key: item.key,
            roamer: roamersRef.current.get(item.key),
          }))
          .filter(
            (entry): entry is { key: string; roamer: Roamer } =>
              entry.roamer !== undefined,
          )
        const minDistance = sizeRef.current * 0.95
        for (let i = 0; i < roamers.length; i += 1) {
          for (let j = i + 1; j < roamers.length; j += 1) {
            const a = roamers[i].roamer
            const b = roamers[j].roamer
            const dx = b.x - a.x
            const dy = b.y - a.y
            const distance = Math.hypot(dx, dy)
            if (distance === 0) {
              a.x -= 1
              b.x += 1
              continue
            }
            if (distance >= minDistance) continue
            const push = (minDistance - distance) / 2
            const nx = dx / distance
            const ny = dy / distance
            a.x -= nx * push
            a.y -= ny * push
            b.x += nx * push
            b.y += ny * push
          }
        }

        for (const entry of roamers) {
          const roamer = entry.roamer
          const ox = roamer.x - cx
          const oy = roamer.y - cy
          const distance = Math.hypot(ox, oy)
          if (distance > limit) {
            roamer.x = cx + (ox / distance) * limit
            roamer.y = cy + (oy / distance) * limit
          }
          moveBeast(entry.key, roamer.x, roamer.y)
        }
      }
      frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [])

  // Turning reduced motion on mid-charge freezes the animal where it was
  // headed instead of leaving it stuck in a cancelled CSS animation.
  useEffect(() => {
    const now = performance.now()
    if (!reduced) {
      for (const roamer of roamersRef.current.values()) {
        if (roamer.pauseUntil === Infinity) {
          roamer.pauseUntil = now + 800 + Math.random() * 1200
        }
      }
      return
    }
    setActive((previous) => {
      let changed = false
      const next = previous.map((item) => {
        if (item.phase !== 'charging') return item
        changed = true
        return { ...item, phase: 'roaming' as const }
      })
      return changed ? next : previous
    })
    for (const [key, roamer] of roamersRef.current) {
      roamer.mode = 'graze'
      roamer.pauseUntil = Infinity
      modeOf(key, 'graze')
    }
  }, [reduced])

  // Keep static animals inside the invisible area after a resize.
  useEffect(() => {
    const cx = viewport.w / 2
    const cy = viewport.h / 2
    const limit = Math.max(
      24,
      areaRadius(viewport.w, viewport.h) - sizeRef.current * 0.36,
    )
    for (const item of activeRef.current) {
      if (item.phase !== 'roaming') continue
      const roamer = roamersRef.current.get(item.key)
      if (!roamer) continue
      const ox = roamer.x - cx
      const oy = roamer.y - cy
      const distance = Math.hypot(ox, oy)
      if (distance > limit) {
        roamer.x = cx + (ox / distance) * limit
        roamer.y = cy + (oy / distance) * limit
      }
      moveBeast(item.key, roamer.x, roamer.y)
    }
  }, [viewport])

  // Only the animal and its bubble should capture the cursor. The main
  // process samples the global cursor (forwarded mousemove is unreliable on
  // a non-focusable transparent window) and this stage toggles click-through.
  useEffect(() => {
    const update = (point: { x: number; y: number }) => {
      if (document.visibilityState !== 'visible') return
      const target = document.elementFromPoint(point.x, point.y)
      const next = Boolean(target?.closest('.reminder-art, .reminder-bubble'))
      if (next !== interactiveRef.current) {
        interactiveRef.current = next
        window.penOverlay?.setInteractive(next)
      }
    }
    window.penOverlay?.onCursor(update)
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        // The main process resets ignore=true on every show.
        interactiveRef.current = false
      } else if (interactiveRef.current) {
        interactiveRef.current = false
        window.penOverlay?.setInteractive(false)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      interactiveRef.current = false
      window.penOverlay?.setInteractive(false)
    }
  }, [])

  // A fresh snapshot means the stage may have just been shown; keep the
  // local click-through mirror in sync with the main process.
  useEffect(() => {
    if (!interactiveRef.current) return
    interactiveRef.current = false
    window.penOverlay?.setInteractive(false)
  }, [reminders])

  function handleKeyDown(
    event: ReactKeyboardEvent<HTMLDivElement>,
    key: string,
  ) {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      event.stopPropagation()
      dismiss(key)
    }
  }

  return (
    <div
      className={`reminder-herd${active.length > 1 ? ' is-multiple' : ''}`}
      role="region"
      aria-label="到点提醒"
      style={{ '--beast-size': `${size}px` } as CSSProperties}
    >
      {active.map((item) => {
        const variant = item.seed % 5
        const variantClass =
          item.kind === 'horse'
            ? `horse-variant-${variant}`
            : `animal-variant-${variant}`
        return (
          <div
            key={item.key}
            ref={(element) => {
              if (!element) {
                beastRefs.current.delete(item.key)
                return
              }
              beastRefs.current.set(item.key, element)
              if (!element.dataset.ready) {
                element.dataset.ready = '1'
                element.dataset.mode =
                  item.phase === 'charging' ? 'walk' : 'graze'
                element.style.transform = `translate3d(${item.landingX}px, ${item.landingY}px, 0) translate(-50%, -50%)`
              }
            }}
            className={`reminder-beast animal animal-kind-${item.kind} ${variantClass}${
              item.phase === 'leaving' ? ' is-leaving' : ''
            }`}
            data-temper={temperLevelOf(item.temper)}
          >
            <div
              className={`reminder-charger${
                item.phase === 'charging' ? ' is-charging' : ''
              }`}
              style={
                {
                  '--from-x': `${item.fromX}px`,
                  '--from-y': `${item.fromY}px`,
                  '--charge-duration': `${item.duration}s`,
                } as CSSProperties
              }
              onAnimationEnd={(event) => {
                if (event.animationName === 'reminder-charge-in') {
                  arrive(item.key)
                }
              }}
            >
              <div
                ref={(element) => {
                  if (!element) {
                    facingRefs.current.delete(item.key)
                    return
                  }
                  facingRefs.current.set(item.key, element)
                  if (!element.dataset.ready) {
                    element.dataset.ready = '1'
                    element.style.transform = 'scaleX(1)'
                  }
                }}
                className="reminder-facing"
              >
                <div
                  className="reminder-art"
                  role="button"
                  tabIndex={0}
                  aria-label={`提醒：${item.title || '无题'}，双击赶走`}
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    dismiss(item.key)
                  }}
                  onKeyDown={(event) => handleKeyDown(event, item.key)}
                >
                  {item.kind === 'horse' ? (
                    <HorseArt variant={variant} seed={item.seed} />
                  ) : (
                    <CowArt variant={variant} seed={item.seed} />
                  )}
                </div>
              </div>
              <div
                className={`reminder-bubble${
                  item.bubbleLift > 0 ? ' has-lift' : ''
                }`}
                title={`${item.title || '无题'} · 双击赶走`}
                style={
                  {
                    '--bubble-lift': `${item.bubbleLift}px`,
                  } as CSSProperties
                }
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  dismiss(item.key)
                }}
              >
                <span className="reminder-bubble-kicker">
                  到点啦 · {formatReminderAt(item.at)}
                </span>
                <strong title={item.title}>{item.title || '无题'}</strong>
                <span className="reminder-bubble-hint">双击赶走</span>
              </div>
            </div>
          </div>
        )
      })}
    </div>
  )
}
