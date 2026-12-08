import { describe, expect, it } from 'vitest'
import {
  ANIMAL_BUBBLE_ITEMS_MAX,
  ANIMAL_ITEM_TEXT_MAX,
  ANIMAL_SCALE_MAX,
  ANIMAL_SCALE_MIN,
  animalProgress,
  animalScale,
  emptyDocument,
  isAnimalDone,
  normalizeDocument,
  normalizeJournalOpacity,
  unfinishedItemTexts,
  type Animal,
  type ChecklistItem,
  type RanchDocument,
} from './ranch'

function item(
  id: string,
  text: string,
  done = false,
  level = 0,
): ChecklistItem {
  return { id, text, done, level }
}

function animalWith(items: ChecklistItem[]): Animal {
  return {
    id: 'animal-1',
    kind: 'cow',
    title: '测试牛',
    items,
    temper: 0.2,
    reminderAt: null,
    journalSize: null,
    journalOpacity: 1,
    seed: 7,
    createdAt: 1,
    updatedAt: 2,
  }
}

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
        animalWith([
          item('item-a', '买番茄苗'),
          item('item-b', '搭豆角架', true, 1),
        ]),
      ],
      createdAt: 1,
    },
  ]
  return document
}

describe('checklist progress', () => {
  it('treats an empty or draft-only list as not started', () => {
    const empty = animalWith([])
    const draft = animalWith([item('draft', '   '), item('draft-2', '')])
    for (const animal of [empty, draft]) {
      const progress = animalProgress(animal)
      expect(progress).toEqual({
        done: 0,
        total: 0,
        ratio: 0,
        complete: false,
      })
      expect(animalScale(animal)).toBe(ANIMAL_SCALE_MIN)
      expect(isAnimalDone(animal)).toBe(false)
    }
  })

  it('quotes only unfinished rows, trimmed, and never empty drafts', () => {
    const animal = animalWith([
      item('a', ' 写周报 '),
      item('b', '已完成的', true),
      item('c', '   '),
      item('d', '给豆角搭架', false, 1),
    ])
    expect(unfinishedItemTexts(animal)).toEqual(['写周报', '给豆角搭架'])
    expect(unfinishedItemTexts(animal, 0)).toEqual([])
  })

  it('thins a long checklist evenly instead of truncating its tail', () => {
    const animal = animalWith(
      Array.from({ length: 100 }, (_, index) =>
        item(`item-${index}`, `事项 ${index}`),
      ),
    )
    const texts = unfinishedItemTexts(animal)
    expect(texts).toHaveLength(ANIMAL_BUBBLE_ITEMS_MAX)
    // Both ends are included, so late rows and grandchildren still speak.
    expect(texts[0]).toBe('事项 0')
    expect(texts.some((text) => /事项 (2[0-9]|3[0-9])/.test(text))).toBe(true)
    expect(texts.at(-1)).toBe('事项 99')
  })

  it('counts checked non-empty rows and ignores empty drafts', () => {
    const animal = animalWith([
      item('a', '甲'),
      item('b', '乙', true),
      item('empty', ''),
      item('spaces', '   '),
    ])
    expect(animalProgress(animal)).toEqual({
      done: 1,
      total: 2,
      ratio: 0.5,
      complete: false,
    })
    expect(animalScale(animal)).toBeCloseTo(
      (ANIMAL_SCALE_MIN + ANIMAL_SCALE_MAX) / 2,
    )
  })

  it('is complete and full-sized only when every row is checked', () => {
    const half = animalWith([
      item('a', '甲', true),
      item('b', '乙'),
    ])
    const done = animalWith([
      item('a', '甲', true),
      item('b', '乙', true),
    ])
    expect(isAnimalDone(half)).toBe(false)
    expect(isAnimalDone(done)).toBe(true)
    expect(animalScale(done)).toBe(ANIMAL_SCALE_MAX)
    // A full animal is only 120% of a brand-new animal's body size.
    expect(animalScale(done)).toBeCloseTo(ANIMAL_SCALE_MIN * 1.2)
  })

  it('counts parent and child rows independently', () => {
    const animal = animalWith([
      item('parent', '整件事', true),
      item('child', '子步骤', false, 1),
    ])
    expect(animalProgress(animal)).toMatchObject({
      done: 1,
      total: 2,
      complete: false,
    })
  })
})

describe('ranch document', () => {
  it('round-trips a valid v2 document', () => {
    const document = documentWithPen()
    const result = normalizeDocument(JSON.parse(JSON.stringify(document)))
    expect(result.error).toBeUndefined()
    expect(result.document.pens).toEqual(document.pens)
    expect(result.document.settings).toEqual(document.settings)
  })

  it('keeps each animal’s archive size independently', () => {
    const document = documentWithPen()
    document.pens[0].animals[0].journalSize = {
      width: 555,
      height: 666,
    }
    const raw = JSON.parse(JSON.stringify(document))
    const second = JSON.parse(JSON.stringify(raw.pens[0].animals[0]))
    second.id = 'animal-2'
    second.journalSize = { width: -10, height: 20 }
    raw.pens[0].animals.push(second)

    const result = normalizeDocument(raw)
    expect(result.document.pens[0].animals[0].journalSize).toEqual({
      width: 555,
      height: 666,
    })
    expect(result.document.pens[0].animals[1].journalSize).toBeNull()
  })

  it('keeps each animal’s pinned-paper opacity independently', () => {
    const document = documentWithPen()
    document.pens[0].animals[0].journalOpacity = 0.65
    const raw = JSON.parse(JSON.stringify(document))
    const second = JSON.parse(JSON.stringify(raw.pens[0].animals[0]))
    second.id = 'animal-2'
    second.journalOpacity = 0.33
    raw.pens[0].animals.push(second)

    const result = normalizeDocument(raw)
    expect(result.document.pens[0].animals[0].journalOpacity).toBe(0.65)
    // Values snap onto the slider's 5% step.
    expect(result.document.pens[0].animals[1].journalOpacity).toBe(0.35)
  })

  it('defaults a missing opacity to fully opaque', () => {
    const raw = JSON.parse(JSON.stringify(documentWithPen()))
    delete raw.pens[0].animals[0].journalOpacity
    const result = normalizeDocument(raw)
    expect(result.document.pens[0].animals[0].journalOpacity).toBe(1)
  })

  it('normalises opacity bounds and malformed values', () => {
    expect(normalizeJournalOpacity(undefined)).toBe(1)
    expect(normalizeJournalOpacity(null)).toBe(1)
    expect(normalizeJournalOpacity(Number.NaN)).toBe(1)
    expect(normalizeJournalOpacity('0.5')).toBe(1)
    expect(normalizeJournalOpacity(0.05)).toBe(0.2)
    expect(normalizeJournalOpacity(0.33)).toBe(0.35)
    expect(normalizeJournalOpacity(0.47)).toBe(0.45)
    expect(normalizeJournalOpacity(3)).toBe(1)
  })

  it('normalises item ids, text, levels and hierarchy', () => {
    const raw = {
      schemaVersion: 2,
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
              createdAt: 1,
              items: [
                { id: 'same', text: '甲', done: true, level: 2 },
                { id: 'same', text: '乙', done: true, level: 2 },
                { text: '丙', done: false, level: 9 },
                { id: '', text: '丁', done: true, level: 0 },
                {
                  id: 'long',
                  text: 'x'.repeat(ANIMAL_ITEM_TEXT_MAX + 80),
                  done: true,
                  level: 1,
                },
                'bad',
              ],
            },
          ],
        },
      ],
    }
    const result = normalizeDocument(raw)
    expect(result.error).toBeUndefined()
    const pen = result.document.pens[0]
    expect(pen.radius).toBe(460)
    const items = pen.animals[0].items
    expect(items).toHaveLength(5)
    expect(items.map((entry) => entry.level)).toEqual([0, 1, 2, 0, 1])
    expect(new Set(items.map((entry) => entry.id)).size).toBe(5)
    expect(items[0].text).toBe('甲')
    expect(items[2].text).toBe('丙')
    expect(items[4].text).toHaveLength(ANIMAL_ITEM_TEXT_MAX)
  })

  it('keeps de-duplicated item ids inside the 200-char IPC budget', () => {
    const document = documentWithPen()
    const longId = 'x'.repeat(200)
    document.pens[0].animals[0].items = [
      item(longId, '甲', true),
      item(longId, '乙', true),
      item(longId, '丙', true),
    ]
    const result = normalizeDocument(
      JSON.parse(JSON.stringify(document)),
    )
    const items = result.document.pens[0].animals[0].items
    expect(items).toHaveLength(3)
    expect(new Set(items.map((entry) => entry.id)).size).toBe(3)
    for (const entry of items) {
      expect(entry.id.length).toBeLessThanOrEqual(200)
    }
  })

  it('clears a checked row when its text is blank', () => {
    const document = documentWithPen()
    document.pens[0].animals[0].items = [
      item('blank', '   ', true),
    ]
    const result = normalizeDocument(
      JSON.parse(JSON.stringify(document)),
    )
    expect(result.document.pens[0].animals[0].items[0].done).toBe(false)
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
      result.document.pens[0].animals.map((entry) => entry.reminderAt),
    ).toEqual([null, null, null, null])
  })

  it('resets a v1 ranch instead of migrating it', () => {
    const result = normalizeDocument({
      schemaVersion: 1,
      pens: [
        {
          id: 'old-pen',
          name: '旧圈',
          animals: [
            {
              id: 'old-animal',
              kind: 'cow',
              title: '旧牛',
              notes: '# Old',
              scale: 1.2,
            },
          ],
        },
      ],
      settings: {},
    })
    expect(result.error).toBeUndefined()
    expect(result.document.pens).toEqual([])
    expect(result.warnings.join('')).toContain('旧版本')
  })

  it('keeps the guide available for an empty v2 pasture', () => {
    const result = normalizeDocument({
      schemaVersion: 2,
      pens: [],
      settings: {},
    })
    expect(result.error).toBeUndefined()
    expect(result.document.settings.onboardingDone).toBe(false)
  })

  it('normalises the last acknowledged update version', () => {
    const document = documentWithPen()
    document.settings.lastSeenVersion = '3.3.0'
    const roundTrip = normalizeDocument(JSON.parse(JSON.stringify(document)))
    expect(roundTrip.document.settings.lastSeenVersion).toBe('3.3.0')

    const raw = JSON.parse(JSON.stringify(document))
    raw.settings.lastSeenVersion = 42
    expect(normalizeDocument(raw).document.settings.lastSeenVersion).toBeNull()
    raw.settings.lastSeenVersion = ''
    expect(normalizeDocument(raw).document.settings.lastSeenVersion).toBeNull()
  })

  it('honours an explicit onboarding flag', () => {
    const document = documentWithPen()
    document.settings.onboardingDone = false
    const result = normalizeDocument(document)
    expect(result.document.settings.onboardingDone).toBe(false)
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
      schemaVersion: 3,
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
