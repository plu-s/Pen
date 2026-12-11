/**
 * Domain model shared by the Electron main process and the renderer.
 * Keep this module free of DOM, React and Node APIs so both sides can import it.
 */

export type AnimalKind = 'cow' | 'horse'

/** One row of the animal's checklist. Rows are always todos. */
export interface ChecklistItem {
  id: string
  text: string
  done: boolean
  /** 0 = top level, 1 = child, 2 = grandchild. */
  level: number
}

export interface Animal {
  id: string
  kind: AnimalKind
  title: string
  /** The task's steps. Progress and body size are derived from these. */
  items: ChecklistItem[]
  /** Persisted temper, 0 (calm) to 1 (furious). Changed only by long-press. */
  temper: number
  /** Epoch milliseconds of the animal's reminder, or null when none is set. */
  reminderAt: number | null
  /** This animal's own archive paper size, or null for the default. */
  journalSize: JournalSize | null
  /**
   * Opacity of this animal's paper while pinned on the screen, 0.2–1. It
   * belongs to the animal like its paper size; the full-screen archive stays
   * opaque and hovering a pinned paper always shows it at 100%.
   */
  journalOpacity: number
  seed: number
  createdAt: number
  updatedAt: number
}

export interface Pen {
  id: string
  name: string
  seed: number
  x: number
  y: number
  radius: number
  animals: Animal[]
  createdAt: number
}

export interface JournalSize {
  width: number
  height: number
}

export interface RanchSettings {
  soundEnabled: boolean
  /** The first-run guide has been completed or skipped. */
  onboardingDone: boolean
  /**
   * App version whose update page was last acknowledged, or null when the
   * setting predates the update page. Compared as a version, not a timestamp.
   */
  lastSeenVersion: string | null
}

/** The single document persisted in the desktop data file. */
export interface RanchDocument {
  schemaVersion: 2
  updatedAt: string
  pens: Pen[]
  settings: RanchSettings
}

export const WORLD_WIDTH = 3600
export const WORLD_HEIGHT = 2400
export const DEFAULT_PEN_RADIUS = 168
export const MAX_PEN_RADIUS = 460
/** Smallest body size: an animal with an empty or entirely unchecked list. */
export const ANIMAL_SCALE_MIN = 0.65
/** Full size: every non-empty checklist row is checked. A full animal is
    only 1.2× the body size of a brand-new one. */
export const ANIMAL_SCALE_MAX = ANIMAL_SCALE_MIN * 1.2
export const ANIMAL_TITLE_MAX = 200
export const ANIMAL_ITEM_TEXT_MAX = 500
export const ANIMAL_ITEMS_MAX = 500
/** How many unfinished rows one released beast may quote, at most. */
export const ANIMAL_BUBBLE_ITEMS_MAX = 32
/** Three levels including the top one: 0, 1 and 2. */
export const CHECKLIST_MAX_LEVEL = 2
/**
 * A new archive opens at 360×420. Resizing may shrink it down to these
 * minima; the height floor leaves the content column exactly one visible
 * checklist row: the 6px checklist top padding plus one 35px row. The
 * checklist's bottom padding sits after the last row, so it scrolls below
 * the viewport instead of revealing the next row. The numbers track the
 * paper chrome in `styles.css`: 2px border, 38px paper gutters, and the
 * 33px title band plus its 8px gap.
 */
export const JOURNAL_MIN_WIDTH = 360
export const JOURNAL_MIN_HEIGHT = 122
/**
 * A pinned paper has tighter paper gutters (10px instead of 16px) and
 * checklist padding (4px instead of 6px), so the same one-row content floor
 * leaves the paper 8px shorter.
 */
export const JOURNAL_PINNED_MIN_HEIGHT = JOURNAL_MIN_HEIGHT - 8
/**
 * A pinned paper may fade, but not below 20%: the user must still be able to
 * see where it is without hovering. The slider and the stored value both use
 * this floor, so an invisible paper can never be left behind on the desktop.
 */
export const JOURNAL_OPACITY_MIN = 0.2
export const JOURNAL_OPACITY_MAX = 1
export const JOURNAL_OPACITY_STEP = 0.05
export const JOURNAL_OPACITY_DEFAULT = 1

export const RANCH_SCHEMA_VERSION = 2 as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function numeric(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function fallbackSeed(index: number): number {
  return (index * 2654435761) >>> 0
}

export interface AnimalProgress {
  /** Checked non-empty rows. */
  done: number
  /** Non-empty rows; empty draft rows never count. */
  total: number
  ratio: number
  /** A task with no rows is not complete; all non-empty rows checked is. */
  complete: boolean
}

/** Progress is the checklist ratio; the body size follows it continuously. */
export function animalProgress(
  animal: Pick<Animal, 'items'>,
): AnimalProgress {
  let done = 0
  let total = 0
  for (const item of animal.items) {
    if (item.text.trim() === '') continue
    total += 1
    if (item.done) done += 1
  }
  const ratio = total > 0 ? done / total : 0
  return { done, total, ratio, complete: total > 0 && done === total }
}

export function isAnimalDone(animal: Pick<Animal, 'items'>): boolean {
  return animalProgress(animal).complete
}

/**
 * The texts a released beast can quote in its screen bubble: unfinished
 * rows only. A long checklist is thinned evenly instead of truncated, so
 * the whole list (including grandchildren) is represented. Checked rows and
 * empty draft rows never speak. The result is deterministic for a given
 * checklist, which keeps reminder snapshots stable.
 */
export function unfinishedItemTexts(
  animal: Pick<Animal, 'items'>,
  limit = ANIMAL_BUBBLE_ITEMS_MAX,
): string[] {
  if (limit <= 0) return []
  const texts = animal.items
    .filter((item) => !item.done && item.text.trim() !== '')
    .map((item) => item.text.trim())
  if (texts.length <= limit) return texts
  if (limit === 1) return [texts[0]]
  // Include both ends, then step evenly through the rest.
  const step = (texts.length - 1) / (limit - 1)
  const picked: string[] = []
  for (let index = 0; index < limit; index += 1) {
    picked.push(texts[Math.round(index * step)])
  }
  return picked
}

/**
 * SVG body scale. The art is a vector with a fixed viewBox, so any value in
 * this range renders continuously; the CSS transform transition smooths the
 * step between two checklist states.
 */
export function animalScale(animal: Pick<Animal, 'items'>): number {
  const { ratio } = animalProgress(animal)
  return ANIMAL_SCALE_MIN + (ANIMAL_SCALE_MAX - ANIMAL_SCALE_MIN) * ratio
}

/**
 * A reminder is a plain epoch-ms timestamp. Anything non-numeric, non-finite
 * or outside a sane calendar range is treated as "no reminder" rather than
 * failing the whole animal.
 */
function normalizeReminderAt(value: unknown): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  if (value <= 0 || value > 253_402_300_799_000) return null
  return Math.round(value)
}

/** Forgiving load-time normalisation of one animal's checklist. */
export function normalizeChecklistItems(raw: unknown): ChecklistItem[] {
  if (!Array.isArray(raw)) return []
  const items: ChecklistItem[] = []
  const seen = new Set<string>()
  raw.forEach((entry, index) => {
    if (items.length >= ANIMAL_ITEMS_MAX) return
    if (!entry || typeof entry !== 'object') return
    const source = entry as Record<string, unknown>
    let id =
      typeof source.id === 'string' && source.id.length > 0
        ? source.id.slice(0, 200)
        : `item-${index}`
    // Keep even the de-duplicated id inside the 200-char budget the IPC
    // layer enforces, so a loaded row can always cross it unchanged.
    for (let disambiguator = 1; seen.has(id) || id.length > 200; ) {
      const suffix = `-${index}-${disambiguator}`
      id = `${id.slice(0, 200 - suffix.length)}${suffix}`
      disambiguator += 1
    }
    const text =
      typeof source.text === 'string'
        ? source.text.slice(0, ANIMAL_ITEM_TEXT_MAX)
        : ''
    const level = Math.min(
      CHECKLIST_MAX_LEVEL,
      Math.max(0, Math.trunc(numeric(source.level, 0))),
    )
    seen.add(id)
    items.push({
      id,
      text,
      done: source.done === true && text.trim() !== '',
      level,
    })
  })
  // Keep the hierarchy well-formed: the first row is top level and a row can
  // only be one level deeper than the row before it.
  let previousLevel = 0
  items.forEach((item, index) => {
    item.level =
      index === 0 ? 0 : Math.min(item.level, previousLevel + 1)
    previousLevel = item.level
  })
  return items
}

/**
 * Forgiving load-time normalisation of a pinned paper's opacity. Missing or
 * malformed values become the default (fully opaque); valid values are
 * clamped to the usable range and snapped to the slider's 5% step so the
 * stored value always maps cleanly back onto the control.
 */
export function normalizeJournalOpacity(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return JOURNAL_OPACITY_DEFAULT
  }
  const clamped = Math.min(
    JOURNAL_OPACITY_MAX,
    Math.max(JOURNAL_OPACITY_MIN, raw),
  )
  const snapped =
    Math.round(clamped / JOURNAL_OPACITY_STEP) * JOURNAL_OPACITY_STEP
  return Math.min(
    JOURNAL_OPACITY_MAX,
    Math.max(JOURNAL_OPACITY_MIN, Math.round(snapped * 100) / 100),
  )
}

function normalizeAnimal(raw: unknown, index: number): Animal | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  if (typeof source.id !== 'string' || typeof source.title !== 'string') {
    return null
  }
  const kind: AnimalKind = source.kind === 'horse' ? 'horse' : 'cow'
  const createdAt = numeric(source.createdAt, Date.now())
  return {
    id: source.id,
    kind,
    title: source.title.slice(0, ANIMAL_TITLE_MAX),
    items: normalizeChecklistItems(source.items),
    temper: clamp(numeric(source.temper, 0), 0, 1),
    reminderAt: normalizeReminderAt(source.reminderAt),
    journalSize: normalizeJournalSize(source.journalSize),
    journalOpacity: normalizeJournalOpacity(source.journalOpacity),
    seed: numeric(source.seed, fallbackSeed(index + 1)),
    createdAt,
    updatedAt: numeric(source.updatedAt, createdAt),
  }
}

function normalizePen(raw: unknown, index: number): Pen | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  if (typeof source.id !== 'string' || typeof source.name !== 'string') {
    return null
  }
  const animals: Animal[] = []
  if (Array.isArray(source.animals)) {
    source.animals.forEach((item, animalIndex) => {
      const animal = normalizeAnimal(item, animalIndex)
      if (animal) animals.push(animal)
    })
  }
  const radius = clamp(
    numeric(source.radius, DEFAULT_PEN_RADIUS),
    70,
    MAX_PEN_RADIUS,
  )
  return {
    id: source.id,
    name: source.name || '牛马圈',
    seed: numeric(source.seed, fallbackSeed(index + 1)),
    x: numeric(source.x, WORLD_WIDTH / 2 + Math.cos(index * 1.7) * 320),
    y: numeric(source.y, WORLD_HEIGHT / 2 + Math.sin(index * 1.7) * 220),
    radius,
    animals,
    createdAt: numeric(source.createdAt, Date.now()),
  }
}

export function normalizeJournalSize(raw: unknown): JournalSize | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  const width = numeric(source.width, NaN)
  const height = numeric(source.height, NaN)
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null
  if (width <= 0 || height <= 0) return null
  return { width, height }
}

function normalizeSettings(raw: unknown): RanchSettings {
  const source =
    raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    soundEnabled: source.soundEnabled !== false,
    onboardingDone: source.onboardingDone === true,
    lastSeenVersion:
      typeof source.lastSeenVersion === 'string' &&
      source.lastSeenVersion.length > 0
        ? source.lastSeenVersion.slice(0, 40)
        : null,
  }
}

export function emptyDocument(now = new Date()): RanchDocument {
  return {
    schemaVersion: RANCH_SCHEMA_VERSION,
    updatedAt: now.toISOString(),
    pens: [],
    settings: {
      soundEnabled: true,
      onboardingDone: false,
      lastSeenVersion: null,
    },
  }
}

export interface RanchDocumentResult {
  document: RanchDocument
  warnings: string[]
  /** Set when the document cannot be used at all (wrong shape/version). */
  error?: string
}

/**
 * Validate and normalise a document read from disk. Invalid pens or animals
 * are dropped (and reported); a document that is not an object, lacks a pen
 * list, or comes from a newer schema is rejected outright. Schema v1 data is
 * intentionally not migrated: it yields an empty ranch.
 */
export function normalizeDocument(
  raw: unknown,
  now = new Date(),
): RanchDocumentResult {
  const warnings: string[] = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { document: emptyDocument(now), warnings, error: '数据文件格式无效' }
  }
  const source = raw as Record<string, unknown>
  const version = numeric(source.schemaVersion, NaN)
  if (!Number.isFinite(version) || version < 1) {
    return { document: emptyDocument(now), warnings, error: '数据文件版本无效' }
  }
  if (version > RANCH_SCHEMA_VERSION) {
    return {
      document: emptyDocument(now),
      warnings,
      error: '数据文件来自更新版本，暂不支持',
    }
  }
  if (version < RANCH_SCHEMA_VERSION) {
    warnings.push('旧版本牧场数据不再兼容，已从空牧场开始')
    return { document: emptyDocument(now), warnings }
  }
  if (!Array.isArray(source.pens)) {
    return { document: emptyDocument(now), warnings, error: '数据文件缺少牛马圈' }
  }

  const pens: Pen[] = []
  source.pens.forEach((item, index) => {
    const pen = normalizePen(item, index)
    if (pen) pens.push(pen)
    else warnings.push('有 1 个牛马圈数据损坏，已跳过')
  })

  const settings = normalizeSettings(source.settings)
  // Documents written before the first-run guide existed have no flag. A
  // ranch that already contains pens belongs to an existing user; an empty
  // one is a fresh pasture and may still show the guide.
  if (
    (!source.settings ||
      typeof source.settings !== 'object' ||
      !('onboardingDone' in source.settings)) &&
    pens.length > 0
  ) {
    settings.onboardingDone = true
  }

  return {
    document: {
      schemaVersion: RANCH_SCHEMA_VERSION,
      updatedAt:
        typeof source.updatedAt === 'string' ? source.updatedAt : now.toISOString(),
      pens,
      settings,
    },
    warnings,
  }
}
