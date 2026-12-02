import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { mulberry32 } from '../lib/random'
import { WORLD_HEIGHT, WORLD_WIDTH } from './geometry'

const GRASS_COLORS = [
  '#6d874d',
  '#7c9656',
  '#8ba35f',
  '#5f7a43',
  '#97aa6b',
  '#c4b982',
]

const FLOWER_COLORS = ['#f7efd8', '#f0d27b', '#dfa48d', '#c9b7da']

const MUSHROOM_COLORS = ['#c4755a', '#b8664c', '#a95a44', '#cf8760']
const DAISY_COLORS = ['#faf4df', '#f5ecc8', '#f7e7a8']
const LEAF_COLORS = ['#c9a24d', '#b98a45', '#a8783e', '#d3b26a', '#9c7a3f']
const TRACK_COLORS = ['#a18a63', '#93805b']
const DANDELION_COLORS = ['#f3edd9', '#eee4c6', '#f6f0de']
const STRAW_COLORS = ['#c9b06a', '#bfa45f', '#d6bf7f']

function paintWrapped(
  size: number,
  draw: (x: number, y: number) => void,
  x: number,
  y: number,
) {
  for (let dx = -1; dx <= 1; dx += 1) {
    for (let dy = -1; dy <= 1; dy += 1) {
      draw(x + dx * size, y + dy * size)
    }
  }
}

interface TerrainPatch {
  x: number
  y: number
  rx: number
  ry: number
  rotation: number
  tone: 'dark' | 'light' | 'straw' | 'dirt' | 'moss'
  opacity: number
}

function makeTerrainPatches() {
  const random = mulberry32(0x7e44a)
  const tones: TerrainPatch['tone'][] = [
    'dark',
    'light',
    'straw',
    'dark',
    'light',
    'moss',
  ]
  const soft: TerrainPatch[] = []
  for (let index = 0; index < 34; index += 1) {
    soft.push({
      x: random() * WORLD_WIDTH,
      y: random() * WORLD_HEIGHT,
      rx: 180 + random() * 460,
      ry: 110 + random() * 290,
      rotation: (random() * 2 - 1) * 40,
      tone: tones[Math.floor(random() * tones.length)],
      opacity: 0.35 + random() * 0.35,
    })
  }
  const dirt: TerrainPatch[] = []
  for (let index = 0; index < 14; index += 1) {
    dirt.push({
      x: 200 + random() * (WORLD_WIDTH - 400),
      y: 160 + random() * (WORLD_HEIGHT - 320),
      rx: 50 + random() * 130,
      ry: 26 + random() * 60,
      rotation: (random() * 2 - 1) * 50,
      tone: 'dirt',
      opacity: 0.35 + random() * 0.3,
    })
  }
  return { soft, dirt }
}

function makeSpeckleTexture(size = 420): string {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const random = mulberry32(0x5eed1)
  ctx.lineCap = 'round'

  for (let index = 0; index < 900; index += 1) {
    const x = random() * size
    const y = random() * size
    const length = 2 + random() * 5
    const angle = random() * Math.PI
    const color = GRASS_COLORS[Math.floor(random() * GRASS_COLORS.length)]
    ctx.strokeStyle = color
    ctx.globalAlpha = 0.18 + random() * 0.34
    ctx.lineWidth = 0.6 + random() * 1.1
    paintWrapped(
      size,
      (px, py) => {
        ctx.beginPath()
        ctx.moveTo(px, py)
        ctx.lineTo(
          px + Math.cos(angle) * length,
          py + Math.sin(angle) * length,
        )
        ctx.stroke()
      },
      x,
      y,
    )
  }

  for (let index = 0; index < 160; index += 1) {
    const x = random() * size
    const y = random() * size
    const radius = 0.6 + random() * 1.6
    ctx.fillStyle =
      random() > 0.72 ? '#d8d09a' : GRASS_COLORS[Math.floor(random() * 4)]
    ctx.globalAlpha = 0.2 + random() * 0.28
    paintWrapped(
      size,
      (px, py) => {
        ctx.beginPath()
        ctx.arc(px, py, radius, 0, Math.PI * 2)
        ctx.fill()
      },
      x,
      y,
    )
  }

  ctx.globalAlpha = 1
  return canvas.toDataURL('image/png')
}

function makeGrainTexture(size = 160): string {
  const canvas = document.createElement('canvas')
  canvas.width = size
  canvas.height = size
  const ctx = canvas.getContext('2d')
  if (!ctx) return ''
  const image = ctx.createImageData(size, size)
  const random = mulberry32(0x9a1b7)
  for (let index = 0; index < image.data.length; index += 4) {
    const value = 120 + Math.floor(random() * 100)
    image.data[index] = value
    image.data[index + 1] = value
    image.data[index + 2] = value
    image.data[index + 3] = Math.floor(random() * 26)
  }
  ctx.putImageData(image, 0, 0)
  return canvas.toDataURL('image/png')
}

export function useGroundTextures() {
  return useMemo(
    () => ({
      speckle: makeSpeckleTexture(),
      grain: makeGrainTexture(),
    }),
    [],
  )
}

type DecorKind =
  | 'tuft'
  | 'clover'
  | 'flower'
  | 'pebble'
  | 'mushroom'
  | 'daisy'
  | 'leaf'
  | 'track'
  | 'dandelion'
  | 'straw'

interface Decor {
  kind: DecorKind
  x: number
  y: number
  scale: number
  rotation: number
  color: string
  sway: boolean
  delay: number
  duration: number
}

function generateDecor(): Decor[] {
  const random = mulberry32(0xc0ffee)
  const clusters = Array.from({ length: 20 }, () => ({
    x: 160 + random() * (WORLD_WIDTH - 320),
    y: 140 + random() * (WORLD_HEIGHT - 280),
    radius: 120 + random() * 280,
  }))
  const decor: Decor[] = []
  // Weighted mix: grass dominates; the rarer finds (mushrooms, dandelions,
  // hoof prints) are sprinkled in so the field rewards a closer look.
  const kinds: DecorKind[] = [
    'tuft',
    'tuft',
    'tuft',
    'tuft',
    'tuft',
    'tuft',
    'tuft',
    'clover',
    'clover',
    'flower',
    'flower',
    'pebble',
    'pebble',
    'daisy',
    'daisy',
    'mushroom',
    'leaf',
    'leaf',
    'straw',
    'dandelion',
    'track',
  ]

  for (let index = 0; index < 1150; index += 1) {
    const kind = kinds[Math.floor(random() * kinds.length)]
    let color = GRASS_COLORS[Math.floor(random() * GRASS_COLORS.length)]
    if (kind === 'flower') {
      color = FLOWER_COLORS[Math.floor(random() * FLOWER_COLORS.length)]
    } else if (kind === 'pebble') {
      color = random() > 0.5 ? '#b9b39b' : '#a69f88'
    } else if (kind === 'mushroom') {
      color = MUSHROOM_COLORS[Math.floor(random() * MUSHROOM_COLORS.length)]
    } else if (kind === 'daisy') {
      color = DAISY_COLORS[Math.floor(random() * DAISY_COLORS.length)]
    } else if (kind === 'leaf') {
      color = LEAF_COLORS[Math.floor(random() * LEAF_COLORS.length)]
    } else if (kind === 'track') {
      color = TRACK_COLORS[Math.floor(random() * TRACK_COLORS.length)]
    } else if (kind === 'dandelion') {
      color = DANDELION_COLORS[Math.floor(random() * DANDELION_COLORS.length)]
    } else if (kind === 'straw') {
      color = STRAW_COLORS[Math.floor(random() * STRAW_COLORS.length)]
    }

    let x = 60 + random() * (WORLD_WIDTH - 120)
    let y = 60 + random() * (WORLD_HEIGHT - 120)
    if (random() < 0.62) {
      const cluster = clusters[Math.floor(random() * clusters.length)]
      const angle = random() * Math.PI * 2
      const radius = Math.sqrt(random()) * cluster.radius
      x = cluster.x + Math.cos(angle) * radius
      y = cluster.y + Math.sin(angle) * radius
    }
    if (x < 30 || x > WORLD_WIDTH - 30 || y < 30 || y > WORLD_HEIGHT - 30) {
      x = 60 + random() * (WORLD_WIDTH - 120)
      y = 60 + random() * (WORLD_HEIGHT - 120)
    }

    const sway = (kind === 'tuft' || kind === 'clover') && random() < 0.035
    const scale =
      kind === 'pebble'
        ? 0.6 + random() * 0.7
        : kind === 'flower'
          ? 0.75 + random() * 0.8
          : kind === 'daisy'
            ? 0.75 + random() * 0.7
            : kind === 'mushroom'
              ? 0.7 + random() * 0.75
              : kind === 'leaf'
                ? 0.6 + random() * 0.6
                : kind === 'track'
                  ? 0.7 + random() * 0.55
                  : kind === 'dandelion'
                    ? 0.7 + random() * 0.65
                    : kind === 'straw'
                      ? 0.7 + random() * 0.7
                      : 0.65 + random() * 1.35
    decor.push({
      kind,
      x,
      y,
      scale,
      rotation: (random() * 2 - 1) * 32,
      color,
      sway,
      delay: random() * 4,
      duration: 3.4 + random() * 2.6,
    })
  }
  return decor
}

export const GroundDecor = memo(function GroundDecor() {
  const decor = useMemo(generateDecor, [])
  const terrain = useMemo(makeTerrainPatches, [])
  const svgRef = useRef<SVGSVGElement>(null)
  const [rasterUrl, setRasterUrl] = useState<string | null>(null)

  useEffect(() => {
    const svg = svgRef.current
    if (!svg) return
    let cancelled = false
    let sourceUrl: string | null = null
    let resultUrl: string | null = null

    const markup = new XMLSerializer().serializeToString(svg)
    const sourceBlob = new Blob([markup], {
      type: 'image/svg+xml;charset=utf-8',
    })
    sourceUrl = URL.createObjectURL(sourceBlob)
    const image = new Image()

    image.onload = () => {
      if (cancelled) return
      const canvas = document.createElement('canvas')
      canvas.width = 2048
      canvas.height = 1365
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0, canvas.width, canvas.height)
      canvas.toBlob(
        (blob) => {
          if (cancelled || !blob) return
          resultUrl = URL.createObjectURL(blob)
          setRasterUrl(resultUrl)
        },
        'image/webp',
        0.92,
      )
    }

    image.src = sourceUrl

    return () => {
      cancelled = true
      if (sourceUrl) URL.revokeObjectURL(sourceUrl)
      if (resultUrl) URL.revokeObjectURL(resultUrl)
    }
  }, [])

  if (rasterUrl) {
    return (
      <img
        className="ground-decor-raster"
        src={rasterUrl}
        alt=""
        draggable={false}
        aria-hidden="true"
      />
    )
  }

  return (
    <svg
      className="ground-decor"
      ref={svgRef}
      width={WORLD_WIDTH}
      height={WORLD_HEIGHT}
      viewBox={`0 0 ${WORLD_WIDTH} ${WORLD_HEIGHT}`}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id="terrain-dark">
          <stop offset="0" stopColor="#5f783f" stopOpacity="1" />
          <stop offset="1" stopColor="#5f783f" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="terrain-light">
          <stop offset="0" stopColor="#a9b979" stopOpacity="1" />
          <stop offset="1" stopColor="#a9b979" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="terrain-straw">
          <stop offset="0" stopColor="#b3a25f" stopOpacity="1" />
          <stop offset="1" stopColor="#b3a25f" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="terrain-dirt">
          <stop offset="0" stopColor="#8a7048" stopOpacity="1" />
          <stop offset="1" stopColor="#8a7048" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="terrain-moss">
          <stop offset="0" stopColor="#567043" stopOpacity="1" />
          <stop offset="1" stopColor="#567043" stopOpacity="0" />
        </radialGradient>
        <symbol id="decor-tuft" viewBox="-16 -26 32 28">
          <g
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
          >
            <path d="M0 1C-3 -7 -8 -11 -11 -21" />
            <path d="M0 1C-1 -9 1 -16 5 -24" />
            <path d="M0 1C4 -6 8 -10 13 -16" />
            <path d="M0 1C-5 -4 -9 -6 -13 -8" />
            <path d="M0 1C2 -5 3 -8 2 -13" opacity="0.55" />
          </g>
        </symbol>
        <symbol id="decor-clover" viewBox="-12 -22 24 24">
          <path
            d="M0 2V-11"
            stroke="#68814a"
            strokeWidth="1.7"
            strokeLinecap="round"
            fill="none"
          />
          <g fill="currentColor" stroke="#f2edd8" strokeWidth="0.5" opacity="0.95">
            <path d="M0 -11C-7 -13 -8 -19 -3 -20C1 -21 3 -17 0 -13Z" />
            <path d="M0 -11C5 -15 10 -13 9 -8C8 -4 4 -4 1 -9Z" />
            <path d="M0 -11C-4 -6 -9 -6 -9 -10C-9 -15 -4 -15 0 -13Z" />
          </g>
        </symbol>
        <symbol id="decor-flower" viewBox="-12 -26 24 28">
          <path
            d="M0 2C1 -6 -1 -12 0 -19"
            stroke="#678048"
            strokeWidth="1.6"
            strokeLinecap="round"
            fill="none"
          />
          <g fill="currentColor">
            <circle cx="0" cy="-21" r="2.7" />
            <circle cx="-4.2" cy="-18" r="2.7" />
            <circle cx="4.2" cy="-18" r="2.7" />
            <circle cx="-2.8" cy="-24" r="2.5" />
            <circle cx="2.8" cy="-24" r="2.5" />
          </g>
          <circle cx="0" cy="-21" r="1.7" fill="#d4a63e" />
        </symbol>
        <symbol id="decor-pebble" viewBox="-10 -6 20 12">
          <ellipse
            cx="0"
            cy="0"
            rx="8"
            ry="4.6"
            fill="currentColor"
            stroke="#77715d"
            strokeWidth="0.7"
            opacity="0.85"
          />
          <ellipse cx="-1.5" cy="-1.2" rx="3.6" ry="1.6" fill="#fff" opacity="0.2" />
        </symbol>
        <symbol id="decor-mushroom" viewBox="-10 -16 20 19">
          <path
            d="M0 2C0 -1 -1 -4 0 -7"
            stroke="#ece0c4"
            strokeWidth="2.6"
            strokeLinecap="round"
            fill="none"
          />
          <path
            d="M-7 -7C-6 -13.6 6 -13.6 7 -7C4 -4.2 -4 -4.2 -7 -7Z"
            fill="currentColor"
            stroke="#7d4f35"
            strokeWidth="0.7"
            strokeLinejoin="round"
          />
          <circle cx="-2.8" cy="-8.8" r="1.1" fill="#f6edd7" opacity="0.9" />
          <circle cx="1.8" cy="-10.2" r="0.9" fill="#f6edd7" opacity="0.85" />
          <circle cx="4.2" cy="-7.6" r="0.75" fill="#f6edd7" opacity="0.8" />
        </symbol>
        <symbol id="decor-daisy" viewBox="-10 -27 20 30">
          <path
            d="M0 2C1 -6 -1 -12 0 -19"
            stroke="#678048"
            strokeWidth="1.4"
            strokeLinecap="round"
            fill="none"
          />
          <g fill="currentColor" stroke="#d8c9a8" strokeWidth="0.4">
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" />
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" transform="rotate(60 0 -19)" />
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" transform="rotate(120 0 -19)" />
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" transform="rotate(180 0 -19)" />
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" transform="rotate(240 0 -19)" />
            <ellipse cx="0" cy="-23" rx="2" ry="3.4" transform="rotate(300 0 -19)" />
          </g>
          <circle cx="0" cy="-19" r="1.8" fill="#e2b64a" />
        </symbol>
        <symbol id="decor-leaf" viewBox="-10 -13 20 16">
          <path
            d="M-1 2C-7 -1.5 -8 -8 -1.5 -11C2 -8 4 -3 -1 2Z"
            fill="currentColor"
            stroke="#8a6a3f"
            strokeWidth="0.55"
            strokeLinejoin="round"
          />
          <path
            d="M-1 1.2C-2 -2.8 -2 -6.4 -1.2 -9.8"
            stroke="#7d5f37"
            strokeWidth="0.5"
            fill="none"
            opacity="0.65"
          />
        </symbol>
        <symbol id="decor-track" viewBox="-11 -10 22 14">
          <g fill="currentColor">
            <path
              d="M-5 1C-6 -1.2 -5.2 -4.2 -3.4 -4.2C-1.6 -4.2 -1.2 -2 -1.9 -0.2C-2.6 1.6 -4.4 2.2 -5 1Z"
              opacity="0.75"
            />
            <path
              d="M4 3.4C3 1.2 3.8 -1.8 5.6 -1.8C7.4 -1.8 7.8 0.4 7.1 2.2C6.4 4 4.6 4.6 4 3.4Z"
              opacity="0.6"
            />
          </g>
        </symbol>
        <symbol id="decor-dandelion" viewBox="-10 -27 20 30">
          <path
            d="M0 2C1 -6 -1 -13 0 -20"
            stroke="#7b8a57"
            strokeWidth="1.3"
            strokeLinecap="round"
            fill="none"
          />
          <g stroke="currentColor" strokeWidth="0.75" strokeLinecap="round">
            <path d="M0 -20V-24.6" />
            <path d="M0 -20L3.2 -23.2" />
            <path d="M0 -20H4.6" />
            <path d="M0 -20L3.2 -16.8" />
            <path d="M0 -20V-15.4" />
            <path d="M0 -20L-3.2 -16.8" />
            <path d="M0 -20H-4.6" />
            <path d="M0 -20L-3.2 -23.2" />
          </g>
          <circle cx="0" cy="-20" r="1.1" fill="#f5efdd" />
        </symbol>
        <symbol id="decor-straw" viewBox="-13 -8 26 13">
          <g
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
            fill="none"
          >
            <path d="M-9.5 3.4L7.5 -1.5" />
            <path d="M-6.5 5L8.5 2" />
            <path d="M-4 0.6L9.5 2.6" />
            <path d="M-8 4.4L2.5 -3.4" />
          </g>
        </symbol>
      </defs>

      <g>
        {terrain.soft.map((patch, index) => (
          <ellipse
            key={`soft-${index}`}
            cx={patch.x}
            cy={patch.y}
            rx={patch.rx}
            ry={patch.ry}
            transform={`rotate(${patch.rotation} ${patch.x} ${patch.y})`}
            fill={`url(#terrain-${patch.tone})`}
            opacity={patch.opacity * 0.16}
          />
        ))}
      </g>
      <g>
        {terrain.dirt.map((patch, index) => (
          <ellipse
            key={`dirt-${index}`}
            cx={patch.x}
            cy={patch.y}
            rx={patch.rx}
            ry={patch.ry}
            transform={`rotate(${patch.rotation} ${patch.x} ${patch.y})`}
            fill="url(#terrain-dirt)"
            opacity={patch.opacity * 0.2}
          />
        ))}
      </g>

      {decor.map((item, index) => {
        const symbol =
          item.kind === 'tuft'
            ? 'decor-tuft'
            : item.kind === 'clover'
              ? 'decor-clover'
              : item.kind === 'flower'
                ? 'decor-flower'
                : item.kind === 'pebble'
                  ? 'decor-pebble'
                  : item.kind === 'mushroom'
                    ? 'decor-mushroom'
                    : item.kind === 'daisy'
                      ? 'decor-daisy'
                      : item.kind === 'leaf'
                        ? 'decor-leaf'
                        : item.kind === 'track'
                          ? 'decor-track'
                          : item.kind === 'dandelion'
                            ? 'decor-dandelion'
                            : 'decor-straw'
        const box =
          item.kind === 'tuft'
            ? { x: -16, y: -26, width: 32, height: 28 }
            : item.kind === 'clover'
              ? { x: -12, y: -22, width: 24, height: 24 }
              : item.kind === 'flower'
                ? { x: -12, y: -26, width: 24, height: 28 }
                : item.kind === 'pebble'
                  ? { x: -10, y: -6, width: 20, height: 12 }
                  : item.kind === 'mushroom'
                    ? { x: -10, y: -16, width: 20, height: 19 }
                    : item.kind === 'daisy'
                      ? { x: -10, y: -27, width: 20, height: 30 }
                      : item.kind === 'leaf'
                        ? { x: -10, y: -13, width: 20, height: 16 }
                        : item.kind === 'track'
                          ? { x: -11, y: -10, width: 22, height: 14 }
                          : item.kind === 'dandelion'
                            ? { x: -10, y: -27, width: 20, height: 30 }
                            : { x: -13, y: -8, width: 26, height: 13 }
        return (
          <g
            key={index}
            transform={`translate(${item.x.toFixed(1)} ${item.y.toFixed(
              1,
            )}) rotate(${item.rotation.toFixed(1)}) scale(${item.scale.toFixed(
              2,
            )})`}
            style={{ color: item.color }}
          >
            <g
              className={item.sway ? 'decor-sway' : undefined}
              style={
                item.sway
                  ? {
                      animationDelay: `${item.delay.toFixed(2)}s`,
                      animationDuration: `${item.duration.toFixed(2)}s`,
                    }
                  : undefined
              }
            >
              <use
                href={`#${symbol}`}
                x={box.x}
                y={box.y}
                width={box.width}
                height={box.height}
              />
            </g>
          </g>
        )
      })}
    </svg>
  )
})
