import { describe, expect, it } from 'vitest'
import { readAnimalArchivePatch } from './protocol'

describe('archive edit patch whitelist', () => {
  it('passes every supported field through in one patch', () => {
    const patch = readAnimalArchivePatch({
      title: '搭好围栏',
      items: [{ id: 'item-1', text: '量尺寸', done: false, level: 0 }],
      reminderAt: 1_800_000_000_123.4,
      journalSize: { width: 420, height: 380 },
      journalOpacity: 0.33,
    })
    expect(patch).toEqual({
      title: '搭好围栏',
      items: [{ id: 'item-1', text: '量尺寸', done: false, level: 0 }],
      reminderAt: 1_800_000_000_123,
      journalSize: { width: 420, height: 380 },
      // Values snap onto the pinned paper's slider step.
      journalOpacity: 0.35,
    })
  })

  it('accepts a lone opacity edit used by the pinned slider', () => {
    expect(readAnimalArchivePatch({ journalOpacity: 0.2 })).toEqual({
      journalOpacity: 0.2,
    })
    expect(readAnimalArchivePatch({ journalOpacity: 0.47 })).toEqual({
      journalOpacity: 0.45,
    })
    expect(readAnimalArchivePatch({ journalOpacity: 3 })).toEqual({
      journalOpacity: 1,
    })
  })

  it('rejects malformed and empty patches', () => {
    expect(readAnimalArchivePatch(null)).toBeNull()
    expect(readAnimalArchivePatch([])).toBeNull()
    expect(readAnimalArchivePatch({})).toBeNull()
    expect(readAnimalArchivePatch({ journalOpacity: '0.5' })).toBeNull()
    expect(readAnimalArchivePatch({ journalOpacity: Number.NaN })).toBeNull()
    expect(
      readAnimalArchivePatch({ journalSize: { width: -1, height: 2 } }),
    ).toBeNull()
  })
})
