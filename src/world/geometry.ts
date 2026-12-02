import type { Pen } from '../state/types'
import { clamp, mulberry32 } from '../lib/random'
import {
  DEFAULT_PEN_RADIUS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '@shared/ranch'

export {
  DEFAULT_PEN_RADIUS,
  MAX_PEN_RADIUS,
  WORLD_HEIGHT,
  WORLD_WIDTH,
} from '@shared/ranch'

export interface Point {
  x: number
  y: number
}

export const PEN_EXPAND_STEP = 36
export const PEN_MARGIN = 96
/** The rancher must stay this far outside a fence to walk around it. */
export const PEN_KEEP_FACTOR = 1.32
export const PEN_KEEP_PAD = 30
/** Extra gap between two pens' walkable keep circles: room for the rancher. */
export const PEN_WALKWAY = 24
/** Share of the pasture pens may cover before creating/expanding is denied. */
export const PASTURE_CAPACITY_FILL = 0.6

export function penRadius(pen: Pen): number {
  return pen.radius ?? DEFAULT_PEN_RADIUS
}

/** Radius the rancher keeps clear of a pen's fence. */
export function penKeepRadius(radius: number): number {
  return radius * PEN_KEEP_FACTOR + PEN_KEEP_PAD
}

/** Centre distance consumed by a pen when enforcing a walkable corridor. */
export function penSpacingRadius(radius: number): number {
  return penKeepRadius(radius) + PEN_WALKWAY / 2
}

/** Conservative circular footprint used for the pasture capacity budget. */
export function penFootprintArea(radius: number): number {
  const fence = radius * PEN_KEEP_FACTOR
  return Math.PI * fence * fence
}

export function pastureUsedArea(pens: Pen[]): number {
  return pens.reduce(
    (sum, pen) => sum + penFootprintArea(penRadius(pen)),
    0,
  )
}

export function pastureOverCapacity(pens: Pen[]): boolean {
  return (
    pastureUsedArea(pens) >
    WORLD_WIDTH * WORLD_HEIGHT * PASTURE_CAPACITY_FILL
  )
}

/** Capacity check for a pen that does not exist yet. */
export function pastureOverCapacityWithRadius(
  pens: Pen[],
  radius: number,
): boolean {
  return (
    pastureUsedArea(pens) + penFootprintArea(radius) >
    WORLD_WIDTH * WORLD_HEIGHT * PASTURE_CAPACITY_FILL
  )
}

/**
 * Whether a pen at (x, y, radius) leaves the rancher a corridor to every
 * other pen and stays inside the pasture.
 */
export function penFitsWithCorridor(
  pens: Pen[],
  x: number,
  y: number,
  radius: number,
  ignoreId?: string,
): boolean {
  const spacing = penSpacingRadius(radius)
  if (
    x < spacing ||
    x > WORLD_WIDTH - spacing ||
    y < spacing ||
    y > WORLD_HEIGHT - spacing
  ) {
    return false
  }
  return pens.every((pen) => {
    if (pen.id === ignoreId) return true
    const need = spacing + penSpacingRadius(penRadius(pen))
    return Math.hypot(pen.x - x, pen.y - y) >= need
  })
}

/** Whether every pair of pens keeps the rancher corridor. */
export function pensKeepCorridors(pens: Pen[], tolerance = 0.5): boolean {
  for (let a = 0; a < pens.length; a += 1) {
    for (let b = a + 1; b < pens.length; b += 1) {
      const left = pens[a]
      const right = pens[b]
      const need =
        penSpacingRadius(penRadius(left)) +
        penSpacingRadius(penRadius(right))
      if (
        Math.hypot(left.x - right.x, left.y - right.y) <
        need - tolerance
      ) {
        return false
      }
    }
  }
  return true
}

/**
 * Whether any two fences overlap, using the actual irregular outlines.
 * Used after a dynamic relayout to decide whether the whole pasture fits.
 */
export function pensOverlap(pens: Pen[]): boolean {
  const shapes = pens.map((pen) => {
    const samples = sampleSpline(penOutline(pen.seed, penRadius(pen)), 9).map(
      (point) => ({ x: point.x + pen.x, y: point.y + pen.y }),
    )
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    let reach = 0
    for (const point of samples) {
      if (point.x < minX) minX = point.x
      if (point.x > maxX) maxX = point.x
      if (point.y < minY) minY = point.y
      if (point.y > maxY) maxY = point.y
      const distance = Math.hypot(point.x - pen.x, point.y - pen.y)
      if (distance > reach) reach = distance
    }
    return { pen, samples, minX, minY, maxX, maxY, reach }
  })

  for (let a = 0; a < shapes.length; a += 1) {
    for (let b = a + 1; b < shapes.length; b += 1) {
      const left = shapes[a]
      const right = shapes[b]
      if (
        Math.hypot(left.pen.x - right.pen.x, left.pen.y - right.pen.y) >=
        left.reach + right.reach
      ) {
        continue
      }
      if (
        left.maxX < right.minX ||
        right.maxX < left.minX ||
        left.maxY < right.minY ||
        right.maxY < left.minY
      ) {
        continue
      }
      if (
        left.samples.some((point) => pointInPolygon(point, right.samples)) ||
        right.samples.some((point) => pointInPolygon(point, left.samples)) ||
        pointInPolygon({ x: left.pen.x, y: left.pen.y }, right.samples) ||
        pointInPolygon({ x: right.pen.x, y: right.pen.y }, left.samples)
      ) {
        return true
      }
    }
  }
  return false
}

/** Irregular, hand-drawn feeling control points around the pen centre. */
export function penOutline(seed: number, radius: number): Point[] {
  const random = mulberry32(seed)
  const count = 12
  const phase = random() * Math.PI * 2
  const phaseB = random() * Math.PI * 2
  const aspect = 0.78 + random() * 0.27
  const points: Point[] = []
  for (let index = 0; index < count; index += 1) {
    const angle = phase + (index / count) * Math.PI * 2
    const harmonic =
      1 +
      Math.sin(angle * 2 + phaseB) * 0.085 +
      Math.sin(angle * 3 - phase) * 0.06
    const dent = Math.pow(Math.max(0, Math.sin(angle * 1.7 + phaseB)), 7) * 0.14
    const wobble = clamp(
      harmonic + (random() * 2 - 1) * 0.06 - dent,
      0.7,
      1.26,
    )
    points.push({
      x: Math.cos(angle) * radius * wobble,
      y: Math.sin(angle) * radius * wobble * aspect,
    })
  }
  return points
}

function catmullSegment(
  p0: Point,
  p1: Point,
  p2: Point,
  p3: Point,
): { c1: Point; c2: Point } {
  return {
    c1: {
      x: p1.x + (p2.x - p0.x) / 6,
      y: p1.y + (p2.y - p0.y) / 6,
    },
    c2: {
      x: p2.x - (p3.x - p1.x) / 6,
      y: p2.y - (p3.y - p1.y) / 6,
    },
  }
}

function cubicAt(
  p0: Point,
  c1: Point,
  c2: Point,
  p1: Point,
  t: number,
): Point {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return {
    x: a * p0.x + b * c1.x + c * c2.x + d * p1.x,
    y: a * p0.y + b * c1.y + c * c2.y + d * p1.y,
  }
}

export function smoothClosedPath(points: Point[]): string {
  const count = points.length
  let d = `M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`
  for (let index = 0; index < count; index += 1) {
    const p0 = points[(index - 1 + count) % count]
    const p1 = points[index]
    const p2 = points[(index + 1) % count]
    const p3 = points[(index + 2) % count]
    const { c1, c2 } = catmullSegment(p0, p1, p2, p3)
    d += ` C ${c1.x.toFixed(2)} ${c1.y.toFixed(2)} ${c2.x.toFixed(
      2,
    )} ${c2.y.toFixed(2)} ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`
  }
  return `${d} Z`
}

export function sampleSpline(points: Point[], steps = 9): Point[] {
  const count = points.length
  const samples: Point[] = []
  for (let index = 0; index < count; index += 1) {
    const p0 = points[(index - 1 + count) % count]
    const p1 = points[index]
    const p2 = points[(index + 1) % count]
    const p3 = points[(index + 2) % count]
    const { c1, c2 } = catmullSegment(p0, p1, p2, p3)
    for (let step = 0; step < steps; step += 1) {
      samples.push(cubicAt(p1, c1, c2, p2, step / steps))
    }
  }
  return samples
}

export function innerShape(samples: Point[], factor = 0.76): Point[] {
  return samples.map((point) => ({
    x: point.x * factor,
    y: point.y * factor,
  }))
}

export function pointInPolygon(point: Point, polygon: Point[]): boolean {
  let inside = false
  for (
    let index = 0, previous = polygon.length - 1;
    index < polygon.length;
    previous = index, index += 1
  ) {
    const a = polygon[index]
    const b = polygon[previous]
    if (
      a.y > point.y !== b.y > point.y &&
      point.x < ((b.x - a.x) * (point.y - a.y)) / (b.y - a.y) + a.x
    ) {
      inside = !inside
    }
  }
  return inside
}

function polygonBounds(polygon: Point[]) {
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const point of polygon) {
    if (point.x < minX) minX = point.x
    if (point.y < minY) minY = point.y
    if (point.x > maxX) maxX = point.x
    if (point.y > maxY) maxY = point.y
  }
  return { minX, minY, maxX, maxY }
}

export function randomPointInPolygon(
  polygon: Point[],
  random: () => number,
): Point {
  const { minX, minY, maxX, maxY } = polygonBounds(polygon)
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const candidate = {
      x: minX + random() * (maxX - minX),
      y: minY + random() * (maxY - minY),
    }
    if (pointInPolygon(candidate, polygon)) return candidate
  }
  return { x: 0, y: 0 }
}

/**
 * Interior point that also keeps some distance from the boundary, so
 * walk targets never park a cow against the fence.
 */
export function randomRoomyPointInPolygon(
  polygon: Point[],
  random: () => number,
  clearance: number,
): Point {
  const { minX, minY, maxX, maxY } = polygonBounds(polygon)
  for (let attempt = 0; attempt < 60; attempt += 1) {
    const candidate = {
      x: minX + random() * (maxX - minX),
      y: minY + random() * (maxY - minY),
    }
    if (!pointInPolygon(candidate, polygon)) continue
    if (closestPointOnPolygon(candidate, polygon).distance >= clearance) {
      return candidate
    }
  }
  return randomPointInPolygon(polygon, random)
}

/** Closest point on a polygon's boundary (segments included). */
export function closestPointOnPolygon(
  point: Point,
  polygon: Point[],
): { point: Point; distance: number } {
  let bestPoint = polygon[0]
  let bestDistance = Infinity
  for (let index = 0; index < polygon.length; index += 1) {
    const a = polygon[index]
    const b = polygon[(index + 1) % polygon.length]
    const abx = b.x - a.x
    const aby = b.y - a.y
    const lengthSquared = abx * abx + aby * aby
    const t =
      lengthSquared > 0
        ? clamp(
            ((point.x - a.x) * abx + (point.y - a.y) * aby) / lengthSquared,
            0,
            1,
          )
        : 0
    const cx = a.x + abx * t
    const cy = a.y + aby * t
    const distance = Math.hypot(point.x - cx, point.y - cy)
    if (distance < bestDistance) {
      bestDistance = distance
      bestPoint = { x: cx, y: cy }
    }
  }
  return { point: bestPoint, distance: bestDistance }
}

export interface GateGeometry {
  openRail: Point[]
  gatePosts: [Point, Point]
  sign: Point
  signRotation: number
}

export function gateGeometry(seed: number, samples: Point[]): GateGeometry {
  const random = mulberry32(seed ^ 0x9e3779b9)
  const gateAngle = Math.PI / 2 + (random() * 0.9 - 0.45)
  let gateIndex = 0
  let best = Infinity
  samples.forEach((point, index) => {
    const angle = Math.atan2(point.y, point.x)
    let diff = Math.abs(angle - gateAngle)
    if (diff > Math.PI) diff = Math.PI * 2 - diff
    if (diff < best) {
      best = diff
      gateIndex = index
    }
  })

  const gap = 4
  const count = samples.length
  const openRail: Point[] = []
  const endIndex = (gateIndex - gap + count) % count
  let index = (gateIndex + gap) % count
  for (let step = 0; step < count; step += 1) {
    openRail.push(samples[index])
    if (index === endIndex) break
    index = (index + 1) % count
  }

  const gateStart = samples[(gateIndex + gap) % count]
  const gateEnd = samples[(gateIndex - gap + count) % count]
  const gatePoint = samples[gateIndex]
  const length = Math.hypot(gatePoint.x, gatePoint.y) || 1
  const nx = gatePoint.x / length
  const ny = gatePoint.y / length
  const sign = {
    x: nx * (length + 58),
    y: ny * (length + 58),
  }

  return {
    openRail,
    gatePosts: [gateStart, gateEnd],
    sign,
    signRotation: (random() * 2 - 1) * 3.5,
  }
}

export function relaxPens(pens: Pen[], anchorId?: string): Pen[] {
  if (pens.length < 2) {
    return pens.map((pen) => {
      const radius = penRadius(pen) + PEN_MARGIN
      return {
        ...pen,
        x: clamp(pen.x, radius, WORLD_WIDTH - radius),
        y: clamp(pen.y, radius, WORLD_HEIGHT - radius),
      }
    })
  }

  const items = pens.map((pen) => ({
    x: pen.x,
    y: pen.y,
    radius: penRadius(pen) + PEN_MARGIN,
    anchored: pen.id === anchorId,
  }))

  for (let iteration = 0; iteration < 240; iteration += 1) {
    let moved = false
    for (let a = 0; a < items.length; a += 1) {
      for (let b = a + 1; b < items.length; b += 1) {
        const left = items[a]
        const right = items[b]
        if (left.anchored && right.anchored) continue
        let dx = right.x - left.x
        let dy = right.y - left.y
        let distance = Math.hypot(dx, dy)
        const minimum = left.radius + right.radius
        if (distance >= minimum) continue
        if (distance < 0.001) {
          dx = 1
          dy = 0
          distance = 1
        }
        const ux = dx / distance
        const uy = dy / distance
        const overlap = minimum - distance
        if (left.anchored) {
          right.x += ux * overlap
          right.y += uy * overlap
        } else if (right.anchored) {
          left.x -= ux * overlap
          left.y -= uy * overlap
        } else {
          const push = overlap / 2
          left.x -= ux * push
          left.y -= uy * push
          right.x += ux * push
          right.y += uy * push
        }
        moved = true
      }
    }
    for (const item of items) {
      if (item.anchored) continue
      // The margin already keeps the fence (and a little breathing room)
      // inside the pasture, so no extra inset: wasting this ring used to
      // shrink the usable area enough that crowded pastures overlapped.
      item.x = clamp(item.x, item.radius, WORLD_WIDTH - item.radius)
      item.y = clamp(item.y, item.radius, WORLD_HEIGHT - item.radius)
    }
    if (!moved) break
  }

  return pens.map((pen, index) => ({
    ...pen,
    x: items[index].anchored ? pen.x : items[index].x,
    y: items[index].anchored ? pen.y : items[index].y,
  }))
}

export interface Bounds {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

export function overviewBounds(pens: Pen[]): Bounds {
  if (pens.length === 0) {
    return {
      minX: WORLD_WIDTH / 2 - 700,
      minY: WORLD_HEIGHT / 2 - 480,
      maxX: WORLD_WIDTH / 2 + 700,
      maxY: WORLD_HEIGHT / 2 + 480,
    }
  }
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const pen of pens) {
    const extent = penRadius(pen) + 130
    minX = Math.min(minX, pen.x - extent)
    minY = Math.min(minY, pen.y - extent)
    maxX = Math.max(maxX, pen.x + extent)
    maxY = Math.max(maxY, pen.y + extent)
  }
  return { minX, minY, maxX, maxY }
}
