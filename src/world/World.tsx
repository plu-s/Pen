import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ANIMAL_SCALE_MAX,
  ANIMAL_SCALE_MIN,
  MOVE_VIEW_MESSAGE,
  NO_ROOM_MESSAGE,
  PASTURE_FULL_MESSAGE,
  findAnimal,
  isAnimalDone,
  useFieldStore,
} from '../state/store'
import type { Animal, Pen } from '../state/types'
import { clamp } from '../lib/random'
import {
  playComplete,
  playMunch,
} from '../audio/sound'
import {
  DEFAULT_PEN_RADIUS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  gateGeometry,
  overviewBounds,
  pastureOverCapacityWithRadius,
  penOutline,
  penRadius,
  penSpacingRadius,
  sampleSpline,
} from './geometry'
import { cameraMotion } from './cameraMotion'
import { GroundDecor, useGroundTextures } from './Ground'
import { PenView } from './Pen'
import { Rancher, RancherMenu, type ViewBounds } from './Rancher'
import { SceneOverlays } from '../ui/SceneOverlays'
import { PenSidebar } from '../ui/PenSidebar'
import { AnimalBubbles } from '../ui/AnimalBubbles'
import { dismissWheelHint, getSettings } from '../state/settings'

interface Camera {
  x: number
  y: number
  zoom: number
}

const MIN_ZOOM = 0.34
const MAX_ZOOM = 2.4
/** Focus transitions may push closer so the pen fills the whole viewport. */
const FOCUS_MAX_ZOOM = 6
const CAMERA_IDLE_MS = 200
/** Breathing room between the paper sidebar and the focused pen. */
const PEN_SIDEBAR_GAP = 16
/** Keep a focused pen clear of the window-control strip along the top. */
const TITLEBAR_SAFE_TOP = 40

function readWheelHintDismissed(): boolean {
  return getSettings().wheelHintDismissed
}

function minZoomFor(width: number, height: number) {
  if (!width || !height) return MIN_ZOOM
  return Math.max(
    MIN_ZOOM,
    width / WORLD_WIDTH,
    height / WORLD_HEIGHT,
  )
}

function clampCamera(
  camera: Camera,
  width: number,
  height: number,
  overscrollLeft = 0,
) {
  const halfWidth = width / (2 * camera.zoom)
  const halfHeight = height / (2 * camera.zoom)
  // A focused pen may sit next to the left pasture edge while the paper
  // sidebar hangs over the viewport. Let the camera peek past that edge by
  // exactly the sidebar lane so the pen can sit beside the paper; the gap
  // stays hidden underneath the sidebar.
  const minX = halfWidth - Math.max(0, overscrollLeft) / camera.zoom
  // When the pasture is narrower than the viewport the normal range is empty
  // and the camera simply centres it; a focus overscroll may open it again.
  const maxX = WORLD_WIDTH - halfWidth
  camera.x =
    minX > maxX ? WORLD_WIDTH / 2 : clamp(camera.x, minX, maxX)
  camera.y =
    halfHeight * 2 >= WORLD_HEIGHT
      ? WORLD_HEIGHT / 2
      : clamp(camera.y, halfHeight, WORLD_HEIGHT - halfHeight)
}

/**
 * Screen-space lane the focused-pen paper sidebar occupies on the left.
 * Measured from the live element so the ≤900px width stays in sync; the
 * fallback mirrors the CSS for the rare frame before it mounts.
 */
function sidebarLanePx(): number {
  const sidebar = document.querySelector<HTMLElement>('.pen-sidebar')
  if (sidebar) {
    const style = getComputedStyle(sidebar)
    const left = parseFloat(style.left) || 0
    const width = parseFloat(style.width) || sidebar.offsetWidth
    if (width > 0) return left + width + PEN_SIDEBAR_GAP
  }
  return window.matchMedia('(max-width: 900px)').matches
    ? 14 + 214 + PEN_SIDEBAR_GAP
    : 26 + 260 + PEN_SIDEBAR_GAP
}

interface PenViewBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

/**
 * World-space bounds of everything a focused pen should keep on screen:
 * the irregular fence plus the name sign hanging outside the gate.
 */
function penViewBounds(pen: Pen): PenViewBounds {
  const samples = sampleSpline(penOutline(pen.seed, penRadius(pen)), 9)
  const gate = gateGeometry(pen.seed, samples)
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of samples) {
    if (point.x < minX) minX = point.x
    if (point.x > maxX) maxX = point.x
    if (point.y < minY) minY = point.y
    if (point.y > maxY) maxY = point.y
  }
  // Rails, posts and knots sit a little outside the sampled centre line.
  const railPad = 8
  minX -= railPad
  maxX += railPad
  minY -= railPad
  maxY += railPad

  // Mirror the sign's visible board so the board itself never leaves view.
  const displayName =
    pen.name.length > 10 ? `${pen.name.slice(0, 9)}…` : pen.name
  const signWidth = Math.min(200, Math.max(102, 56 + displayName.length * 15))
  const halfWidth = signWidth / 2 + 4
  // signRotation is in degrees (SVG rotate() units).
  const angle = (gate.signRotation * Math.PI) / 180
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  for (const [x, y] of [
    [-halfWidth, -20],
    [halfWidth, -20],
    [-halfWidth, 36],
    [halfWidth, 36],
  ]) {
    const rx = gate.sign.x + x * cos - y * sin
    const ry = gate.sign.y + x * sin + y * cos
    if (rx < minX) minX = rx
    if (rx > maxX) maxX = rx
    if (ry < minY) minY = ry
    if (ry > maxY) maxY = ry
  }
  return { minX, minY, maxX, maxY }
}

function findFreeSpot(
  pens: Pen[],
  center: { x: number; y: number },
  view?: { minX: number; maxX: number; minY: number; maxY: number },
): { x: number; y: number } | null {
  const radius = DEFAULT_PEN_RADIUS
  const spacing = penSpacingRadius(radius)
  const consider = (x: number, y: number) => {
    const worldMinX = spacing
    const worldMaxX = WORLD_WIDTH - spacing
    const worldMinY = spacing
    const worldMaxY = WORLD_HEIGHT - spacing
    const minX = view
      ? Math.min(worldMaxX, Math.max(worldMinX, view.minX))
      : worldMinX
    const maxX = view
      ? Math.max(worldMinX, Math.min(worldMaxX, view.maxX))
      : worldMaxX
    const minY = view
      ? Math.min(worldMaxY, Math.max(worldMinY, view.minY))
      : worldMinY
    const maxY = view
      ? Math.max(worldMinY, Math.min(worldMaxY, view.maxY))
      : worldMaxY
    if (minX > maxX || minY > maxY) return null
    const px = clamp(x, minX, maxX)
    const py = clamp(y, minY, maxY)
    const free = pens.every(
      (pen) =>
        Math.hypot(pen.x - px, pen.y - py) >=
        spacing + penSpacingRadius(penRadius(pen)),
    )
    return free ? { x: px, y: py } : null
  }

  const direct = consider(center.x, center.y)
  if (direct) return direct

  const rings = [380, 640, 900, 1160, 1420]
  for (const distance of rings) {
    for (let step = 0; step < 16; step += 1) {
      const angle = (step / 16) * Math.PI * 2
      const spot = consider(
        center.x + Math.cos(angle) * distance,
        center.y + Math.sin(angle) * distance,
      )
      if (spot) return spot
    }
  }

  if (view) return null

  // No view restriction (used to tell "move the camera" apart from "the
  // pasture is full"): scan the whole pasture coarsely.
  const columns = 14
  const rows = 10
  for (let row = 0; row <= rows; row += 1) {
    for (let column = 0; column <= columns; column += 1) {
      const spot = consider(
        (WORLD_WIDTH * column) / columns,
        (WORLD_HEIGHT * row) / rows,
      )
      if (spot) return spot
    }
  }

  return null
}

function AnimalHoverTag({ animal, hint }: { animal: Animal; hint?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let frame = 0
    let element: Element | null = null
    const follow = () => {
      if (!element || !element.isConnected) {
        element = document.querySelector(
          `[data-animal-id="${animal.id}"] .animal-hit`,
        )
      }
      const tag = ref.current
      if (element && tag) {
        const rect = element.getBoundingClientRect()
        // A beast that stepped out to the reminder stage (or a released
        // herd) is hidden in the pasture; its floating name must not linger
        // behind. Other animals keep their tags.
        const hiddenByStage =
          element.closest('.animal')?.classList.contains('is-reminding') ??
          false
        if (
          hiddenByStage ||
          rect.bottom < 0 ||
          rect.top > window.innerHeight ||
          rect.right < 0 ||
          rect.left > window.innerWidth
        ) {
          tag.style.visibility = 'hidden'
        } else {
          const left = Math.min(
            Math.max(rect.left + rect.width / 2, 92),
            window.innerWidth - 92,
          )
          tag.style.left = `${left}px`
          tag.style.top = `${Math.max(rect.top - 8, 72)}px`
          tag.style.visibility = 'visible'
        }
      } else if (tag) {
        tag.style.visibility = 'hidden'
      }
      frame = requestAnimationFrame(follow)
    }
    frame = requestAnimationFrame(follow)
    return () => cancelAnimationFrame(frame)
  }, [animal.id])

  return (
    <div
      className="hover-tag"
      ref={ref}
      style={{ visibility: 'hidden' }}
      aria-hidden="true"
    >
      <span className="hover-tag-title" style={{ fontFamily: '"KaiTi", serif' }}>
        {animal.title || '无题'}
      </span>
      {hint && <span className="hover-tag-hint">滚轮停在身上可调进度</span>}
    </div>
  )
}

export function World() {
  const pens = useFieldStore((state) => state.pens)
  const focusedPenId = useFieldStore((state) => state.focusedPenId)
  const selectedAnimalId = useFieldStore((state) => state.selectedAnimalId)
  const createPen = useFieldStore((state) => state.createPen)
  const focusPen = useFieldStore((state) => state.focusPen)
  const overlayOpen = useFieldStore((state) =>
    Boolean(
      state.confirm ||
        state.journalAnimalId ||
        state.penMenuId ||
        state.editingPenId ||
        state.searchOpen ||
        state.rancherMenu,
    ),
  )

  const focusedPen = useMemo(
    () =>
      focusedPenId
        ? (pens.find((pen) => pen.id === focusedPenId) ?? null)
        : null,
    [focusedPenId, pens],
  )

  const textures = useGroundTextures()
  const viewportRef = useRef<HTMLDivElement>(null)
  const worldRef = useRef<HTMLDivElement>(null)
  const cameraRef = useRef<Camera>({
    x: WORLD_WIDTH / 2,
    y: WORLD_HEIGHT / 2,
    zoom: 0.7,
  })
  const sizeRef = useRef({ w: 0, h: 0 })
  const flyRef = useRef<number | null>(null)
  const zoomRafRef = useRef<number | null>(null)
  const zoomGoalRef = useRef<number | null>(null)
  const zoomAnchorRef = useRef<{
    worldX: number
    worldY: number
    localX: number
    localY: number
  } | null>(null)
  const movingTimerRef = useRef<number | undefined>(undefined)
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    cameraX: number
    cameraY: number
    moved: boolean
  } | null>(null)
  const hoverFrameRef = useRef(0)
  const gaugeTimerRef = useRef<number | undefined>(undefined)
  const pensRef = useRef(pens)
  pensRef.current = pens
  const overviewCameraRef = useRef<Camera | null>(null)
  const previousFocusRef = useRef<string | null>(focusedPenId)
  const focusPenRef = useRef(focusedPenId)
  /** Sidebar lane the focused camera may overscroll on the left; 0 otherwise. */
  const focusLaneRef = useRef(0)
  const lastAddRef = useRef(0)
  const didInitialFitRef = useRef(false)
  focusPenRef.current = focusedPenId

  const [dimensions, setDimensions] = useState({ w: 0, h: 0 })
  const [hoveredAnimalId, setHoveredAnimalId] = useState<string | null>(null)
  const [wheelHintDismissed, setWheelHintDismissed] =
    useState(readWheelHintDismissed)
  const wheelHintRef = useRef(wheelHintDismissed)
  wheelHintRef.current = wheelHintDismissed
  const [gauge, setGauge] = useState<{
    x: number
    y: number
    scale: number
  } | null>(null)

  const getViewBounds = useCallback((): ViewBounds | null => {
    const { w, h } = sizeRef.current
    if (!w || !h) return null
    const camera = cameraRef.current
    const halfWidth = w / (2 * camera.zoom)
    const halfHeight = h / (2 * camera.zoom)
    return {
      minX: camera.x - halfWidth,
      maxX: camera.x + halfWidth,
      minY: camera.y - halfHeight,
      maxY: camera.y + halfHeight,
    }
  }, [])

  const applyCamera = useCallback(() => {
    const world = worldRef.current
    if (!world) return
    const { w, h } = sizeRef.current
    const camera = cameraRef.current
    cameraMotion.zoom = camera.zoom
    world.style.transform = `translate3d(${w / 2 - camera.x * camera.zoom}px, ${
      h / 2 - camera.y * camera.zoom
    }px, 0) scale(${camera.zoom})`
  }, [])

  const cancelFly = useCallback(() => {
    if (flyRef.current) {
      cancelAnimationFrame(flyRef.current)
      flyRef.current = null
    }
  }, [])

  const cancelZoom = useCallback(() => {
    if (zoomRafRef.current) {
      cancelAnimationFrame(zoomRafRef.current)
      zoomRafRef.current = null
    }
    zoomGoalRef.current = null
    zoomAnchorRef.current = null
  }, [])

  const markCameraMoving = useCallback(() => {
    cameraMotion.moving = true
    viewportRef.current?.classList.add('is-camera-moving')
    window.clearTimeout(movingTimerRef.current)
    movingTimerRef.current = window.setTimeout(() => {
      cameraMotion.moving = false
      viewportRef.current?.classList.remove('is-camera-moving')
    }, CAMERA_IDLE_MS)
  }, [])

  const flyTo = useCallback(
    (target: Camera, animate = true, onDone?: () => void) => {
      cancelFly()
      cancelZoom()
      const { w, h } = sizeRef.current
      if (!w || !h) {
        cameraRef.current = { ...target }
        onDone?.()
        return
      }
      const clampedTarget = { ...target }
      clampCamera(clampedTarget, w, h, focusLaneRef.current)
      if (!animate) {
        cameraRef.current = { ...clampedTarget }
        applyCamera()
        onDone?.()
        return
      }
      const from = { ...cameraRef.current }
      const start = performance.now()
      const duration = 760
      const ease = (t: number) => 1 - Math.pow(1 - t, 3)
      const step = (now: number) => {
        const t = Math.min(1, (now - start) / duration)
        const e = ease(t)
        const camera = cameraRef.current
        camera.x = from.x + (clampedTarget.x - from.x) * e
        camera.y = from.y + (clampedTarget.y - from.y) * e
        camera.zoom = Math.exp(
          Math.log(from.zoom) +
            (Math.log(clampedTarget.zoom) - Math.log(from.zoom)) * e,
        )
        clampCamera(camera, w, h, focusLaneRef.current)
        applyCamera()
        markCameraMoving()
        if (t < 1) flyRef.current = requestAnimationFrame(step)
        else {
          flyRef.current = null
          onDone?.()
        }
      }
      flyRef.current = requestAnimationFrame(step)
    },
    [applyCamera, cancelFly, cancelZoom, markCameraMoving],
  )

  const fitOverview = useCallback(
    (animate = true, onDone?: () => void) => {
      const { w, h } = sizeRef.current
      if (!w || !h) return
      const bounds = overviewBounds(pensRef.current)
      const pad = 150
      const width = Math.max(620, bounds.maxX - bounds.minX + pad * 2)
      const height = Math.max(440, bounds.maxY - bounds.minY + pad * 2)
      const zoom = clamp(
        Math.min(w / width, h / height),
        minZoomFor(w, h),
        1.2,
      )
      flyTo(
        {
          x: (bounds.minX + bounds.maxX) / 2,
          y: (bounds.minY + bounds.maxY) / 2,
          zoom,
        },
        animate,
        onDone,
      )
    },
    [flyTo],
  )

  const fitPen = useCallback(
    (pen: Pen, animate = true) => {
      const { w, h } = sizeRef.current
      if (!w || !h) return
      // The paper sidebar hangs over the left of the viewport while a pen is
      // focused, so fit the whole pen — fence and name sign — into the clear
      // area beside it instead of the full window.
      const lane = sidebarLanePx()
      focusLaneRef.current = lane
      const bounds = penViewBounds(pen)
      const inset = 10
      const zoom = clamp(
        Math.min(
          (w - lane - inset) / Math.max(1, bounds.maxX - bounds.minX),
          (h - TITLEBAR_SAFE_TOP - inset) /
            Math.max(1, bounds.maxY - bounds.minY),
        ),
        0.65,
        FOCUS_MAX_ZOOM,
      )
      const centerX = pen.x + (bounds.minX + bounds.maxX) / 2
      const centerY = pen.y + (bounds.minY + bounds.maxY) / 2
      // The drag strip covers the top of the window, so fit the pen into the
      // area below it: its centre sits half the reserved gap below the
      // viewport centre.
      const pushDown = (TITLEBAR_SAFE_TOP - inset) / 2 / zoom
      // Near the left pasture edge the normal clamp pushes the pen under the
      // paper. Start from that clamped position and nudge the camera just
      // enough to clear the sidebar — the pasture edge stays hidden behind
      // it, so no empty ground shows up.
      const halfWidth = w / (2 * zoom)
      const clampedX =
        halfWidth * 2 >= WORLD_WIDTH
          ? WORLD_WIDTH / 2
          : clamp(centerX, halfWidth, WORLD_WIDTH - halfWidth)
      const screenLeft = w / 2 + (pen.x + bounds.minX - clampedX) * zoom
      const cameraX =
        screenLeft < lane
          ? clampedX - (lane - screenLeft) / zoom
          : clampedX
      flyTo(
        {
          x: cameraX,
          y: centerY - pushDown,
          zoom,
        },
        animate,
      )
    },
    [flyTo],
  )

  const stepZoom = useCallback(() => {
    const camera = cameraRef.current
    const goal = zoomGoalRef.current
    const anchor = zoomAnchorRef.current
    const { w, h } = sizeRef.current
    if (!goal || !anchor || !w || !h) {
      zoomRafRef.current = null
      return
    }
    const difference = goal - camera.zoom
    if (Math.abs(difference) < 0.0008) {
      camera.zoom = goal
      camera.x = anchor.worldX - anchor.localX / goal
      camera.y = anchor.worldY - anchor.localY / goal
      clampCamera(camera, w, h, focusLaneRef.current)
      applyCamera()
      markCameraMoving()
      zoomRafRef.current = null
      zoomGoalRef.current = null
      zoomAnchorRef.current = null
      return
    }
    const next = camera.zoom + difference * 0.3
    camera.zoom = next
    camera.x = anchor.worldX - anchor.localX / next
    camera.y = anchor.worldY - anchor.localY / next
    clampCamera(camera, w, h, focusLaneRef.current)
    applyCamera()
    markCameraMoving()
    zoomRafRef.current = requestAnimationFrame(stepZoom)
  }, [applyCamera, markCameraMoving])

  const wheelZoom = useCallback(
    (clientX: number, clientY: number, deltaY: number) => {
      if (!focusPenRef.current) focusLaneRef.current = 0
      const viewport = viewportRef.current
      if (!viewport) return
      const rect = viewport.getBoundingClientRect()
      const { w, h } = sizeRef.current
      if (!w || !h) return
      const camera = cameraRef.current
      const localX = clientX - rect.left - w / 2
      const localY = clientY - rect.top - h / 2
      const worldX = camera.x + localX / camera.zoom
      const worldY = camera.y + localY / camera.zoom
      const factor = Math.exp(-deltaY * 0.0014)
      const base = zoomGoalRef.current ?? camera.zoom
      // A focused pen may sit closer than the normal manual-zoom ceiling;
      // don't snap back just because the user nudges the wheel.
      const goal = clamp(
        base * factor,
        minZoomFor(w, h),
        Math.max(MAX_ZOOM, camera.zoom),
      )
      if (Math.abs(goal - camera.zoom) < 0.0006 && !zoomRafRef.current) {
        return
      }
      cancelFly()
      zoomGoalRef.current = goal
      zoomAnchorRef.current = {
        worldX,
        worldY,
        localX,
        localY,
      }
      markCameraMoving()
      if (!zoomRafRef.current) {
        zoomRafRef.current = requestAnimationFrame(stepZoom)
      }
    },
    [cancelFly, markCameraMoving, stepZoom],
  )

  useLayoutEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const measure = () => {
      const rect = viewport.getBoundingClientRect()
      if (rect.width < 2 || rect.height < 2) return
      sizeRef.current = { w: rect.width, h: rect.height }
      applyCamera()
      setDimensions((previous) =>
        previous.w === Math.round(rect.width) &&
        previous.h === Math.round(rect.height)
          ? previous
          : { w: Math.round(rect.width), h: Math.round(rect.height) },
      )
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(viewport)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
      cancelFly()
      cancelZoom()
      cameraMotion.moving = false
      window.clearTimeout(movingTimerRef.current)
    }
  }, [applyCamera, cancelFly, cancelZoom])

  useEffect(() => {
    if (!dimensions.w || !dimensions.h) return
    if (!didInitialFitRef.current) {
      didInitialFitRef.current = true
      const pen = focusPenRef.current
        ? (pensRef.current.find((item) => item.id === focusPenRef.current) ??
          null)
        : null
      if (pen) fitPen(pen, false)
      else fitOverview(false)
      return
    }
    // Later viewport resizes keep the user's camera; only re-clamp it.
    const camera = cameraRef.current
    if (focusPenRef.current) focusLaneRef.current = sidebarLanePx()
    camera.zoom = Math.max(
      camera.zoom,
      minZoomFor(dimensions.w, dimensions.h),
    )
    clampCamera(camera, dimensions.w, dimensions.h, focusLaneRef.current)
    applyCamera()
  }, [dimensions.w, dimensions.h, fitOverview, fitPen, applyCamera])

  useEffect(() => {
    if (!dimensions.w || !dimensions.h) return
    if (previousFocusRef.current === focusedPenId) return
    const previous = previousFocusRef.current
    previousFocusRef.current = focusedPenId
    if (focusedPenId) {
      if (previous === null) {
        overviewCameraRef.current = { ...cameraRef.current }
      }
      const pen = pensRef.current.find((item) => item.id === focusedPenId)
      if (pen) fitPen(pen, true)
    } else {
      const saved = overviewCameraRef.current
      overviewCameraRef.current = null
      // Keep the sidebar exception while the camera flies out, so the first
      // frame doesn't snap back under the paper; drop it once we're home.
      const done = () => {
        if (!focusPenRef.current) focusLaneRef.current = 0
      }
      if (saved) flyTo(saved, true, done)
      else fitOverview(true, done)
    }
  }, [
    dimensions.w,
    dimensions.h,
    focusedPenId,
    fitPen,
    fitOverview,
    flyTo,
  ])

  useEffect(() => {
    const cancelDrag = () => {
      if (!dragRef.current) return
      dragRef.current = null
      viewportRef.current?.classList.remove('is-panning')
    }
    window.addEventListener('pointerup', cancelDrag)
    window.addEventListener('blur', cancelDrag)
    return () => {
      window.removeEventListener('pointerup', cancelDrag)
      window.removeEventListener('blur', cancelDrag)
    }
  }, [])

  const setGaugeFor = useCallback((x: number, y: number, scale: number) => {
    setGauge({ x, y, scale })
    window.clearTimeout(gaugeTimerRef.current)
    gaugeTimerRef.current = window.setTimeout(() => setGauge(null), 1200)
  }, [])

  useEffect(() => {
    return () => window.clearTimeout(gaugeTimerRef.current)
  }, [])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) return
    const onWheel = (event: WheelEvent) => {
      const target = event.target as Element | null
      if (!target) return
      if (target.closest('[data-ui]')) return
      const animalElement = target.closest('.animal') as HTMLElement | null
      const state = useFieldStore.getState()

      if (animalElement) {
        event.preventDefault()
        const animalId = animalElement.dataset.animalId
        const penId = animalElement.dataset.penId
        if (!animalId || !penId) return
        const pen = state.pens.find((item) => item.id === penId)
        const animal = pen?.animals.find((item) => item.id === animalId)
        if (!animal) return
        const delta = clamp(-event.deltaY * 0.0011, -0.1, 0.1)
        const next = clamp(
          animal.scale + delta,
          ANIMAL_SCALE_MIN,
          ANIMAL_SCALE_MAX,
        )
        const wasDone = isAnimalDone(animal)
        if (state.penMenuId) state.setPenMenu(null)
        state.setAnimalScale(penId, animalId, next)
        // The first wheel-on-animal doubles as the discoverability lesson:
        // once the user has done it, the hover hint goes away for good.
        if (!wheelHintRef.current) {
          wheelHintRef.current = true
          dismissWheelHint()
          setWheelHintDismissed(true)
        }
        playMunch(
          (next - ANIMAL_SCALE_MIN) / (ANIMAL_SCALE_MAX - ANIMAL_SCALE_MIN),
        )
        if (!wasDone && next >= ANIMAL_SCALE_MAX - 0.001) {
          playComplete(animal.kind)
        }
        setGaugeFor(event.clientX, event.clientY, next)
        return
      }

      event.preventDefault()
      if (state.penMenuId) state.setPenMenu(null)
      setHoveredAnimalId((previous) => (previous ? null : previous))
      wheelZoom(event.clientX, event.clientY, event.deltaY)
    }
    viewport.addEventListener('wheel', onWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', onWheel)
  }, [setGaugeFor, wheelZoom])

  useEffect(() => {
    const isTypingTarget = (target: EventTarget | null) => {
      const el = target as HTMLElement | null
      return Boolean(
        el &&
          (el.tagName === 'INPUT' ||
            el.tagName === 'TEXTAREA' ||
            el.isContentEditable),
      )
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (event.ctrlKey || event.metaKey) {
        // Ctrl+F 找牛马：toggles the search palette from anywhere except
        // other text fields (the palette's own input still toggles).
        if (event.key === 'f' || event.key === 'F') {
          const inSearch = Boolean(target?.closest('.animal-search'))
          if (isTypingTarget(target) && !inSearch) return
          event.preventDefault()
          const state = useFieldStore.getState()
          if (state.searchOpen) state.closeSearch()
          else state.openSearch()
        }
        return
      }
      if (event.key !== 'f' && event.key !== 'F') return
      if (isTypingTarget(target)) return
      const state = useFieldStore.getState()
      // Plain F only acts on a clear field: no dialog, menu or sheet open.
      if (
        state.confirm ||
        state.journalAnimalId ||
        state.editingPenId ||
        state.searchOpen ||
        state.rancherMenu ||
        state.penMenuId
      ) {
        return
      }
      if (state.focusedPenId) {
        overviewCameraRef.current = null
        state.focusPen(null)
      } else {
        cancelZoom()
        fitOverview(true)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [cancelZoom, fitOverview])

  const updateHover = (event: ReactPointerEvent) => {
    if (dragRef.current || cameraMotion.moving) return
    const target = event.target as Element
    if (hoverFrameRef.current) return
    hoverFrameRef.current = requestAnimationFrame(() => {
      hoverFrameRef.current = 0
      const element = target.closest('.animal') as HTMLElement | null
      const state = useFieldStore.getState()
      if (
        !element ||
        state.journalAnimalId ||
        state.confirm ||
        state.penMenuId
      ) {
        setHoveredAnimalId((previous) => (previous ? null : previous))
        return
      }
      const animalId = element.dataset.animalId
      if (!animalId) return
      setHoveredAnimalId((previous) =>
        previous === animalId ? previous : animalId,
      )
    })
  }

  const handlePointerDown = (event: ReactPointerEvent) => {
    if (event.button !== 0) return
    const target = event.target as Element
    if (
      target.closest('.animal-hit') ||
      target.closest('.pen-sign') ||
      target.closest('.pen-add-animal') ||
      target.closest('[data-ui]')
    ) {
      return
    }
    const viewport = viewportRef.current
    if (!viewport) return
    if (!focusPenRef.current) focusLaneRef.current = 0
    cancelFly()
    cancelZoom()
    setHoveredAnimalId(null)
    if (useFieldStore.getState().penMenuId) {
      useFieldStore.getState().setPenMenu(null)
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      cameraX: cameraRef.current.x,
      cameraY: cameraRef.current.y,
      moved: false,
    }
  }

  const handlePointerMove = (event: ReactPointerEvent) => {
    const drag = dragRef.current
    if (drag && drag.pointerId === event.pointerId) {
      const dx = event.clientX - drag.startX
      const dy = event.clientY - drag.startY
      if (!drag.moved) {
        if (Math.hypot(dx, dy) < 4) return
        drag.moved = true
        viewportRef.current?.classList.add('is-panning')
      }
      const camera = cameraRef.current
      const { w, h } = sizeRef.current
      camera.x = drag.cameraX - dx / camera.zoom
      camera.y = drag.cameraY - dy / camera.zoom
      clampCamera(camera, w, h, focusLaneRef.current)
      applyCamera()
      markCameraMoving()
      setHoveredAnimalId(null)
      return
    }
    updateHover(event)
  }

  const endDrag = (event: ReactPointerEvent) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragRef.current = null
    viewportRef.current?.classList.remove('is-panning')
  }

  const handleAddPen = () => {
    const now = performance.now()
    if (now - lastAddRef.current < 350) return
    lastAddRef.current = now
    if (useFieldStore.getState().rancherMenu) {
      useFieldStore.getState().closeRancherMenu()
    }
    if (pastureOverCapacityWithRadius(pensRef.current, DEFAULT_PEN_RADIUS)) {
      useFieldStore.getState().showNotice(PASTURE_FULL_MESSAGE)
      return
    }
    const camera = cameraRef.current
    const { w, h } = sizeRef.current
    const halfWidth = w / (2 * camera.zoom)
    const halfHeight = h / (2 * camera.zoom)
    const inset = penSpacingRadius(DEFAULT_PEN_RADIUS)
    const spot = findFreeSpot(
      pensRef.current,
      { x: camera.x, y: camera.y },
      {
        minX: camera.x - halfWidth + inset,
        maxX: camera.x + halfWidth - inset,
        minY: camera.y - halfHeight + inset,
        maxY: camera.y + halfHeight - inset,
      },
    )
    if (!spot) {
      const elsewhere = findFreeSpot(pensRef.current, {
        x: camera.x,
        y: camera.y,
      })
      useFieldStore
        .getState()
        .showNotice(elsewhere ? MOVE_VIEW_MESSAGE : NO_ROOM_MESSAGE)
      return
    }
    createPen(spot.x, spot.y)
  }

  const hovered = useMemo(
    () => (hoveredAnimalId ? findAnimal(pens, hoveredAnimalId) : null),
    [hoveredAnimalId, pens],
  )

  const selected = useMemo(
    () => (selectedAnimalId ? findAnimal(pens, selectedAnimalId) : null),
    [selectedAnimalId, pens],
  )

  const showHover =
    hovered && !overlayOpen && hovered.animal.id !== selectedAnimalId
      ? hovered
      : null
  const showSelected = selected && !overlayOpen ? selected : null

  const dotCount = gauge
    ? Math.max(
        1,
        Math.round(
          ((gauge.scale - ANIMAL_SCALE_MIN) /
            (ANIMAL_SCALE_MAX - ANIMAL_SCALE_MIN)) *
            4,
        ) + 1,
      )
    : 0

  return (
    <>
      <div
        className="viewport"
        ref={viewportRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onPointerLeave={() => setHoveredAnimalId(null)}
      >
        <div
          className="ground-base"
          style={{
            backgroundImage: `url(${textures.speckle}), radial-gradient(1200px 900px at 22% 12%, rgba(218, 226, 167, 0.5), transparent 62%), radial-gradient(1100px 820px at 84% 30%, rgba(92, 113, 62, 0.4), transparent 62%), radial-gradient(1500px 1050px at 52% 96%, rgba(200, 178, 116, 0.28), transparent 66%), radial-gradient(760px 560px at 68% 18%, rgba(232, 228, 178, 0.18), transparent 70%), radial-gradient(860px 620px at 10% 74%, rgba(64, 86, 44, 0.18), transparent 72%), radial-gradient(640px 460px at 88% 64%, rgba(206, 190, 134, 0.16), transparent 70%), linear-gradient(158deg, #aabd80 0%, #94a96b 46%, #a3b277 100%)`,
            backgroundSize:
              '480px 480px, auto, auto, auto, auto, auto, auto, auto',
            backgroundRepeat:
              'repeat, no-repeat, no-repeat, no-repeat, no-repeat, no-repeat, no-repeat, no-repeat',
          }}
        />
        <div className="cloud-layer" aria-hidden="true">
          <span />
          <span />
          <span />
        </div>

        <div className="world" ref={worldRef}>
          <GroundDecor />
          {pens.map((pen) => (
            <PenView
              key={pen.id}
              pen={pen}
              focused={pen.id === focusedPenId}
              dimmed={Boolean(focusedPenId && pen.id !== focusedPenId)}
            />
          ))}
          <Rancher getViewBounds={getViewBounds} />
        </div>

        <AnimalBubbles />

        <div className="vignette" aria-hidden="true" />
        <div
          className="grain"
          style={{ backgroundImage: `url(${textures.grain})` }}
          aria-hidden="true"
        />

        {showSelected && (
          <AnimalHoverTag
            key={`selected-${showSelected.animal.id}`}
            animal={showSelected.animal}
          />
        )}

        {showHover && (
          <AnimalHoverTag
            key={`hover-${showHover.animal.id}`}
            animal={showHover.animal}
            hint={!wheelHintDismissed}
          />
        )}

        {gauge && (
          <div
            className="weight-tag"
            style={{
              left: Math.min(gauge.x + 22, window.innerWidth - 150),
              top: Math.min(gauge.y + 20, window.innerHeight - 58),
            }}
            aria-hidden="true"
          >
            <span
              className="weight-label"
              style={{ fontFamily: '"KaiTi", serif' }}
            >
              进度
            </span>
            <span className="ink-dots">
              {[0, 1, 2, 3, 4].map((index) => (
                <i
                  key={index}
                  className={index < dotCount ? 'is-filled' : ''}
                />
              ))}
            </span>
          </div>
        )}
      </div>

      {focusedPenId && focusedPen && (
        <button
          type="button"
          className="field-back-sign"
          onClick={() => focusPen(null)}
          title="回到整片牧场"
        >
          <span aria-hidden="true">←</span> 回到牧场
        </button>
      )}

      <RancherMenu onAddPen={handleAddPen} />

      <PenSidebar />

      <SceneOverlays />
    </>
  )
}
