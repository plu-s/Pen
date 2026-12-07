import { describe, expect, it } from 'vitest'
import { DEFAULT_PEN_RADIUS, type Pen } from '@shared/ranch'
import { adjacentPen, pensInReadingOrder } from './penOrder'

function makePen(id: string, x: number, y: number): Pen {
  return {
    id,
    name: id,
    seed: 1,
    x,
    y,
    radius: DEFAULT_PEN_RADIUS,
    animals: [],
    createdAt: 0,
  }
}

describe('pensInReadingOrder', () => {
  it('reads rows from top to bottom and each row from left to right', () => {
    const pens = [
      makePen('bottom-right', 2400, 1300),
      makePen('top-right', 2200, 300),
      makePen('bottom-left', 600, 1400),
      makePen('top-left', 500, 200),
    ]
    expect(pensInReadingOrder(pens).map((pen) => pen.id)).toEqual([
      'top-left',
      'top-right',
      'bottom-left',
      'bottom-right',
    ])
  })

  it('keeps a slightly nudged pen on the same row', () => {
    const pens = [
      makePen('right', 2000, 300),
      makePen('left', 500, 420),
    ]
    expect(pensInReadingOrder(pens).map((pen) => pen.id)).toEqual([
      'left',
      'right',
    ])
  })

  it('starts a new row once a pen is more than one pen-radius lower', () => {
    const pens = [
      makePen('lower', 500, 200 + DEFAULT_PEN_RADIUS + 1),
      makePen('upper', 2000, 200),
    ]
    expect(pensInReadingOrder(pens).map((pen) => pen.id)).toEqual([
      'upper',
      'lower',
    ])
  })

  it('does not mutate the input array', () => {
    const pens = [makePen('b', 2000, 200), makePen('a', 500, 200)]
    pensInReadingOrder(pens)
    expect(pens.map((pen) => pen.id)).toEqual(['b', 'a'])
  })
})

describe('adjacentPen', () => {
  const pens = [
    makePen('first', 500, 200),
    makePen('second', 2000, 200),
    makePen('third', 500, 1400),
  ]

  it('walks forward with wrap-around', () => {
    expect(adjacentPen(pens, 'first', 1)?.id).toBe('second')
    expect(adjacentPen(pens, 'second', 1)?.id).toBe('third')
    expect(adjacentPen(pens, 'third', 1)?.id).toBe('first')
  })

  it('walks backward with wrap-around', () => {
    expect(adjacentPen(pens, 'first', -1)?.id).toBe('third')
    expect(adjacentPen(pens, 'third', -1)?.id).toBe('second')
  })

  it('returns null when there is nowhere to go', () => {
    expect(adjacentPen([pens[0]], 'first', 1)).toBeNull()
    expect(adjacentPen([], 'first', 1)).toBeNull()
    expect(adjacentPen(pens, 'missing', 1)).toBeNull()
  })
})
