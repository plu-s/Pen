import {
  copyFile,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { basename, join } from 'node:path'
import {
  emptyDocument,
  normalizeDocument,
  RANCH_SCHEMA_VERSION,
  type RanchDocument,
} from '@shared/ranch'
import type { BootstrapPayload, SaveResult } from '@shared/protocol'

/** Comfortably above any ranch document this app can produce. */
const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024
const BACKUP_KEEP_DAYS = 7

function stamp(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(
    date.getDate(),
  )}`
}

function isNotFound(error: unknown): boolean {
  return Boolean(
    error &&
      typeof error === 'object' &&
      'code' in error &&
      (error as { code?: unknown }).code === 'ENOENT',
  )
}

/** Read only the schema number, so an obsolete ranch can be reset cleanly. */
function readSchemaVersion(raw: string): number | null {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null
    }
    const version = (parsed as Record<string, unknown>).schemaVersion
    return typeof version === 'number' && Number.isFinite(version)
      ? version
      : null
  } catch {
    return null
  }
}

/**
 * Owns the single desktop data file. The renderer never sees a path; it only
 * receives a bootstrapped document and sends full snapshots back.
 */
export class RanchRepository {
  readonly dataPath: string
  private readonly backupPath: string
  private readonly backupDir: string
  /** Durable copy of a pre-v2 ranch, written once when it is reset. */
  private readonly legacyBackupPath: string
  private queue: Promise<void> = Promise.resolve()
  private lastDocument: RanchDocument | null = null

  constructor(private readonly baseDir: string) {
    this.dataPath = join(baseDir, 'ranch.json')
    this.backupPath = join(baseDir, 'ranch.json.bak')
    this.backupDir = join(baseDir, 'backups')
    this.legacyBackupPath = join(baseDir, 'ranch-v1-backup.json')
  }

  /** Read (or create, or recover) the document before the window opens. */
  async initialize(): Promise<Omit<BootstrapPayload, 'version'>> {
    await mkdir(this.baseDir, { recursive: true })

    let raw: string | null = null
    try {
      raw = await readFile(this.dataPath, 'utf8')
    } catch (error) {
      if (!isNotFound(error)) throw error
    }

    if (raw === null) {
      const document = emptyDocument()
      await this.writeDocumentFile(document)
      return { document }
    }

    // The checklist refactor dropped the old notes/scale model. Rather than
    // migrate it, start from an empty pasture — but only once the old bytes
    // are safely copied aside. A failed copy keeps the file in place; the
    // session then runs from an empty document in memory and the first
    // successful save performs the backup.
    const version = readSchemaVersion(raw)
    if (version !== null && version >= 1 && version < RANCH_SCHEMA_VERSION) {
      const document = emptyDocument()
      const preserved = await this.preserveLegacyFile()
      if (preserved) {
        await this.writeDocumentFile(document)
      }
      return {
        document,
        warning: preserved
          ? '旧版本牧场数据不再兼容，已从空牧场开始（原数据备份在 ranch-v1-backup.json）'
          : '旧版本牧场数据不再兼容，已从空牧场开始（备份写入失败，原数据仍保留在 ranch.json）',
      }
    }

    const primary = this.parse(raw)
    if (primary) return { document: primary }

    // The main file is unreadable: try the previous version, then daily
    // snapshots. Everything happens silently except for one notice.
    const recovered = await this.recoverFromBackups()
    if (recovered) {
      await this.quarantineCorruptFile()
      await this.writeDocumentFile(recovered)
      return {
        document: recovered,
        warning: '数据文件损坏，已从备份恢复',
      }
    }

    await this.quarantineCorruptFile()
    const document = emptyDocument()
    await this.writeDocumentFile(document)
    return {
      document,
      warning: '数据文件损坏，已保留原文件并新建牧场',
    }
  }

  async save(document: RanchDocument): Promise<SaveResult> {
    const normalized = this.prepare(document)
    this.lastDocument = normalized
    const run = this.queue.then(async () => {
      await this.writeDocumentFile(normalized)
      return { savedAt: Date.now() }
    })
    // Keep the queue alive after a failed write; the next save can retry.
    this.queue = run.then(
      () => undefined,
      () => undefined,
    )
    return run
  }

  /** Used from `beforeunload` and `before-quit`. */
  saveSync(document: RanchDocument): void {
    const normalized = this.prepare(document)
    this.lastDocument = normalized
    this.writeDocumentFileSync(normalized)
  }

  /** Flush the most recent in-memory snapshot when the app quits. */
  flushSync(): void {
    if (!this.lastDocument) return
    try {
      this.writeDocumentFileSync(this.lastDocument)
    } catch {
      // Nothing else can be done during shutdown.
    }
  }

  private prepare(document: RanchDocument): RanchDocument {
    const result = normalizeDocument(document)
    if (result.error) throw new Error(result.error)
    const text = JSON.stringify(result.document)
    if (Buffer.byteLength(text, 'utf8') > MAX_DOCUMENT_BYTES) {
      throw new Error('数据过大，无法保存')
    }
    return result.document
  }

  private parse(raw: string): RanchDocument | null {
    try {
      const result = normalizeDocument(JSON.parse(raw))
      return result.error ? null : result.document
    } catch {
      return null
    }
  }

  private async readDocumentFile(path: string): Promise<RanchDocument | null> {
    try {
      const raw = await readFile(path, 'utf8')
      // Backups from before a schema bump cannot be loaded by this build;
      // treat them as absent so recovery never reports an empty v1 file as a
      // successful restore. The durable `ranch-v1-backup.json` copy keeps
      // those bytes for manual recovery.
      const version = readSchemaVersion(raw)
      if (version !== null && version < RANCH_SCHEMA_VERSION) return null
      return this.parse(raw)
    } catch {
      return null
    }
  }

  /**
   * Copy a legacy-ranch main file aside before the reset overwrites it. The
   * durable `ranch-v1-backup.json` copy outlives the `.bak` rotation (the
   * first ordinary save overwrites `.bak` with current data); if even that
   * fails, fall back to the plain `.bak` copy. Returns false only when the
   * old bytes could not be preserved anywhere — the caller then leaves the
   * original file untouched.
   */
  private async preserveLegacyFile(): Promise<boolean> {
    try {
      await copyFile(this.dataPath, this.legacyBackupPath)
      return true
    } catch {
      // fall through to the .bak copy
    }
    try {
      await copyFile(this.dataPath, this.backupPath)
      return true
    } catch {
      return false
    }
  }

  private async recoverFromBackups(): Promise<RanchDocument | null> {
    const candidates: RanchDocument[] = []
    const previous = await this.readDocumentFile(this.backupPath)
    if (previous) candidates.push(previous)
    try {
      const names = (await readdir(this.backupDir))
        .filter((name) => /^ranch-\d{8}\.json$/.test(name))
        .sort()
        .reverse()
      for (const name of names) {
        const document = await this.readDocumentFile(
          join(this.backupDir, name),
        )
        if (document) candidates.push(document)
      }
    } catch {
      // No backup directory yet.
    }
    // Prefer a backup that actually contains a ranch; an empty `.bak` can be
    // valid right after the first save and must not win over daily snapshots.
    return candidates.find((item) => item.pens.length > 0) ?? candidates[0] ?? null
  }

  private async quarantineCorruptFile(): Promise<void> {
    if (!existsSync(this.dataPath)) return
    const target = join(
      this.baseDir,
      `ranch.corrupt-${Date.now()}.json`,
    )
    try {
      await rename(this.dataPath, target)
    } catch {
      // Leave the corrupt file in place; the new write will fail rather than
      // silently destroying it.
    }
  }

  private async writeDocumentFile(document: RanchDocument): Promise<void> {
    await mkdir(this.baseDir, { recursive: true })
    await this.rotateBackupSafely()
    const text = JSON.stringify(document, null, 2)
    const tmp = `${this.dataPath}.tmp`
    await writeFile(tmp, text, 'utf8')
    await rm(this.dataPath, { force: true })
    await rename(tmp, this.dataPath)
    await this.snapshotDaily(document)
  }

  /**
   * Rotate `.bak` only from a valid current file. A corrupt main file is
   * copied aside instead, so a previous good backup is never overwritten.
   */
  private async rotateBackupSafely(): Promise<void> {
    if (!existsSync(this.dataPath)) return
    try {
      const raw = await readFile(this.dataPath, 'utf8')
      if (this.parse(raw)) {
        await copyFile(this.dataPath, this.backupPath)
      } else {
        await copyFile(
          this.dataPath,
          join(this.baseDir, `ranch.corrupt-${Date.now()}.json`),
        )
      }
    } catch {
      // A failed rotation must not block the new snapshot.
    }
  }

  private rotateBackupSafelySync(): void {
    if (!existsSync(this.dataPath)) return
    try {
      const raw = readFileSync(this.dataPath, 'utf8')
      if (this.parse(raw)) {
        copyFileSync(this.dataPath, this.backupPath)
      } else {
        copyFileSync(
          this.dataPath,
          join(this.baseDir, `ranch.corrupt-${Date.now()}.json`),
        )
      }
    } catch {
      // Continue: the current snapshot is still worth writing.
    }
  }

  private writeDocumentFileSync(document: RanchDocument): void {
    const text = JSON.stringify(document, null, 2)
    const tmp = `${this.dataPath}.tmp`
    mkdirSync(this.baseDir, { recursive: true })
    this.rotateBackupSafelySync()
    writeFileSync(tmp, text, 'utf8')
    try {
      rmSync(this.dataPath, { force: true })
      renameSync(tmp, this.dataPath)
    } finally {
      if (existsSync(tmp)) rmSync(tmp, { force: true })
    }
    this.snapshotDailySync(document)
  }

  private async snapshotDaily(document: RanchDocument): Promise<void> {
    if (document.pens.length === 0) return
    const name = `ranch-${stamp()}.json`
    const target = join(this.backupDir, name)
    try {
      await stat(target)
      return
    } catch {
      // Snapshot for today does not exist yet.
    }
    try {
      await mkdir(this.backupDir, { recursive: true })
      if (existsSync(this.dataPath)) {
        await copyFile(this.dataPath, target)
      }
      await this.pruneDailyBackups()
    } catch {
      // Snapshots are best-effort; the .bak still protects the last write.
    }
  }

  private snapshotDailySync(document: RanchDocument): void {
    if (document.pens.length === 0) return
    const name = `ranch-${stamp()}.json`
    const target = join(this.backupDir, name)
    try {
      if (existsSync(target)) return
      mkdirSync(this.backupDir, { recursive: true })
      if (existsSync(this.dataPath)) {
        copyFileSync(this.dataPath, target)
      }
      for (const entry of readdirSync(this.backupDir)) {
        if (!/^ranch-\d{8}\.json$/.test(entry)) continue
        const day = entry.slice(6, 14)
        const age =
          (Date.now() -
            Date.parse(
              `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`,
            )) /
          86_400_000
        if (age > BACKUP_KEEP_DAYS) {
          rmSync(join(this.backupDir, entry), { force: true })
        }
      }
    } catch {
      // Best effort.
    }
  }

  private async pruneDailyBackups(): Promise<void> {
    const names = (await readdir(this.backupDir))
      .filter((name) => /^ranch-\d{8}\.json$/.test(name))
      .sort()
    const stale = names.slice(0, Math.max(0, names.length - BACKUP_KEEP_DAYS))
    for (const name of stale) {
      await rm(join(this.backupDir, name), { force: true })
    }
  }

  describePath(): string {
    return basename(this.dataPath)
  }
}
