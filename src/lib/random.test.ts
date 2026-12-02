import { describe, expect, it } from 'vitest'
import { clamp, mulberry32, randomSeed, uid } from './random'

describe('mulberry32', () => {
  it('produces the same sequence for the same seed', () => {
    const a = mulberry32(42)
    const b = mulberry32(42)
    const first = Array.from({ length: 16 }, () => a())
    const second = Array.from({ length: 16 }, () => b())
    expect(first).toEqual(second)
  })

  it('produces different sequences for different seeds', () => {
    const a = mulberry32(1)
    const b = mulberry32(2)
    const first = Array.from({ length: 16 }, () => a())
    const second = Array.from({ length: 16 }, () => b())
    expect(first).not.toEqual(second)
  })

  it('stays within [0, 1)', () => {
    const random = mulberry32(0x5eed)
    for (let index = 0; index < 2000; index += 1) {
      const value = random()
      expect(value).toBeGreaterThanOrEqual(0)
      expect(value).toBeLessThan(1)
    }
  })
})

describe('clamp', () => {
  it('clamps to the bounds', () => {
    expect(clamp(5, 0, 3)).toBe(3)
    expect(clamp(-1, 0, 3)).toBe(0)
    expect(clamp(2, 0, 3)).toBe(2)
  })
})

describe('randomSeed', () => {
  it('returns integers within the 31-bit range', () => {
    for (let index = 0; index < 200; index += 1) {
      const seed = randomSeed()
      expect(Number.isInteger(seed)).toBe(true)
      expect(seed).toBeGreaterThanOrEqual(0)
      expect(seed).toBeLessThanOrEqual(0x7fffffff)
    }
  })
})

describe('uid', () => {
  it('never collides in a realistic burst', () => {
    const seen = new Set<string>()
    for (let index = 0; index < 500; index += 1) {
      seen.add(uid())
    }
    expect(seen.size).toBe(500)
  })
})
