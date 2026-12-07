import { describe, expect, it } from 'vitest'
import {
  isPointAtOuterEdge,
  nearestDisplay,
  rectContainsPoint,
  resolveBeastDrop,
  stageOuterEdges,
} from './displays'

describe('display rectangles', () => {
  it('contains its left/top edge but not its right/bottom edge', () => {
    const rect = { x: 100, y: 50, width: 200, height: 100 }
    expect(rectContainsPoint(rect, 100, 50)).toBe(true)
    expect(rectContainsPoint(rect, 299, 149)).toBe(true)
    expect(rectContainsPoint(rect, 300, 100)).toBe(false)
    expect(rectContainsPoint(rect, 200, 150)).toBe(false)
    expect(rectContainsPoint(rect, 99, 100)).toBe(false)
  })
})

describe('stage outer edges', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1080 }

  it('marks every edge of a single display as outer', () => {
    expect(stageOuterEdges(primary, [])).toEqual({
      left: true,
      top: true,
      right: true,
      bottom: true,
    })
  })

  it('opens the shared edge between two side-by-side displays', () => {
    const right = { x: 1920, y: 0, width: 1280, height: 720 }
    expect(stageOuterEdges(primary, [right])).toEqual({
      left: true,
      top: true,
      right: false,
      bottom: true,
    })
    expect(stageOuterEdges(right, [primary])).toEqual({
      left: false,
      top: true,
      right: true,
      bottom: true,
    })
  })

  it('opens a shared edge when the neighbour is vertically offset', () => {
    const upper = { x: 1920, y: -200, width: 1280, height: 1080 }
    const lower = { x: 1920, y: 400, width: 1280, height: 800 }
    // Both neighbours cover the middle of the primary's right edge.
    expect(stageOuterEdges(primary, [upper]).right).toBe(false)
    expect(stageOuterEdges(primary, [lower]).right).toBe(false)
    // But the offset neighbour leaves the other corners outer.
    expect(stageOuterEdges(primary, [upper]).bottom).toBe(true)
    expect(stageOuterEdges(primary, [lower]).top).toBe(true)
  })

  it('treats a display across a gap as not adjacent', () => {
    const apart = { x: 2000, y: 0, width: 1280, height: 720 }
    expect(stageOuterEdges(primary, [apart])).toEqual({
      left: true,
      top: true,
      right: true,
      bottom: true,
    })
  })

  it('treats stacked displays as sharing their horizontal edge', () => {
    const below = { x: 0, y: 1080, width: 1920, height: 1080 }
    expect(stageOuterEdges(primary, [below])).toMatchObject({
      top: true,
      bottom: false,
      left: true,
      right: true,
    })
    expect(stageOuterEdges(below, [primary])).toMatchObject({
      top: false,
      bottom: true,
    })
  })

  it('never opens an edge for mirrored displays at the same position', () => {
    // Mirrored displays report identical bounds; a probe just outside is not
    // covered, so the desktop edge remains outer (the mirror is one screen).
    const mirror = { ...primary }
    expect(stageOuterEdges(primary, [mirror])).toEqual({
      left: true,
      top: true,
      right: true,
      bottom: true,
    })
  })
})

describe('drag-out edge band', () => {
  const primary = { x: 0, y: 0, width: 1920, height: 1080 }

  it('fires inside the band of an outer edge only', () => {
    const outer = { left: true, top: true, right: true, bottom: true }
    expect(isPointAtOuterEdge(5, 500, primary, outer, 18)).toBe(true)
    expect(isPointAtOuterEdge(500, 1075, primary, outer, 18)).toBe(true)
    expect(isPointAtOuterEdge(500, 500, primary, outer, 18)).toBe(false)
  })

  it('ignores an internal edge even when the point is beyond the display', () => {
    const right = { x: 1920, y: 0, width: 1280, height: 720 }
    const edges = stageOuterEdges(primary, [right])
    // The pointer keeps travelling into the neighbouring display while the
    // source stage still holds the pointer capture.
    expect(isPointAtOuterEdge(1925, 300, primary, edges, 18)).toBe(false)
    expect(isPointAtOuterEdge(1918, 300, primary, edges, 18)).toBe(false)
    // The top and bottom of the same display remain dismissable.
    expect(isPointAtOuterEdge(1000, 2, primary, edges, 18)).toBe(true)
  })

  it('fires at the outer edge of the neighbouring display', () => {
    const right = { x: 1920, y: 0, width: 1280, height: 720 }
    const edges = stageOuterEdges(right, [primary])
    expect(isPointAtOuterEdge(3195, 300, right, edges, 18)).toBe(true)
    expect(isPointAtOuterEdge(1925, 300, right, edges, 18)).toBe(false)
  })
})

describe('display lookup and beast drops', () => {
  const left = { id: 1, bounds: { x: 0, y: 0, width: 1920, height: 1080 } }
  const right = {
    id: 2,
    bounds: { x: 1920, y: 0, width: 1280, height: 720 },
  }

  it('picks the display containing the point, or the closest one', () => {
    expect(nearestDisplay([left, right], { x: 100, y: 100 })?.id).toBe(1)
    expect(nearestDisplay([left, right], { x: 2000, y: 100 })?.id).toBe(2)
    expect(nearestDisplay([left, right], { x: 1850, y: 1000 })?.id).toBe(1)
  })

  it('keeps a beast dropped on the same display', () => {
    const result = resolveBeastDrop({
      pointer: { x: 800, y: 500 },
      body: { x: 820, y: 520 },
      displays: [left, right],
      currentDisplayId: 1,
      removeBand: 18,
    })
    expect(result).toEqual({
      outcome: 'kept',
      displayId: 1,
      spawn: { x: 820, y: 520 },
    })
  })

  it('moves a beast across an internal monitor boundary', () => {
    const result = resolveBeastDrop({
      pointer: { x: 2000, y: 300 },
      body: { x: 2050, y: 310 },
      displays: [left, right],
      currentDisplayId: 1,
      removeBand: 18,
    })
    expect(result).toEqual({
      outcome: 'moved',
      displayId: 2,
      spawn: { x: 2050, y: 310 },
    })
  })

  it('never dismisses at an internal boundary next to the neighbour', () => {
    // Right at the shared edge, but inside both displays' union.
    const result = resolveBeastDrop({
      pointer: { x: 1921, y: 300 },
      body: { x: 1925, y: 300 },
      displays: [left, right],
      currentDisplayId: 1,
      removeBand: 18,
    })
    expect(result?.outcome).toBe('moved')
    expect(result).toMatchObject({ displayId: 2 })
    // The neighbouring display's inner edge is internal too.
    const back = resolveBeastDrop({
      pointer: { x: 1920, y: 300 },
      body: { x: 1900, y: 300 },
      displays: [left, right],
      currentDisplayId: 2,
      removeBand: 18,
    })
    expect(back?.outcome).toBe('moved')
    expect(back).toMatchObject({ displayId: 1 })
  })

  it('dismisses only at the outer edge of the virtual desktop', () => {
    const result = resolveBeastDrop({
      pointer: { x: 4, y: 500 },
      body: { x: 30, y: 500 },
      displays: [left, right],
      currentDisplayId: 1,
      removeBand: 18,
    })
    expect(result).toEqual({ outcome: 'removed' })
  })

  it('keeps the body display when the pointer crosses a boundary first', () => {
    // The grab offset can put the body a little behind the pointer.
    const result = resolveBeastDrop({
      pointer: { x: 1990, y: 300 },
      body: { x: 1910, y: 300 },
      displays: [left, right],
      currentDisplayId: 1,
      removeBand: 18,
    })
    expect(result).toEqual({
      outcome: 'kept',
      displayId: 1,
      spawn: { x: 1910, y: 300 },
    })
  })

  it('returns null when there is no display to assign', () => {
    expect(
      resolveBeastDrop({
        pointer: { x: 10, y: 10 },
        body: null,
        displays: [],
        currentDisplayId: 1,
        removeBand: 18,
      }),
    ).toBeNull()
  })
})
