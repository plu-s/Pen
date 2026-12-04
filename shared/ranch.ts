/**
 * Domain model shared by the Electron main process and the renderer.
 * Keep this module free of DOM, React and Node APIs so both sides can import it.
 */

export type AnimalKind = 'cow' | 'horse'

export interface Animal {
  id: string
  kind: AnimalKind
  title: string
  notes: string
  /** Body size: doubles as task progress. Max size means completed. */
  scale: number
  /** Persisted temper, 0 (calm) to 1 (furious). Changed only by long-press. */
  temper: number
  /** Epoch milliseconds of the animal's reminder, or null when none is set. */
  reminderAt: number | null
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
  journalSize: JournalSize | null
  wheelHintDismissed: boolean
  /** The first-run guide has been completed or skipped. */
  onboardingDone: boolean
}

/** The single document persisted in the desktop data file. */
export interface RanchDocument {
  schemaVersion: 1
  updatedAt: string
  pens: Pen[]
  settings: RanchSettings
}

export const WORLD_WIDTH = 3600
export const WORLD_HEIGHT = 2400
export const DEFAULT_PEN_RADIUS = 168
export const MAX_PEN_RADIUS = 460
export const ANIMAL_SCALE_MIN = 0.65
/**
 * Full size (a finished task). Chosen at the old progress gauge's fourth
 * dot: the previous maximum (the fifth dot) read as too bulky for a
 * contented animal. Data saved above this value is clamped on load.
 */
export const ANIMAL_SCALE_MAX = 1.5
/** Hard cap on notes; mirrored by the journal textarea's maxLength. */
export const ANIMAL_NOTES_MAX = 5000
export const ANIMAL_TITLE_MAX = 200

export const RANCH_SCHEMA_VERSION = 1 as const

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

function numeric(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback
}

function fallbackSeed(index: number): number {
  return (index * 2654435761) >>> 0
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

function normalizeAnimal(raw: unknown, index: number): Animal | null {
  if (!raw || typeof raw !== 'object') return null
  const source = raw as Record<string, unknown>
  if (typeof source.id !== 'string' || typeof source.title !== 'string') {
    return null
  }
  const kind: AnimalKind = source.kind === 'horse' ? 'horse' : 'cow'
  const createdAt = numeric(source.createdAt, Date.now())
  const wasDone = source.done === true
  const scale = wasDone
    ? ANIMAL_SCALE_MAX
    : clamp(numeric(source.scale, 1), ANIMAL_SCALE_MIN, ANIMAL_SCALE_MAX)
  return {
    id: source.id,
    kind,
    title: source.title.slice(0, ANIMAL_TITLE_MAX),
    notes:
      typeof source.notes === 'string'
        ? source.notes.slice(0, ANIMAL_NOTES_MAX)
        : '',
    scale,
    // A full animal is content, but its temper is kept so it comes back if
    // the animal is made hungry again.
    temper: clamp(numeric(source.temper, 0), 0, 1),
    reminderAt: normalizeReminderAt(source.reminderAt),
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

function normalizeJournalSize(raw: unknown): JournalSize | null {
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
    journalSize: normalizeJournalSize(source.journalSize),
    wheelHintDismissed: source.wheelHintDismissed === true,
    onboardingDone: source.onboardingDone === true,
  }
}

export function emptyDocument(now = new Date()): RanchDocument {
  return {
    schemaVersion: RANCH_SCHEMA_VERSION,
    updatedAt: now.toISOString(),
    pens: [],
    settings: {
      soundEnabled: true,
      journalSize: null,
      wheelHintDismissed: false,
      onboardingDone: false,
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
 * list, or comes from a newer schema is rejected outright.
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
