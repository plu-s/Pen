import type { Pen } from '../state/types'
import {
  closestPointOnPolygon,
  penOutline,
  penRadius,
  pointInPolygon,
  sampleSpline,
  type Point,
} from './geometry'

/**
 * How far outside a pen's fence still counts as dropping into it. The gate
 * sign hangs a little outside the fence and the posts straddle the rail, so a
 * small ring around the outline stays "this pen" instead of becoming pasture.
 * It stays well below the corridor the rancher needs between two pens.
 */
export const PEN_DROP_REACH = 64

function fenceOutline(pen: Pen): Point[] {
  // Same spline the rendered fence uses, in the pen's local coordinates.
  return sampleSpline(penOutline(pen.seed, penRadius(pen)), 9)
}

/**
 * The pen under one world-space point, or null for the open pasture.
 *
 * A point inside any fence wins outright; otherwise the nearest fence within
 * {@link PEN_DROP_REACH} takes it, so releasing just beside a pen still lands
 * the animal there rather than asking to drive it away. Ids in `exclude`
 * (an unnamed draft pen, or the pen the animal came from when only looking
 * for a *new* home) are ignored.
 */
export function penAtWorldPoint(
  pens: readonly Pen[],
  point: Point,
  exclude: readonly string[] = [],
): Pen | null {
  let nearest: Pen | null = null
  let nearestDistance = PEN_DROP_REACH
  for (const pen of pens) {
    if (exclude.includes(pen.id)) continue
    const local = { x: point.x - pen.x, y: point.y - pen.y }
    const outline = fenceOutline(pen)
    if (pointInPolygon(local, outline)) return pen
    const distance = closestPointOnPolygon(local, outline).distance
    if (distance <= nearestDistance) {
      nearest = pen
      nearestDistance = distance
    }
  }
  return nearest
}
