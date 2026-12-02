import { describe, expect, it } from 'vitest'
import type { Pen } from '../state/types'
import { mulberry32 } from '../lib/random'
import {
  DEFAULT_PEN_RADIUS,
  PEN_MARGIN,
  PEN_WALKWAY,
  WORLD_WIDTH,
  closestPointOnPolygon,
  gateGeometry,
  innerShape,
  overviewBounds,
  pastureOverCapacity,
  pastureOverCapacityWithRadius,
  penFitsWithCorridor,
  penKeepRadius,
  penOutline,
  penSpacingRadius,
  pensKeepCorridors,
  pensOverlap,
  pointInPolygon,
  randomPointInPolygon,
  randomRoomyPointInPolygon,
  relaxPens,
  sampleSpline,
  smoothClosedPath,
} from './geometry'

function makePen(overrides: Partial<Pen> = {}): Pen {
  return {
    id: 'pen-1',
    name: '圈',
    seed: 1234,
    x: 1800,
    y: 1200,
    radius: DEFAULT_PEN_RADIUS,
    animals: [],
    createdAt: 0,
    ...overrides,
  }
}

const SQUARE: { x: number; y: number }[] = [
  { x: 0, y: 0 },
  { x: 100, y: 0 },
  { x: 100, y: 100 },
  { x: 0, y: 100 },
]

describe('penOutline', () => {
  it('returns 12 deterministic control points within the radius', () => {
    const first = penOutline(77, 168)
    const second = penOutline(77, 168)
    expect(first).toEqual(second)
    expect(first).toHaveLength(12)
    for (const point of first) {
      expect(Math.abs(point.x)).toBeLessThanOrEqual(168 * 1.3)
      expect(Math.abs(point.y)).toBeLessThanOrEqual(168 * 1.35)
    }
  })

  it('scales with the radius', () => {
    const small = penOutline(77, 100)
    const large = penOutline(77, 300)
    const span = (points: { x: number; y: number }[]) =>
      Math.max(...points.map((point) => Math.abs(point.x)))
    expect(span(large)).toBeGreaterThan(span(small))
  })
})

describe('sampleSpline / innerShape / smoothClosedPath', () => {
  const controls = penOutline(77, 168)

  it('subdivides every control segment', () => {
    expect(sampleSpline(controls, 9)).toHaveLength(12 * 9)
  })

  it('innerShape scales every sample toward the centre', () => {
    const samples = sampleSpline(controls, 9)
    const inner = innerShape(samples, 0.74)
    expect(inner).toHaveLength(samples.length)
    for (let index = 0; index < samples.length; index += 1) {
      expect(inner[index].x).toBeCloseTo(samples[index].x * 0.74, 6)
      expect(inner[index].y).toBeCloseTo(samples[index].y * 0.74, 6)
    }
  })

  it('emits a closed path', () => {
    const path = smoothClosedPath(controls)
    expect(path.startsWith('M ')).toBe(true)
    expect(path.endsWith(' Z')).toBe(true)
  })
})

describe('pointInPolygon / closestPointOnPolygon', () => {
  it('classifies inside and outside points', () => {
    expect(pointInPolygon({ x: 50, y: 50 }, SQUARE)).toBe(true)
    expect(pointInPolygon({ x: 150, y: 50 }, SQUARE)).toBe(false)
    expect(pointInPolygon({ x: 50, y: -0.5 }, SQUARE)).toBe(false)
  })

  it('finds the closest boundary point and distance', () => {
    const { point, distance } = closestPointOnPolygon(
      { x: 50, y: -3 },
      SQUARE,
    )
    expect(point.x).toBeCloseTo(50, 6)
    expect(point.y).toBeCloseTo(0, 6)
    expect(distance).toBeCloseTo(3, 6)
  })
})

describe('random point sampling', () => {
  it('randomPointInPolygon lands inside', () => {
    const random = mulberry32(1234)
    for (let index = 0; index < 100; index += 1) {
      const point = randomPointInPolygon(SQUARE, random)
      expect(pointInPolygon(point, SQUARE)).toBe(true)
    }
  })

  it('randomRoomyPointInPolygon keeps clearance from the boundary', () => {
    const random = mulberry32(99)
    const point = randomRoomyPointInPolygon(SQUARE, random, 5)
    expect(pointInPolygon(point, SQUARE)).toBe(true)
    expect(closestPointOnPolygon(point, SQUARE).distance).toBeGreaterThanOrEqual(
      5,
    )
  })
})

describe('gateGeometry', () => {
  it('leaves a gap in the rail and hangs the sign outside the fence', () => {
    const samples = sampleSpline(penOutline(77, 168), 9)
    const gate = gateGeometry(77, samples)
    // gap = 4 samples on each side of the gate index; both gate posts
    // (the rail's first and last samples) stay in the rail.
    expect(gate.openRail).toHaveLength(samples.length - 8 + 1)
    expect(gate.openRail[0]).toEqual(gate.gatePosts[0])
    expect(gate.openRail[gate.openRail.length - 1]).toEqual(gate.gatePosts[1])
    expect(Math.hypot(gate.sign.x, gate.sign.y)).toBeGreaterThan(168 * 0.7)
    expect(Math.abs(gate.signRotation)).toBeLessThanOrEqual(3.5)
  })
})

describe('relaxPens', () => {
  it('separates overlapping pens', () => {
    const pens = [
      makePen({ id: 'a', x: 1000, y: 1000 }),
      makePen({ id: 'b', x: 1010, y: 1000 }),
    ]
    const relaxed = relaxPens(pens)
    const [a, b] = relaxed
    const distance = Math.hypot(a.x - b.x, a.y - b.y)
    const minimum = 2 * (DEFAULT_PEN_RADIUS + PEN_MARGIN)
    expect(distance).toBeGreaterThanOrEqual(minimum - 0.001)
  })

  it('keeps the anchored pen exactly where it was', () => {
    const pens = [
      makePen({ id: 'a', x: 1000, y: 1000 }),
      makePen({ id: 'b', x: 1010, y: 1000 }),
    ]
    const relaxed = relaxPens(pens, 'b')
    expect(relaxed[1].x).toBe(1010)
    expect(relaxed[1].y).toBe(1000)
  })

  it('pulls a lone pen back inside the world', () => {
    const relaxed = relaxPens([makePen({ x: 0, y: 0 })])
    const keep = DEFAULT_PEN_RADIUS + PEN_MARGIN
    expect(relaxed[0].x).toBeGreaterThanOrEqual(keep)
    expect(relaxed[0].y).toBeGreaterThanOrEqual(keep)
    expect(relaxed[0].x).toBeLessThanOrEqual(WORLD_WIDTH - keep)
  })

  it('does not move already-settled pens', () => {
    const pens = [
      makePen({ id: 'a', x: 800, y: 1000 }),
      makePen({ id: 'b', x: 1600, y: 1000 }),
    ]
    expect(relaxPens(pens)).toEqual(pens)
  })
})

describe('overviewBounds', () => {
  it('falls back to a centred box with no pens', () => {
    const bounds = overviewBounds([])
    expect(bounds.minX).toBeLessThan(WORLD_WIDTH / 2)
    expect(bounds.maxX).toBeGreaterThan(WORLD_WIDTH / 2)
  })

  it('encloses every pen with padding', () => {
    const pens = [makePen({ x: 1200, y: 800, radius: 200 })]
    const bounds = overviewBounds(pens)
    expect(bounds.minX).toBe(1200 - 200 - 130)
    expect(bounds.maxX).toBe(1200 + 200 + 130)
  })
})

describe('pasture corridors', () => {
  it('spacing adds half a walkway to the rancher keep radius', () => {
    expect(penSpacingRadius(200)).toBeCloseTo(
      penKeepRadius(200) + PEN_WALKWAY / 2,
      6,
    )
  })

  it('requires a corridor of every other pen and the world edge', () => {
    const other = makePen({ id: 'other', x: 1800, y: 1200 })
    const need = penSpacingRadius(DEFAULT_PEN_RADIUS) * 2
    expect(
      penFitsWithCorridor(
        [other],
        1800 + need - 1,
        1200,
        DEFAULT_PEN_RADIUS,
      ),
    ).toBe(false)
    expect(
      penFitsWithCorridor(
        [other],
        1800 + need + 1,
        1200,
        DEFAULT_PEN_RADIUS,
      ),
    ).toBe(true)
    expect(
      penFitsWithCorridor([], 0, 1200, DEFAULT_PEN_RADIUS),
    ).toBe(false)
  })

  it('detects whether every pair keeps the corridor', () => {
    const need = penSpacingRadius(DEFAULT_PEN_RADIUS) * 2
    const far = [
      makePen({ id: 'a', x: 1200, y: 1200 }),
      makePen({ id: 'b', x: 1200 + need, y: 1200 }),
    ]
    expect(pensKeepCorridors(far)).toBe(true)
    const close = [
      makePen({ id: 'a', x: 1200, y: 1200 }),
      makePen({ id: 'b', x: 1200 + need - 10, y: 1200 }),
    ]
    expect(pensKeepCorridors(close)).toBe(false)
  })

  it('detects overlapping fences across the whole pasture', () => {
    const overlapping = [
      makePen({ id: 'a', x: 1200, y: 1200 }),
      makePen({ id: 'b', x: 1480, y: 1200 }),
    ]
    expect(pensOverlap(overlapping)).toBe(true)
    const separated = [
      makePen({ id: 'a', x: 1200, y: 1200 }),
      makePen({ id: 'b', x: 1800, y: 1200 }),
    ]
    expect(pensOverlap(separated)).toBe(false)
    expect(pensOverlap(relaxPens(overlapping))).toBe(false)
  })
})

describe('pasture capacity', () => {
  it('stays under the budget for a small herd of pens', () => {
    const pens = Array.from({ length: 10 }, (_, index) =>
      makePen({ id: `pen-${index}` }),
    )
    expect(pastureOverCapacity(pens)).toBe(false)
    expect(
      pastureOverCapacityWithRadius(pens, DEFAULT_PEN_RADIUS),
    ).toBe(false)
  })

  it('reports a full pasture for many pens', () => {
    const pens = Array.from({ length: 40 }, (_, index) =>
      makePen({ id: `pen-${index}` }),
    )
    expect(pastureOverCapacity(pens)).toBe(true)
    expect(
      pastureOverCapacityWithRadius(pens, DEFAULT_PEN_RADIUS),
    ).toBe(true)
  })
})
