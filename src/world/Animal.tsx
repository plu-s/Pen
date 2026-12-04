import { memo, useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { isAnimalDone, useFieldStore } from '../state/store'
import type { Animal, AnimalKind, Pen } from '../state/types'
import { desktopApi } from '../state/boot'
import { clamp, mulberry32 } from '../lib/random'
import {
  ANGRY_TEMPER,
  ANNOYED_TEMPER,
  temperLevelOf,
  type TemperLevel,
} from '../lib/temper'
import {
  playTemperRelease,
  playTemperShift,
  playThud,
} from '../audio/sound'
import {
  closestPointOnPolygon,
  pointInPolygon,
  randomPointInPolygon,
  randomRoomyPointInPolygon,
  type Point,
} from './geometry'
import { cameraMotion } from './cameraMotion'
import { CowArt, HorseArt } from './AnimalArt'

interface Agent {
  x: number
  y: number
  vx: number
  vy: number
  target: Point
  mode: 'walk' | 'graze'
  timer: number
  facing: 1 | -1
  speed: number
  /** Pace factor for the current stroll (0.78–1.2), rerolled per journey. */
  legSpeed: number
  /** Seconds spent unable to move while walking; long stalls re-target. */
  blocked: number
  /** Closest we have been to the current target. */
  bestDistance: number
  /** Seconds without progress toward the target (jostled in a crowd). */
  stall: number
  /** Seconds until the next berserk lunge. */
  dash: number
  wanderPhase: number
  wanderRate: number
  random: () => number
}

/** How far walk targets keep from the inner boundary (world units). */
const TARGET_CLEARANCE = 22
/** Seconds of head-on fence pressing before the animal picks a new target. */
const BLOCKED_RETARGET = 1.4
/** Seconds without closing in on the target before standing to wait. */
const STALL_RETARGET = 2.5
/** One full calm → furious ramp while the pointer is held. */
const HOLD_CYCLE_MS = 5200
/** At the top the meter holds still before it wraps around. */
const HOLD_FULL_PAUSE_MS = 800
/** Presses shorter than this are clicks, not temper changes. */
const HOLD_DELAY_MS = 240
/** A knocked-over animal stays on the ground this long before getting up. */
const KNOCKED_REST_MS = 3000
/** Rest plus the get-up animation; matches the CSS knockdown duration. */
const KNOCK_DOWN_MS = KNOCKED_REST_MS + 600
/** A threatening animal faster than this (world units/s) is charging. */
const DANGER_SPEED = 22
/** A plain click startles the animal into standing still for a moment. */
const CLICK_PAUSE_MS = 5000
/** Pointer travel (screen px) before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 6

interface DragPoint {
  clientX: number
  clientY: number
  screenX: number
  screenY: number
}

/** Frozen appearance of the carried beast, captured at press time. */
interface DragPreviewSetup {
  animalId: string
  kind: AnimalKind
  seed: number
  temper: number
  done: boolean
  width: number
  height: number
  /** Pointer → visual centre offset in CSS pixels. */
  offsetX: number
  offsetY: number
}

/**
 * Whether a drag ended beyond the application window's content area. Client
 * coordinates are the primary signal; screen coordinates are a fallback for
 * platforms that clamp the former at the window edge.
 */
function isOutsideAppWindow(point: DragPoint): boolean {
  const width = window.innerWidth
  const height = window.innerHeight
  // Releasing on the very edge counts as "out": window managers may clamp
  // the pointer at the border even though the user kept dragging outward.
  const edge = 2
  if (
    point.clientX <= edge ||
    point.clientY <= edge ||
    point.clientX >= width - edge ||
    point.clientY >= height - edge
  ) {
    return true
  }
  // Window chrome sits outside the content area; on macOS the title bar is
  // the difference between the outer and inner heights.
  const left =
    window.screenX + Math.max(0, (window.outerWidth - width) / 2)
  const top =
    window.screenY + Math.max(0, window.outerHeight - height)
  const margin = 2
  return (
    point.screenX < left - margin ||
    point.screenX > left + width + margin ||
    point.screenY < top - margin ||
    point.screenY > top + height + margin
  )
}

function pickTarget(inner: Point[], random: () => number): Point {
  return randomRoomyPointInPolygon(inner, random, TARGET_CLEARANCE)
}

function pickNearbyTarget(
  current: Agent,
  inner: Point[],
  random: () => number,
): Point {
  for (let attempt = 0; attempt < 24; attempt += 1) {
    const angle = random() * Math.PI * 2
    const distance = 45 + random() * 115
    const candidate = {
      x: current.x + Math.cos(angle) * distance,
      y: current.y + Math.sin(angle) * distance,
    }
    if (!pointInPolygon(candidate, inner)) continue
    if (closestPointOnPolygon(candidate, inner).distance >= TARGET_CLEARANCE) {
      return candidate
    }
  }
  return pickTarget(inner, random)
}

/** New journey: fresh roomy target, fresh pace, reset stall bookkeeping. */
function startJourney(current: Agent, inner: Point[]): void {
  current.target = pickNearbyTarget(current, inner, current.random)
  current.legSpeed = 0.78 + current.random() * 0.42
  current.blocked = 0
  current.bestDistance = Infinity
  current.stall = 0
}

/** Give up pressing for now: nibble, then set out on a new journey. */
function pauseAndRetarget(current: Agent, inner: Point[]): void {
  current.mode = 'graze'
  current.timer = 0.8 + current.random() * 1.2
  startJourney(current, inner)
}

export interface HerdMate {
  x: number
  y: number
  r: number
  temper: number
  vx: number
  vy: number
}

interface AnimalViewProps {
  pen: Pen
  animal: Animal
  inner: Point[]
  herd: Map<string, HerdMate>
}

type AnimalMode = 'walk' | 'graze' | 'idle' | 'rest'

export const AnimalView = memo(function AnimalView({
  pen,
  animal,
  inner,
  herd,
}: AnimalViewProps) {
  const inJournal = useFieldStore(
    (state) => state.journalAnimalId === animal.id,
  )
  const openJournal = useFieldStore((state) => state.openJournal)
  const focusPen = useFieldStore((state) => state.focusPen)
  const setAnimalTemper = useFieldStore((state) => state.setAnimalTemper)
  const selectAnimal = useFieldStore((state) => state.selectAnimal)
  const releaseAnimal = useFieldStore((state) => state.releaseAnimal)

  const wrapRef = useRef<HTMLDivElement>(null)
  const flipRef = useRef<HTMLDivElement>(null)
  const innerRef = useRef(inner)
  const scaleRef = useRef(animal.scale)
  const pauseRef = useRef(false)
  const done = isAnimalDone(animal)
  const doneRef = useRef(done)
  /**
   * Whether any herdmate is angry (per the store). Gates the per-frame
   * knock-over scan: with a calm herd the whole pass is skipped. It is a
   * render-time snapshot, which is safe — only a charging (angry AND moving)
   * mate can knock, and an uncommitted angry temper only exists mid-hold,
   * when the holder is standing still.
   */
  const herdHasAngryRef = useRef(false)
  const modeRef = useRef<AnimalMode>('idle')
  const agentRef = useRef<Agent | null>(null)
  const temperRef = useRef(animal.temper)
  const [temperLevel, setTemperLevel] = useState<TemperLevel>(
    temperLevelOf(animal.temper),
  )
  const [holding, setHolding] = useState(false)
  const levelRef = useRef(temperLevel)
  levelRef.current = temperLevel
  const holdRef = useRef<{
    pointerId: number
    base: number
    startedAt: number
  } | null>(null)
  /** Show the meter only once the press has become a real temper hold. */
  const holdMeterTimerRef = useRef<number | undefined>(undefined)
  const pressRef = useRef<{
    pointerId: number
    startedAt: number
  } | null>(null)
  /** Where a press started, so a drag can follow the pointer and come home. */
  const dragStartRef = useRef<{
    pointerId: number
    x: number
    y: number
    clientX: number
    clientY: number
  } | null>(null)
  const draggingRef = useRef(false)
  const dragPreviewSetupRef = useRef<DragPreviewSetup | null>(null)
  const suppressOpenRef = useRef(0)
  const clickPauseUntilRef = useRef(0)
  const knockedUntilRef = useRef(0)
  const nextKnockAtRef = useRef(0)
  const [knocked, setKnocked] = useState(false)
  const meterRef = useRef<HTMLDivElement>(null)

  innerRef.current = inner
  scaleRef.current = animal.scale
  pauseRef.current = inJournal
  doneRef.current = done
  herdHasAngryRef.current = pen.animals.some(
    (item) => !isAnimalDone(item) && item.temper >= ANGRY_TEMPER,
  )
  if (done) {
    // A full animal is content, but its stored temper is kept dormant so it
    // comes back if the animal is made hungry again.
    temperRef.current = 0
    if (levelRef.current !== 'calm') {
      levelRef.current = 'calm'
      setTemperLevel('calm')
    }
  } else if (!holdRef.current) {
    temperRef.current = animal.temper
    const level = temperLevelOf(animal.temper)
    if (levelRef.current !== level) {
      levelRef.current = level
      setTemperLevel(level)
    }
  }

  if (!agentRef.current) {
    const random = mulberry32((pen.seed ^ animal.seed ^ 0x51ed) >>> 0)
    const spawn = randomPointInPolygon(inner, random)
    agentRef.current = {
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      target: pickTarget(inner, random),
      mode: 'graze',
      timer: 1 + random() * 2.5,
      facing: random() > 0.5 ? 1 : -1,
      speed: 12 + random() * 8,
      legSpeed: 1,
      blocked: 0,
      bestDistance: Infinity,
      stall: 0,
      dash: 0.7 + random() * 1.1,
      wanderPhase: random() * Math.PI * 2,
      wanderRate: 0.4 + random() * 0.35,
      random,
    }
  }

  const agent = agentRef.current

  useEffect(() => {
    herd.set(animal.id, {
      x: agent.x,
      y: agent.y,
      r: 52 * scaleRef.current,
      temper: temperRef.current,
      vx: 0,
      vy: 0,
    })
    return () => {
      herd.delete(animal.id)
    }
  }, [animal.id, herd, agent])

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    // Cache the hit element for the anger meter (re-queried only if detached)
    // and the last z-index we wrote, so frames without a row change skip the
    // DOM writes entirely.
    let meterTarget: Element | null = null
    let lastZ = -1

    const step = (now: number) => {
      if (cameraMotion.moving) {
        last = now
        frame = requestAnimationFrame(step)
        return
      }
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const currentInner = innerRef.current
      const current = agentRef.current
      if (!current) {
        frame = requestAnimationFrame(step)
        return
      }

      // Holding the pointer cycles the animal's temper; the value only
      // changes while held and is committed to the save on release. The
      // meter dwells at full for a moment so overshooting does not wrap
      // straight back to calm.
      const hold = holdRef.current
      if (hold && !doneRef.current) {
        const elapsed = Math.max(0, now - hold.startedAt - HOLD_DELAY_MS)
        const timeToFull = Math.max(0, 1 - hold.base) * HOLD_CYCLE_MS
        let next: number
        if (elapsed <= timeToFull) {
          next = hold.base + elapsed / HOLD_CYCLE_MS
        } else {
          const afterFull = elapsed - timeToFull
          if (afterFull <= HOLD_FULL_PAUSE_MS) {
            next = 1
          } else {
            const cycle = HOLD_CYCLE_MS + HOLD_FULL_PAUSE_MS
            const position =
              (afterFull - HOLD_FULL_PAUSE_MS) % cycle
            next =
              position <= HOLD_CYCLE_MS
                ? position / HOLD_CYCLE_MS
                : 1
          }
        }
        temperRef.current = clamp(next, 0, 1)
        const level = temperLevelOf(temperRef.current)
        if (level !== levelRef.current) {
          levelRef.current = level
          setTemperLevel(level)
          playTemperShift(level)
        }
      }
      const temper = temperRef.current

      // A charging furious animal simply bowls ordinary herdmates over.
      // (Herd scans are O(n) per animal per frame — fine for tens of heads.
      // Beyond a few hundred per pen, bucket positions into a spatial grid
      // instead of iterating the whole map.)
      if (
        !doneRef.current &&
        !pauseRef.current &&
        !hold &&
        !draggingRef.current &&
        !knockedUntilRef.current &&
        temper < ANGRY_TEMPER &&
        herdHasAngryRef.current &&
        now >= nextKnockAtRef.current
      ) {
        for (const [id, mate] of herd) {
          if (id === animal.id) continue
          if (mate.temper < ANGRY_TEMPER) continue
          if (Math.hypot(mate.vx, mate.vy) < DANGER_SPEED) continue
          const distanceToMate = Math.hypot(
            current.x - mate.x,
            current.y - mate.y,
          )
          if (
            distanceToMate >
            52 * scaleRef.current + mate.r + 6
          ) {
            continue
          }
          knockedUntilRef.current = now + KNOCK_DOWN_MS
          nextKnockAtRef.current = now + KNOCK_DOWN_MS + 650
          setKnocked(true)
          playThud()
          current.vx = 0
          current.vy = 0
          const dx = current.x - mate.x
          const dy = current.y - mate.y
          const distance = Math.hypot(dx, dy)
          if (distance > 0.001) {
            const nextX = current.x + (dx / distance) * 16
            const nextY = current.y + (dy / distance) * 16
            if (pointInPolygon({ x: nextX, y: nextY }, currentInner)) {
              current.x = nextX
              current.y = nextY
            }
          }
          break
        }
      }
      if (knockedUntilRef.current && now >= knockedUntilRef.current) {
        knockedUntilRef.current = 0
        setKnocked(false)
      }

      let mode: AnimalMode
      if (doneRef.current) {
        mode = 'rest'
        current.vx = 0
        current.vy = 0
      } else if (knockedUntilRef.current) {
        mode = 'idle'
        current.vx = 0
        current.vy = 0
      } else if (draggingRef.current) {
        // The pointer owns the position while it carries the animal.
        mode = 'idle'
        current.vx = 0
        current.vy = 0
      } else if (
        pauseRef.current ||
        hold ||
        now < clickPauseUntilRef.current
      ) {
        mode = 'idle'
        current.vx = 0
        current.vy = 0
      } else if (current.mode === 'graze') {
        mode = 'graze'
        current.timer -= dt
        if (current.timer <= 0) {
          startJourney(current, currentInner)
          current.mode = 'walk'
        }
      } else {
        mode = 'walk'
        const dx = current.target.x - current.x
        const dy = current.target.y - current.y
        const distance = Math.hypot(dx, dy)

        // Progress watch: if the herd keeps shoving us back, stop pressing.
        if (distance < current.bestDistance - 0.5) {
          current.bestDistance = distance
          current.stall = 0
        } else {
          current.stall += dt
        }

        if (distance < 9) {
          current.mode = 'graze'
          // Grazing is the daily business; angry animals pause less.
          const calm =
            current.random() < 0.16
              ? 1.2 + current.random() * 1.6
              : 4.2 + current.random() * 5.2
          current.timer = calm * (1 - temper * 0.72)
          current.blocked = 0
          mode = 'graze'
        } else {
          // Amble: each stroll has its own pace, and the animal eases into
          // its grazing spot instead of walking at full speed until the stop.
          const approach = clamp(distance / 50, 0.38 + temper * 0.52, 1)
          const speed =
            (current.speed *
              current.legSpeed *
              approach *
              (1 + temper * 2.2)) /
            (0.8 + scaleRef.current * 0.35)
          // A slow heading wobble curves the path instead of ruler lines;
          // an angry animal swerves hard enough to look drunk.
          const wander =
            Math.sin(
              (now / 1000) *
                (current.wanderRate * (1 + temper * 2.2)) +
                current.wanderPhase,
            ) *
            (0.13 + temper * 0.75)
          const sinW = Math.sin(wander)
          const cosW = Math.cos(wander)
          const ux = dx / distance
          const uy = dy / distance
          const wx = ux * cosW - uy * sinW
          const wy = ux * sinW + uy * cosW
          const blend = 1 - Math.exp(-dt * 2.6)
          current.vx += (wx * speed - current.vx) * blend
          current.vy += (wy * speed - current.vy) * blend
          if (temper > 0.15) {
            // A furious animal cuts side to side instead of walking straight.
            current.vx += (current.random() - 0.5) * temper * 170 * dt
            current.vy += (current.random() - 0.5) * temper * 170 * dt
          }
          // Berserk lunges: every so often it bolts in a random direction,
          // then keeps charging until the next lunge.
          current.dash -= dt
          if (temper > 0.3 && current.dash <= 0) {
            const lunge =
              Math.atan2(dy, dx) + (current.random() - 0.5) * 1.9
            const kick = 120 + temper * 240
            current.vx += Math.cos(lunge) * kick
            current.vy += Math.sin(lunge) * kick
            current.dash = 0.45 + current.random() * 0.65
          }

          for (const [id, mate] of herd) {
            if (id === animal.id) continue
            const mx = current.x - mate.x
            const my = current.y - mate.y
            const distanceToMate = Math.hypot(mx, my)
            const minimum = 52 * scaleRef.current + mate.r + 4
            if (distanceToMate > 0.001 && distanceToMate < minimum) {
              // Gentle, dt-integrated push — never a velocity explosion.
              const depth = (minimum - distanceToMate) / minimum
              const accel = 26 + 90 * depth
              current.vx += (mx / distanceToMate) * accel * dt
              current.vy += (my / distanceToMate) * accel * dt
            }
          }

          // Fence contact slides along the boundary instead of bouncing
          // back: only the outward velocity component is cancelled, so the
          // animal keeps drifting tangentially and never mirror-flickers.
          let nextX = current.x + current.vx * dt
          let nextY = current.y + current.vy * dt
          if (!pointInPolygon({ x: nextX, y: nextY }, currentInner)) {
            const near = closestPointOnPolygon(
              { x: nextX, y: nextY },
              currentInner,
            )
            let nx = nextX - near.point.x
            let ny = nextY - near.point.y
            const normalLength = Math.hypot(nx, ny)
            if (normalLength > 0.0001) {
              nx /= normalLength
              ny /= normalLength
              const outward = current.vx * nx + current.vy * ny
              if (outward > 0) {
                current.vx -= outward * nx
                current.vy -= outward * ny
              }
            }
            nextX = current.x + current.vx * dt
            nextY = current.y + current.vy * dt
          }
          if (pointInPolygon({ x: nextX, y: nextY }, currentInner)) {
            current.x = nextX
            current.y = nextY
            current.blocked = 0
          } else {
            // Pressed head-on (crowd or fence): stand and nibble for a
            // moment, then set out toward a fresh roomy target. Angry
            // animals give up pressing sooner and charge elsewhere.
            current.blocked += dt
            if (current.blocked > BLOCKED_RETARGET * (1 - temper * 0.6)) {
              pauseAndRetarget(current, currentInner)
            }
          }
          if (current.stall > STALL_RETARGET * (1 - temper * 0.6)) {
            pauseAndRetarget(current, currentInner)
          }
          if (Math.abs(current.vx) > 1.5) {
            current.facing = current.vx >= 0 ? 1 : -1
          }
        }
      }

      if (mode !== 'rest' && mode !== 'idle') {
        let pushX = 0
        let pushY = 0
        for (const [id, mate] of herd) {
          if (id === animal.id) continue
          const mx = current.x - mate.x
          const my = current.y - mate.y
          const distanceToMate = Math.hypot(mx, my)
          const minimum = 52 * scaleRef.current + mate.r
          if (distanceToMate > 0.001 && distanceToMate < minimum) {
            const strength = (minimum - distanceToMate) / minimum
            pushX += (mx / distanceToMate) * strength
            pushY += (my / distanceToMate) * strength
          }
        }
        if (pushX !== 0 || pushY !== 0) {
          const nextX = current.x + pushX * 26 * dt
          const nextY = current.y + pushY * 26 * dt
          if (pointInPolygon({ x: nextX, y: nextY }, currentInner)) {
            current.x = nextX
            current.y = nextY
          }
        }
      }

      const element = wrapRef.current
      if (element) {
        if (modeRef.current !== mode) {
          modeRef.current = mode
          element.dataset.mode = mode
        }
        element.style.transform = `translate3d(${current.x.toFixed(
          2,
        )}px, ${current.y.toFixed(2)}px, 0)`
        const z = 600 + Math.round(current.y)
        if (z !== lastZ) {
          lastZ = z
          element.style.zIndex = String(z)
        }
      }
      const flip = flipRef.current
      if (flip) {
        flip.style.transform =
          current.facing < 0 ? 'scaleX(-1)' : 'scaleX(1)'
      }
      const meter = meterRef.current
      if (hold && meter) {
        if (!meterTarget || !meterTarget.isConnected) {
          meterTarget = document.querySelector(
            `[data-animal-id="${animal.id}"] .animal-hit`,
          )
        }
        if (meterTarget) {
          const rect = meterTarget.getBoundingClientRect()
          let left = rect.right + 12
          if (left > window.innerWidth - 28) left = rect.left - 28
          const top = Math.min(
            Math.max(rect.top + rect.height / 2 - 46, 10),
            window.innerHeight - 104,
          )
          meter.style.left = `${left}px`
          meter.style.top = `${top}px`
          meter.style.visibility = 'visible'
          meter.style.setProperty(
            '--anger',
            temperRef.current.toFixed(3),
          )
          meter.dataset.level = temperLevelOf(temperRef.current)
        }
      }
      herd.set(animal.id, {
        x: current.x,
        y: current.y,
        r: 52 * scaleRef.current,
        temper: temperRef.current,
        vx: current.vx,
        vy: current.vy,
      })

      frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [animal.id, herd])

  useEffect(() => {
    const current = agentRef.current
    if (!current) return
    let guard = 0
    while (!pointInPolygon(current, inner) && guard < 24) {
      current.x *= 0.92
      current.y *= 0.92
      guard += 1
    }
    // The inner shape is rebuilt every animation frame while a pen grows;
    // only re-aim when the current target actually fell outside it.
    if (current.mode === 'walk' && !pointInPolygon(current.target, inner)) {
      startJourney(current, inner)
    }
  }, [inner])

  const isHorse = animal.kind === 'horse'
  const variant = animal.seed % 5
  const variantClass = isHorse
    ? `horse-variant-${variant}`
    : `animal-variant-${variant}`

  const openAnimal = () => {
    // From the ranch (or another pen), open the animal's own pen first —
    // the camera flies there, then the journal opens on top.
    if (useFieldStore.getState().focusedPenId !== pen.id) {
      focusPen(pen.id)
    }
    openJournal(animal.id)
  }

  const beginTemperHold = (event: ReactPointerEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (event.button !== 0) return
    const pointerId = event.pointerId
    const startedAt = performance.now()
    const current = agentRef.current
    pressRef.current = {
      pointerId,
      startedAt,
    }
    if (current) {
      dragStartRef.current = {
        pointerId,
        x: current.x,
        y: current.y,
        clientX: event.clientX,
        clientY: event.clientY,
      }
      // Freeze the beast's on-screen look now. The overlay copy must match
      // size and centre while the app window clips the original.
      const art = wrapRef.current?.querySelector<SVGElement>('.animal-art')
      const rect = art?.getBoundingClientRect()
      dragPreviewSetupRef.current = {
        animalId: animal.id,
        kind: animal.kind,
        seed: animal.seed,
        temper: doneRef.current ? 0 : animal.temper,
        done: doneRef.current,
        width: rect?.width ?? 120,
        height: rect?.height ?? 90,
        offsetX: rect ? rect.left + rect.width / 2 - event.clientX : 0,
        offsetY: rect ? rect.top + rect.height / 2 - event.clientY : 0,
      }
    }
    event.currentTarget.setPointerCapture?.(pointerId)
    if (doneRef.current) return
    holdRef.current = {
      pointerId,
      base: temperRef.current,
      startedAt,
    }
    // A plain click or the taps of a double-click should never flash the
    // meter. Only reveal it (and the grabbing cursor) at the same moment
    // the press starts changing the temper.
    window.clearTimeout(holdMeterTimerRef.current)
    holdMeterTimerRef.current = window.setTimeout(() => {
      if (holdRef.current?.pointerId === pointerId) setHolding(true)
    }, HOLD_DELAY_MS)
  }

  /**
   * Stream the carried beast's screen-space pose to the always-on-top
   * overlay. It stays hidden until the pointer leaves the app window, then
   * takes over the visible beast for the rest of the drag.
   */
  const sendDragPreview = (event: DragPoint, facing: 1 | -1) => {
    const setup = dragPreviewSetupRef.current
    if (!setup || !desktopApi) return
    desktopApi.setDragPreview({
      active: true,
      animalId: setup.animalId,
      kind: setup.kind,
      seed: setup.seed,
      temper: setup.temper,
      done: setup.done,
      width: setup.width,
      height: setup.height,
      facing,
      x: event.screenX + setup.offsetX,
      y: event.screenY + setup.offsetY,
      outside: isOutsideAppWindow(event),
    })
  }

  /**
   * Carry an animal with the pointer. Crossing the window edge is the release
   * gesture: the beast is put out on the screen where it was dropped. A drag
   * that ends inside the window (or is cancelled) simply walks back home.
   */
  const handleAnimalPointerMove = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    const start = dragStartRef.current
    if (!start || start.pointerId !== event.pointerId) return
    const current = agentRef.current
    if (!current) return
    if (!draggingRef.current && event.buttons === 0) {
      dragStartRef.current = null
      dragPreviewSetupRef.current = null
      return
    }
    if (draggingRef.current && event.buttons === 0) {
      // The release fell outside the window and its pointerup was missed;
      // this move is the first evidence the button is up.
      finishAnimalDrag(event, false)
      return
    }
    const dx = event.clientX - start.clientX
    const dy = event.clientY - start.clientY
    if (!draggingRef.current) {
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return
      draggingRef.current = true
      // A drag is not a temper hold: undo the pending meter and any value
      // the press may already have ramped up.
      const hold = holdRef.current
      if (hold && hold.pointerId === event.pointerId) {
        window.clearTimeout(holdMeterTimerRef.current)
        holdMeterTimerRef.current = undefined
        holdRef.current = null
        setHolding(false)
        const restore = doneRef.current ? 0 : animal.temper
        temperRef.current = restore
        const level = temperLevelOf(restore)
        if (levelRef.current !== level) {
          levelRef.current = level
          setTemperLevel(level)
        }
      }
      wrapRef.current?.classList.add('is-dragging')
    }
    event.stopPropagation()
    const zoom = cameraMotion.zoom > 0.05 ? cameraMotion.zoom : 1
    current.x = start.x + dx / zoom
    current.y = start.y + dy / zoom
    current.vx = 0
    current.vy = 0
    if (Math.abs(dx) > 1) current.facing = dx >= 0 ? 1 : -1
    sendDragPreview(event, current.facing)
  }

  const finishAnimalDrag = (
    event: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) => {
    const start = dragStartRef.current
    const wasDragging = draggingRef.current
    const previewSetup = dragPreviewSetupRef.current
    dragStartRef.current = null
    pressRef.current = null
    draggingRef.current = false
    if (wasDragging) {
      // Last pose at the release point, then hand the animal to the normal
      // released view (the overlay copy lingers briefly to cross-fade).
      if (!cancelled) {
        sendDragPreview(event, agentRef.current?.facing ?? 1)
      }
      desktopApi?.setDragPreview({ active: false })
    }
    dragPreviewSetupRef.current = null
    wrapRef.current?.classList.remove('is-dragging')
    window.clearTimeout(holdMeterTimerRef.current)
    holdMeterTimerRef.current = undefined
    holdRef.current = null
    setHolding(false)
    const current = agentRef.current
    if (start && current) {
      // The pen copy always goes home first; while it is out on the screen it
      // is hidden anyway, and on recall it must reappear inside the fence.
      current.x = start.x
      current.y = start.y
      current.vx = 0
      current.vy = 0
      current.mode = 'graze'
      current.timer = 0.8 + current.random() * 1.2
      current.blocked = 0
      current.bestDistance = Infinity
      current.stall = 0
    }
    if (!wasDragging || cancelled) return
    if (!isOutsideAppWindow(event)) return
    const released = releaseAnimal(
      pen.id,
      animal.id,
      // Continue from the preview's centre, not the raw cursor, so the
      // hand-off does not jump by the grab offset.
      previewSetup
        ? {
            x: event.screenX + previewSetup.offsetX,
            y: event.screenY + previewSetup.offsetY,
          }
        : { x: event.screenX, y: event.screenY },
    )
    // Leave the pen without a visible flash. ReminderController owns this
    // class from the next view snapshot on and will drop it again if the
    // stage cannot draw the beast (the 100-beast limit).
    if (released) wrapRef.current?.classList.add('is-reminding')
  }

  const endTemperHold = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (draggingRef.current) {
      finishAnimalDrag(event, event.type === 'pointercancel')
      return
    }
    dragStartRef.current = null
    dragPreviewSetupRef.current = null
    const press = pressRef.current
    if (press && press.pointerId === event.pointerId) {
      pressRef.current = null
      if (
        event.type === 'pointerup' &&
        performance.now() - press.startedAt < HOLD_DELAY_MS
      ) {
        // A plain click is a scratch behind the ear: stand still and enjoy it.
        clickPauseUntilRef.current = performance.now() + CLICK_PAUSE_MS
        selectAnimal(animal.id)
      }
    }
    const hold = holdRef.current
    if (!hold || event.pointerId !== hold.pointerId) return
    window.clearTimeout(holdMeterTimerRef.current)
    holdMeterTimerRef.current = undefined
    holdRef.current = null
    setHolding(false)
    const elapsed = performance.now() - hold.startedAt
    if (elapsed >= HOLD_DELAY_MS) {
      // A long press must not turn into a stray double-click that opens
      // the journal right after the user set the animal's temper.
      suppressOpenRef.current = performance.now() + 400
    }
    if (
      Math.round(temperRef.current * 100) !==
      Math.round(animal.temper * 100)
    ) {
      setAnimalTemper(pen.id, animal.id, temperRef.current)
      playTemperRelease(temperRef.current)
    }
  }

  useEffect(
    () => () => {
      window.clearTimeout(holdMeterTimerRef.current)
      if (dragPreviewSetupRef.current) {
        desktopApi?.setDragPreview({ active: false })
        dragPreviewSetupRef.current = null
      }
    },
    [],
  )

  return (
    <>
      <div
        ref={wrapRef}
        className={`animal animal-kind-${animal.kind} ${variantClass}${
          done ? ' is-done' : ''
        }`}
      data-animal-id={animal.id}
      data-pen-id={pen.id}
      data-mode="graze"
      data-temper={temperLevel}
      data-holding={holding ? 'true' : undefined}
      data-knocked={knocked ? 'true' : undefined}
      style={{
        transform: `translate3d(${agent.x.toFixed(2)}px, ${agent.y.toFixed(
          2,
        )}px, 0)`,
      }}
    >
      <div
        className="animal-scale"
        style={{ transform: `scale(${animal.scale})` }}
      >
        <div className="animal-flip" ref={flipRef}>
          <div
            className="animal-hit"
            role="button"
            tabIndex={0}
            aria-label={animal.title || '无题'}
            onDoubleClick={(event) => {
              event.stopPropagation()
              if (performance.now() < suppressOpenRef.current) return
              openAnimal()
            }}
            onPointerDown={beginTemperHold}
            onPointerMove={handleAnimalPointerMove}
            onPointerUp={endTemperHold}
            onPointerCancel={endTemperHold}
            onLostPointerCapture={endTemperHold}
            onContextMenu={(event) => event.preventDefault()}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                openAnimal()
              }
            }}
          >
            {isHorse ? (
              <HorseArt variant={variant} seed={animal.seed} />
            ) : (
              <CowArt variant={variant} seed={animal.seed} />
            )}
          </div>
        </div>
      </div>
      </div>

      {holding &&
        createPortal(
          <div
            ref={meterRef}
            className="anger-meter"
            aria-hidden="true"
            style={{ visibility: 'hidden' }}
          >
            <span className="anger-meter-tip" />
            <span className="anger-meter-track">
              <span className="anger-meter-fill" />
              <span
                className="anger-meter-split"
                style={{ bottom: `${ANNOYED_TEMPER * 100}%` }}
              />
              <span
                className="anger-meter-split"
                style={{ bottom: `${ANGRY_TEMPER * 100}%` }}
              />
            </span>
          </div>,
          document.body,
        )}
    </>
  )
})
