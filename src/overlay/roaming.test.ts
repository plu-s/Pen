import { describe, expect, it } from 'vitest'
import { pointSegmentDistance, targetsInterlock } from './roaming'

describe('pointSegmentDistance', () => {
  it('measures the perpendicular distance inside the segment', () => {
    expect(pointSegmentDistance(5, 4, 0, 0, 10, 0)).toBeCloseTo(4)
  })

  it('falls back to the nearest endpoint outside the segment', () => {
    expect(pointSegmentDistance(-3, 4, 0, 0, 10, 0)).toBeCloseTo(5)
    expect(pointSegmentDistance(14, 3, 0, 0, 10, 0)).toBeCloseTo(5)
  })

  it('handles a zero-length segment', () => {
    expect(pointSegmentDistance(3, 4, 1, 1, 1, 1)).toBeCloseTo(Math.hypot(2, 3))
  })
})

describe('targetsInterlock', () => {
  it('detects a head-on pair aimed through each other', () => {
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 100, targetY: 0 },
        { x: 20, y: 0, targetX: -100, targetY: 0 },
      ),
    ).toBe(true)
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 0, targetY: 100 },
        { x: 0, y: 20, targetX: 0, targetY: -100 },
      ),
    ).toBe(true)
  })

  it('does not fire when the pair walks the same way', () => {
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 100, targetY: 0 },
        { x: 20, y: 0, targetX: 120, targetY: 0 },
      ),
    ).toBe(false)
  })

  it('does not fire when only one target crosses the other body', () => {
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 100, targetY: 0 },
        { x: 20, y: 0, targetX: 120, targetY: 0 },
      ),
    ).toBe(false)
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 100, targetY: 0 },
        { x: 20, y: 0, targetX: 20, targetY: 100 },
      ),
    ).toBe(false)
  })

  it('ignores coincident bodies', () => {
    expect(
      targetsInterlock(
        { x: 0, y: 0, targetX: 100, targetY: 0 },
        { x: 0, y: 0, targetX: -100, targetY: 0 },
      ),
    ).toBe(false)
  })
})
