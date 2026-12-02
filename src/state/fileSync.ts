import {
  RANCH_BACKUP_MAX_BYTES,
  createRanchBackup,
  parseRanchBackup,
  ranchBackupFileName,
  shouldRestoreFromFile,
  type RanchBackup,
} from './backup'
import { flushPersistedStorage } from './persistStorage'
import { STORAGE_KEY, useFieldStore } from './store'

type FilePermission = 'denied' | 'granted' | 'prompt'

const STORAGE_PREFIX = 'pen:'
/** Bookkeeping for file auto-save; never carried between devices. */
const RANCH_CHANGED_AT_KEY = 'pen:ranch-changed-at'
const LOCAL_ONLY_KEYS = new Set([RANCH_CHANGED_AT_KEY])

interface WritableFileStreamLike {
  write(data: string): Promise<void>
  close(): Promise<void>
}

/** The subset of the File System Access handle we rely on. */
interface FileHandleLike {
  readonly name: string
  getFile(): Promise<File>
  createWritable(): Promise<WritableFileStreamLike>
  queryPermission?(descriptor?: {
    mode?: 'readwrite'
  }): Promise<FilePermission>
  requestPermission?(descriptor?: {
    mode?: 'readwrite'
  }): Promise<FilePermission>
}

interface SaveFilePickerOptionsLike {
  suggestedName?: string
  types?: {
    description?: string
    accept: Record<string, string | string[]>
  }[]
  excludeAcceptAllOption?: boolean
  id?: string
}

type SaveFilePickerLike = (
  options?: SaveFilePickerOptionsLike,
) => Promise<FileHandleLike>

export type FileSyncState =
  | 'unsupported'
  | 'idle'
  | 'needs-permission'
  | 'saving'
  | 'connected'
  | 'error'

export interface FileSyncStatus {
  state: FileSyncState
  fileName?: string
  message?: string
}

const DB_NAME = 'pen-file-sync'
const DB_STORE = 'handles'
const DB_KEY = 'ranch'
const SAVE_DEBOUNCE_MS = 500
/** During continuous changes, still write this often. */
const SAVE_MAX_WAIT_MS = 3000

let status: FileSyncStatus = { state: 'idle' }
const listeners = new Set<() => void>()
let initialized = false
let handle: FileHandleLike | null = null
let paused = false
let saveTimer: number | undefined
let pendingSince = 0
let writeInFlight = false
let writeAgain = false
let lastNoticeAt = 0

function setStatus(next: FileSyncStatus): void {
  status = next
  for (const listener of listeners) listener()
}

export function subscribeFileSync(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getFileSyncStatus(): FileSyncStatus {
  return status
}

function pickerFn(): SaveFilePickerLike | null {
  if (typeof window === 'undefined') return null
  const picker = (
    window as unknown as { showSaveFilePicker?: SaveFilePickerLike }
  ).showSaveFilePicker
  return typeof picker === 'function' ? picker.bind(window) : null
}

export function isFileSyncSupported(): boolean {
  return pickerFn() !== null
}

function errorName(error: unknown): string {
  if (error && typeof error === 'object' && 'name' in error) {
    return String((error as { name: unknown }).name)
  }
  return ''
}

function showNotice(message: string): void {
  useFieldStore.getState().showNotice(message)
}

function notifyOnce(message: string): void {
  const now = Date.now()
  if (now - lastNoticeAt < 10_000) return
  lastNoticeAt = now
  showNotice(message)
}

/** Every portable app setting stored beside the ranch (sound, journal size). */
function collectRanchSettings(): Record<string, string> {
  const settings: Record<string, string> = {}
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (
        !key ||
        key === STORAGE_KEY ||
        LOCAL_ONLY_KEYS.has(key) ||
        !key.startsWith(STORAGE_PREFIX)
      ) {
        continue
      }
      const value = localStorage.getItem(key)
      if (typeof value === 'string') settings[key] = value
    }
  } catch {
    // Storage unavailable: write the ranch without its settings.
  }
  return settings
}

function applyRanchBackup(backup: RanchBackup): boolean {
  const store = useFieldStore.getState()
  if (!store.importRanch(backup.pens)) {
    store.showNotice('加载失败：文件里的牛马圈数据不完整')
    return false
  }
  for (const [key, value] of Object.entries(backup.settings)) {
    if (key === STORAGE_KEY || LOCAL_ONLY_KEYS.has(key)) continue
    try {
      localStorage.setItem(key, value)
    } catch {
      // Quota or privacy mode: the ranch itself is already applied.
    }
  }
  // Flush the imported pens before the next auto-save snapshot is written.
  flushPersistedStorage()
  return true
}

function readChangedAt(): number | null {
  try {
    const raw = localStorage.getItem(RANCH_CHANGED_AT_KEY)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) ? value : null
  } catch {
    return null
  }
}

let lastMarkAt = 0
function markRanchChanged(): void {
  const now = Date.now()
  if (now - lastMarkAt < 1000) return
  lastMarkAt = now
  try {
    localStorage.setItem(RANCH_CHANGED_AT_KEY, String(now))
  } catch {
    // Storage unavailable: conflict detection falls back to content checks.
  }
}

/** The file now mirrors the browser copy; keep conflict detection honest. */
function markRanchSynced(): void {
  lastMarkAt = Date.now()
  try {
    localStorage.setItem(RANCH_CHANGED_AT_KEY, String(lastMarkAt))
  } catch {
    // Conflict detection simply falls back to content checks.
  }
}

/* ------------------------------ IndexedDB ------------------------------ */

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'))
      return
    }
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(DB_STORE)
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

async function loadStoredHandle(): Promise<FileHandleLike | null> {
  const db = await openDb()
  try {
    return await new Promise<FileHandleLike | null>((resolve, reject) => {
      const store = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE)
      const request = store.get(DB_KEY)
      request.onsuccess = () =>
        resolve((request.result as FileHandleLike | undefined) ?? null)
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function storeHandle(target: FileHandleLike): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const store = db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE)
      const request = store.put(target, DB_KEY)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

async function clearStoredHandle(): Promise<void> {
  const db = await openDb()
  try {
    await new Promise<void>((resolve, reject) => {
      const store = db.transaction(DB_STORE, 'readwrite').objectStore(DB_STORE)
      const request = store.delete(DB_KEY)
      request.onsuccess = () => resolve()
      request.onerror = () => reject(request.error)
    })
  } finally {
    db.close()
  }
}

/* --------------------------- File operations --------------------------- */

async function readBackup(
  target: FileHandleLike,
): Promise<RanchBackup | null | 'invalid'> {
  const file = await target.getFile()
  if (file.size === 0) return null
  if (file.size > RANCH_BACKUP_MAX_BYTES) return 'invalid'
  const parsed = parseRanchBackup(await file.text())
  return parsed.ok ? parsed.backup : 'invalid'
}

function countAnimals(backup: RanchBackup): number {
  let count = 0
  for (const pen of backup.pens) {
    const animals = (pen as { animals?: unknown } | null)?.animals
    if (Array.isArray(animals)) count += animals.length
  }
  return count
}

async function permissionOf(
  target: FileHandleLike,
): Promise<FilePermission> {
  try {
    if (typeof target.queryPermission === 'function') {
      return await target.queryPermission({ mode: 'readwrite' })
    }
  } catch {
    // Fall through; a write attempt will surface the real error.
  }
  // Older implementations lack the query API; try writing instead.
  return 'granted'
}

/** Must be called directly from a user gesture. */
async function requestPermission(
  target: FileHandleLike,
): Promise<FilePermission> {
  try {
    if (typeof target.requestPermission === 'function') {
      return await target.requestPermission({ mode: 'readwrite' })
    }
  } catch {
    return 'denied'
  }
  return 'granted'
}

function handleFileError(error: unknown, target: FileHandleLike): void {
  paused = true
  const name = target.name
  const code = errorName(error)
  if (code === 'NotAllowedError' || code === 'SecurityError') {
    setStatus({ state: 'needs-permission', fileName: name })
    notifyOnce('数据文件需要重新授权，请在牧场主菜单里继续写入')
    return
  }
  if (code === 'NotFoundError') {
    setStatus({
      state: 'error',
      fileName: name,
      message: '数据文件已被移动或删除',
    })
    notifyOnce('数据文件已被移动或删除，请在牧场主菜单里重新选择')
    return
  }
  setStatus({ state: 'error', fileName: name, message: '写入数据文件失败' })
  notifyOnce('写入数据文件失败，浏览器里的数据仍然保留')
}

async function flushFileSave(): Promise<void> {
  window.clearTimeout(saveTimer)
  saveTimer = undefined
  pendingSince = 0
  if (!handle || paused) return
  if (writeInFlight) {
    writeAgain = true
    return
  }
  writeInFlight = true
  const target = handle
  setStatus({ state: 'saving', fileName: target.name })
  try {
    const backup = createRanchBackup(
      useFieldStore.getState().pens,
      collectRanchSettings(),
    )
    const writable = await target.createWritable()
    await writable.write(JSON.stringify(backup, null, 2))
    await writable.close()
    if (handle === target) {
      markRanchSynced()
      setStatus({ state: 'connected', fileName: target.name })
      lastNoticeAt = 0
    }
  } catch (error) {
    if (handle === target) handleFileError(error, target)
  } finally {
    writeInFlight = false
    if (writeAgain) {
      writeAgain = false
      if (!paused) scheduleFileSave()
    }
  }
}

function scheduleFileSave(immediate = false): void {
  if (!handle || paused) return
  window.clearTimeout(saveTimer)
  const now = Date.now()
  if (!pendingSince) pendingSince = now
  const delay = immediate
    ? 0
    : now - pendingSince > SAVE_MAX_WAIT_MS
      ? 0
      : SAVE_DEBOUNCE_MS
  saveTimer = window.setTimeout(() => {
    void flushFileSave()
  }, delay)
}

function promptRestore(file: RanchBackup): void {
  const store = useFieldStore.getState()
  const fileName = handle?.name ?? '数据文件'
  const localEmpty = store.pens.length === 0
  store.requestConfirm({
    kind: 'custom',
    title: localEmpty ? '从数据文件恢复牧场？' : '数据文件比浏览器里的新',
    message: localEmpty
      ? `「${fileName}」里有 ${file.pens.length} 个牛马圈、${countAnimals(
          file,
        )} 头牛马，当前浏览器里还没有牧场。要恢复吗？`
      : `「${fileName}」里有 ${file.pens.length} 个牛马圈、${countAnimals(
          file,
        )} 头牛马，比浏览器里的数据新。要改用文件里的数据吗？`,
    confirmLabel: '从文件恢复',
    cancelLabel: '保留浏览器数据',
    onConfirm: () => {
      if (!applyRanchBackup(file)) return
      paused = false
      if (handle) {
        setStatus({ state: 'connected', fileName: handle.name })
      }
      showNotice('已从数据文件恢复牧场')
    },
  })
}

/** Reconcile the remembered file with the browser copy after (re)connect. */
async function resumeWithHandle(): Promise<void> {
  if (!handle) return
  const target = handle
  paused = false
  let file: RanchBackup | null | 'invalid'
  try {
    file = await readBackup(target)
  } catch (error) {
    if (handle === target) handleFileError(error, target)
    return
  }
  if (handle !== target) return
  if (file === 'invalid') {
    paused = true
    setStatus({
      state: 'error',
      fileName: target.name,
      message: '文件内容无法识别',
    })
    notifyOnce('数据文件内容无法识别，已暂停自动保存；请在菜单里重新选择文件')
    return
  }
  setStatus({ state: 'connected', fileName: target.name })
  if (
    file &&
    shouldRestoreFromFile(useFieldStore.getState().pens.length, file, readChangedAt())
  ) {
    promptRestore(file)
    return
  }
  // The browser copy is authoritative; mirror it to the file right away.
  scheduleFileSave(true)
}

async function restoreStoredHandle(): Promise<void> {
  let stored: FileHandleLike | null = null
  try {
    stored = await loadStoredHandle()
  } catch {
    stored = null
  }
  if (!stored) {
    setStatus({ state: 'idle' })
    return
  }
  handle = stored
  const permission = await permissionOf(stored)
  if (permission === 'granted') {
    await resumeWithHandle()
    return
  }
  paused = true
  if (permission === 'denied') {
    setStatus({
      state: 'error',
      fileName: stored.name,
      message: '数据文件权限被拒绝',
    })
    return
  }
  setStatus({ state: 'needs-permission', fileName: stored.name })
  showNotice('数据文件等待授权：可在牧场主菜单里继续自动保存')
}

async function finishConnect(picked: FileHandleLike): Promise<void> {
  handle = picked
  paused = false
  try {
    await storeHandle(picked)
  } catch {
    // Session-only file sync still works; it just won't reconnect on reload.
  }
  setStatus({ state: 'connected', fileName: picked.name })
  showNotice(`已连接数据文件：${picked.name}`)
  await flushFileSave()
}

/** Pick a JSON file and start writing every ranch change to it. */
export async function connectDataFile(): Promise<void> {
  const picker = pickerFn()
  if (!picker) {
    showNotice('当前浏览器不支持自动保存到文件，请使用 Chrome/Edge 桌面版')
    return
  }
  let picked: FileHandleLike
  try {
    picked = await picker({
      suggestedName: ranchBackupFileName(),
      types: [
        {
          description: '牛马圈数据',
          accept: { 'application/json': ['.json'] },
        },
      ],
      id: 'pen-ranch-data',
    })
  } catch (error) {
    if (errorName(error) !== 'AbortError') {
      showNotice('无法打开数据文件')
    }
    return
  }

  let existing: RanchBackup | null | 'invalid'
  try {
    existing = await readBackup(picked)
  } catch {
    showNotice('无法读取这个文件')
    return
  }
  if (existing === 'invalid') {
    showNotice('这个文件不是牛马圈备份，换一个空文件试试')
    return
  }
  if (existing && existing.pens.length > 0) {
    useFieldStore.getState().requestConfirm({
      kind: 'custom',
      title: '加载这个数据文件？',
      message: `「${picked.name}」里有 ${existing.pens.length} 个牛马圈、${countAnimals(
        existing,
      )} 头牛马。连接后会加载文件里的牧场并继续自动保存；当前浏览器里的牧场会被替换。`,
      confirmLabel: '加载并连接',
      cancelLabel: '换一个文件',
      onConfirm: () => {
        if (!applyRanchBackup(existing)) return
        void finishConnect(picked)
      },
    })
    return
  }
  await finishConnect(picked)
}

/** Re-request permission for the remembered file (menu button). */
export async function resumeDataFile(): Promise<void> {
  if (!handle) {
    await connectDataFile()
    return
  }
  const target = handle
  const permission = await requestPermission(target)
  if (permission !== 'granted') {
    paused = true
    setStatus({ state: 'needs-permission', fileName: target.name })
    showNotice('没有获得数据文件的写入权限')
    return
  }
  await resumeWithHandle()
}

/** Stop auto-saving; browser storage remains intact. */
export function disconnectDataFile(): void {
  handle = null
  paused = false
  writeAgain = false
  window.clearTimeout(saveTimer)
  saveTimer = undefined
  pendingSince = 0
  setStatus({ state: 'idle' })
  void clearStoredHandle().catch(() => undefined)
  showNotice('已停止自动保存；浏览器里的数据仍然保留')
}

/** Wire change tracking and reconnect a remembered data file. */
export function initFileSync(): void {
  if (initialized) return
  initialized = true

  useFieldStore.subscribe((state, previous) => {
    if (state.pens === previous.pens) return
    markRanchChanged()
    scheduleFileSave()
  })

  if (!isFileSyncSupported()) {
    setStatus({ state: 'unsupported' })
    return
  }

  window.addEventListener('pagehide', () => {
    if (handle && !paused) void flushFileSave()
  })

  void restoreStoredHandle()
}
