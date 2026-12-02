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
  connectDataFile,
  disconnectDataFile,
  getFileSyncStatus,
  resumeDataFile,
  subscribeFileSync,
} from '../state/fileSync'
import {
  isSoundEnabled,
  subscribeSound,
  toggleSound,
} from '../audio/sound'
import { cameraMotion } from './cameraMotion'
import { clamp, mulberry32 } from '../lib/random'
import {
  penKeepRadius,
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

function penKeep(pen: Pen): number {
  return penKeepRadius(penRadius(pen))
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
    <svg
      className="rancher-art"
      viewBox="0 0 64 112"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="rancher-shadow">
          <stop offset="0" stopColor="#344120" stopOpacity="0.3" />
          <stop offset="0.65" stopColor="#344120" stopOpacity="0.12" />
          <stop offset="1" stopColor="#344120" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="rancher-hat" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#9a6238" />
          <stop offset="0.55" stopColor="#7c4a2a" />
          <stop offset="1" stopColor="#623920" />
        </linearGradient>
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
            x="22.4"
            y="63"
            width="7.6"
            height="30"
            rx="3.4"
            fill="#4c5866"
            stroke="#303a44"
            strokeWidth="1.1"
          />
          <path
            d="M22.3 90.8 h7.8 v4 q0 1.5 1.8 2.5 l2.7 1.4 q1.2 .6 1.2 1.9 v0.6 H22.3 Z"
            fill="#5c3a23"
            stroke="#33221a"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <path
            d="M22.3 90.8 h7.8"
            stroke="#7d5636"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>
        <g className="rancher-leg rancher-leg-b">
          <rect
            x="33"
            y="63"
            width="7.6"
            height="30"
            rx="3.4"
            fill="#4c5866"
            stroke="#303a44"
            strokeWidth="1.1"
          />
          <path
            d="M32.9 90.8 h7.8 v4 q0 1.5 1.8 2.5 l2.7 1.4 q1.2 .6 1.2 1.9 v0.6 H32.9 Z"
            fill="#5c3a23"
            stroke="#33221a"
            strokeWidth="1.1"
            strokeLinejoin="round"
          />
          <path
            d="M32.9 90.8 h7.8"
            stroke="#7d5636"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </g>
      </g>
      <g className="rancher-body">
        {/* shirt */}
        <path
          d="M20.8 42.6 C18.8 50.4 18.4 58.4 20.3 66.2 L43.7 66.2 C45.6 58.4 45.2 50.4 43.2 42.6 C38.6 35.6 25.4 35.6 20.8 42.6 Z"
          fill="#cbb58e"
          stroke="#4a3a28"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        {/* leather vest, two panels with stitching */}
        <path
          d="M21.2 41.8 C19.3 49.6 19.1 57.8 20.7 66 L28.7 66 C27.7 57.4 28.1 48.6 29.5 40.4 C26.4 38.8 23.4 39.6 21.2 41.8 Z"
          fill="#5b3e29"
          stroke="#332218"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M42.8 41.8 C44.7 49.6 44.9 57.8 43.3 66 L35.3 66 C36.3 57.4 35.9 48.6 34.5 40.4 C37.6 38.8 40.6 39.6 42.8 41.8 Z"
          fill="#5b3e29"
          stroke="#332218"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <path
          d="M23.2 43.4 C21.8 50 21.7 56.8 22.7 63.8"
          fill="none"
          stroke="#8d6a4a"
          strokeWidth="0.9"
          strokeDasharray="2 3"
          opacity="0.8"
        />
        <path
          d="M40.8 43.4 C42.2 50 42.3 56.8 41.3 63.8"
          fill="none"
          stroke="#8d6a4a"
          strokeWidth="0.9"
          strokeDasharray="2 3"
          opacity="0.8"
        />
        {/* belt with a brass buckle */}
        <rect
          x="20"
          y="63.2"
          width="24"
          height="4.8"
          rx="1.3"
          fill="#3a2919"
          stroke="#241810"
          strokeWidth="1"
        />
        <rect
          x="29.2"
          y="62.7"
          width="5.6"
          height="5.8"
          rx="1.1"
          fill="#d7b25f"
          stroke="#8a6a2f"
          strokeWidth="0.9"
        />
        <rect x="31.1" y="64.6" width="1.8" height="2" rx="0.5" fill="#3a2919" />
        {/* lasso coiled at the hip */}
        <g transform="translate(20.6 54.6) rotate(-22)">
          <ellipse
            rx="5.6"
            ry="3.5"
            fill="none"
            stroke="#cbaa76"
            strokeWidth="1.8"
          />
          <ellipse
            rx="3.4"
            ry="2"
            fill="none"
            stroke="#b3915f"
            strokeWidth="1.4"
          />
        </g>
        <path
          d="M21.4 58.2 C22.6 60.4 23 62 22.7 63.6"
          fill="none"
          stroke="#b3915f"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
        {/* far arm with hand on the lasso */}
        <path
          d="M23.2 43.6 C20.3 47 19.5 52.4 21.2 55.8 C23.4 54 24.2 48.8 24.8 44.8 Z"
          fill="#baa47c"
          stroke="#4a3a28"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <circle
          cx="21.2"
          cy="56.2"
          r="2.2"
          fill="#e9c49c"
          stroke="#4a3a28"
          strokeWidth="1"
        />
        {/* near arm resting on the belt */}
        <path
          d="M40.6 42.8 C44.2 46.6 45.2 53.6 41.9 57.8 C39.1 55.4 38.7 48.4 39.2 44.2 Z"
          fill="#baa47c"
          stroke="#4a3a28"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
        <circle
          cx="41.5"
          cy="58.4"
          r="2.5"
          fill="#e9c49c"
          stroke="#4a3a28"
          strokeWidth="1.1"
        />
        {/* holstered revolver on the right hip */}
        <path
          d="M43.2 61 C45 60.6 47.4 60.6 48.8 61.2 L49.7 68.8 C49.9 70.7 48.4 71.9 46.2 71.9 C44 71.9 42.5 70.7 42.7 68.8 Z"
          fill="#513420"
          stroke="#2f2014"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M43.6 63.6 H48.4"
          stroke="#7d5636"
          strokeWidth="1"
          strokeLinecap="round"
        />
        <circle
          cx="48.9"
          cy="59.9"
          r="1.5"
          fill="#93938c"
          stroke="#454540"
          strokeWidth="0.8"
        />
        <path
          d="M45.2 57.4 C46 57 46.9 57.1 47.5 57.8 L49.2 60.6 C49.5 61.2 49.3 61.8 48.7 62.1 L46.6 62.9 C46 63.1 45.4 62.8 45.1 62.2 L44.1 59.6 C43.8 58.9 44.2 58.2 45.2 57.4 Z"
          fill="#7a4a2a"
          stroke="#33221a"
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <path
          d="M45.6 58.4 L46.9 60.8"
          stroke="#a2744c"
          strokeWidth="0.8"
          strokeLinecap="round"
          opacity="0.7"
        />
        <path
          d="M47.5 57.5 L48.9 56.6 L50 57.4 L48.7 58.6 Z"
          fill="#8e8e88"
          stroke="#3c3c37"
          strokeWidth="0.8"
          strokeLinejoin="round"
        />
        {/* neck and red bandana */}
        <rect
          x="29"
          y="32.6"
          width="6"
          height="5"
          rx="2"
          fill="#dfb38c"
          stroke="#4a3a28"
          strokeWidth="1"
        />
        <path
          d="M26.6 36 L37.4 36 L32 43.6 Z"
          fill="#b23a2c"
          stroke="#7c261d"
          strokeWidth="1.1"
          strokeLinejoin="round"
        />
        <path
          d="M30.4 42.2 C31 44.6 31.2 46.8 30.8 49"
          fill="none"
          stroke="#8f2a1f"
          strokeWidth="1.5"
          strokeLinecap="round"
        />
        {/* head */}
        <ellipse
          cx="22.6"
          cy="27"
          rx="1.9"
          ry="2.2"
          fill="#e9c49c"
          stroke="#4a3a28"
          strokeWidth="1"
        />
        <ellipse
          cx="41.4"
          cy="27"
          rx="1.9"
          ry="2.2"
          fill="#e9c49c"
          stroke="#4a3a28"
          strokeWidth="1"
        />
        <circle
          cx="32"
          cy="26"
          r="9.4"
          fill="#e9c49c"
          stroke="#4a3a28"
          strokeWidth="1.3"
        />
        <circle cx="28.8" cy="25.6" r="1.05" fill="#3b2a1a" />
        <circle cx="35.2" cy="25.6" r="1.05" fill="#3b2a1a" />
        <path
          d="M30 29.2 C31 30.4 33 30.4 34 29.2"
          fill="none"
          stroke="#6a4529"
          strokeWidth="1.5"
          strokeLinecap="round"
          opacity="0.9"
        />
        <path
          d="M30.2 31.2 C31.1 31.9 32.9 31.9 33.8 31.2"
          fill="none"
          stroke="#4a3a28"
          strokeWidth="0.9"
          strokeLinecap="round"
        />
        {/* wide-brim cowboy hat */}
        <path
          d="M11.4 18.4 C15.2 13.7 22.4 12.1 32 12.1 C41.6 12.1 48.8 13.7 52.6 18.4 C47.8 21.9 40.6 23.3 32 23.3 C23.4 23.3 16.2 21.9 11.4 18.4 Z"
          fill="url(#rancher-hat)"
          stroke="#432715"
          strokeWidth="1.5"
          strokeLinejoin="round"
        />
        <path
          d="M14.4 18.4 C20.4 15.8 43.6 15.8 49.6 18.4"
          fill="none"
          stroke="#b07a4c"
          strokeWidth="0.9"
          opacity="0.55"
        />
        <path
          d="M22.6 13.7 C22.4 7.4 25.2 4.3 32 4.3 C38.8 4.3 41.6 7.4 41.4 13.7 C38.2 15.5 25.8 15.5 22.6 13.7 Z"
          fill="url(#rancher-hat)"
          stroke="#432715"
          strokeWidth="1.4"
          strokeLinejoin="round"
        />
        <path
          d="M32.2 5.2 C31 8.2 31 11.6 31.9 13.9"
          fill="none"
          stroke="#57341d"
          strokeWidth="1.2"
          strokeLinecap="round"
        />
        <path
          d="M27.2 6.4 C27.7 9.2 27.9 11.6 27.7 13.5"
          fill="none"
          stroke="#57341d"
          strokeWidth="0.8"
          strokeLinecap="round"
          opacity="0.55"
        />
        <path
          d="M22.9 12.6 C27.4 14.5 36.6 14.5 41.1 12.6"
          fill="none"
          stroke="#b23a2c"
          strokeWidth="2.3"
          strokeLinecap="round"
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
  const fileSync = useSyncExternalStore(
    subscribeFileSync,
    getFileSyncStatus,
    getFileSyncStatus,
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
      top: Math.max(
        12,
        Math.min(rect.bottom + 12, window.innerHeight - 300),
      ),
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
          <span className="rancher-menu-sep" aria-hidden="true" />
          {fileSync.state === 'idle' && (
            <button
              role="menuitem"
              onClick={() => {
                closeRancherMenu()
                void connectDataFile()
              }}
            >
              自动保存到文件…
            </button>
          )}
          {fileSync.state === 'needs-permission' && (
            <>
              <span
                className="rancher-menu-status"
                title={fileSync.fileName}
              >
                数据文件等待授权
              </span>
              <button
                role="menuitem"
                onClick={() => {
                  closeRancherMenu()
                  void resumeDataFile()
                }}
              >
                继续写入数据文件…
              </button>
              <button role="menuitem" onClick={disconnectDataFile}>
                断开数据文件
              </button>
            </>
          )}
          {fileSync.state === 'saving' && (
            <span className="rancher-menu-status">正在写入数据文件…</span>
          )}
          {fileSync.state === 'connected' && (
            <>
              <span
                className="rancher-menu-status"
                title={fileSync.fileName}
              >
                数据文件：{fileSync.fileName}
              </span>
              <button role="menuitem" onClick={disconnectDataFile}>
                断开数据文件
              </button>
            </>
          )}
          {fileSync.state === 'error' && (
            <>
              <span
                className="rancher-menu-status"
                title={fileSync.message}
              >
                {fileSync.message ?? '自动保存失败'}
              </span>
              <button
                role="menuitem"
                onClick={() => {
                  closeRancherMenu()
                  void connectDataFile()
                }}
              >
                重新选择数据文件…
              </button>
              <button role="menuitem" onClick={disconnectDataFile}>
                断开数据文件
              </button>
            </>
          )}
          {fileSync.state === 'unsupported' && (
            <span className="rancher-menu-status">
              此浏览器不支持自动保存到文件
            </span>
          )}
        </motion.div>
      )}
    </AnimatePresence>
  )
}
