import { describe, expect, it } from 'vitest'
import {
  ANIMAL_SCALE_MAX,
  ANIMAL_SCALE_MIN,
  emptyDocument,
  normalizeDocument,
  type RanchDocument,
} from './ranch'

function documentWithPen(): RanchDocument {
  const document = emptyDocument()
  document.pens = [
    {
      id: 'pen-1',
      name: '测试圈',
      seed: 42,
      x: 800,
      y: 1200,
      radius: 168,
      animals: [
        {
          id: 'animal-1',
          kind: 'cow',
          title: '测试牛',
          notes: '备注',
          scale: 1.2,
          temper: 0.2,
          reminderAt: null,
          seed: 7,
          createdAt: 1,
          updatedAt: 2,
        },
      ],
      createdAt: 1,
    },
  ]
  return document
}

describe('ranch document', () => {
  it('round-trips a valid document', () => {
    const document = documentWithPen()
    const result = normalizeDocument(JSON.parse(JSON.stringify(document)))
    expect(result.error).toBeUndefined()
    expect(result.document.pens).toEqual(document.pens)
    expect(result.document.settings).toEqual(document.settings)
  })

  it('normalises out-of-range progress and missing settings', () => {
    const raw = {
      schemaVersion: 1,
      updatedAt: '2026-12-02T00:00:00.000Z',
      pens: [
        {
          id: 'pen-1',
          name: '圈',
          seed: 1,
          x: 1,
          y: 2,
          radius: 9999,
          createdAt: 1,
          animals: [
            {
              id: 'animal-1',
              kind: 'horse',
              title: '马',
              scale: 99,
              createdAt: 1,
            },
          ],
        },
      ],
    }
    const result = normalizeDocument(raw)
    expect(result.error).toBeUndefined()
    expect(result.document.pens[0].radius).toBe(460)
    expect(result.document.pens[0].animals[0].scale).toBe(ANIMAL_SCALE_MAX)
    expect(result.document.pens[0].animals[0].notes).toBe('')
    expect(result.document.settings.soundEnabled).toBe(true)
    expect(result.document.settings.wheelHintDismissed).toBe(false)
    // A pre-guide document that already has a pen belongs to an old user.
    expect(result.document.settings.onboardingDone).toBe(true)
  })

  it('keeps valid reminder timestamps and drops invalid ones', () => {
    const document = documentWithPen()
    const animal = document.pens[0].animals[0]
    animal.reminderAt = 1_800_000_000_123

    const roundTrip = normalizeDocument(JSON.parse(JSON.stringify(document)))
    expect(roundTrip.document.pens[0].animals[0].reminderAt).toBe(
      1_800_000_000_123,
    )

    const raw = {
      ...document,
      pens: [
        {
          ...document.pens[0],
          animals: [
            { ...animal, reminderAt: 'tomorrow' },
            { ...animal, id: 'animal-2', reminderAt: -1 },
            { ...animal, id: 'animal-3', reminderAt: NaN },
            { ...animal, id: 'animal-4', reminderAt: undefined },
          ],
        },
      ],
    }
    const result = normalizeDocument(raw)
    expect(
      result.document.pens[0].animals.map((item) => item.reminderAt),
    ).toEqual([null, null, null, null])
  })

  it('keeps the guide available for a legacy empty pasture', () => {
    const result = normalizeDocument({
      schemaVersion: 1,
      pens: [],
      settings: {},
    })
    expect(result.error).toBeUndefined()
    expect(result.document.settings.onboardingDone).toBe(false)
  })

  it('honours an explicit onboarding flag', () => {
    const document = documentWithPen()
    document.settings.onboardingDone = false
    const result = normalizeDocument(document)
    expect(result.document.settings.onboardingDone).toBe(false)
  })

  it('clamps tiny progress to the minimum', () => {
    const raw = {
      ...documentWithPen(),
      pens: [
        {
          ...documentWithPen().pens[0],
          animals: [
            { ...documentWithPen().pens[0].animals[0], scale: -5 },
          ],
        },
      ],
    }
    const result = normalizeDocument(raw)
    expect(result.document.pens[0].animals[0].scale).toBe(ANIMAL_SCALE_MIN)
  })

  it('drops damaged pens but keeps the rest', () => {
    const raw = {
      ...documentWithPen(),
      pens: [documentWithPen().pens[0], { id: 123 }],
    }
    const result = normalizeDocument(raw)
    expect(result.document.pens).toHaveLength(1)
    expect(result.warnings.length).toBe(1)
  })

  it('rejects a newer schema instead of losing data silently', () => {
    const result = normalizeDocument({
      schemaVersion: 2,
      pens: [],
      settings: {},
    })
    expect(result.error).toBe('数据文件来自更新版本，暂不支持')
  })

  it('rejects non-object documents', () => {
    expect(normalizeDocument(null).error).toBe('数据文件格式无效')
    expect(normalizeDocument([]).error).toBe('数据文件格式无效')
  })
})
