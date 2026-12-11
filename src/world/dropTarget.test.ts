import { describe, expect, it } from 'vitest'
import type { Pen } from '../state/types'
import { DEFAULT_PEN_RADIUS } from '@shared/ranch'
import {
  PEN_DROP_REACH,
  penAtWorldPoint,
} from './dropTarget'
import { penOutline, sampleSpline } from './geometry'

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

describe('penAtWorldPoint', () => {
  it('finds the pen whose fence contains the point', () => {
    const pen = makePen()
    expect(penAtWorldPoint([pen], { x: pen.x, y: pen.y })?.id).toBe(pen.id)
  })

  it('returns null for the open pasture', () => {
    const left = makePen({ id: 'left', x: 900, y: 900 })
    const right = makePen({ id: 'right', x: 2700, y: 1600, seed: 99 })
    expect(penAtWorldPoint([left, right], { x: 1800, y: 1200 })).toBeNull()
  })

  it('treats a shallow ring outside the fence as the pen', () => {
    const pen = makePen()
    // Step outward from a real fence sample by a comfortable fraction of the
    // allowed reach; fence posts and the gate sign live in this ring.
    const sample = sampleSpline(penOutline(pen.seed, pen.radius), 9)[0]
    const length = Math.hypot(sample.x, sample.y) || 1
    const offset = PEN_DROP_REACH * 0.5
    const point = {
      x: pen.x + sample.x + (sample.x / length) * offset,
      y: pen.y + sample.y + (sample.y / length) * offset,
    }
    expect(penAtWorldPoint([pen], point)?.id).toBe(pen.id)
  })

  it('leaves well outside the reach as pasture', () => {
    const pen = makePen()
    const sample = sampleSpline(penOutline(pen.seed, pen.radius), 9)[0]
    const length = Math.hypot(sample.x, sample.y) || 1
    const offset = PEN_DROP_REACH + 240
    const point = {
      x: pen.x + sample.x + (sample.x / length) * offset,
      y: pen.y + sample.y + (sample.y / length) * offset,
    }
    expect(penAtWorldPoint([pen], point)).toBeNull()
  })

  it('skips excluded pens (source pen or unnamed draft)', () => {
    const pen = makePen()
    const point = { x: pen.x, y: pen.y }
    expect(penAtWorldPoint([pen], point, [pen.id])).toBeNull()
    expect(penAtWorldPoint([pen], point, ['other'])).toBe(pen)
  })

  it('prefers the containing pen over a nearby one when they are apart', () => {
    const left = makePen({ id: 'left', x: 900, y: 900 })
    const right = makePen({ id: 'right', x: 2700, y: 1600, seed: 99 })
    expect(
      penAtWorldPoint([left, right], { x: right.x, y: right.y })?.id,
    ).toBe('right')
    expect(
      penAtWorldPoint([left, right], { x: left.x, y: left.y })?.id,
    ).toBe('left')
  })
})
