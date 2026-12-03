import type { Animal, Pen } from '@shared/ranch'

const DAY_MS = 86_400_000

const clockFormatter = new Intl.DateTimeFormat('zh-CN', {
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

function pad(value: number): string {
  return String(value).padStart(2, '0')
}

/** Calendar-day index that is stable across DST changes. */
function dayIndex(date: Date): number {
  return Date.UTC(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
  ) / DAY_MS
}

/**
 * Human-friendly reminder time. Future and past dates share the same shape:
 * 今天/明天/后天/昨天 for nearby days, then month/day, then a full year.
 */
export function formatReminderAt(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const base = new Date(now)
  const clock = clockFormatter.format(date)
  const diff = dayIndex(date) - dayIndex(base)

  if (diff === 0) return `今天 ${clock}`
  if (diff === 1) return `明天 ${clock}`
  if (diff === 2) return `后天 ${clock}`
  if (diff === -1) return `昨天 ${clock}`
  if (date.getFullYear() === base.getFullYear()) {
    return `${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
  }
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${clock}`
}

/** Value for `<input type="datetime-local">` in the user's local timezone. */
export function toDateTimeLocalValue(timestamp: number): string {
  const date = new Date(timestamp)
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(
    date.getDate(),
  )}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

/** Parse a datetime-local value as local wall time; invalid input is null. */
export function parseDateTimeLocalValue(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(value)
  if (!match) return null
  const [year, month, day, hour, minute] = match
    .slice(1)
    .map((part) => Number(part))
  const date = new Date(year, month - 1, day, hour, minute, 0, 0)
  // Reject values that the Date constructor had to normalise (e.g. Feb 30).
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day ||
    date.getHours() !== hour ||
    date.getMinutes() !== minute
  ) {
    return null
  }
  return date.getTime()
}

export function inOneHour(now = Date.now()): number {
  return now + 60 * 60 * 1000
}

/** The next occurrence of a local wall-clock time (today, or tomorrow). */
export function nextAt(hour: number, minute: number, now = Date.now()): number {
  const date = new Date(now)
  date.setSeconds(0, 0)
  date.setHours(hour, minute, 0, 0)
  if (date.getTime() <= now) date.setDate(date.getDate() + 1)
  return date.getTime()
}

/** A local wall-clock time on the next calendar day. */
export function tomorrowAt(
  hour: number,
  minute: number,
  now = Date.now(),
): number {
  const date = new Date(now)
  date.setDate(date.getDate() + 1)
  date.setHours(hour, minute, 0, 0)
  date.setSeconds(0, 0)
  return date.getTime()
}

export interface DueReminder {
  pen: Pen
  animal: Animal
  at: number
}

/**
 * Every reminder that is due and not already on screen. Results are sorted
 * oldest first so a burst of missed reminders replays in a stable order.
 */
export function findDueReminders(
  pens: Pen[],
  now: number,
  isActive: (animalId: string, at: number) => boolean =
    () => false,
  skipAnimalIds?: ReadonlySet<string>,
): DueReminder[] {
  const due: DueReminder[] = []
  for (const pen of pens) {
    for (const animal of pen.animals) {
      if (skipAnimalIds?.has(animal.id)) continue
      const at = animal.reminderAt
      if (at === null || at > now) continue
      if (isActive(animal.id, at)) continue
      due.push({ pen, animal, at })
    }
  }
  due.sort(
    (left, right) =>
      left.at - right.at ||
      left.animal.createdAt - right.animal.createdAt ||
      left.animal.id.localeCompare(right.animal.id),
  )
  return due
}
