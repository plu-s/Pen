import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'
import {
  isSoundEnabled,
  subscribeSound,
  toggleSound,
} from '../audio/sound'
import { cameraMotion } from './cameraMotion'
import { clamp, mulberry32 } from '../lib/random'
import {
  penRadius,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  type Point,
} from './geometry'
import type { Pen } from '../state/types'

const RANCHER_SPEED = 46
/** World-space footprint: the sprite reaches 32 left/right and 104 up. */
const VIEW_INSET_X = 48
const VIEW_INSET_TOP = 122
const VIEW_INSET_BOTTOM = 12
/** How far beyond a fence the rancher is allowed to roam. */
const PEN_HOME_MARGIN = 640
/** Conservative clearance past the irregular fence: never step inside. */
const PEN_KEEP_FACTOR = 1.32
const PEN_KEEP_PAD = 30

function penKeep(pen: Pen): number {
  return penRadius(pen) * PEN_KEEP_FACTOR + PEN_KEEP_PAD
}

function freeOfPens(x: number, y: number, pens: Pen[]): boolean {
  return pens.every(
    (pen) => Math.hypot(pen.x - x, pen.y - y) > penKeep(pen),
  )
}

/** Closest point inside `bounds` that is also outside every pen. */
function nearestFreePoint(
  x: number,
  y: number,
  bounds: ViewBounds,
  pens: Pen[],
): Point | null {
  let px = clamp(x, bounds.minX, bounds.maxX)
  let py = clamp(y, bounds.minY, bounds.maxY)
  for (let pass = 0; pass < 6; pass += 1) {
    let pushed = false
    for (const pen of pens) {
      const dx = px - pen.x
      const dy = py - pen.y
      const distance = Math.hypot(dx, dy)
      const keep = penKeep(pen)
      if (distance >= keep) continue
      pushed = true
      if (distance > 0.001) {
        px = pen.x + (dx / distance) * keep
        py = pen.y + (dy / distance) * keep
      } else {
        px = pen.x + keep
        py = pen.y
      }
    }
    px = clamp(px, bounds.minX, bounds.maxX)
    py = clamp(py, bounds.minY, bounds.maxY)
    if (!pushed) break
  }
  return freeOfPens(px, py, pens) ? { x: px, y: py } : null
}

export interface ViewBounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

function penHomeBounds(pens: Pen[]): ViewBounds | null {
  if (pens.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const pen of pens) {
    const extent = penRadius(pen) + PEN_HOME_MARGIN
    minX = Math.min(minX, pen.x - extent)
    minY = Math.min(minY, pen.y - extent)
    maxX = Math.max(maxX, pen.x + extent)
    maxY = Math.max(maxY, pen.y + extent)
  }
  return { minX, minY, maxX, maxY }
}

function insideBounds(x: number, y: number, bounds: ViewBounds): boolean {
  return (
    x >= bounds.minX &&
    x <= bounds.maxX &&
    y >= bounds.minY &&
    y <= bounds.maxY
  )
}

/**
 * Where the rancher may walk: inside the current view (leaving room for his
 * sprite) and, when pens exist, near the pens. If the two don't overlap —
 * e.g. the user zoomed into empty land — stay on screen as close to the
 * pens as that screen allows.
 */
function walkBounds(pens: Pen[], view: ViewBounds): ViewBounds {
  const inset: ViewBounds = {
    minX: view.minX + VIEW_INSET_X,
    maxX: view.maxX - VIEW_INSET_X,
    minY: view.minY + VIEW_INSET_TOP,
    maxY: view.maxY - VIEW_INSET_BOTTOM,
  }
  if (inset.minX > inset.maxX) {
    const x = (view.minX + view.maxX) / 2
    inset.minX = x
    inset.maxX = x
  }
  if (inset.minY > inset.maxY) {
    const y = (view.minY + view.maxY) / 2
    inset.minY = y
    inset.maxY = y
  }

  const home = penHomeBounds(pens)
  if (!home) return inset

  const overlap: ViewBounds = {
    minX: Math.max(inset.minX, home.minX),
    maxX: Math.min(inset.maxX, home.maxX),
    minY: Math.max(inset.minY, home.minY),
    maxY: Math.min(inset.maxY, home.maxY),
  }
  if (overlap.minX <= overlap.maxX && overlap.minY <= overlap.maxY) {
    return overlap
  }

  // No shared ground: hold a small on-screen pocket closest to the pens.
  const anchorX = clamp(
    (home.minX + home.maxX) / 2,
    inset.minX,
    inset.maxX,
  )
  const anchorY = clamp(
    (home.minY + home.maxY) / 2,
    inset.minY,
    inset.maxY,
  )
  const halfWidth = Math.min(170, (inset.maxX - inset.minX) / 2)
  const halfHeight = Math.min(130, (inset.maxY - inset.minY) / 2)
  return {
    minX: clamp(anchorX - halfWidth, inset.minX, inset.maxX),
    maxX: clamp(anchorX + halfWidth, inset.minX, inset.maxX),
    minY: clamp(anchorY - halfHeight, inset.minY, inset.maxY),
    maxY: clamp(anchorY + halfHeight, inset.minY, inset.maxY),
  }
}

function pickWalkTarget(
  pens: Pen[],
  bounds: ViewBounds,
  random: () => number,
): Point | null {
  const free = (x: number, y: number) => freeOfPens(x, y, pens)

  for (let attempt = 0; attempt < 60; attempt += 1) {
    const x = bounds.minX + random() * (bounds.maxX - bounds.minX)
    const y = bounds.minY + random() * (bounds.maxY - bounds.minY)
    if (free(x, y)) return { x, y }
  }

  // The pocket may be almost all pens: take the roomiest free grid point.
  let bestX = (bounds.minX + bounds.maxX) / 2
  let bestY = (bounds.minY + bounds.maxY) / 2
  let bestScore = -Infinity
  const steps = 6
  for (let row = 0; row <= steps; row += 1) {
    for (let column = 0; column <= steps; column += 1) {
      const x =
        bounds.minX + ((bounds.maxX - bounds.minX) * column) / steps
      const y = bounds.minY + ((bounds.maxY - bounds.minY) * row) / steps
      const score = pens.length
        ? Math.min(
            ...pens.map(
              (pen) =>
                Math.hypot(pen.x - x, pen.y - y) - penKeep(pen),
            ),
          )
        : Infinity
      if (score > bestScore) {
        bestScore = score
        bestX = x
        bestY = y
      }
    }
  }
  return bestScore > 0 ? { x: bestX, y: bestY } : null
}


/** An open spot on the land, clear of every pen's fence. */
function randomOpenSpot(
  pens: Pen[],
  random: () => number,
  center?: Point,
): Point {
  const margin = 130
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const x = center
      ? center.x + (random() - 0.5) * 680
      : margin + random() * (WORLD_WIDTH - margin * 2)
    const y = center
      ? center.y + (random() - 0.5) * 440
      : margin + random() * (WORLD_HEIGHT - margin * 2)
    const clear = pens.every(
      (pen) => Math.hypot(pen.x - x, pen.y - y) > penKeep(pen),
    )
    if (clear) return { x, y }
  }
  return center ?? { x: WORLD_WIDTH / 2, y: WORLD_HEIGHT / 2 }
}

interface RancherAgent {
  x: number
  y: number
  vx: number
  vy: number
  target: Point
  mode: 'walk' | 'stand'
  timer: number
  facing: 1 | -1
  random: () => number
}

function RancherArt() {
  return (
    <svg className="rancher-art" viewBox="0 0 64 112" aria-hidden="true" focusable="false">
      <defs>
        <radialGradient id="rancher-shadow">
          <stop offset="0" stopColor="#344120" stopOpacity="0.3" />
          <stop offset="0.65" stopColor="#344120" stopOpacity="0.12" />
          <stop offset="1" stopColor="#344120" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse
        className="rancher-shadow"
        cx="32"
        cy="105"
        rx="17"
        ry="4.5"
        fill="url(#rancher-shadow)"
      />
      <g className="rancher-legs">
        <g className="rancher-leg rancher-leg-a">
          <rect
            x="23"
            y="66"
            width="7.5"
            height="36"
            rx="3.4"
            fill="#4a4034"
            stroke="#332b22"
            strokeWidth="1.2"
          />
          <rect x="22.6" y="96" width="8.3" height="6" rx="2.6" fill="#332b22" />
        </g>
        <g className="rancher-leg rancher-leg-b">
          <rect
            x="33.5"
            y="66"
            width="7.5"
            height="36"
            rx="3.4"
            fill="#4a4034"
            stroke="#332b22"
            strokeWidth="1.2"
          />
          <rect x="33.1" y="96" width="8.3" height="6" rx="2.6" fill="#332b22" />
        </g>
      </g>
      <g className="rancher-body">
        {/* walking staff in the far hand */}
        <path d="M14 34 L20 98" stroke="#8a6543" strokeWidth="2.6" strokeLinecap="round" fill="none" />
        <path d="M12.6 32.6 L15.4 35.4" stroke="#6a4b2e" strokeWidth="2.6" strokeLinecap="round" />
        {/* coat */}
        <path
          d="M21 42 C18.5 52 17.5 62 20.5 70 L43.5 70 C46.5 62 45.5 52 43 42 C39 35.5 25 35.5 21 42 Z"
          fill="#5d6f85"
          stroke="#34332b"
          strokeWidth="1.6"
          strokeLinejoin="round"
        />
        <path
          d="M27 37.5 C29 40 35 40 37 37.5 Z"
          fill="#464f5e"
          stroke="#34332b"
          strokeWidth="0.8"
        />
        {/* near arm */}
        <path
          d="M40.5 44 C44.5 48 44 55 38.5 57.5 C36 55 36 49 38 45 Z"
          fill="#54687d"
          stroke="#34332b"
          strokeWidth="1.3"
        />
        {/* head */}
        <circle cx="32" cy="25" r="9.6" fill="#ecc9a2" stroke="#4a3a28" strokeWidth="1.4" />
        <circle cx="28.6" cy="24.6" r="1.1" fill="#4a3a28" />
        <circle cx="35.4" cy="24.6" r="1.1" fill="#4a3a28" />
        <path
          d="M30.4 29.6 C31.6 30.4 32.6 30.4 33.6 29.6"
          fill="none"
          stroke="#4a3a28"
          strokeWidth="1"
          opacity="0.7"
          strokeLinecap="round"
        />
        {/* straw hat */}
        <path
          d="M11.5 19 C17 12.6 47 12.6 52.5 19 C46.5 23.2 17.5 23.2 11.5 19 Z"
          fill="#d9ba7a"
          stroke="#5a4626"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M22.5 13.6 C22.5 5.6 41.5 5.6 41.5 13.6 Z"
          fill="#e3c489"
          stroke="#5a4626"
          strokeWidth="1.4"
        />
        <path
          d="M15.5 17.8 C24 15.8 40 15.8 48.5 17.8"
          fill="none"
          stroke="#5a4626"
          strokeWidth="0.8"
          opacity="0.4"
        />
      </g>
    </svg>
  )
}

export const Rancher = memo(function Rancher({
  getViewBounds,
}: {
  getViewBounds: () => ViewBounds | null
}) {
  const openRancherMenu = useFieldStore((state) => state.openRancherMenu)
  const menuOpen = useFieldStore((state) => state.rancherMenu)
  const menuOpenRef = useRef(menuOpen)
  menuOpenRef.current = menuOpen

  const wrapRef = useRef<HTMLDivElement>(null)
  const flipRef = useRef<HTMLDivElement>(null)
  const agentRef = useRef<RancherAgent | null>(null)

  if (!agentRef.current) {
    // Fixed seed: the rancher starts near the pens' middle of the land, so a
    // first-time visitor finds him without hunting.
    const random = mulberry32(0x5a4c31)
    const pens = useFieldStore.getState().pens
    const anchor =
      pens.length > 0
        ? {
            x: pens.reduce((sum, pen) => sum + pen.x, 0) / pens.length,
            y: pens.reduce((sum, pen) => sum + pen.y, 0) / pens.length,
          }
        : undefined
    const spawn = randomOpenSpot(pens, random, anchor)
    agentRef.current = {
      x: spawn.x,
      y: spawn.y,
      vx: 0,
      vy: 0,
      target: randomOpenSpot(pens, random, anchor),
      mode: 'walk',
      timer: 0,
      facing: 1,
      random,
    }
  }

  useEffect(() => {
    let frame = 0
    let last = performance.now()
    let lastZ = -1

    const step = (now: number) => {
      if (cameraMotion.moving) {
        last = now
        frame = requestAnimationFrame(step)
        return
      }
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const agent = agentRef.current
      if (agent) {
        const pens = useFieldStore.getState().pens
        const view = getViewBounds()
        const bounds = view ? walkBounds(pens, view) : null
        const outside = bounds ? !insideBounds(agent.x, agent.y, bounds) : false

        if (menuOpenRef.current) {
          agent.mode = 'stand'
          agent.vx = 0
          agent.vy = 0
        } else {
          // After a pan or zoom, or when a fence moves, head straight back
          // into the walkable pocket instead of wandering off screen.
          if (bounds && outside) {
            const spot = nearestFreePoint(
              agent.x,
              agent.y,
              bounds,
              pens,
            )
            if (spot) {
              agent.target = spot
              agent.mode = 'walk'
              agent.timer = 0
            } else {
              agent.mode = 'stand'
              agent.timer = 1.5
              agent.vx = 0
              agent.vy = 0
            }
          } else if (
            bounds &&
            (!insideBounds(agent.target.x, agent.target.y, bounds) ||
              !freeOfPens(agent.target.x, agent.target.y, pens))
          ) {
            const spot = pickWalkTarget(pens, bounds, agent.random)
            if (spot) {
              agent.target = spot
              agent.mode = 'walk'
              agent.timer = 0
            } else {
              agent.mode = 'stand'
              agent.timer = 1.5
              agent.vx = 0
              agent.vy = 0
            }
          }

          if (agent.mode === 'stand') {
            agent.timer -= dt
            if (agent.timer <= 0) {
              const spot = bounds
                ? pickWalkTarget(pens, bounds, agent.random)
                : randomOpenSpot(pens, agent.random)
              if (spot) {
                agent.target = spot
                agent.mode = 'walk'
              } else {
                agent.timer = 2
              }
            }
          } else {
            const dx = agent.target.x - agent.x
            const dy = agent.target.y - agent.y
            const distance = Math.hypot(dx, dy)
            if (distance < 14) {
              agent.mode = 'stand'
              agent.timer = 0.9 + agent.random() * 2.6
              agent.vx = 0
              agent.vy = 0
            } else {
              const hurry = outside ? 2.8 : 1
              const ux = dx / distance
              const uy = dy / distance
              const blend = 1 - Math.exp(-dt * 3)
              agent.vx +=
                (ux * RANCHER_SPEED * hurry - agent.vx) * blend
              agent.vy +=
                (uy * RANCHER_SPEED * hurry - agent.vy) * blend

              // Keep off the pens' ground: a soft push out of every fence.
              let pushX = 0
              let pushY = 0
              for (const pen of pens) {
                const mx = agent.x - pen.x
                const my = agent.y - pen.y
                const d = Math.hypot(mx, my)
                const keep = penKeep(pen)
                if (d > 0.001 && d < keep) {
                  const strength = (keep - d) / keep
                  pushX += (mx / d) * strength
                  pushY += (my / d) * strength
                }
              }
              if (pushX !== 0 || pushY !== 0) {
                agent.vx += pushX * 60 * dt
                agent.vy += pushY * 60 * dt
              }

              agent.x = clamp(
                agent.x + agent.vx * dt,
                110,
                WORLD_WIDTH - 110,
              )
              agent.y = clamp(
                agent.y + agent.vy * dt,
                110,
                WORLD_HEIGHT - 110,
              )
              // While already inside, never let a nudge leave the pocket.
              if (bounds && !outside) {
                agent.x = clamp(agent.x, bounds.minX, bounds.maxX)
                agent.y = clamp(agent.y, bounds.minY, bounds.maxY)
              }
              // Hard guarantee: a step can never cross a pen's fence.
              for (const pen of pens) {
                const dx = agent.x - pen.x
                const dy = agent.y - pen.y
                const d = Math.hypot(dx, dy)
                const keep = penKeep(pen)
                if (d >= keep) continue
                let nx = 1
                let ny = 0
                if (d > 0.001) {
                  nx = dx / d
                  ny = dy / d
                }
                agent.x = pen.x + nx * keep
                agent.y = pen.y + ny * keep
                const inward = agent.vx * nx + agent.vy * ny
                if (inward < 0) {
                  agent.vx -= inward * nx
                  agent.vy -= inward * ny
                }
              }
              agent.x = clamp(agent.x, 110, WORLD_WIDTH - 110)
              agent.y = clamp(agent.y, 110, WORLD_HEIGHT - 110)
              if (Math.abs(agent.vx) > 1) {
                agent.facing = agent.vx >= 0 ? 1 : -1
              }
            }
          }
        }

        const element = wrapRef.current
        if (element) {
          element.dataset.mode = agent.mode
          element.style.transform = `translate3d(${agent.x.toFixed(
            2,
          )}px, ${agent.y.toFixed(2)}px, 0)`
          const z = 600 + Math.round(agent.y)
          if (z !== lastZ) {
            lastZ = z
            element.style.zIndex = String(z)
          }
        }
        const flip = flipRef.current
        if (flip) {
          flip.style.transform = agent.facing < 0 ? 'scaleX(-1)' : 'scaleX(1)'
        }
      }
      frame = requestAnimationFrame(step)
    }

    frame = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame)
  }, [getViewBounds])

  const agent = agentRef.current

  return (
    <div
      ref={wrapRef}
      className="rancher"
      data-rancher
      data-mode="walk"
      style={{
        transform: `translate3d(${agent.x.toFixed(2)}px, ${agent.y.toFixed(
          2,
        )}px, 0)`,
      }}
    >
      <div className="rancher-flip" ref={flipRef}>
        <button
          type="button"
          className="rancher-hit"
          onClick={openRancherMenu}
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          aria-label="牧场主：找牛马、新建牛马圈"
        >
          <RancherArt />
        </button>
      </div>
    </div>
  )
})

export function RancherMenu({ onAddPen }: { onAddPen: () => void }) {
  const menuOpen = useFieldStore((state) => state.rancherMenu)
  const closeRancherMenu = useFieldStore((state) => state.closeRancherMenu)
  const openSearch = useFieldStore((state) => state.openSearch)
  const soundOn = useSyncExternalStore(
    subscribeSound,
    isSoundEnabled,
    isSoundEnabled,
  )
  const [position, setPosition] = useState({ left: 0, top: 0 })

  useLayoutEffect(() => {
    if (!menuOpen) return
    const el = document.querySelector('.rancher-hit')
    if (!el) return
    const rect = el.getBoundingClientRect()
    const width = 172
    setPosition({
      left: clamp(
        rect.left + rect.width / 2 - width / 2,
        12,
        window.innerWidth - width - 12,
      ),
      top: Math.min(rect.bottom + 12, window.innerHeight - 190),
    })
  }, [menuOpen])

  useEffect(() => {
    if (!menuOpen) return
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Element | null
      if (!target) return
      if (
        target.closest('.rancher-menu') ||
        target.closest('.rancher-hit')
      ) {
        return
      }
      closeRancherMenu()
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [menuOpen, closeRancherMenu])

  return (
    <AnimatePresence>
      {menuOpen && (
        <motion.div
          className="rancher-menu"
          style={{ left: position.left, top: position.top }}
          initial={{ opacity: 0, y: -6, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: -4, scale: 0.97 }}
          transition={{ type: 'spring', stiffness: 480, damping: 34 }}
          role="menu"
          aria-label="牧场主"
        >
          <span className="rancher-menu-name">牧场主</span>
          <button
            role="menuitem"
            onClick={() => {
              closeRancherMenu()
              openSearch()
            }}
          >
            找牛马…<kbd>Ctrl+F</kbd>
          </button>
          <button
            role="menuitem"
            onClick={() => {
              closeRancherMenu()
              onAddPen()
            }}
          >
            新建牛马圈
          </button>
          <button
            role="menuitemcheckbox"
            aria-checked={soundOn}
            onClick={() => toggleSound()}
          >
            声音：{soundOn ? '开' : '关'}
          </button>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
