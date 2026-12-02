import { describe, expect, it } from 'vitest'
import { ANGRY_TEMPER, ANNOYED_TEMPER, temperLevelOf } from './temper'

describe('temperLevelOf', () => {
  it('maps the full range onto the three tiers', () => {
    expect(temperLevelOf(0)).toBe('calm')
    expect(temperLevelOf(ANNOYED_TEMPER - 0.001)).toBe('calm')
    expect(temperLevelOf(ANNOYED_TEMPER)).toBe('annoyed')
    expect(temperLevelOf(0.4)).toBe('annoyed')
    expect(temperLevelOf(ANGRY_TEMPER - 0.001)).toBe('annoyed')
    expect(temperLevelOf(ANGRY_TEMPER)).toBe('angry')
    expect(temperLevelOf(1)).toBe('angry')
  })
})

describe('thresholds', () => {
  it('are ordered', () => {
    expect(0).toBeLessThan(ANNOYED_TEMPER)
    expect(ANNOYED_TEMPER).toBeLessThan(ANGRY_TEMPER)
    expect(ANGRY_TEMPER).toBeLessThanOrEqual(1)
  })
})
