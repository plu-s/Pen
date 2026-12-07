/**
 * Pure geometry for the screen herd's stroll simulation. Keeping these out
 * of the React component makes the face-off rule directly testable.
 */

export interface RoamPoint {
  x: number
  y: number
}

export interface RoamWalker extends RoamPoint {
  targetX: number
  targetY: number
}

/** Shortest distance from (px, py) to the segment (ax, ay)–(bx, by). */
export function pointSegmentDistance(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax
  const aby = by - ay
  const lengthSquared = abx * abx + aby * aby
  const t =
    lengthSquared > 0
      ? Math.min(
          1,
          Math.max(0, ((px - ax) * abx + (py - ay) * aby) / lengthSquared),
        )
      : 0
  return Math.hypot(px - (ax + abx * t), py - (ay + aby * t))
}

/**
 * Two walkers are aimed through each other when each one's target lies
 * beyond the other's body. In that state the separation pass hands back
 * exactly the step toward the target, so the pair holds its distance forever
 * and neither ever arrives. The simulation uses this to break the deadlock:
 * both give up the target, rest, and pick a fresh direction.
 */
export function targetsInterlock(a: RoamWalker, b: RoamWalker): boolean {
  const abX = b.x - a.x
  const abY = b.y - a.y
  if (abX === 0 && abY === 0) return false
  const aForward =
    (a.targetX - a.x) * abX + (a.targetY - a.y) * abY
  const bForward =
    (b.targetX - b.x) * -abX + (b.targetY - b.y) * -abY
  return aForward > 0 && bForward > 0
}
