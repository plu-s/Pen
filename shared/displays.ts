/**
 * Pure display geometry shared by the main process and the overlay renderer.
 * Coordinates are screen-space DIPs, matching Electron's `screen` API and
 * `MouseEvent.screenX/screenY`. Keep this module free of Electron and DOM
 * APIs so both sides can import it.
 */

export interface DisplayRect {
  x: number
  y: number
  width: number
  height: number
}

/**
 * Width of the dismissal band along the whole virtual desktop's outer edge.
 * Shared by the renderer's dimming cue and the main process's drop decision.
 */
export const DRAG_OUT_EDGE_PX = 18

/** Which edges of one stage border no other display. */
export interface StageOuterEdges {
  left: boolean
  top: boolean
  right: boolean
  bottom: boolean
}

export function rectContainsPoint(
  rect: DisplayRect,
  x: number,
  y: number,
): boolean {
  return (
    x >= rect.x &&
    x < rect.x + rect.width &&
    y >= rect.y &&
    y < rect.y + rect.height
  )
}

function hasDisplayBeyond(
  others: readonly DisplayRect[],
  x: number,
  y: number,
): boolean {
  return others.some((other) => rectContainsPoint(other, x, y))
}

/**
 * Work out which edges of one display's stage are the outer edge of the whole
 * virtual desktop. A probe just beyond each edge is checked against every
 * other display: when another display sits there, the edge is an internal
 * boundary a dragged beast may cross instead of being thrown off the screen.
 * Displays that are mirrored or overlap are treated as neighbours, so their
 * shared edge never dismisses a beast.
 */
export function stageOuterEdges(
  rect: DisplayRect,
  others: readonly DisplayRect[],
): StageOuterEdges {
  const centreY = rect.y + rect.height / 2
  const centreX = rect.x + rect.width / 2
  return {
    left: !hasDisplayBeyond(others, rect.x - 1, centreY),
    top: !hasDisplayBeyond(others, centreX, rect.y - 1),
    right: !hasDisplayBeyond(others, rect.x + rect.width, centreY),
    bottom: !hasDisplayBeyond(others, centreX, rect.y + rect.height),
  }
}

/**
 * Whether a screen point lies in the dismissal band along an edge of the
 * whole virtual desktop. Used both for the drag-out dimming cue and for the
 * authoritative drop decision, so the two can never disagree.
 */
export function isPointAtOuterEdge(
  x: number,
  y: number,
  rect: DisplayRect,
  outerEdges: StageOuterEdges,
  band: number,
): boolean {
  return (
    (outerEdges.left && x <= rect.x + band) ||
    (outerEdges.top && y <= rect.y + band) ||
    (outerEdges.right && x >= rect.x + rect.width - band) ||
    (outerEdges.bottom && y >= rect.y + rect.height - band)
  )
}

export interface Point {
  x: number
  y: number
}

/** The display whose rectangle is closest to a screen point. */
export function nearestDisplay<T extends { bounds: DisplayRect }>(
  displays: readonly T[],
  point: Point,
): T | null {
  let best: T | null = null
  let bestDistance = Infinity
  for (const display of displays) {
    const bounds = display.bounds
    const dx =
      point.x < bounds.x
        ? bounds.x - point.x
        : point.x >= bounds.x + bounds.width
          ? point.x - (bounds.x + bounds.width)
          : 0
    const dy =
      point.y < bounds.y
        ? bounds.y - point.y
        : point.y >= bounds.y + bounds.height
          ? point.y - (bounds.y + bounds.height)
          : 0
    const distance = dx * dx + dy * dy
    if (distance < bestDistance) {
      best = display
      bestDistance = distance
    }
  }
  return best
}

export interface DropDisplay {
  id: number
  bounds: DisplayRect
}

export interface BeastDropInput {
  /** Pointer screen coordinates; they decide dismissal and intent. */
  pointer: Point
  /** The carried body's visual centre, or null when no pose is known. */
  body: Point | null
  displays: readonly DropDisplay[]
  /** The display the beast was assigned to before the drag. */
  currentDisplayId: number | null
  /** Width of the virtual desktop's outer dismissal band. */
  removeBand: number
}

/**
 * Resolve a released screen beast. Only the outer edge of the whole virtual
 * desktop dismisses it; an internal boundary between two monitors reassigns
 * the beast to the display under its body. The renderer's dimming cue uses
 * the same edge facts, so what the user sees is what the drop does.
 */
export type BeastDropResolution =
  | { outcome: 'removed' }
  | {
      outcome: 'kept' | 'moved'
      displayId: number
      spawn: Point
    }

export function resolveBeastDrop(
  input: BeastDropInput,
): BeastDropResolution | null {
  const pointerDisplay = nearestDisplay(input.displays, input.pointer)
  if (!pointerDisplay) return null
  const others = input.displays
    .filter((display) => display.id !== pointerDisplay.id)
    .map((display) => display.bounds)
  const edges = stageOuterEdges(pointerDisplay.bounds, others)
  if (
    isPointAtOuterEdge(
      input.pointer.x,
      input.pointer.y,
      pointerDisplay.bounds,
      edges,
      input.removeBand,
    )
  ) {
    return { outcome: 'removed' }
  }
  const spawn = input.body ?? input.pointer
  const target = nearestDisplay(input.displays, spawn)
  if (!target) return null
  return {
    outcome: target.id === input.currentDisplayId ? 'kept' : 'moved',
    displayId: target.id,
    spawn: { x: spawn.x, y: spawn.y },
  }
}
