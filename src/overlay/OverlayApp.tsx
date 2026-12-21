import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  AnimalArchive,
  CarriedBeastPose,
  OverlayStageInfo,
  PinnedArchiveView,
  PointerSample,
  ReminderView,
} from '@shared/protocol'
import { DRAG_OUT_EDGE_PX, isPointAtOuterEdge } from '@shared/displays'
import { CowArt, HorseArt } from '../world/AnimalArt'
import { temperLevelOf } from '../lib/temper'
import { pointSegmentDistance, targetsInterlock } from './roaming'
import { OverlayJournal } from './OverlayJournal'
import { DragPreview } from './DragPreview'
import { CarriedBeast } from './CarriedBeast'
import { initStageSoundBridge, playStageBubbleVoice } from './overlaySound'

type ReminderPhase = 'fading' | 'roaming' | 'leaving'

interface ActiveReminder extends ReminderView {
  landingX: number
  landingY: number
  phase: ReminderPhase
}

/** One transient bubble currently floating over a grazing beast. */
interface GrazingBubble {
  key: string
  /** The unfinished checklist row this bubble is quoting. */
  text: string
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
  /** Position when the current walk began, and when it was last checked. */
  progressX: number
  progressY: number
  progressAt: number
  /** Held by the pointer: the simulation leaves its position alone. */
  dragging: boolean
}

interface BeastDrag {
  key: string
  pointerId: number
  /**
   * Screen-space offset from the pointer to the body centre. Keeping the
   * offset in screen coordinates (instead of stage-local ones) means the
   * carry stays continuous no matter which display's stage draws the body.
   */
  screenOffsetX: number
  screenOffsetY: number
  startX: number
  startY: number
  lastScreenX: number
  lastScreenY: number
  moved: boolean
  /** Whether the pointer was at the whole desktop's outer edge. */
  outside: boolean
  /** The source stage's rendered body size, carried to the target stage. */
  width: number
  height: number
  kind: CarriedBeastPose['kind']
  seed: number
  temper: number
  /** The art element that receives pointer capture. */
  element: HTMLDivElement
  /** The beast wrapper that carries the visual drag classes. */
  wrapper: HTMLDivElement
}

const LEAVE_MS = 180

/**
 * Elements that legitimately receive the pointer on a stage. The opacity
 * panel is a sibling of the pinned paper, so it must opt in separately or a
 * click meant for its slider would fall through to the desktop.
 */
const INTERACTIVE_SELECTOR =
  '.reminder-art, .reminder-bubble, .journal, .journal-opacity-panel'

/** The pinned paper under a hit-test target, if any. */
function pinnedPaperIdAt(target: Element | null): string | null {
  const paper = target?.closest<HTMLElement>('.journal-pinned-paper')
  if (!paper) return null
  const slot = paper.closest<HTMLElement>('[data-pinned-animal-id]')
  return slot?.dataset.pinnedAnimalId ?? null
}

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
/**
 * A walking beast that has barely moved for this long is leaning into another
 * body. Its target would hold it there forever (the separation push cancels
 * every step), so it gives the target up and rests instead.
 */
const STUCK_WINDOW_MS = 1500
/** Movement below this share of the expected stroll counts as blocked. */
const STUCK_MOVE_RATIO = 0.35
/** A hover bubble lingers a moment so the pointer can reach it to click. */
const HOVER_BUBBLE_LINGER_MS = 180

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
 * What a grazing beast says: one unfinished checklist row, chosen fresh each
 * time a bubble appears. A beast with an empty checklist but a name falls
 * back to the name, exactly as it used to speak. Due reminders never use
 * this path — they keep showing the title.
 */
function speechTextOf(item: ActiveReminder): string {
  if (item.bubbleItems.length > 0) {
    return item.bubbleItems[
      Math.floor(Math.random() * item.bubbleItems.length)
    ]
  }
  return item.title.trim() || '无题'
}

function sameStringList(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false
  }
  return true
}

/** One pinned paper, the screen position of its centre, and its stack rank. */
interface PinnedPaperState {
  animalId: string
  x: number
  y: number
  z: number
}

interface StageViewport {
  w: number
  h: number
}

/** Keep a paper's centre far enough inside the stage to stay grabbable. */
function clampPinnedPosition(
  x: number,
  y: number,
  width: number,
  height: number,
  viewport: StageViewport,
): { x: number; y: number } {
  // The paper sits at a slight angle, so leave a few pixels for its corners.
  const halfW = width / 2 + 6
  const halfH = height / 2 + 6
  const clampAxis = (value: number, half: number, span: number) =>
    span <= half * 2
      ? span / 2
      : Math.min(Math.max(value, half), span - half)
  return {
    x: clampAxis(x, halfW, viewport.w),
    y: clampAxis(y, halfH, viewport.h),
  }
}

interface PinnedPaperProps {
  animalId: string
  x: number
  y: number
  z: number
  viewport: StageViewport
  /** True after the user clicked this paper; stays revealed while hovered. */
  revealed: boolean
  /** True while Ctrl pass-through has the pointer over this paper. */
  controlPreview: boolean
  initialArchive: AnimalArchive | null
  onMoved: (animalId: string, x: number, y: number) => void
  onRaise: (animalId: string) => void
  onClose: () => void
  onTogglePin: () => void
  onSnapshot: (archive: AnimalArchive | null) => void
}

/**
 * A pinned paper is its own little window: it carries its own position and
 * can be dragged anywhere on the stage by its existing header area. Pressing
 * any part of it raises it above the other pinned papers.
 */
function PinnedPaper({
  animalId,
  x,
  y,
  z,
  viewport,
  revealed,
  controlPreview,
  initialArchive,
  onMoved,
  onRaise,
  onClose,
  onTogglePin,
  onSnapshot,
}: PinnedPaperProps) {
  const slotRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
    x: number
    y: number
  } | null>(null)

  // Keep every paper reachable after the stage changes size.
  useEffect(() => {
    const slot = slotRef.current
    if (!slot) return
    const next = clampPinnedPosition(
      x,
      y,
      slot.offsetWidth,
      slot.offsetHeight,
      viewport,
    )
    if (next.x !== x || next.y !== y) {
      onMoved(animalId, next.x, next.y)
    }
  }, [animalId, viewport, x, y, onMoved])

  const beginDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const target = event.target
    if (!(target instanceof Element)) return
    // Controls keep their editing/click behaviour. The paper's existing top
    // margin and the toolbar's own background are its window header: no
    // extra band is added, so a pinned paper lays out exactly like the modal.
    if (
      target.closest(
        'button, input, textarea, select, option, a, [contenteditable="true"]',
      )
    ) {
      return
    }
    // The sheet layer owns the pointer while an idle paper hides its title
    // band; its top strip is the same header handle.
    const header =
      target.closest('.journal-bar') || target.closest('.journal-sheet')
    if (!header && target !== event.currentTarget) return
    const bounds = event.currentTarget.getBoundingClientRect()
    if (event.clientY - bounds.top > 64) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: x,
      originY: y,
      x,
      y,
    }
    slotRef.current?.classList.add('is-moving')
  }

  const moveDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const slot = slotRef.current
    if (!slot) return
    event.stopPropagation()
    const next = clampPinnedPosition(
      drag.originX + event.clientX - drag.startX,
      drag.originY + event.clientY - drag.startY,
      slot.offsetWidth,
      slot.offsetHeight,
      { w: window.innerWidth, h: window.innerHeight },
    )
    drag.x = next.x
    drag.y = next.y
    // Direct DOM writes keep dragging smooth; the position is committed to
    // React state once, on release.
    slot.style.left = `${next.x}px`
    slot.style.top = `${next.y}px`
  }

  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    slotRef.current?.classList.remove('is-moving')
    onMoved(animalId, drag.x, drag.y)
  }

  // A render triggered mid-drag (another paper changing) must not snap the
  // slot back to its pre-drag coordinates.
  const left = dragRef.current?.x ?? x
  const top = dragRef.current?.y ?? y

  return (
    <div
      ref={slotRef}
      className={`journal-pinned-slot${revealed ? ' is-awake' : ''}${
        controlPreview ? ' is-control-preview' : ''
      }`}
      style={{ left, top, zIndex: z }}
      data-pinned-animal-id={animalId}
      onPointerDownCapture={() => onRaise(animalId)}
    >
      <OverlayJournal
        animalId={animalId}
        pinned
        revealed={revealed}
        initialArchive={initialArchive}
        onClose={onClose}
        onTogglePin={onTogglePin}
        onSnapshot={onSnapshot}
        dragProps={{
          onPointerDown: beginDrag,
          onPointerMove: moveDrag,
          onPointerUp: endDrag,
          onPointerCancel: endDrag,
          onLostPointerCapture: endDrag,
        }}
      />
    </div>
  )
}

/**
 * The transparent screen-wide stage. It never owns pasture data: it receives
 * reminder snapshots, reports removals back to the main window, and asks the
 * pasture bridge for the paper when a beast is double-clicked.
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
  /**
   * Ctrl as observed on this stage. It comes from forwarded pointer moves,
   * the stage's own keyboard when focused, and the pasture's key reports.
   */
  const controlHeldRef = useRef(false)
  /**
   * True while Ctrl actually yields the pointer. A paper/beast gesture keeps
   * it false so the main process never drops input mid-capture.
   */
  const controlThroughRef = useRef(false)
  /** Last gesture flag reported to the main process. */
  const gestureBusyRef = useRef(false)
  /** The animal whose modal archive is currently open on the stage. */
  const [archiveAnimalId, setArchiveAnimalId] = useState<string | null>(null)
  /** True when the modal paper was just unpinned and must not animate in. */
  const [modalRestored, setModalRestored] = useState(false)
  /** A restored modal keeps the spot where its pinned paper was. */
  const [modalPosition, setModalPosition] = useState<{
    x: number
    y: number
  } | null>(null)
  const archiveOpenRef = useRef(false)
  archiveOpenRef.current = archiveAnimalId !== null
  /** Pinned papers and their independent stage positions. */
  const [pinnedPapers, setPinnedPapers] = useState<PinnedPaperState[]>([])
  /**
   * The pinned paper the pointer is over. Hover is tracked from the same
   * elementFromPoint pass that arms clicks: CSS :hover alone is not a reliable
   * signal while the stage is click-through with forwarded mouse moves.
   */
  const [hoveredPinnedId, setHoveredPinnedId] = useState<string | null>(null)
  /**
   * The pinned paper the user clicked while the pointer was over it. Passing
   * over a paper leaves it quiet (saved opacity, tucked title); a click wakes
   * it, and moving the pointer off that paper puts it back to sleep.
   */
  const [awakePinnedId, setAwakePinnedId] = useState<string | null>(null)
  /**
   * The pinned paper under the pointer while Ctrl yields the stage's input.
   * Normal hover is suppressed in that mode so the title band stays tucked,
   * but the paper fades to the minimum opacity so the user can see what the
   * pass-through click is about to reach.
   */
  const [controlPreviewId, setControlPreviewId] = useState<string | null>(null)
  /**
   * Latest known archive data per animal. This is a ref, not state: papers
   * read it when they mount (so a mode switch can render its content on the
   * very first frame) without making every keystroke re-render the herd.
   */
  const archiveSnapshotsRef = useRef(
    new Map<string, AnimalArchive | null>(),
  )
  const dragRef = useRef<BeastDrag | null>(null)
  /**
   * A pointer that went down on a pinned paper (resize handle, text
   * selection, buttons) keeps the stage interactive until it comes up, even
   * if the gesture travels beyond the paper's edge.
   */
  const paperGestureRef = useRef(false)
  /** A drag must not turn its trailing clicks into a double-click open. */
  const suppressOpenRef = useRef(0)
  /** Last observed pointer position, for re-arming without a fresh move. */
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null)
  /** Which edges of this stage open into another display. */
  const stageInfoRef = useRef<OverlayStageInfo | null>(null)
  /** Grazing bubbles that were started by the idle chatter scheduler. */
  const [chatterTexts, setChatterTexts] = useState<
    ReadonlyMap<string, string>
  >(() => new Map())
  /** Grazing bubbles that exist because the pointer is resting on a beast. */
  const [hoverTexts, setHoverTexts] = useState<ReadonlyMap<string, string>>(
    () => new Map(),
  )
  /** The beast currently under the pointer, if it is grazing. */
  const hoverKeyRef = useRef<string | null>(null)
  const hoverTimersRef = useRef(new Map<string, number>())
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
    initStageSoundBridge()
    return window.penOverlay?.onReminders((next) => setReminders(next))
  }, [])

  useEffect(() => {
    return window.penOverlay?.onStageInfo((info) => {
      stageInfoRef.current = info
    })
  }, [])

  useEffect(() => {
    return window.penOverlay?.onPinnedArchives(
      (archives: PinnedArchiveView[]) => {
        setPinnedPapers((previous) => {
          const existing = new Map(
            previous.map((paper) => [paper.animalId, paper]),
          )
          // New papers stack above anything already on the stage. The rank is
          // derived from the current list, so this update stays pure.
          let topZ = previous.reduce(
            (highest, paper) => Math.max(highest, paper.z),
            0,
          )
          return archives.map(({ animalId, position }) => {
            const known = existing.get(animalId)
            if (known) return known
            topZ += 1
            // A paper pinned from the pasture's in-app archive arrives with
            // its screen centre so it lands exactly where the modal was;
            // a stage pin already knows its spot and falls back to centre.
            return {
              animalId,
              x: position
                ? position.x - window.screenX
                : viewportRef.current.w / 2,
              y: position
                ? position.y - window.screenY
                : viewportRef.current.h / 2,
              z: topZ,
            }
          })
        })
      },
    )
  }, [])

  useEffect(() => {
    return window.penOverlay?.onArchiveState((state) => {
      archiveSnapshotsRef.current.set(state.animalId, state.archive)
    })
  }, [])

  useEffect(() => {
    // The pasture can observe Ctrl while it has focus and the pointer rests
    // on this stage; apply it locally without echoing it back.
    return window.penOverlay?.onControlThrough((enabled) => {
      observeControl(enabled, false)
    })
  }, [])

  useEffect(() => {
    return window.penOverlay?.onArchiveDismiss((notice) => {
      // Main closed this stage's optimistic modal (the animal is pinned on
      // another display, or that display's paper took the modal slot).
      setArchiveAnimalId((current) =>
        current === notice.animalId ? null : current,
      )
      setModalRestored(false)
      setModalPosition(null)
    })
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
      for (const timer of hoverTimersRef.current.values()) {
        window.clearTimeout(timer)
      }
      hoverTimersRef.current.clear()
    },
    [],
  )

  function modeOf(key: string, mode: 'walk' | 'graze') {
    const el = beastRefs.current.get(key)
    if (el && el.dataset.mode !== mode) el.dataset.mode = mode
  }

  /**
   * Mirror the stage's click-through state in the main process. Kept in one
   * place so a drag that ends outside this display, a closed archive and a
   * pointer move cannot leave the renderer's mirror and the window's real
   * hit-testing disagreeing.
   */
  function setStageInteractive(next: boolean) {
    if (next === interactiveRef.current) return
    interactiveRef.current = next
    window.penOverlay?.setInteractive(next)
  }

  /** Send the physical Ctrl state; the main process owns the input gate. */
  function reportControlThrough() {
    window.penOverlay?.setControlThrough(controlHeldRef.current)
  }

  /**
   * Tell main whether a pointer-capturing gesture owns this stage. It is a
   * separate signal from Ctrl so a Ctrl release during a gesture cannot
   * un-gate the paper mid-capture (and an echo cannot erase the key state).
   */
  function reportGesture() {
    const busy = Boolean(paperGestureRef.current || dragRef.current)
    if (busy === gestureBusyRef.current) return
    gestureBusyRef.current = busy
    window.penOverlay?.setGesture(busy)
  }

  /**
   * Reflect the paper under a hit-test target in the stage state. Ctrl
   * pass-through keeps the paper asleep and previews it instead. A paper
   * stays awake only while the pointer is over that same paper, so merely
   * entering a paper never reveals it.
   */
  function syncPinnedPointer(target: Element | null) {
    const pinnedId = pinnedPaperIdAt(target)
    const through = controlThroughRef.current
    setHoveredPinnedId(through ? null : pinnedId)
    setControlPreviewId(through ? pinnedId : null)
    setAwakePinnedId((current) =>
      !through && pinnedId !== null && current === pinnedId ? current : null,
    )
  }

  /**
   * Re-derive whether Ctrl yields the pointer and reflect it in the DOM
   * synchronously (class first, React state second) so crossing the paper
   * with Ctrl held can never flash it opaque. Gestures win over Ctrl: the
   * main process must not drop input while a drag/resize owns the pointer.
   */
  function syncControlVisuals() {
    const active =
      controlHeldRef.current &&
      !paperGestureRef.current &&
      !dragRef.current
    if (active === controlThroughRef.current) return
    const wasActive = controlThroughRef.current
    controlThroughRef.current = active
    document.documentElement.classList.toggle(
      'is-control-through',
      active,
    )
    if (active) {
      setHoveredPinnedId(null)
      // Ctrl puts the paper back to sleep: a click only wakes it again after
      // the key is released.
      setAwakePinnedId(null)
      // Ctrl may be pressed while the pointer already rests on a paper, so
      // preview from the last known position instead of waiting for a move.
      const point = lastPointerRef.current
      const target = point
        ? document.elementFromPoint(point.x, point.y)
        : null
      setControlPreviewId(pinnedPaperIdAt(target))
      const hovering = hoverKeyRef.current
      hoverKeyRef.current = null
      if (hovering) scheduleHoverBubbleHide(hovering)
      return
    }
    setControlPreviewId(null)
    // Ctrl was released (or a gesture ended): show the paper under the last
    // known pointer again without waiting for a fresh move.
    if (wasActive) {
      const point = lastPointerRef.current
      if (!point) return
      const target = document.elementFromPoint(point.x, point.y)
      setHoveredPinnedId(pinnedPaperIdAt(target))
    }
  }

  /**
   * A source observed Ctrl. Local observations (pointer/key) report to the
   * main process; the main-process broadcast does not, to avoid a loop.
   */
  function observeControl(next: boolean, report: boolean) {
    if (next === controlHeldRef.current) return
    controlHeldRef.current = next
    syncControlVisuals()
    if (report) reportControlThrough()
  }

  /** Re-derive after a gesture begins/ends and tell main it is over. */
  function refreshControl() {
    syncControlVisuals()
    reportGesture()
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
   * A short stroll target; grazing pauses between strolls let the animal
   * wander across the whole screen over time. Candidates whose straight path
   * would pass through another beast are rejected when possible: two walkers
   * aimed past each other are exactly the face-off the separation pass alone
   * can never resolve.
   */
  function pickRoamTarget(key: string, roamer: Roamer, w: number, h: number) {
    const size = sizeRef.current
    const mx = size / 2
    const my = (size * 0.73333) / 2
    const stroll = clamp(Math.min(w, h) * 0.2, 120, 320)
    const others: { x: number; y: number }[] = []
    for (const [otherKey, other] of roamersRef.current) {
      if (otherKey !== key) others.push({ x: other.x, y: other.y })
    }
    const requiredClearance = size * 0.95
    let bestX = roamer.x
    let bestY = roamer.y
    let bestClearance = -Infinity
    for (let attempt = 0; attempt < 10; attempt += 1) {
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
      if (Math.hypot(x - roamer.x, y - roamer.y) <= size * 0.35) continue
      let clearance = Infinity
      for (const other of others) {
        clearance = Math.min(
          clearance,
          pointSegmentDistance(
            other.x,
            other.y,
            roamer.x,
            roamer.y,
            x,
            y,
          ),
        )
        // This candidate can no longer beat the best one; stop measuring.
        if (clearance <= bestClearance) break
      }
      if (clearance <= bestClearance) continue
      bestClearance = clearance
      bestX = x
      bestY = y
      if (clearance >= requiredClearance) break
    }
    roamer.targetX = bestX
    roamer.targetY = bestY
    // The progress watch starts with the walk; a blocked beast is noticed
    // within one window rather than leaning into another body indefinitely.
    roamer.progressX = roamer.x
    roamer.progressY = roamer.y
    roamer.progressAt = performance.now()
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

  function cancelHoverTimer(key: string) {
    const timer = hoverTimersRef.current.get(key)
    if (timer === undefined) return
    window.clearTimeout(timer)
    hoverTimersRef.current.delete(key)
  }

  function removeHoverBubble(key: string) {
    cancelHoverTimer(key)
    if (hoverKeyRef.current === key) hoverKeyRef.current = null
    setHoverTexts((previous) => {
      if (!previous.has(key)) return previous
      const next = new Map(previous)
      next.delete(key)
      return next
    })
  }

  /** The pointer settled on a released beast: quote one unfinished row. */
  function showHoverBubble(key: string) {
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item || item.phase === 'leaving' || !item.grazing || item.mute) {
      return
    }
    cancelHoverTimer(key)
    setHoverTexts((previous) => {
      if (previous.has(key)) return previous
      const next = new Map(previous)
      next.set(key, speechTextOf(item))
      return next
    })
    // The bubble is a bubble: give it the same soft voice as idle chatter.
    playStageBubbleVoice(item.kind, item.temper)
  }

  /**
   * Delay hiding by a beat so the pointer can travel from the beast to its
   * bubble (the bubble is clickable) without the paper vanishing under it.
   */
  function scheduleHoverBubbleHide(key: string) {
    if (hoverTimersRef.current.has(key)) return
    const timer = window.setTimeout(() => {
      hoverTimersRef.current.delete(key)
      setHoverTexts((previous) => {
        if (!previous.has(key)) return previous
        const next = new Map(previous)
        next.delete(key)
        return next
      })
    }, HOVER_BUBBLE_LINGER_MS)
    hoverTimersRef.current.set(key, timer)
  }

  /**
   * Reconcile the hover bubble with what is under a pointer position. Used
   * both by pointer moves (the window is click-through, so forwarded moves
   * are the only guaranteed hover signal) and by the slow chatter tick, so a
   * bubble also disappears when the beast wanders out from under a pointer
   * that never moved.
   */
  function refreshHoverAt(clientX: number, clientY: number) {
    // Ctrl is yielding the pointer to the window below; the herd must not
    // react to a pointer that no longer belongs to this stage.
    if (controlThroughRef.current) {
      const previous = hoverKeyRef.current
      hoverKeyRef.current = null
      if (previous) scheduleHoverBubbleHide(previous)
      return
    }
    const target = document.elementFromPoint(clientX, clientY)
    const beast = target?.closest<HTMLElement>(
      '.reminder-beast[data-beast-key]',
    )
    const hovering =
      beast && target?.closest('.reminder-art, .reminder-bubble')
        ? beast.dataset.beastKey ?? null
        : null
    if (hovering === hoverKeyRef.current) return
    const previous = hoverKeyRef.current
    hoverKeyRef.current = hovering
    if (previous) scheduleHoverBubbleHide(previous)
    if (hovering) showHoverBubble(hovering)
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
      removeHoverBubble(key)
      setActive((previous) => previous.filter((item) => item.key !== key))
    }, LEAVE_MS)
    removeTimersRef.current.set(key, timer)
  }

  function openArchive(animalId: string) {
    if (archiveOpenRef.current) return
    if (performance.now() < suppressOpenRef.current) return
    // A pinned paper already owns this animal; there is no second modal copy
    // of the same paper to open.
    if (pinnedPapers.some((paper) => paper.animalId === animalId)) return
    setModalRestored(false)
    setModalPosition(null)
    setArchiveAnimalId(animalId)
  }

  function closeArchive() {
    setArchiveAnimalId(null)
    setModalRestored(false)
    setModalPosition(null)
    // The paper's full-screen backdrop unmounts with it; re-arming the stage
    // (rather than forcing click-through off) happens in the effect below,
    // once the backdrop no longer covers the beast under the pointer.
  }

  /**
   * Modal paper → floating pinned paper. The pinned paper is added in the
   * same update that removes the modal, and it starts with the archive data
   * already in `archiveSnapshotsRef`, so nothing blinks between the modes.
   */
  function pinArchive(animalId: string) {
    const spot = modalPosition ?? {
      x: viewportRef.current.w / 2,
      y: viewportRef.current.h / 2,
    }
    setPinnedPapers((previous) => {
      if (previous.some((paper) => paper.animalId === animalId)) {
        return previous
      }
      const z =
        previous.reduce(
          (highest, paper) => Math.max(highest, paper.z),
          0,
        ) + 1
      return [...previous, { animalId, ...spot, z }]
    })
    window.penOverlay?.pinArchive(animalId)
    setArchiveAnimalId(null)
    setModalRestored(false)
    setModalPosition(null)
  }

  function closePinnedArchive(animalId: string) {
    setPinnedPapers((previous) =>
      previous.filter((paper) => paper.animalId !== animalId),
    )
    setHoveredPinnedId((current) =>
      current === animalId ? null : current,
    )
    setControlPreviewId((current) =>
      current === animalId ? null : current,
    )
    window.penOverlay?.unpinArchive(animalId)
  }

  /** Pinned paper → modal paper, keeping the same animal and edits. */
  function unpinArchiveToModal(animalId: string) {
    const paper = pinnedPapers.find((item) => item.animalId === animalId)
    setModalRestored(true)
    setModalPosition(paper ? { x: paper.x, y: paper.y } : null)
    setArchiveAnimalId(animalId)
    setPinnedPapers((previous) =>
      previous.filter((item) => item.animalId !== animalId),
    )
    window.penOverlay?.unpinArchive(animalId)
    window.penOverlay?.openArchive(animalId)
  }

  function movePinnedArchive(
    animalId: string,
    x: number,
    y: number,
  ) {
    setPinnedPapers((previous) =>
      previous.map((paper) =>
        paper.animalId === animalId ? { ...paper, x, y } : paper,
      ),
    )
  }

  /** Bring the paper under the pointer in front of every other pinned paper. */
  function raisePinnedArchive(animalId: string) {
    setPinnedPapers((previous) => {
      if (previous.length < 2) return previous
      let topZ = -Infinity
      let targetZ = -Infinity
      for (const paper of previous) {
        if (paper.z > topZ) topZ = paper.z
        if (paper.animalId === animalId) targetZ = paper.z
      }
      if (targetZ === -Infinity || targetZ === topZ) return previous
      const z = topZ + 1
      return previous.map((paper) =>
        paper.animalId === animalId ? { ...paper, z } : paper,
      )
    })
  }

  // The pasture can convert an open paper to a pinned one (the user pinned
  // it from the in-app journal). If that happens under our feet, let the
  // pinned layer take over instead of leaving a modal duplicate behind.
  useEffect(() => {
    if (
      archiveAnimalId !== null &&
      pinnedPapers.some((paper) => paper.animalId === archiveAnimalId)
    ) {
      setArchiveAnimalId(null)
      setModalPosition(null)
    }
  }, [archiveAnimalId, pinnedPapers])

  /**
   * After the paper unmounts, re-evaluate the stage under the last known
   * pointer position. Waiting for the next mousemove would leave a
   * stationary pointer click-through: a click on the beast right after
   * closing the paper would fall through to the desktop. The same pass runs
   * when a pinned paper appears or disappears under the pointer.
   */
  useEffect(() => {
    if (archiveAnimalId !== null) {
      setHoveredPinnedId(null)
      setControlPreviewId(null)
      setAwakePinnedId(null)
      return
    }
    const point = lastPointerRef.current
    if (!point) return
    const target = document.elementFromPoint(point.x, point.y)
    const next = Boolean(target?.closest(INTERACTIVE_SELECTOR))
    // Always send: main may have restored click-through while moving focus
    // to another display's paper, so the local mirror can be stale here.
    interactiveRef.current = next
    window.penOverlay?.setInteractive(next)
    syncPinnedPointer(target)
    // The paper DOM must be gone before elementFromPoint can see what is
    // underneath; the pinned list covers appearing/disappearing papers.
  }, [archiveAnimalId, pinnedPapers])

  function beginBeastDrag(
    event: ReactPointerEvent<HTMLDivElement>,
    key: string,
  ) {
    if (event.button !== 0 || archiveOpenRef.current) return
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item || item.phase === 'leaving') return
    const roamer = roamersRef.current.get(key)
    if (!roamer) return
    event.stopPropagation()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    // A carried beast should not keep quoting a row while it follows the
    // pointer; the hover bubble belongs to resting under the cursor.
    removeHoverBubble(key)
    const wrapper = beastRefs.current.get(key) ?? event.currentTarget
    const size = sizeRef.current
    dragRef.current = {
      key,
      pointerId: event.pointerId,
      screenOffsetX: roamer.x + window.screenX - event.screenX,
      screenOffsetY: roamer.y + window.screenY - event.screenY,
      startX: event.clientX,
      startY: event.clientY,
      lastScreenX: event.screenX,
      lastScreenY: event.screenY,
      moved: false,
      outside: false,
      width: size,
      height: size * 0.73333,
      kind: item.kind,
      seed: item.seed,
      temper: item.temper,
      element: event.currentTarget,
      wrapper,
    }
    roamer.dragging = true
    roamer.pauseUntil = 0
    wrapper.classList.add('is-grabbed')
    // Ctrl must not drop input while this gesture owns the pointer.
    refreshControl()
  }

  /**
   * Stream the grabbed beast's screen-space pose to the main process. The
   * source stage keeps the pointer capture; main relays the pose to whichever
   * other display's stage the body is currently over, so the animal can cross
   * a monitor boundary instead of being thrown off the stage.
   */
  function carryPose(drag: BeastDrag, roamer: Roamer): CarriedBeastPose {
    return {
      key: drag.key,
      kind: drag.kind,
      seed: drag.seed,
      temper: drag.temper,
      width: drag.width,
      height: drag.height,
      facing: roamer.facing,
      x: drag.lastScreenX + drag.screenOffsetX,
      y: drag.lastScreenY + drag.screenOffsetY,
      pointerX: drag.lastScreenX,
      pointerY: drag.lastScreenY,
    }
  }

  function moveBeastDrag(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    const roamer = roamersRef.current.get(drag.key)
    if (!roamer) {
      dragRef.current = null
      return
    }
    if (drag.moved && event.buttons === 0) {
      // The button came up without a pointerup reaching us (e.g. outside a
      // captured window); settle the drag at the last known position.
      finishBeastDrag(event, false)
      return
    }
    event.stopPropagation()
    if (!drag.moved) {
      if (
        Math.hypot(
          event.clientX - drag.startX,
          event.clientY - drag.startY,
        ) < 6
      ) {
        return
      }
      drag.moved = true
    }
    drag.lastScreenX = event.screenX
    drag.lastScreenY = event.screenY
    // Position from screen coordinates: when the body crosses a display
    // boundary the target stage draws it in the same physical spot.
    roamer.x = event.screenX + drag.screenOffsetX - window.screenX
    roamer.y = event.screenY + drag.screenOffsetY - window.screenY
    const stageInfo = stageInfoRef.current
    drag.outside = stageInfo
      ? isPointAtOuterEdge(
          event.screenX,
          event.screenY,
          stageInfo.bounds,
          stageInfo.outerEdges,
          DRAG_OUT_EDGE_PX,
        )
      : false
    drag.wrapper.classList.toggle('is-outside', drag.outside)
    moveBeast(drag.key, roamer.x, roamer.y)
    if (Math.abs(event.clientX - drag.startX) > 1) {
      const facing: 1 | -1 = event.clientX >= drag.startX ? 1 : -1
      if (facing !== roamer.facing) {
        roamer.facing = facing
        faceBeast(drag.key, facing)
      }
    }
    window.penOverlay?.carryBeast(carryPose(drag, roamer))
  }

  /** Re-evaluate click-through at the release point after a beast drag. */
  function refreshStagePointer(drag: BeastDrag) {
    const target = document.elementFromPoint(
      drag.lastScreenX - window.screenX,
      drag.lastScreenY - window.screenY,
    )
    setStageInteractive(Boolean(target?.closest(INTERACTIVE_SELECTOR)))
    syncPinnedPointer(target)
  }

  function settleBeastDrag(pointerId: number, cancelled: boolean) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== pointerId) return
    dragRef.current = null
    // A beast gesture owns the pointer; only now may Ctrl yield it again.
    refreshControl()
    drag.wrapper.classList.remove('is-grabbed', 'is-outside')
    const roamer = roamersRef.current.get(drag.key)
    if (!roamer) return
    roamer.dragging = false
    if (drag.moved) suppressOpenRef.current = performance.now() + 300
    // Stop the roam simulation while main resolves the drop; otherwise a
    // walk target from before the grab can carry the body away from the
    // release point for the first frame or two of the round trip.
    roamer.mode = 'graze'
    modeOf(drag.key, 'graze')
    roamer.targetX = roamer.x
    roamer.targetY = roamer.y
    roamer.pauseUntil = performance.now() + 700 + Math.random() * 900
    if (drag.moved && !cancelled) {
      // The main process owns the drop: an internal boundary hands the beast
      // to the neighbouring stage, while the desktop's outer edge dismisses
      // it. It answers with a result that keeps, moves or ejects this copy.
      window.penOverlay?.carryBeast(carryPose(drag, roamer))
      window.penOverlay?.dropBeast({
        key: drag.key,
        x: drag.lastScreenX,
        y: drag.lastScreenY,
      })
      refreshStagePointer(drag)
      return
    }
    // A cancelled gesture (or a press that never moved) stays on this stage.
    window.penOverlay?.carryBeast(null)
    containRoamer(roamer)
    moveBeast(drag.key, roamer.x, roamer.y)
    refreshStagePointer(drag)
  }

  function finishBeastDrag(
    event: ReactPointerEvent<HTMLDivElement>,
    cancelled: boolean,
  ) {
    const drag = dragRef.current
    if (
      drag &&
      !cancelled &&
      event.type === 'pointerup' &&
      Number.isFinite(event.screenX) &&
      Number.isFinite(event.screenY)
    ) {
      // The release may carry the final pointer position even when no
      // pointermove landed there; settle at the event's coordinates.
      drag.lastScreenX = event.screenX
      drag.lastScreenY = event.screenY
    }
    settleBeastDrag(event.pointerId, cancelled)
  }

  /** Fade this stage's copy after another stage took the beast over. */
  function fadeBeastOut(key: string) {
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item || item.phase === 'leaving') return
    const drag = dragRef.current
    if (drag && drag.key === key) {
      drag.wrapper.classList.remove('is-grabbed', 'is-outside')
      dragRef.current = null
    }
    removeHoverBubble(key)
    setActive((previous) =>
      previous.map((entry) =>
        entry.key === key ? { ...entry, phase: 'leaving' } : entry,
      ),
    )
    scheduleRemoval(key)
  }

  /**
   * Drop this stage's copy after main dismissed the beast (outer edge).
   * Suppression keeps a snapshot that still lists the animal from reviving
   * it for the frame or two before the pasture hears about the removal.
   */
  function ejectBeast(key: string) {
    const item = activeRef.current.find((entry) => entry.key === key)
    if (!item) return
    suppressedRef.current.add(key)
    fadeBeastOut(key)
  }

  useEffect(() => {
    return window.penOverlay?.onCarryResult((result) => {
      if (result.outcome === 'kept') {
        const roamer = roamersRef.current.get(result.key)
        if (!roamer) return
        // The drop was inside this stage's display: rest where it landed.
        roamer.mode = 'graze'
        modeOf(result.key, 'graze')
        roamer.pauseUntil = performance.now() + 700 + Math.random() * 900
        containRoamer(roamer)
        moveBeast(result.key, roamer.x, roamer.y)
        return
      }
      if (result.outcome === 'moved') {
        // The target stage now owns the beast. Do not suppress it: a later
        // drag back to this display must be able to add it again.
        fadeBeastOut(result.key)
        return
      }
      ejectBeast(result.key)
    })
  }, [])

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
        let landing: { x: number; y: number }
        if (view.spawn) {
          // A beast dragged out of the app or carried over from another
          // display lands exactly where it was dropped.
          const halfW = sizeRef.current / 2
          const halfH = (sizeRef.current * 0.73333) / 2
          landing = {
            x: clamp(
              view.spawn.x - window.screenX,
              halfW,
              Math.max(halfW, w - halfW),
            ),
            y: clamp(
              view.spawn.y - window.screenY,
              halfH,
              Math.max(halfH, h - halfH),
            ),
          }
        } else {
          landing = pickLanding(
            cx,
            cy,
            occupied,
            view.grazing,
            view.grazing ? 0 : reminderIndex,
          )
        }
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
          progressX: landing.x,
          progressY: landing.y,
          progressAt: performance.now(),
          dragging: false,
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

    // A beast leaving the stage whose snapshot comes back — its reminder was
    // retimed, or it is still released — returns instead of fading away.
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
          view.mute !== item.mute ||
          !sameStringList(view.bubbleItems, item.bubbleItems))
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
                bubbleItems: view.bubbleItems,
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
      // The archive is modal: the herd waits while the paper is open, then
      // resumes exactly where it was.
      if (archiveOpenRef.current) {
        frame = requestAnimationFrame(step)
        return
      }
      const { w, h } = viewportRef.current
      const roaming = activeRef.current.filter(
        (item) => item.phase === 'roaming' || item.phase === 'fading',
      )

      for (const item of roaming) {
        const roamer = roamersRef.current.get(item.key)
        if (!roamer) continue
        if (roamer.dragging) continue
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
          pickRoamTarget(item.key, roamer, w, h)
        }

        const dx = roamer.targetX - roamer.x
        const dy = roamer.targetY - roamer.y
        const distance = Math.hypot(dx, dy)
        if (distance < 3) {
          roamer.mode = 'graze'
          modeOf(item.key, 'graze')
          roamer.pauseUntil = time + 1500 + Math.random() * 3500
          continue
        }
        // A blocked walk never closes its target: the separation pass gives
        // back exactly the step it took. If the beast has barely moved for a
        // window, stop leaning in and rest; the next stroll tries elsewhere.
        if (time - roamer.progressAt >= STUCK_WINDOW_MS) {
          const elapsed = time - roamer.progressAt
          const moved = Math.hypot(
            roamer.x - roamer.progressX,
            roamer.y - roamer.progressY,
          )
          roamer.progressAt = time
          roamer.progressX = roamer.x
          roamer.progressY = roamer.y
          if (
            moved <
            Math.max(
              3,
              roamer.speed * (elapsed / 1000) * STUCK_MOVE_RATIO,
            )
          ) {
            roamer.mode = 'graze'
            modeOf(item.key, 'graze')
            roamer.pauseUntil = time + 280 + Math.random() * 520
            roamer.targetX = roamer.x
            roamer.targetY = roamer.y
            continue
          }
        }
        const speed = roamer.speed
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
      const stopForRegroup = (
        key: string,
        roamer: Roamer,
        now: number,
      ) => {
        roamer.mode = 'graze'
        modeOf(key, 'graze')
        roamer.pauseUntil = now + 220 + Math.random() * 480
        roamer.targetX = roamer.x
        roamer.targetY = roamer.y
      }
      for (let i = 0; i < roamers.length; i += 1) {
        for (let j = i + 1; j < roamers.length; j += 1) {
          const a = roamers[i].roamer
          const b = roamers[j].roamer
          if (a.dragging || b.dragging) continue
          const dx = b.x - a.x
          const dy = b.y - a.y
          const distance = Math.hypot(dx, dy)
          if (distance === 0) {
            a.x -= 1
            b.x += 1
            continue
          }
          if (distance >= minDistance) continue
          if (
            a.mode === 'walk' &&
            b.mode === 'walk' &&
            targetsInterlock(a, b)
          ) {
            // Two walkers aimed through each other would hold each other at
            // this exact distance forever: each step forward is handed back
            // by the separation below. Let both give up the target, rest a
            // beat, and choose fresh directions once pushed apart.
            stopForRegroup(roamers[i].key, a, time)
            stopForRegroup(roamers[j].key, b, time)
          }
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
        if (entry.roamer.dragging) continue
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
      if (!roamer || roamer.dragging) continue
      containRoamer(roamer)
      moveBeast(item.key, roamer.x, roamer.y)
    }
  }, [viewport])

  // A released herd talks like the herd back home in its pen: one
  // short-lived bubble now and then, never a standing label.
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (archiveOpenRef.current) return
      // The herd moves under a stationary pointer too: re-check the beast at
      // the last known pointer position so a hover bubble follows what is
      // actually there, not the previous move event.
      if (
        !dragRef.current &&
        !paperGestureRef.current &&
        !controlThroughRef.current
      ) {
        const point = lastPointerRef.current
        if (point) refreshHoverAt(point.x, point.y)
      }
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
          // The beast under the pointer already shows a hover bubble; leave
          // that quote in place instead of replacing it mid-read.
          hoverKeyRef.current
            ? members.filter((item) => item.key !== hoverKeyRef.current)
            : members,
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
            text: speechTextOf(speaker),
            bornAt: now,
            lifetime:
              GRAZE_LIFETIME_MIN +
              Math.random() * (GRAZE_LIFETIME_MAX - GRAZE_LIFETIME_MIN),
          },
        ]
        grazeLastSpokeRef.current.set(speaker.key, now)
        grazeLastSpawnRef.current = now
        // The stage keeps its own voice: the pasture window may be minimised
        // (and therefore silent) while the herd is still on screen.
        playStageBubbleVoice(speaker.kind, speaker.temper)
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
        setChatterTexts(
          new Map(
            grazeSpeakingRef.current.map((bubble) => [
              bubble.key,
              bubble.text,
            ]),
          ),
        )
      }
    }, GRAZE_TICK_MS)

    return () => window.clearInterval(timer)
  }, [])

  // Only the animal and its bubble should capture the cursor. The host keeps
  // the window click-through and streams the global pointer (`onPointerSample`,
  // replacing Electron's `forward: true`), so a pointer sample is enough to
  // decide when to turn real clicks on. A stage is single-use: the host
  // re-arms click-through only when it (re)loads the stage, never on a normal
  // snapshot, so this mirror cannot drift out of sync.
  useEffect(() => {
    const setInteractive = setStageInteractive
    /** Safety net for a pointer that left this stage's display without a
     * final interior sample: drop hover state and disarm the stage unless a
     * gesture or modal owns the pointer. */
    const leaveStage = () => {
      if (archiveOpenRef.current || dragRef.current) return
      paperGestureRef.current = false
      refreshControl()
      setInteractive(false)
      setHoveredPinnedId(null)
      setControlPreviewId(null)
      setAwakePinnedId(null)
      lastPointerRef.current = null
      const previous = hoverKeyRef.current
      hoverKeyRef.current = null
      if (previous) scheduleHoverBubbleHide(previous)
    }
    const onSample = (sample: PointerSample) => {
      // Ctrl is continuous state on every sample, even outside the stage.
      observeControl(sample.ctrl === true, true)
      if (!sample.inside) {
        leaveStage()
        return
      }
      const event = {
        clientX: sample.clientX,
        clientY: sample.clientY,
        screenX: sample.screenX,
        screenY: sample.screenY,
        buttons: sample.buttons,
        ctrlKey: sample.ctrl,
      }
      lastPointerRef.current = { x: sample.clientX, y: sample.clientY }
      // Forwarded moves carry the real modifier state even while the stage
      // is click-through, which is the continuous source for Ctrl here.
      observeControl(event.ctrlKey === true, true)
      if (archiveOpenRef.current) {
        // The archive's full-screen backdrop owns the pointer so a click on
        // empty space can dismiss it. Keep the stage armed even when the
        // pointer leaves the window (another display) so focus loss can be
        // observed and handled.
        const previous = hoverKeyRef.current
        hoverKeyRef.current = null
        if (previous) scheduleHoverBubbleHide(previous)
        setHoveredPinnedId(null)
        setControlPreviewId(null)
        setAwakePinnedId(null)
        setInteractive(true)
        return
      }
      // A pinned paper's drag (resizing, selecting text across rows) may
      // leave the paper; keep receiving events until the button comes up.
      if (paperGestureRef.current) {
        if (event.buttons !== 0) {
          setInteractive(true)
          return
        }
        paperGestureRef.current = false
        refreshControl()
      }
      // A carried beast keeps the stage clickable even when the pointer is
      // beyond its edge; losing capture would strand the drag.
      if (dragRef.current) {
        if (event.buttons !== 0) {
          setInteractive(true)
          return
        }
        // The button came up somewhere we never saw the pointerup. Settle
        // at the last captured screen position so the beast cannot stay
        // stuck in the air (and a release outside drops where it happened).
        settleBeastDrag(dragRef.current.pointerId, false)
      }
      const target = document.elementFromPoint(event.clientX, event.clientY)
      setInteractive(Boolean(target?.closest(INTERACTIVE_SELECTOR)))
      // While Ctrl yields the pointer the paper must stay in its idle look;
      // main may also re-arm after Ctrl is released, so keep the mirror fed.
      // The pass-through preview still fades the paper under the pointer so
      // the user can see the window the click will reach. Merely entering a
      // paper does not wake it; only the pointerdown handler below does.
      syncPinnedPointer(target)
      // A released beast under the pointer quietly quotes one unfinished
      // row. Reminders keep their standing title bubble, so they are ignored
      // here.
      refreshHoverAt(event.clientX, event.clientY)
    }
    const onPaperPointerDown = (event: PointerEvent) => {
      const target = event.target
      const next = Boolean(
        target instanceof Element &&
          target.closest(
            '.journal-pinned-paper, .journal-opacity-panel',
          ),
      )
      // A press on a pinned paper wakes it. Hover alone keeps it asleep, so
      // the first click on a quiet paper only reveals it; clicks that land on
      // its visible content still reach that content as before.
      if (target instanceof Element) {
        const clickedPaper = pinnedPaperIdAt(target)
        if (clickedPaper) setAwakePinnedId(clickedPaper)
      }
      if (next === paperGestureRef.current) return
      paperGestureRef.current = next
      refreshControl()
    }
    const onPaperPointerEnd = () => {
      if (!paperGestureRef.current) return
      paperGestureRef.current = false
      refreshControl()
    }
    // Ctrl is also an editing modifier for the focused paper. Observe it
    // without preventing default (Ctrl+Enter / copy keep working).
    const onControlKey = (event: KeyboardEvent) => {
      if (event.key !== 'Control' || event.repeat) return
      observeControl(event.type === 'keydown', true)
    }
    // The host's pointer stream is the only hover source; `inside: false`
    // marks the pointer leaving this stage's display, which is the same
    // safety net the Electron build got from `mouseleave`.
    const unsubscribePointer = window.penOverlay?.onPointerSample(onSample)
    window.addEventListener('pointerdown', onPaperPointerDown, true)
    window.addEventListener('pointerup', onPaperPointerEnd, true)
    window.addEventListener('pointercancel', onPaperPointerEnd, true)
    window.addEventListener('keydown', onControlKey, true)
    window.addEventListener('keyup', onControlKey, true)
    return () => {
      unsubscribePointer?.()
      window.removeEventListener('pointerdown', onPaperPointerDown, true)
      window.removeEventListener('pointerup', onPaperPointerEnd, true)
      window.removeEventListener('pointercancel', onPaperPointerEnd, true)
      window.removeEventListener('keydown', onControlKey, true)
      window.removeEventListener('keyup', onControlKey, true)
      paperGestureRef.current = false
      controlHeldRef.current = false
      controlThroughRef.current = false
      gestureBusyRef.current = false
      document.documentElement.classList.remove('is-control-through')
      interactiveRef.current = false
      window.penOverlay?.setInteractive(false)
      window.penOverlay?.setControlThrough(false)
      window.penOverlay?.setGesture(false)
    }
  }, [])

  return (
    <>
      <div
        className={`reminder-herd${
          archiveAnimalId ? ' is-journal-open' : ''
        }`}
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
          // Reminders keep their standing title bubble. A released beast
          // quotes one unfinished checklist row: idle chatter first, or a
          // hover bubble while the pointer rests on it.
          const bubbleText = item.grazing
            ? !item.mute
              ? chatterTexts.get(item.key) ??
                hoverTexts.get(item.key)
              : undefined
            : item.title || '无题'
          return (
            <div
              key={item.key}
              data-beast-key={item.key}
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
                      openArchive(item.animalId)
                    }}
                    onPointerDown={(event) =>
                      beginBeastDrag(event, item.key)
                    }
                    onPointerMove={moveBeastDrag}
                    onPointerUp={(event) =>
                      finishBeastDrag(event, false)
                    }
                    onPointerCancel={(event) =>
                      finishBeastDrag(event, true)
                    }
                    onLostPointerCapture={(event) =>
                      // Capture is only lost after the gesture ended (or the
                      // window lost it mid-way); settle where the pointer is.
                      finishBeastDrag(event, false)
                    }
                  >
                    {item.kind === 'horse' ? (
                      <HorseArt variant={variant} seed={item.seed} />
                    ) : (
                      <CowArt variant={variant} seed={item.seed} />
                    )}
                  </div>
                </div>
                {bubbleText !== undefined && (
                  <div
                    className="reminder-bubble"
                    title={bubbleText}
                    onDoubleClick={(event) => {
                      event.stopPropagation()
                      openArchive(item.animalId)
                    }}
                  >
                    <strong title={bubbleText}>{bubbleText}</strong>
                  </div>
                )}
              </div>
            </div>
          )
        })}
        <DragPreview />
        <CarriedBeast />
      </div>
      {pinnedPapers.length > 0 && (
        <div
          className="journal-pinned-layer"
          role="region"
          aria-label="钉在屏幕上的档案"
        >
          {pinnedPapers
            .filter((paper) => paper.animalId !== archiveAnimalId)
            .map((paper) => (
              <PinnedPaper
                key={paper.animalId}
                animalId={paper.animalId}
                x={paper.x}
                y={paper.y}
                z={paper.z}
                viewport={viewport}
                revealed={
                  hoveredPinnedId === paper.animalId &&
                  awakePinnedId === paper.animalId
                }
                controlPreview={controlPreviewId === paper.animalId}
                initialArchive={
                  archiveSnapshotsRef.current.get(paper.animalId) ?? null
                }
                onMoved={movePinnedArchive}
                onRaise={raisePinnedArchive}
                onClose={() => closePinnedArchive(paper.animalId)}
                onTogglePin={() => unpinArchiveToModal(paper.animalId)}
                onSnapshot={(next) =>
                  archiveSnapshotsRef.current.set(paper.animalId, next)
                }
              />
            ))}
        </div>
      )}
      {archiveAnimalId && (
        <OverlayJournal
          key={archiveAnimalId}
          animalId={archiveAnimalId}
          initialArchive={
            modalRestored
              ? archiveSnapshotsRef.current.get(archiveAnimalId) ?? null
              : null
          }
          restored={modalRestored}
          modalPosition={modalPosition}
          onClose={closeArchive}
          onTogglePin={() => pinArchive(archiveAnimalId)}
          onSnapshot={(next) =>
            archiveSnapshotsRef.current.set(archiveAnimalId, next)
          }
        />
      )}
    </>
  )
}
