import type { Pen } from './types'

export const RANCH_BACKUP_APP = 'pen-ranch'
export const RANCH_BACKUP_VERSION = 1
/** Comfortably above any ranch localStorage can hold. */
export const RANCH_BACKUP_MAX_BYTES = 8 * 1024 * 1024

/** Bounds on a hand-edited file; the ranch itself is far smaller in practice. */
const MAX_BACKUP_PENS = 5000
const MAX_SETTINGS_ENTRIES = 200

/**
 * Portable ranch backup: everything needed to move a pasture to another
 * device. Stored settings are the app's `pen:`-prefixed localStorage values
 * (sound, journal size, …) except the ranch itself, which rides in `pens`.
 */
export interface RanchBackup {
  app: typeof RANCH_BACKUP_APP
  version: typeof RANCH_BACKUP_VERSION
  exportedAt: string
  pens: Pen[]
  settings: Record<string, string>
}

export type RanchBackupParseResult =
  | { ok: true; backup: RanchBackup }
  | { ok: false; error: string }

function failure(error: string): RanchBackupParseResult {
  return { ok: false, error }
}

export function createRanchBackup(
  pens: Pen[],
  settings: Record<string, string>,
  exportedAt = new Date().toISOString(),
): RanchBackup {
  return {
    app: RANCH_BACKUP_APP,
    version: RANCH_BACKUP_VERSION,
    exportedAt,
    pens,
    settings: { ...settings },
  }
}

/**
 * Parse and validate an exported backup. Pen contents are only checked
 * structurally here; the store normalises every pen before loading it, so a
 * damaged entry is rejected there instead of half-importing this one.
 */
export function parseRanchBackup(text: string): RanchBackupParseResult {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return failure('这个文件不是有效的 JSON 备份')
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return failure('这个文件不像牛马圈备份')
  }
  const source = raw as Record<string, unknown>
  if (source.app !== RANCH_BACKUP_APP) {
    return failure('这不是牛马圈的数据文件')
  }
  if (
    typeof source.version !== 'number' ||
    !Number.isInteger(source.version) ||
    source.version < 1
  ) {
    return failure('备份文件缺少版本信息')
  }
  if (source.version !== RANCH_BACKUP_VERSION) {
    return failure(`备份文件版本 ${source.version} 暂不支持`)
  }
  if (!Array.isArray(source.pens)) {
    return failure('备份文件里的牛马圈数据不完整')
  }
  if (source.pens.length > MAX_BACKUP_PENS) {
    return failure('备份文件里的牛马圈数量过多')
  }

  const settings: Record<string, string> = {}
  if (source.settings !== undefined) {
    if (
      !source.settings ||
      typeof source.settings !== 'object' ||
      Array.isArray(source.settings)
    ) {
      return failure('备份文件里的设置数据不完整')
    }
    let count = 0
    for (const [key, value] of Object.entries(
      source.settings as Record<string, unknown>,
    )) {
      if (!key.startsWith('pen:') || typeof value !== 'string') continue
      count += 1
      if (count > MAX_SETTINGS_ENTRIES) {
        return failure('备份文件里的设置项过多')
      }
      settings[key] = value
    }
  }

  return {
    ok: true,
    backup: {
      app: RANCH_BACKUP_APP,
      version: RANCH_BACKUP_VERSION,
      exportedAt:
        typeof source.exportedAt === 'string' ? source.exportedAt : '',
      pens: source.pens as Pen[],
      settings,
    },
  }
}

/** `pen-ranch-20261202-1530.json` in local time. */
export function ranchBackupFileName(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `pen-ranch-${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}-${pad(date.getHours())}${pad(date.getMinutes())}.json`
}

/**
 * Whether a remembered data file looks newer than the browser copy. An empty
 * browser copy is always worth restoring; otherwise the file must have been
 * written at least a minute after the last browser change, which filters out
 * the normal write-behind gap of auto-save.
 */
export function shouldRestoreFromFile(
  localPenCount: number,
  file: RanchBackup,
  changedAt: number | null,
): boolean {
  if (file.pens.length === 0) return false
  if (localPenCount === 0) return true
  const fileAt = Date.parse(file.exportedAt)
  if (!Number.isFinite(fileAt)) return changedAt === null
  if (changedAt === null) return true
  return fileAt > changedAt + 60_000
}
