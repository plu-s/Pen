import { DEFAULT_PEN_RADIUS, type Pen } from '@shared/ranch'

/**
 * Two pens whose centres sit within this vertical distance belong to the
 * same visual row. Slightly narrower than a default pen's diameter, so a
 * pair placed side by side still reads left to right after one of them is
 * nudged up or down.
 */
const ROW_TOLERANCE = DEFAULT_PEN_RADIUS

/**
 * The order Tab walks the pasture in: rows from top to bottom, and each row
 * from left to right. The row anchor is the topmost pen of that row, which
 * keeps the order deterministic and independent of array order.
 */
export function pensInReadingOrder(pens: readonly Pen[]): Pen[] {
  const byY = [...pens].sort((a, b) => a.y - b.y)
  const rows: Pen[][] = []
  for (const pen of byY) {
    const row = rows[rows.length - 1]
    if (row && pen.y - row[0].y <= ROW_TOLERANCE) {
      row.push(pen)
    } else {
      rows.push([pen])
    }
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x))
}

/**
 * The pen one Tab step away from `currentId`, wrapping at both ends.
 * Returns null when there is nowhere to go (fewer than two pens, or an id
 * that no longer exists).
 */
export function adjacentPen(
  pens: readonly Pen[],
  currentId: string,
  step: 1 | -1,
): Pen | null {
  if (pens.length < 2) return null
  const ordered = pensInReadingOrder(pens)
  const index = ordered.findIndex((pen) => pen.id === currentId)
  if (index === -1) return null
  const next = ordered[(index + step + ordered.length) % ordered.length]
  return next.id === currentId ? null : next
}
