import {
  memo,
  useId,
  useMemo,
  useRef,
  type MouseEvent as ReactMouseEvent,
} from 'react'
import { motion } from 'framer-motion'
import { useFieldStore } from '../state/store'
import type { Pen } from '../state/types'
import {
  closestPointOnPolygon,
  gateGeometry,
  innerShape,
  penOutline,
  penRadius,
  pointInPolygon,
  sampleSpline,
  smoothClosedPath,
  type Point,
} from './geometry'
import { useAnimatedNumber } from './useAnimatedNumber'
import { AnimalView, type HerdMate } from './Animal'

interface PenViewProps {
  pen: Pen
  focused: boolean
  dimmed: boolean
}

export const PenView = memo(function PenView({
  pen,
  focused,
  dimmed,
}: PenViewProps) {
  const setPenMenu = useFieldStore((state) => state.setPenMenu)
  const focusPen = useFieldStore((state) => state.focusPen)
  const addAnimal = useFieldStore((state) => state.requestAddAnimal)

  const radius = useAnimatedNumber(penRadius(pen), 120, 20)
  const geometry = useMemo(() => {
    const controls = penOutline(pen.seed, radius)
    const samples = sampleSpline(controls, 9)
    const gate = gateGeometry(pen.seed, samples)
    const inner = innerShape(samples, 0.74)
    return {
      path: smoothClosedPath(controls),
      outline: samples,
      gate,
      inner,
    }
  }, [pen.seed, radius])

  const herdRef = useRef<Map<string, HerdMate>>(new Map())

  const rawId = useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const tintId = `pen-tint-${rawId}`
  const woodId = `pen-wood-${rawId}`

  const pad = radius + 190
  const railPath = geometry.gate.openRail
    .map(
      (point, index) =>
        `${index === 0 ? 'M' : 'L'} ${point.x.toFixed(2)} ${point.y.toFixed(
          2,
        )}`,
    )
    .join(' ')

  const innerRailPath = geometry.gate.openRail
    .map((point, index) => {
      const length = Math.hypot(point.x, point.y) || 1
      const scale = Math.max(0, length - 8.5) / length
      return `${index === 0 ? 'M' : 'L'} ${(point.x * scale).toFixed(
        2,
      )} ${(point.y * scale).toFixed(2)}`
    })
    .join(' ')

  const posts = useMemo(() => {
    const rail = geometry.gate.openRail
    const step = Math.max(3, Math.round(rail.length / 14))
    const result: Point[] = []
    for (let index = 2; index < rail.length - 2; index += step) {
      result.push(rail[index])
    }
    return result
  }, [geometry])

  const displayName =
    pen.name.length > 10 ? `${pen.name.slice(0, 9)}…` : pen.name
  const signWidth = Math.min(200, Math.max(102, 56 + displayName.length * 15))
  const signFont = displayName.length > 7 ? 16 : 19

  const gateMid = {
    x: (geometry.gate.gatePosts[0].x + geometry.gate.gatePosts[1].x) / 2,
    y: (geometry.gate.gatePosts[0].y + geometry.gate.gatePosts[1].y) / 2,
  }

  const signLength =
    Math.hypot(geometry.gate.sign.x, geometry.gate.sign.y) || 1
  // The sign rides just inside the gate. "radius - 78" alone drifts past
  // the fence once the pen grows (the fence's real distance here is
  // radius × wobble × aspect, which can be far below radius), so cap the
  // distance against the gate sample itself: at most 40 units inside it.
  const addDistance = Math.max(
    44,
    Math.min(radius - 78, signLength - 98),
  )
  const addPoint = {
    x: (geometry.gate.sign.x / signLength) * addDistance,
    y: (geometry.gate.sign.y / signLength) * addDistance,
  }

  const handleDoubleClick = (event: ReactMouseEvent<SVGSVGElement>) => {
    event.stopPropagation()
    if (focused) return
    // The SVG's box is much larger than the fence (it also leaves room for
    // the sign), so a double-click on open pasture inside that box must not
    // count as a double-click on the pen. Only focus when the click lands
    // inside the drawn fence.
    const matrix = event.currentTarget.getScreenCTM()
    if (!matrix) return
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    )
    const onFence =
      pointInPolygon(point, geometry.outline) ||
      closestPointOnPolygon(point, geometry.outline).distance <= 8
    if (!onFence) return
    focusPen(pen.id)
  }

  const openSignMenu = (event: ReactMouseEvent) => {
    event.stopPropagation()
    setPenMenu(pen.id)
  }

  return (
    <motion.div
      className={`pen ${focused ? 'is-focused' : ''} ${
        dimmed ? 'is-dimmed' : ''
      }`}
      initial={false}
      animate={{ x: pen.x, y: pen.y }}
      transition={{ type: 'spring', stiffness: 110, damping: 22 }}
      style={{ position: 'absolute', left: 0, top: 0 }}
      data-pen-id={pen.id}
    >
      <motion.div
        className="pen-inner"
        initial={{ scale: 0.62, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: 'spring', stiffness: 150, damping: 24 }}
      >
        <svg
          className="pen-art"
          width={pad * 2}
          height={pad * 2}
          viewBox={`${-pad} ${-pad} ${pad * 2} ${pad * 2}`}
          style={{ position: 'absolute', left: -pad, top: -pad }}
          onDoubleClick={handleDoubleClick}
        >
          <defs>
            <radialGradient id={tintId} cx="50%" cy="45%" r="62%">
              <stop offset="0" stopColor="#f7efd8" stopOpacity="0.12" />
              <stop offset="0.62" stopColor="#e8e1c4" stopOpacity="0.04" />
              <stop offset="1" stopColor="#6e884f" stopOpacity="0" />
            </radialGradient>
            <linearGradient id={woodId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="#b07a4c" />
              <stop offset="0.55" stopColor="#9a653d" />
              <stop offset="1" stopColor="#7f4f2e" />
            </linearGradient>
          </defs>

          <path
            className="pen-hit"
            d={geometry.path}
            fill="transparent"
          />

          <path
            className="pen-dirt-wide"
            d={geometry.path}
            fill="none"
            stroke="#8b7148"
            strokeOpacity="0.07"
            strokeWidth="68"
            strokeLinejoin="round"
          />
          <path
            className="pen-dirt"
            d={geometry.path}
            fill="none"
            stroke="#7e6541"
            strokeOpacity="0.09"
            strokeWidth="44"
            strokeLinejoin="round"
          />
          <path
            className="pen-dirt-inner"
            d={geometry.path}
            fill="none"
            stroke="#7e6541"
            strokeOpacity="0.12"
            strokeWidth="24"
            strokeLinejoin="round"
          />
          <path
            className="pen-tint"
            d={geometry.path}
            fill={`url(#${tintId})`}
          />

          <path
            className="gate-worn"
            d={`M ${gateMid.x.toFixed(2)} ${gateMid.y.toFixed(
              2,
            )} L ${geometry.gate.sign.x.toFixed(2)} ${(
              geometry.gate.sign.y - 12
            ).toFixed(2)}`}
            stroke="#947a50"
            strokeOpacity="0.28"
            strokeWidth="24"
            strokeLinecap="round"
          />

          <path
            className="fence-cast-shadow"
            d={railPath}
            transform="translate(3 5)"
            fill="none"
            stroke="#2f2416"
            strokeOpacity="0.1"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            className="fence-shadow"
            d={railPath}
            fill="none"
            stroke="#3b2a1a"
            strokeOpacity="0.35"
            strokeWidth="9"
            strokeLinecap="round"
          />
          <path
            className="fence-wood"
            d={railPath}
            fill="none"
            stroke={`url(#${woodId})`}
            strokeWidth="6.4"
            strokeLinecap="round"
          />
          <path
            className="fence-highlight"
            d={railPath}
            fill="none"
            stroke="#e2b686"
            strokeOpacity="0.28"
            strokeWidth="1.3"
            strokeLinecap="round"
          />
          <path
            className="fence-grain"
            d={railPath}
            fill="none"
            stroke="#3f2b18"
            strokeOpacity="0.26"
            strokeWidth="0.9"
            strokeDasharray="7 12"
            strokeLinecap="round"
          />

          <path
            className="fence-inner-shadow"
            d={innerRailPath}
            fill="none"
            stroke="#3b2a1a"
            strokeOpacity="0.28"
            strokeWidth="7"
            strokeLinecap="round"
          />
          <path
            className="fence-inner"
            d={innerRailPath}
            fill="none"
            stroke={`url(#${woodId})`}
            strokeWidth="4.6"
            strokeLinecap="round"
          />
          <path
            className="fence-inner-highlight"
            d={innerRailPath}
            fill="none"
            stroke="#dcae7e"
            strokeOpacity="0.25"
            strokeWidth="1"
            strokeLinecap="round"
          />

          {posts.map((post, index) => (
            <g key={index} transform={`translate(${post.x} ${post.y})`}>
              <ellipse
                cx="1.5"
                cy="3.5"
                rx="6.5"
                ry="4"
                fill="#2f2416"
                opacity="0.24"
              />
              <circle
                r="5.2"
                fill="#6f492c"
                stroke="#3f2b1a"
                strokeWidth="1.4"
              />
              <circle r="2.1" fill="#b07b4e" opacity="0.7" />
            </g>
          ))}

          {geometry.gate.gatePosts.map((post, index) => (
            <g
              key={`gate-${index}`}
              transform={`translate(${post.x} ${post.y})`}
            >
              <ellipse
                cx="2"
                cy="4"
                rx="9"
                ry="5"
                fill="#2f2416"
                opacity="0.26"
              />
              <circle
                r="7.2"
                fill="#775033"
                stroke="#3f2b1a"
                strokeWidth="1.6"
              />
              <circle r="3" fill="#c08b5c" opacity="0.7" />
            </g>
          ))}

          <g
            className="pen-sign"
            transform={`translate(${geometry.gate.sign.x} ${geometry.gate.sign.y}) rotate(${geometry.gate.signRotation})`}
            data-sign-pen-id={pen.id}
            onClick={openSignMenu}
            onDoubleClick={(event) => {
              event.stopPropagation()
              if (!focused) focusPen(pen.id)
            }}
            onPointerDown={(event) => event.stopPropagation()}
            role="button"
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault()
                event.stopPropagation()
                setPenMenu(pen.id)
              }
            }}
          >
            <rect
              className="pen-sign-hit"
              x={-signWidth / 2 - 12}
              y={-32}
              width={signWidth + 24}
              height="74"
              fill="transparent"
            />
            <path
              d={`M ${-signWidth / 2 + 12} 12 L ${-signWidth / 2 + 8} 32 M ${
                signWidth / 2 - 12
              } 12 L ${signWidth / 2 - 8} 32`}
              stroke="#5c3a22"
              strokeWidth="5"
              strokeLinecap="round"
            />
            <ellipse
              cx="2"
              cy="27"
              rx={signWidth / 2 + 8}
              ry="9"
              fill="#2f2416"
              opacity="0.2"
            />
            <rect
              x={-signWidth / 2}
              y="-18"
              width={signWidth}
              height="38"
              rx="5"
              fill={`url(#${woodId})`}
              stroke="#4f351f"
              strokeWidth="2.2"
            />
            <path
              d={`M ${-signWidth / 2 + 8} -11 H ${
                signWidth / 2 - 8
              } M ${-signWidth / 2 + 8} -4 H ${signWidth / 2 - 8}`}
              stroke="#6a4528"
              strokeWidth="1"
              opacity="0.35"
              strokeLinecap="round"
            />
            <text
              x="0"
              y="8.5"
              textAnchor="middle"
              fontFamily='"KaiTi", "Kaiti SC", "STKaiti", serif'
              fontSize={signFont}
              fontWeight="600"
              fill="#f2e4c8"
              opacity="0.22"
            >
              {displayName}
            </text>
            <text
              x="0"
              y="7.3"
              textAnchor="middle"
              fontFamily='"KaiTi", "Kaiti SC", "STKaiti", serif'
              fontSize={signFont}
              fontWeight="600"
              fill="#3c2a17"
            >
              {displayName}
            </text>
            <circle cx={-signWidth / 2 + 7} cy="-11" r="2.2" fill="#3b2a18" />
            <circle cx={signWidth / 2 - 7} cy="-11" r="2.2" fill="#3b2a18" />
            <circle
              cx={-signWidth / 2 + 7}
              cy="-11"
              r="0.8"
              fill="#d8b88c"
              opacity="0.8"
            />
            <circle
              cx={signWidth / 2 - 7}
              cy="-11"
              r="0.8"
              fill="#d8b88c"
              opacity="0.8"
            />
          </g>
        </svg>

        <div
          className="animal-layer is-interactive"
          aria-label={`${pen.name} 里的牛马`}
        >
          {pen.animals.map((animal) => (
            <AnimalView
              key={animal.id}
              pen={pen}
              animal={animal}
              inner={geometry.inner}
              herd={herdRef.current}
            />
          ))}
        </div>

        <button
          type="button"
          className="pen-add-animal"
          style={{
            left: addPoint.x,
            top: addPoint.y,
          }}
          title="添一头牛马"
          aria-label={`给「${pen.name}」添一头牛马`}
          data-ui="true"
          onPointerDown={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation()
            addAnimal(pen.id)
          }}
        >
          <span className="pen-add-plus" aria-hidden="true">+</span>
        </button>
      </motion.div>
    </motion.div>
  )
})
