import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import type { ReminderView } from '@shared/protocol'
import { CowArt, HorseArt } from '../world/AnimalArt'
import { temperLevelOf } from '../lib/temper'

type ReminderPhase = 'fading' | 'roaming' | 'leaving'

interface ActiveReminder extends ReminderView {
  landingX: number
  landingY: number
  phase: ReminderPhase
}

/** One transient bubble currently floating over a grazing beast. */
interface GrazingBubble {
  key: string
  bornAt: number
  lifetime: number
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
  /** Bolting away after a double-click startle; moves much faster. */
  fleeing: boolean
}

const LEAVE_MS = 180

/* Grazing-herd chatter — the same cadence the pens use in the pasture, so a
   released herd talks now and then instead of wearing a standing label. */
/** How long one grazing bubble stays up. */
const GRAZE_LIFETIME_MIN = 3800
const GRAZE_LIFETIME_MAX = 5200
/** Gap between two bubbles from the same pen. */
const GRAZE_GAP_MIN = 3400
const GRAZE_GAP_MAX = 6200
/** After a pen shows two bubbles, a long quiet stretch. */
const GRAZE_PAIR_REST_MIN = 15000
const GRAZE_PAIR_REST_MAX = 26000
/** One animal should not keep talking over and over. */
const GRAZE_COOLDOWN = 24000
/** Different pens do not start talking in unison. */
const GRAZE_GLOBAL_GAP = 1100
const GRAZE_MAX_PER_PEN = 2
const GRAZE_TICK_MS = 400

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function beastWidth(width: number, height: number): number {
  return clamp(Math.min(width, height) * 0.14, 84, 128)
}

/** Mirrors the pen's own speaker choice: grumpy animals pipe up more. */
function pickGrazeSpeaker(
  members: ActiveReminder[],
  speaking: GrazingBubble[],
  lastSpoke: Map<string, number>,
  now: number,
): ActiveReminder | null {
  const busy = new Set(speaking.map((bubble) => bubble.key))
  const candidates = members.filter((item) => {
    if (item.mute) return false
    if (busy.has(item.key)) return false
    const cooldown = GRAZE_COOLDOWN * (1 - item.temper * 0.65)
    return now - (lastSpoke.get(item.key) ?? -Infinity) > cooldown
  })
  if (candidates.length === 0) return null
  const weights = candidates.map((item) => 0.2 + item.temper * 5)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let roll = Math.random() * total
  for (let index = 0; index < candidates.length; index += 1) {
    if (roll < weights[index]) return candidates[index]
    roll -= weights[index]
  }
  return candidates[candidates.length - 1]
}

/**
 * The transparent screen-wide stage. It never owns pasture data: it receives
 * reminder snapshots and reports dismissals back to the main window.
 */
export function OverlayApp() {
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
  /** Which grazing beasts currently carry a transient bubble. */
  const [speakingKeys, setSpeakingKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const grazeSpeakingRef = useRef<GrazingBubble[]>([])
  const grazeNextAtRef = useRef(new Map<string, number>())
  const grazeLastSpokeRef = useRef(new Map<string, number>())
  const grazeLastSpawnRef = useRef(-Infinity)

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

  /**
   * A double-click startles the grazing beast: it bolts away from the spot
   * the user poked. If the poke lands dead-centre (or via keyboard) it
   * picks a random direction so it still visibly clears its position.
   */
  function startle(key: string, originX: number, originY: number) {
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item || item.phase !== 'roaming') return
    const roamer = roamersRef.current.get(key)
    if (!roamer) return
    const { w, h } = viewportRef.current
    const size = sizeRef.current
    const mx = size / 2
    const my = (size * 0.73333) / 2

    let away = Math.atan2(roamer.y - originY, roamer.x - originX)
    if (
      !Number.isFinite(away) ||
      Math.hypot(roamer.x - originX, roamer.y - originY) < size * 0.25
    ) {
      away = Math.random() * Math.PI * 2
    }
    const distance = clamp(Math.min(w, h) * 0.32, 160, 420)

    // Mostly bolt away from the poke, with a few spread-out attempts so a
    // cornered beast still finds space; keep the roomiest option.
    let bestX = roamer.x
    let bestY = roamer.y
    let bestDistance = -1
    for (let attempt = 0; attempt < 12; attempt += 1) {
      const spread = attempt < 8 ? (attempt - 4) * 0.42 : Math.random() * Math.PI * 2
      const angle = away + spread
      const x = clamp(
        roamer.x + Math.cos(angle) * distance,
        mx,
        Math.max(mx, w - mx),
      )
      const y = clamp(
        roamer.y + Math.sin(angle) * distance,
        my,
        Math.max(my, h - my),
      )
      const travelled = Math.hypot(x - roamer.x, y - roamer.y)
      if (travelled > bestDistance) {
        bestDistance = travelled
        bestX = x
        bestY = y
      }
    }

    roamer.targetX = bestX
    roamer.targetY = bestY
    roamer.mode = 'walk'
    roamer.pauseUntil = 0
    roamer.fleeing = true
    modeOf(key, 'walk')
    if (Math.abs(bestX - roamer.x) > 0.5) {
      const facing: 1 | -1 = bestX >= roamer.x ? 1 : -1
      if (facing !== roamer.facing) {
        roamer.facing = facing
        faceBeast(key, facing)
      }
    }

    const el = beastRefs.current.get(key)
    if (el) {
      el.classList.remove('is-startled')
      // Force a style flush so rapid repeat pokes restart the flinch.
      void el.offsetWidth
      el.classList.add('is-startled')
      window.setTimeout(() => el.classList.remove('is-startled'), 620)
    }
  }

  /** A short stroll target; grazing pauses between strolls let the animal
      wander across the whole screen over time. */
  function pickRoamTarget(roamer: Roamer, w: number, h: number) {
    const size = sizeRef.current
    const mx = size / 2
    const my = (size * 0.73333) / 2
    const stroll = clamp(Math.min(w, h) * 0.2, 120, 320)
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const angle = Math.random() * Math.PI * 2
      const distance = 40 + Math.random() * (stroll - 40)
      const x = clamp(
        roamer.x + Math.cos(angle) * distance,
        mx,
        Math.max(mx, w - mx),
      )
      const y = clamp(
        roamer.y + Math.sin(angle) * distance,
        my,
        Math.max(my, h - my),
      )
      if (Math.hypot(x - roamer.x, y - roamer.y) > size * 0.35) {
        roamer.targetX = x
        roamer.targetY = y
        return
      }
    }
    roamer.targetX = roamer.x
    roamer.targetY = roamer.y
  }

  /** Keep a beast fully on screen after separation nudges or a resize. */
  function containRoamer(roamer: Roamer) {
    const { w, h } = viewportRef.current
    const mx = sizeRef.current / 2
    const my = (sizeRef.current * 0.73333) / 2
    roamer.x = clamp(roamer.x, mx, Math.max(mx, w - mx))
    roamer.y = clamp(roamer.y, my, Math.max(my, h - my))
  }

  function arrive(key: string) {
    setActive((previous) =>
      previous.map((item) =>
        item.key === key && item.phase === 'fading'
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

  /**
   * Landing spots follow what the beast is. Reminders always appear at the
   * screen centre; when several land together their spots fan out on a small
   * golden-angle ring around that centre so they do not perfectly overlap.
   * Grazing beasts always scatter across the whole stage, whether one or
   * many are released, using farthest-point sampling so a herd does not
   * start piled on top of itself.
   */
  function pickLanding(
    cx: number,
    cy: number,
    occupied: { x: number; y: number }[],
    grazing: boolean,
    reminderIndex: number,
  ) {
    if (!grazing) {
      if (reminderIndex <= 0) return { x: cx, y: cy }
      const { w, h } = viewportRef.current
      const size = sizeRef.current
      const angle = reminderIndex * 2.399963229728653 // golden angle
      // Roughly three-quarters of a body from the centre: still clearly
      // "at the screen centre", but the first pair no longer lands half a
      // body inside one another while they fade in.
      const radius = size * 0.75
      return {
        x: clamp(cx + Math.cos(angle) * radius, size / 2, w - size / 2),
        y: clamp(cy + Math.sin(angle) * radius, size / 2, h - size / 2),
      }
    }
    const { w, h } = viewportRef.current
    const size = sizeRef.current
    const halfW = size / 2
    const halfH = (size * 0.73333) / 2
    // Keep the whole body on screen, with headroom for a name bubble above
    // and enough side room that a wide bubble is not clipped.
    const marginX = Math.min(w / 2, Math.max(halfW + 16, 124))
    const top = Math.min(h / 2, halfH + 72)
    const bottom = Math.min(h / 2, halfH + 16)
    const spanX = Math.max(1, w - marginX * 2)
    const spanY = Math.max(1, h - top - bottom)

    let best = { x: cx, y: cy }
    let bestScore = -Infinity
    for (let attempt = 0; attempt < 32; attempt += 1) {
      const candidate = {
        x: marginX + Math.random() * spanX,
        y: top + Math.random() * spanY,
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

  // Reconcile each snapshot: new keys fade in, vanished keys fade out.
  useEffect(() => {
    const incoming = new Map(reminders.map((view) => [view.key, view]))
    for (const key of suppressedRef.current) {
      const view = incoming.get(key)
      // Gone entirely, or back as an ordinary grazing beast: either way the
      // suppression has done its job and the beast may return to the stage.
      if (!view || view.grazing) suppressedRef.current.delete(key)
    }

    const additions = reminders.filter(
      (view) =>
        !liveRef.current.has(view.key) &&
        !suppressedRef.current.has(view.key),
    )

    if (additions.length > 0) {
      const { w, h } = viewportRef.current
      const cx = w / 2
      const cy = h / 2
      const occupied = [...roamersRef.current.values()].map((roamer) => ({
        x: roamer.x,
        y: roamer.y,
      }))
      const next: ActiveReminder[] = []
      // Existing reminders still on stage reserve the first ring slots, so a
      // reminder that arrives while another is already up is offset too.
      let reminderIndex = activeRef.current.filter(
        (item) => !item.grazing && item.phase !== 'leaving',
      ).length
      additions.forEach((view) => {
        const landing = pickLanding(
          cx,
          cy,
          occupied,
          view.grazing,
          view.grazing ? 0 : reminderIndex,
        )
        if (!view.grazing) reminderIndex += 1
        occupied.push(landing)
        roamersRef.current.set(view.key, {
          x: landing.x,
          y: landing.y,
          targetX: landing.x,
          targetY: landing.y,
          speed: 9 + Math.random() * 7,
          facing: 1,
          pauseUntil: performance.now() + 500 + Math.random() * 1200,
          mode: 'graze',
          fleeing: false,
        })
        liveRef.current.add(view.key)
        next.push({
          ...view,
          landingX: landing.x,
          landingY: landing.y,
          phase: 'fading',
        })
      })
      setActive((previous) => [...previous, ...next])
    }

    // A beast dismissed as a reminder whose snapshot came back — its pen is
    // still out grazing — returns to the stage instead of fading away.
    const revivals = activeRef.current.filter(
      (item) =>
        item.phase === 'leaving' &&
        incoming.has(item.key) &&
        !suppressedRef.current.has(item.key),
    )
    if (revivals.length > 0) {
      const keys = new Set(revivals.map((item) => item.key))
      for (const key of keys) {
        const timer = removeTimersRef.current.get(key)
        if (timer !== undefined) {
          window.clearTimeout(timer)
          removeTimersRef.current.delete(key)
        }
      }
      setActive((previous) =>
        previous.map((item) =>
          keys.has(item.key) ? { ...item, phase: 'roaming' } : item,
        ),
      )
    }

    const updates = new Map<string, ReminderView>()
    for (const item of activeRef.current) {
      const view = incoming.get(item.key)
      if (
        view &&
        (view.title !== item.title ||
          view.temper !== item.temper ||
          view.kind !== item.kind ||
          view.seed !== item.seed ||
          view.at !== item.at ||
          view.grazing !== item.grazing ||
          view.mute !== item.mute)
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
                at: view.at,
                grazing: view.grazing,
                mute: view.mute,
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

  // One rAF drives every on-stage animal (roaming and still fading in);
  // React never renders per frame. Fading beasts join the simulation
  // immediately: parking a simultaneous batch at its landing spots for the
  // whole 600ms fade is what makes it look piled up before it spreads.
  useEffect(() => {
    let frame = 0
    let last = performance.now()

    const step = (time: number) => {
      const dt = Math.min(0.05, Math.max(0, (time - last) / 1000))
      last = time
      const { w, h } = viewportRef.current
      const roaming = activeRef.current.filter(
        (item) => item.phase === 'roaming' || item.phase === 'fading',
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
          pickRoamTarget(roamer, w, h)
        }

        const dx = roamer.targetX - roamer.x
        const dy = roamer.targetY - roamer.y
        const distance = Math.hypot(dx, dy)
        if (distance < 3) {
          roamer.fleeing = false
          roamer.mode = 'graze'
          modeOf(item.key, 'graze')
          roamer.pauseUntil = time + 1500 + Math.random() * 3500
          continue
        }
        const speed = roamer.fleeing
          ? Math.max(roamer.speed * 12, sizeRef.current * 2.4)
          : roamer.speed
        const stepLength = Math.min(distance, speed * dt)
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
        containRoamer(entry.roamer)
        moveBeast(entry.key, entry.roamer.x, entry.roamer.y)
      }
      frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [])

  // Keep beasts on screen after a resize.
  useEffect(() => {
    for (const item of activeRef.current) {
      if (item.phase !== 'roaming') continue
      const roamer = roamersRef.current.get(item.key)
      if (!roamer) continue
      containRoamer(roamer)
      moveBeast(item.key, roamer.x, roamer.y)
    }
  }, [viewport])

  // A released herd talks like the herd back home in its pen: one
  // short-lived bubble now and then, never a standing label.
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now()
      const herd = activeRef.current.filter(
        (item) => item.grazing && item.phase !== 'leaving',
      )
      // Prune bookkeeping for pens and beasts that left the stage, so the
      // maps never grow over a long session.
      const penIds = new Set(herd.map((item) => item.penId))
      for (const penId of grazeNextAtRef.current.keys()) {
        if (!penIds.has(penId)) grazeNextAtRef.current.delete(penId)
      }
      const liveKeys = new Set(herd.map((item) => item.key))
      for (const key of grazeLastSpokeRef.current.keys()) {
        if (!liveKeys.has(key)) grazeLastSpokeRef.current.delete(key)
      }

      const alive = grazeSpeakingRef.current.filter(
        (bubble) =>
          liveKeys.has(bubble.key) && now < bubble.bornAt + bubble.lifetime,
      )
      let changed = alive.length !== grazeSpeakingRef.current.length
      grazeSpeakingRef.current = alive

      for (const penId of penIds) {
        const members = herd.filter((item) => item.penId === penId)
        const speaking = grazeSpeakingRef.current.filter((bubble) =>
          members.some((item) => item.key === bubble.key),
        )
        const nextAt = grazeNextAtRef.current.get(penId)
        if (nextAt === undefined) {
          // A freshly released pen needs a moment before the first word.
          const heat = members.reduce(
            (highest, item) => Math.max(highest, item.mute ? 0 : item.temper),
            0,
          )
          grazeNextAtRef.current.set(
            penId,
            now + (1200 + Math.random() * 3000) * (1 - heat * 0.4),
          )
          continue
        }
        if (now < nextAt) continue
        if (speaking.length >= GRAZE_MAX_PER_PEN) continue
        if (now - grazeLastSpawnRef.current < GRAZE_GLOBAL_GAP) continue

        const speaker = pickGrazeSpeaker(
          members,
          grazeSpeakingRef.current,
          grazeLastSpokeRef.current,
          now,
        )
        if (!speaker) {
          grazeNextAtRef.current.set(penId, now + 5000)
          continue
        }
        grazeSpeakingRef.current = [
          ...grazeSpeakingRef.current,
          {
            key: speaker.key,
            bornAt: now,
            lifetime:
              GRAZE_LIFETIME_MIN +
              Math.random() * (GRAZE_LIFETIME_MAX - GRAZE_LIFETIME_MIN),
          },
        ]
        grazeLastSpokeRef.current.set(speaker.key, now)
        grazeLastSpawnRef.current = now
        const shown = speaking.length + 1
        const gapScale = 1 - speaker.temper * 0.6
        grazeNextAtRef.current.set(
          penId,
          now +
            (shown >= GRAZE_MAX_PER_PEN
              ? GRAZE_PAIR_REST_MIN +
                Math.random() * (GRAZE_PAIR_REST_MAX - GRAZE_PAIR_REST_MIN)
              : GRAZE_GAP_MIN +
                Math.random() * (GRAZE_GAP_MAX - GRAZE_GAP_MIN)) *
              gapScale,
        )
        changed = true
      }

      if (changed) {
        setSpeakingKeys(
          new Set(grazeSpeakingRef.current.map((bubble) => bubble.key)),
        )
      }
    }, GRAZE_TICK_MS)

    return () => window.clearInterval(timer)
  }, [])

  // Only the animal and its bubble should capture the cursor. The main
  // process keeps the window click-through while forwarding pointer moves
  // (`setIgnoreMouseEvents(true, { forward: true })`), so a plain mousemove
  // is enough to decide when to turn real clicks on. A stage is single-use:
  // the main process re-arms click-through only when it (re)loads the stage,
  // never on a normal snapshot, so this mirror cannot drift out of sync.
  useEffect(() => {
    const setInteractive = (next: boolean) => {
      if (next === interactiveRef.current) return
      interactiveRef.current = next
      window.penOverlay?.setInteractive(next)
    }
    const onMove = (event: MouseEvent) => {
      const target = document.elementFromPoint(event.clientX, event.clientY)
      setInteractive(
        Boolean(target?.closest('.reminder-art, .reminder-bubble')),
      )
    }
    // Safety net if the pointer leaves the stage without a final move
    // landing on empty ground.
    const onLeave = () => setInteractive(false)
    window.addEventListener('mousemove', onMove)
    document.addEventListener('mouseleave', onLeave)
    return () => {
      window.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseleave', onLeave)
      interactiveRef.current = false
      window.penOverlay?.setInteractive(false)
    }
  }, [])

  return (
    <div
      className="reminder-herd"
      role="region"
      aria-label="屏幕上的牛马"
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
                element.dataset.mode = 'graze'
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
                item.phase === 'fading' ? ' is-fading' : ''
              }`}
              onAnimationEnd={(event) => {
                if (event.animationName === 'reminder-fade-in') {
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
                  role="img"
                  aria-label={
                    item.grazing
                      ? item.title || '无题'
                      : `提醒：${item.title || '无题'}`
                  }
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    if (item.grazing) {
                      startle(item.key, event.clientX, event.clientY)
                    } else {
                      dismiss(item.key)
                    }
                  }}
                >
                  {item.kind === 'horse' ? (
                    <HorseArt variant={variant} seed={item.seed} />
                  ) : (
                    <CowArt variant={variant} seed={item.seed} />
                  )}
                </div>
              </div>
              {(!item.grazing || speakingKeys.has(item.key)) && (
                <div
                  className="reminder-bubble"
                  title={item.title || '无题'}
                  onDoubleClick={(event) => {
                    event.stopPropagation()
                    if (item.grazing) {
                      startle(item.key, event.clientX, event.clientY)
                    } else {
                      dismiss(item.key)
                    }
                  }}
                >
                  <strong title={item.title}>{item.title || '无题'}</strong>
                </div>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
