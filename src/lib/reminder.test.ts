import { describe, expect, it } from 'vitest'
import type { Animal, Pen } from '@shared/ranch'
import {
  findDueReminders,
  formatReminderAt,
  inHours,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
  tomorrowSameTime,
} from './reminder'

const BASE = new Date(2026, 11, 3, 18, 30, 0, 0).getTime()

function animal(id: string, reminderAt: number | null): Animal {
  return {
    id,
    kind: 'cow',
    title: id,
    items: [],
    temper: 0,
    reminderAt,
    journalSize: null,
    journalOpacity: 1,
    seed: 1,
    createdAt: 1,
    updatedAt: 1,
  }
}

function pen(animals: Animal[]): Pen {
  return {
    id: 'pen-1',
    name: '圈',
    seed: 1,
    x: 0,
    y: 0,
    radius: 168,
    animals,
    createdAt: 1,
  }
}

describe('reminder time helpers', () => {
  it('formats nearby and distant days', () => {
    expect(formatReminderAt(BASE + 30 * 60 * 1000, BASE)).toBe('今天 19:00')
    const tomorrowMorning = new Date(BASE)
    tomorrowMorning.setDate(tomorrowMorning.getDate() + 1)
    tomorrowMorning.setHours(9, 5, 0, 0)
    expect(formatReminderAt(tomorrowMorning.getTime(), BASE)).toBe('明天 09:05')
    expect(formatReminderAt(BASE + 2 * 86_400_000, BASE)).toBe('后天 18:30')
    expect(formatReminderAt(BASE + 5 * 86_400_000, BASE)).toBe(
      '12月8日 18:30',
    )
    expect(
      formatReminderAt(new Date(2027, 0, 2, 9, 5).getTime(), BASE),
    ).toBe('2027年1月2日 09:05')
  })

  it('round-trips datetime-local values in local time', () => {
    const timestamp = new Date(2026, 11, 3, 9, 5, 0, 0).getTime()
    const value = toDateTimeLocalValue(timestamp)
    expect(value).toBe('2026-12-03T09:05')
    expect(parseDateTimeLocalValue(value)).toBe(timestamp)
  })

  it('rejects malformed or normalised datetime-local values', () => {
    expect(parseDateTimeLocalValue('')).toBeNull()
    expect(parseDateTimeLocalValue('2026-12-03')).toBeNull()
    expect(parseDateTimeLocalValue('2026-02-30T09:00')).toBeNull()
    expect(parseDateTimeLocalValue('2026-12-03T25:00')).toBeNull()
  })

  it('computes hour offsets and tomorrow at the same time', () => {
    expect(inHours(1, BASE) - BASE).toBe(60 * 60 * 1000)
    expect(inHours(7 * 24, BASE) - BASE).toBe(7 * 24 * 60 * 60 * 1000)
    const tomorrow = new Date(tomorrowSameTime(BASE))
    expect(tomorrow.getDate()).toBe(4)
    expect(tomorrow.getHours()).toBe(18)
    expect(tomorrow.getMinutes()).toBe(30)
  })
})

describe('due reminder selection', () => {
  it('selects only due reminders and sorts them oldest first', () => {
    const pens = [
      pen([
        animal('future', BASE + 10_000),
        animal('later', BASE - 1_000),
        animal('none', null),
        animal('older', BASE - 50_000),
      ]),
    ]
    const due = findDueReminders(pens, BASE)
    expect(due.map((item) => item.animal.id)).toEqual(['older', 'later'])
    expect(due[0].at).toBe(BASE - 50_000)
  })

  it('treats exactly-now as due and honours active/skip filters', () => {
    const pens = [
      pen([
        animal('now', BASE),
        animal('skip', BASE),
        animal('active', BASE),
      ]),
    ]
    const due = findDueReminders(
      pens,
      BASE,
      (animalId) => animalId === 'active',
      new Set(['skip']),
    )
    expect(due.map((item) => item.animal.id)).toEqual(['now'])
  })
})
