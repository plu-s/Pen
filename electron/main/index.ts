import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
  screen,
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import {
  IPC_CHANNELS,
  OVERLAY_MAX_BEASTS,
  readChecklistItems,
  type AnimalArchive,
  type AnimalArchivePatch,
  type ArchiveStatePayload,
  type BootstrapPayload,
  type DragPreviewBeast,
  type DragPreviewUpdate,
  type OverlayRemoval,
  type ReminderView,
} from '@shared/protocol'
import {
  ANIMAL_BUBBLE_ITEMS_MAX,
  ANIMAL_ITEM_TEXT_MAX,
  normalizeJournalSize,
  type RanchDocument,
} from '@shared/ranch'
import { RanchRepository } from './ranchRepository'

app.setName('Pen')
app.setAppUserModelId('com.pen.ranch')

/**
 * Installed builds keep data in `%APPDATA%\Pen`; the portable launcher sets
 * PORTABLE_EXECUTABLE_DIR, so the data folder travels next to the exe.
 * PEN_DATA_DIR overrides both for tests/advanced use.
 */
function resolveDataDir(): { dataDir: string; userDataDir: string } {
  const override = process.env.PEN_DATA_DIR
  if (override) return { dataDir: override, userDataDir: override }

  const portableRoot = process.env.PORTABLE_EXECUTABLE_DIR
  if (portableRoot) {
    const dataDir = join(portableRoot, 'PenData')
    return { dataDir, userDataDir: join(dataDir, 'runtime') }
  }

  const dataDir = join(app.getPath('appData'), 'Pen')
  return { dataDir, userDataDir: dataDir }
}

const resolvedDirs = (() => {
  try {
    const dirs = resolveDataDir()
    mkdirSync(dirs.userDataDir, { recursive: true })
    mkdirSync(dirs.dataDir, { recursive: true })
    return dirs
  } catch {
    // A read-only portable location falls back to the normal app data dir.
    const dataDir = join(app.getPath('appData'), 'Pen')
    mkdirSync(dataDir, { recursive: true })
    return { dataDir, userDataDir: dataDir }
  }
})()

app.setPath('userData', resolvedDirs.userDataDir)

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  void start().catch((error) => {
    console.error('Pen failed to start:', error)
    app.quit()
  })
}

let mainWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let repository: RanchRepository
let bootstrap: BootstrapPayload
let overlayReady = false
let currentReminders: ReminderView[] = []
let overlayHideTimer: NodeJS.Timeout | null = null
/** The animal whose modal archive is currently open on the overlay, if any. */
let archiveOpenId: string | null = null
/** Pinned papers on the stage. Each paper is independent. */
const pinnedArchiveIds: string[] = []
/** Latest archive snapshot per open paper, replayed after a stage reload. */
const archiveStates = new Map<string, ArchiveStatePayload>()
/** The beast currently carried out of the app window, if any. */
let dragPreview: DragPreviewBeast | null = null

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
    },
  },
])

const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "font-src 'self' data:",
  "connect-src 'self'",
].join('; ')

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
}

function rendererDir(): string {
  return join(__dirname, '../renderer')
}

async function serveRenderer(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url)
    let pathname = decodeURIComponent(url.pathname)
    if (!pathname || pathname === '/') pathname = '/index.html'
    const root = normalize(rendererDir() + sep)
    const filePath = normalize(join(rendererDir(), pathname))
    if (!filePath.startsWith(root)) {
      return new Response('Not found', { status: 404 })
    }
    const body = await readFile(filePath)
    const type =
      MIME_TYPES[extname(filePath).toLowerCase()] ??
      'application/octet-stream'
    const isHashedAsset = filePath.includes(`${sep}assets${sep}`)
    return new Response(body, {
      headers: {
        'content-type': type,
        'content-security-policy': CONTENT_SECURITY_POLICY,
        'cache-control': isHashedAsset
          ? 'public, max-age=31536000, immutable'
          : 'no-cache',
        'x-content-type-options': 'nosniff',
      },
    })
  } catch {
    return new Response('Not found', { status: 404 })
  }
}

function isTrustedUrl(url: string): boolean {
  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) return url.startsWith(devUrl)
  return url.startsWith('app://pen/')
}

function sanitizeReminderList(value: unknown): ReminderView[] {
  if (!Array.isArray(value)) return []
  const views: ReminderView[] = []
  const seen = new Set<string>()
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const item = raw as Record<string, unknown>
    if (
      typeof item.key !== 'string' ||
      typeof item.penId !== 'string' ||
      typeof item.animalId !== 'string' ||
      typeof item.at !== 'number' ||
      !Number.isFinite(item.at) ||
      typeof item.title !== 'string' ||
      (item.kind !== 'cow' && item.kind !== 'horse') ||
      typeof item.seed !== 'number' ||
      !Number.isFinite(item.seed) ||
      typeof item.temper !== 'number' ||
      !Number.isFinite(item.temper)
    ) {
      continue
    }
    if (seen.has(item.key)) continue
    seen.add(item.key)
    // A released beast may quote unfinished rows. Unknown or malformed
    // entries are skipped rather than rejecting the whole snapshot; the list
    // is capped so one animal cannot bloat every overlay update.
    const bubbleItems: string[] = []
    if (Array.isArray(item.bubbleItems)) {
      for (const entry of item.bubbleItems) {
        if (typeof entry !== 'string') continue
        const text = entry.slice(0, ANIMAL_ITEM_TEXT_MAX).trim()
        if (text === '') continue
        bubbleItems.push(text)
        if (bubbleItems.length >= ANIMAL_BUBBLE_ITEMS_MAX) break
      }
    }
    const view: ReminderView = {
      key: item.key,
      penId: item.penId,
      animalId: item.animalId,
      at: Math.round(item.at),
      title: item.title.slice(0, 200),
      kind: item.kind,
      seed: item.seed,
      temper: Math.max(0, Math.min(1, item.temper)),
      grazing: item.grazing === true,
      mute: item.mute === true,
      bubbleItems,
    }
    if (item.spawn && typeof item.spawn === 'object') {
      const spawn = item.spawn as Record<string, unknown>
      if (
        typeof spawn.x === 'number' &&
        Number.isFinite(spawn.x) &&
        typeof spawn.y === 'number' &&
        Number.isFinite(spawn.y)
      ) {
        view.spawn = { x: spawn.x, y: spawn.y }
      }
    }
    views.push(view)
  }

  // Due reminders always occupy a slot; grazing animals only fill what is
  // left. The renderer applies the same rule before hiding pasture animals,
  // so a beast is never hidden in the pasture without being drawn here.
  const list = views.filter((view) => !view.grazing)
  for (const view of views) {
    if (!view.grazing) continue
    if (list.length >= OVERLAY_MAX_BEASTS) break
    list.push(view)
  }
  return list
}

function sanitizeRemoval(value: unknown): OverlayRemoval | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.penId !== 'string' ||
    typeof item.animalId !== 'string' ||
    typeof item.at !== 'number' ||
    !Number.isFinite(item.at) ||
    typeof item.grazing !== 'boolean'
  ) {
    return null
  }
  return {
    penId: item.penId,
    animalId: item.animalId,
    at: Math.round(item.at),
    grazing: item.grazing,
  }
}

function readAnimalId(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.animalId !== 'string' ||
    item.animalId.length === 0 ||
    item.animalId.length > 200
  ) {
    return null
  }
  return item.animalId
}

function sanitizeArchivePatch(value: unknown): AnimalArchivePatch | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const source = value as Record<string, unknown>
  const patch: AnimalArchivePatch = {}
  let any = false
  if ('title' in source) {
    if (typeof source.title !== 'string') return null
    patch.title = source.title.slice(0, 200)
    any = true
  }
  if ('items' in source) {
    const items = readChecklistItems(source.items)
    if (!items) return null
    patch.items = items
    any = true
  }
  if ('reminderAt' in source) {
    const at = source.reminderAt
    if (
      at !== null &&
      (typeof at !== 'number' ||
        !Number.isFinite(at) ||
        at <= 0 ||
        at > 253_402_300_799_000)
    ) {
      return null
    }
    patch.reminderAt = at === null ? null : Math.round(at)
    any = true
  }
  if ('journalSize' in source) {
    if (source.journalSize === null) {
      patch.journalSize = null
    } else {
      const size = normalizeJournalSize(source.journalSize)
      if (!size) return null
      patch.journalSize = size
    }
    any = true
  }
  return any ? patch : null
}

function sanitizeArchiveState(value: unknown): ArchiveStatePayload | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (typeof item.animalId !== 'string' || item.animalId.length === 0) {
    return null
  }
  if (
    typeof item.ackedSeq !== 'number' ||
    !Number.isInteger(item.ackedSeq) ||
    item.ackedSeq < 0
  ) {
    return null
  }
  if (item.archive === null) {
    return { animalId: item.animalId, ackedSeq: item.ackedSeq, archive: null }
  }
  if (!item.archive || typeof item.archive !== 'object') return null
  const raw = item.archive as Record<string, unknown>
  const items = readChecklistItems(raw.items)
  if (
    !items ||
    raw.animalId !== item.animalId ||
    typeof raw.animalId !== 'string' ||
    typeof raw.penId !== 'string' ||
    typeof raw.penName !== 'string' ||
    typeof raw.title !== 'string' ||
    (raw.kind !== 'cow' && raw.kind !== 'horse') ||
    typeof raw.seed !== 'number' ||
    !Number.isFinite(raw.seed) ||
    (raw.reminderAt !== null &&
      (typeof raw.reminderAt !== 'number' ||
        !Number.isFinite(raw.reminderAt))) ||
    typeof raw.temper !== 'number' ||
    !Number.isFinite(raw.temper) ||
    typeof raw.createdAt !== 'number' ||
    !Number.isFinite(raw.createdAt) ||
    typeof raw.updatedAt !== 'number' ||
    !Number.isFinite(raw.updatedAt) ||
    typeof raw.done !== 'boolean' ||
    typeof raw.draft !== 'boolean'
  ) {
    return null
  }
  const journalSize =
    raw.journalSize === undefined
      ? null
      : normalizeJournalSize(raw.journalSize)
  const archive: AnimalArchive = {
    animalId: raw.animalId,
    penId: raw.penId,
    penName: raw.penName.slice(0, 200),
    title: raw.title.slice(0, 200),
    items,
    kind: raw.kind,
    seed: raw.seed,
    reminderAt:
      raw.reminderAt === null ? null : Math.round(raw.reminderAt),
    temper: Math.max(0, Math.min(1, raw.temper)),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    done: raw.done,
    journalSize,
    draft: raw.draft,
  }
  return { animalId: item.animalId, ackedSeq: item.ackedSeq, archive }
}

function sanitizeDragPreview(value: unknown): DragPreviewUpdate | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (item.active === false) return { active: false }
  if (item.active !== true) return null
  if (
    typeof item.animalId !== 'string' ||
    item.animalId.length === 0 ||
    item.animalId.length > 200 ||
    (item.kind !== 'cow' && item.kind !== 'horse') ||
    typeof item.seed !== 'number' ||
    !Number.isFinite(item.seed) ||
    typeof item.temper !== 'number' ||
    !Number.isFinite(item.temper) ||
    typeof item.done !== 'boolean' ||
    typeof item.width !== 'number' ||
    !Number.isFinite(item.width) ||
    typeof item.height !== 'number' ||
    !Number.isFinite(item.height) ||
    (item.facing !== 1 && item.facing !== -1) ||
    typeof item.x !== 'number' ||
    !Number.isFinite(item.x) ||
    typeof item.y !== 'number' ||
    !Number.isFinite(item.y) ||
    typeof item.outside !== 'boolean'
  ) {
    return null
  }
  return {
    active: true,
    animalId: item.animalId,
    kind: item.kind,
    seed: item.seed,
    temper: Math.max(0, Math.min(1, item.temper)),
    done: item.done,
    width: Math.max(16, Math.min(2000, item.width)),
    height: Math.max(12, Math.min(1600, item.height)),
    facing: item.facing,
    x: item.x,
    y: item.y,
    outside: item.outside,
  }
}

/** Every paper the stage is currently drawing (modal first, then pins). */
function openArchiveIds(): string[] {
  const ids = new Set<string>()
  if (archiveOpenId !== null) ids.add(archiveOpenId)
  for (const animalId of pinnedArchiveIds) ids.add(animalId)
  return [...ids]
}

function isArchiveOpen(animalId: string): boolean {
  return archiveOpenId === animalId || pinnedArchiveIds.includes(animalId)
}

/** Whether the stage must stay alive for something other than the herd. */
function hasStageOccupants(): boolean {
  return (
    currentReminders.length > 0 ||
    archiveOpenId !== null ||
    pinnedArchiveIds.length > 0 ||
    dragPreview !== null
  )
}

function notifyArchiveOpened(animalId: string): void {
  sendToMain(IPC_CHANNELS.archiveOpened, { animalId })
}

function notifyArchivePinned(animalId: string): void {
  sendToMain(IPC_CHANNELS.archivePinned, { animalId })
}

function notifyArchiveClosed(animalId: string): void {
  sendToMain(IPC_CHANNELS.archiveClosed, { animalId })
}

function sendPinnedArchives(): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return
  overlayWindow.webContents.send(
    IPC_CHANNELS.overlayPinnedArchives,
    pinnedArchiveIds,
  )
}

/** Forget one paper's cached echo and tell the pasture renderer it is gone. */
function forgetArchive(animalId: string): void {
  archiveStates.delete(animalId)
  notifyArchiveClosed(animalId)
}

/** Drop every open paper (stage reload / teardown). */
function closeAllScreenArchives(): void {
  const ids = openArchiveIds()
  archiveOpenId = null
  pinnedArchiveIds.length = 0
  archiveStates.clear()
  for (const animalId of ids) notifyArchiveClosed(animalId)
  sendPinnedArchives()
}

/** Give the stage back to the desktop: no focus, no clicks. */
function restoreOverlayPassive(): void {
  const win = overlayWindow
  if (!win || win.isDestroyed()) return
  win.blur()
  win.setFocusable(false)
  win.setIgnoreMouseEvents(true, { forward: true })
}

/**
 * A transparent, always-on-top stage. It starts non-focusable and is shown
 * with showInactive(), so reminders never bring the pasture window forward or
 * steal the keyboard. Opening an animal's archive on the stage is the one
 * exception: that session temporarily makes the window focusable so the
 * paper can be edited in place.
 *
 * The stage is single-use per show cycle: it is created on demand, shown only
 * once its page has finished loading, and destroyed after the last beast has
 * faded and no archive is open. A hidden window is therefore either still
 * loading or already gone — never a hide() + showInactive() transition, which
 * on Windows would stop mouse clicks from reaching the renderer.
 */
function createOverlayWindow(): void {
  if (overlayWindow && !overlayWindow.isDestroyed()) return

  overlayReady = false
  const win = new BrowserWindow({
    // Size and place the stage before the page ever lays out. Creating it at
    // Electron's default 800×600 and moving it later would let the renderer
    // compute the "screen centre" from the default size — on a 1920×1080
    // display that lands the first beast near the top-left corner.
    ...overlayWindowBounds(),
    show: false,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    skipTaskbar: true,
    focusable: false,
    alwaysOnTop: true,
    title: 'Pen Reminder',
    webPreferences: {
      preload: join(__dirname, '../preload/overlay.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      backgroundThrottling: false,
    },
  })
  overlayWindow = win

  win.setAlwaysOnTop(true, 'floating')
  // Keep the stage click-through, but ask Chromium to forward pointer moves
  // so the renderer can decide when a beast or bubble becomes interactive.
  win.setIgnoreMouseEvents(true, { forward: true })
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })
  // A first load may already have pinned papers registered before the page
  // existed; only a reload invalidates a page's open papers.
  let loadedOnce = false
  win.webContents.on('did-start-loading', () => {
    if (overlayWindow !== win) return
    overlayReady = false
    // A page (re)load starts with its click-through mirror reset; make the
    // main process match so a reload can never leave the stage capturing
    // clicks meant for the desktop. Any on-screen archive died with the page.
    if (loadedOnce) closeAllScreenArchives()
    win.setFocusable(false)
    win.setIgnoreMouseEvents(true, { forward: true })
  })
  win.webContents.on('did-finish-load', () => {
    if (overlayWindow !== win) return
    overlayReady = true
    loadedOnce = true
    // Papers can be pinned before the stage finishes loading (the pasture
    // asked for one). Restore their focusability and ask the pasture
    // renderer for a fresh echo of every open paper.
    win.setFocusable(
      archiveOpenId !== null || pinnedArchiveIds.length > 0,
    )
    // Replay archive data before the pinned list: the overlay preload
    // buffers it, so a pinned paper can paint its content on the first frame.
    for (const animalId of openArchiveIds()) {
      const state = archiveStates.get(animalId)
      if (state) sendOverlayArchiveState(state)
      notifyArchiveOpened(animalId)
    }
    sendPinnedArchives()
    sendOverlayState()
    sendOverlayDragPreview()
    const previewOutside = dragPreview?.outside === true
    if (
      currentReminders.length === 0 &&
      !previewOutside &&
      pinnedArchiveIds.length === 0
    ) {
      // A visible page with nothing left to draw (a reloaded stage without a
      // herd) should not linger as an invisible click-through window. A
      // hidden one is kept warm for a drag that may be starting.
      if (win.isVisible()) scheduleOverlayTeardown()
      return
    }
    if (win.isVisible()) {
      win.setIgnoreMouseEvents(true, { forward: true })
      return
    }
    // Never flash an empty stage while the page is still loading: present it
    // only once it can actually draw the reminder set or the carried beast.
    presentOverlayWindow(win)
  })
  win.on('closed', () => {
    if (overlayWindow !== win) return
    overlayWindow = null
    overlayReady = false
    dragPreview = null
    closeAllScreenArchives()
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void win.loadURL(`${devUrl}/overlay.html`)
  } else {
    void win.loadURL('app://pen/overlay.html')
  }
}

function sendOverlayState(): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return
  overlayWindow.webContents.send(
    IPC_CHANNELS.overlayState,
    currentReminders,
  )
}

function overlayWindowBounds(): {
  x: number
  y: number
  width: number
  height: number
} {
  // Follow the monitor the user is actually on, not necessarily the one
  // the pasture window was last using.
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
  const { x, y, width, height } = display.workArea
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  }
}

/** Show a loaded stage on the cursor's display, without activating it. */
function presentOverlayWindow(win: BrowserWindow): void {
  // The bounds were chosen when the window was created; moving it here would
  // race the renderer's first layout and re-introduce off-centre landings.
  win.setAlwaysOnTop(true, 'floating')
  win.setIgnoreMouseEvents(true, { forward: true })
  win.showInactive()
}

/** Send to the pasture renderer only while it can still receive messages. */
function sendToMain(channel: string, ...args: unknown[]): void {
  const win = mainWindow
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send(channel, ...args)
}

/** End a show cycle; hidden stages are never reused. */
function destroyOverlayWindow(): void {
  const win = overlayWindow
  overlayWindow = null
  overlayReady = false
  // A carried beast cannot outlive the stage it is drawn on; forgetting it
  // here would pin the next stage with a ghost preview forever.
  dragPreview = null
  closeAllScreenArchives()
  if (win && !win.isDestroyed()) win.destroy()
}

/**
 * Drop a stale carried-beast state. The renderer streams the preview only
 * while it is alive: a reload, a crash, or the main window closing mid-drag
 * means the ending `{active:false}` never arrives, and without this reset
 * the frozen preview would block every later teardown.
 */
function clearDragPreview(): void {
  if (!dragPreview) return
  dragPreview = null
  sendOverlayDragPreview()
  if (!hasStageOccupants()) scheduleOverlayTeardown()
}

/** Give the stage a moment to fade the last beast, then end the cycle. */
function scheduleOverlayTeardown(): void {
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }
  overlayHideTimer = setTimeout(() => {
    overlayHideTimer = null
    if (hasStageOccupants()) return
    destroyOverlayWindow()
  }, 320)
}

function showOverlayWindow(): void {
  if (!overlayWindow || overlayWindow.isDestroyed()) createOverlayWindow()
  const win = overlayWindow
  if (!win) return
  // Already on screen: the renderer owns click-through, and re-positioning
  // the stage on every snapshot would make it jump between monitors.
  if (win.isVisible()) return
  // Still loading: did-finish-load presents the stage once it is drawable.
  if (!overlayReady) return
  presentOverlayWindow(win)
}

/**
 * Open an animal's archive on the stage. This never touches the pasture
 * window: the paper is rendered by the overlay itself, directly on screen.
 * If that animal is already pinned, its paper is raised to the front
 * instead of creating a second modal copy.
 */
function openOverlayArchive(animalId: string): void {
  const win = overlayWindow
  if (!win || win.isDestroyed() || !overlayReady) return
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }
  // A pinned paper already owns this animal; keep it where the user put it.
  if (pinnedArchiveIds.includes(animalId)) {
    win.setFocusable(true)
    if (!win.isVisible()) presentOverlayWindow(win)
    win.focus()
    return
  }
  if (archiveOpenId !== null && archiveOpenId !== animalId) {
    forgetArchive(archiveOpenId)
  }
  archiveOpenId = animalId
  win.setFocusable(true)
  if (!win.isVisible()) presentOverlayWindow(win)
  win.focus()
  notifyArchiveOpened(animalId)
}

function closeOverlayArchive(): void {
  if (archiveOpenId === null) return
  const animalId = archiveOpenId
  archiveOpenId = null
  forgetArchive(animalId)
  // Pinned papers keep the stage focusable; the last one leaving puts the
  // stage back to sleep.
  if (pinnedArchiveIds.length === 0) restoreOverlayPassive()
  if (!hasStageOccupants()) scheduleOverlayTeardown()
}

/**
 * Pin a paper to the stage. Pinning absorbs a modal paper with the same
 * animal and otherwise leaves any other papers where they are. `focus` is
 * false when the request comes from the pasture: the user keeps typing there
 * and can click the floating paper when they want it.
 */
function pinOverlayArchive(
  animalId: string,
  focus: boolean,
  initialArchive?: AnimalArchive | null,
): void {
  const index = pinnedArchiveIds.indexOf(animalId)
  if (index >= 0) pinnedArchiveIds.splice(index, 1)
  pinnedArchiveIds.push(animalId)
  notifyArchivePinned(animalId)
  if (archiveOpenId === animalId) archiveOpenId = null
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }
  // The pasture can hand over the paper's current contents with the pin, so
  // the first pinned frame is already complete (no "loading" blink).
  if (initialArchive !== undefined) {
    const state: ArchiveStatePayload = {
      animalId,
      ackedSeq: 0,
      archive: initialArchive,
    }
    archiveStates.set(animalId, state)
    sendOverlayArchiveState(state)
  }
  if (!overlayWindow || overlayWindow.isDestroyed()) createOverlayWindow()
  const win = overlayWindow
  if (!win) return
  win.setFocusable(true)
  notifyArchiveOpened(animalId)
  if (!overlayReady) return // did-finish-load presents and replays the state
  const cached = archiveStates.get(animalId)
  if (cached) sendOverlayArchiveState(cached)
  sendPinnedArchives()
  if (!win.isVisible()) presentOverlayWindow(win)
  if (focus) win.focus()
}

function unpinOverlayArchive(animalId: string): void {
  const index = pinnedArchiveIds.indexOf(animalId)
  if (index < 0) return
  pinnedArchiveIds.splice(index, 1)
  sendPinnedArchives()
  forgetArchive(animalId)
  if (pinnedArchiveIds.length === 0 && archiveOpenId === null) {
    // Unpinning to a modal is two IPC messages (unpin, then open). Give the
    // open a moment to arrive before dropping focus and click-through, so
    // the paper never blinks through a passive stage.
    setTimeout(() => {
      if (pinnedArchiveIds.length === 0 && archiveOpenId === null) {
        restoreOverlayPassive()
      }
    }, 30)
  }
  if (!hasStageOccupants()) scheduleOverlayTeardown()
}

function sendOverlayDragPreview(): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return
  overlayWindow.webContents.send(
    IPC_CHANNELS.overlayDragPreview,
    dragPreview ?? { active: false },
  )
}

/**
 * Move the stage to the display the carried beast is on. The stage is pinned
 * to one display for a whole reminder round, but a drag out of the app window
 * must follow the pointer across displays — otherwise the preview is clipped
 * by the old display's bounds and the beast would land on the wrong screen.
 * An open on-screen archive is never moved: the paper stays under the user's
 * hands while it is being edited.
 */
function ensureOverlayOnDisplay(x: number, y: number): void {
  const win = overlayWindow
  if (
    !win ||
    win.isDestroyed() ||
    archiveOpenId !== null ||
    pinnedArchiveIds.length > 0
  ) {
    return
  }
  const target = screen.getDisplayNearestPoint({ x, y })
  const current = screen.getDisplayMatching(win.getBounds())
  if (target.id === current.id) return
  const { x: nextX, y: nextY, width, height } = target.workArea
  win.setBounds({
    x: Math.round(nextX),
    y: Math.round(nextY),
    width: Math.round(width),
    height: Math.round(height),
  })
}

/**
 * Keep a carried beast visible after it leaves the app window: warm the
 * overlay at drag start, then show it and stream the beast while the pointer
 * is outside. The overlay never takes focus, so the drag keeps going.
 */
function applyDragPreview(update: DragPreviewUpdate): void {
  if (!update.active) {
    dragPreview = null
    sendOverlayDragPreview()
    if (!hasStageOccupants()) scheduleOverlayTeardown()
    return
  }
  dragPreview = update
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }
  if (!overlayWindow || overlayWindow.isDestroyed()) createOverlayWindow()
  if (overlayReady) {
    if (update.outside) ensureOverlayOnDisplay(update.x, update.y)
    sendOverlayDragPreview()
    if (update.outside) showOverlayWindow()
  }
}

function sendOverlayArchiveState(state: ArchiveStatePayload): void {
  if (!overlayWindow || overlayWindow.isDestroyed() || !overlayReady) return
  overlayWindow.webContents.send(
    IPC_CHANNELS.overlayArchiveState,
    state,
  )
}

function applyReminderState(list: ReminderView[]): void {
  currentReminders = list
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }

  if (list.length === 0) {
    sendOverlayState()
    // An open or pinned paper or a carried beast outlives the herd; the
    // stage is torn down when they finish (or when another snapshot arrives).
    if (
      archiveOpenId !== null ||
      pinnedArchiveIds.length > 0 ||
      dragPreview !== null
    ) {
      return
    }
    scheduleOverlayTeardown()
    return
  }

  showOverlayWindow()
  sendOverlayState()
}

function registerIpc(): void {
  ipcMain.on(IPC_CHANNELS.bootstrap, (event) => {
    event.returnValue = bootstrap
  })

  ipcMain.handle(IPC_CHANNELS.save, async (event, document: unknown) => {
    const sender = event.senderFrame?.url ?? ''
    if (!isTrustedUrl(sender)) throw new Error('Forbidden sender')
    if (!document || typeof document !== 'object') {
      throw new Error('Invalid document')
    }
    return repository.save(document as RanchDocument)
  })

  ipcMain.on(
    IPC_CHANNELS.saveSync,
    (event, document: unknown) => {
      const sender = event.senderFrame?.url ?? ''
      if (!isTrustedUrl(sender) || !document || typeof document !== 'object') {
        event.returnValue = { ok: false }
        return
      }
      try {
        repository.saveSync(document as RanchDocument)
        event.returnValue = { ok: true }
      } catch {
        event.returnValue = { ok: false }
      }
    },
  )

  ipcMain.on(IPC_CHANNELS.reminderState, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    applyReminderState(sanitizeReminderList(value))
  })

  ipcMain.on(IPC_CHANNELS.overlayRemoval, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const removal = sanitizeRemoval(value)
    if (!removal) return
    sendToMain(IPC_CHANNELS.overlayRemoved, removal)
  })

  ipcMain.on(IPC_CHANNELS.overlayInteractive, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const win = overlayWindow
    if (!win || win.isDestroyed()) return
    win.setIgnoreMouseEvents(value !== true, { forward: true })
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveOpen, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const animalId = readAnimalId(value)
    if (!animalId) return
    openOverlayArchive(animalId)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveClose, (event) => {
    if (event.sender !== overlayWindow?.webContents) return
    closeOverlayArchive()
  })

  ipcMain.on(IPC_CHANNELS.overlayArchivePin, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const animalId = readAnimalId(value)
    if (!animalId || archiveOpenId !== animalId) return
    pinOverlayArchive(animalId, true)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveUnpin, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const animalId = readAnimalId(value)
    if (!animalId) return
    unpinOverlayArchive(animalId)
  })

  ipcMain.on(IPC_CHANNELS.pinArchive, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    const request = readPinArchive(value)
    if (!request) return
    pinOverlayArchive(request.animalId, false, request.archive)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveEdit, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const request = readArchiveEdit(value)
    if (!request || !isArchiveOpen(request.animalId)) return
    sendToMain(IPC_CHANNELS.archiveEditRequest, request)
  })

  ipcMain.on(IPC_CHANNELS.archiveState, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    const state = sanitizeArchiveState(value)
    if (!state || !isArchiveOpen(state.animalId)) return
    archiveStates.set(state.animalId, state)
    sendOverlayArchiveState(state)
  })

  ipcMain.on(IPC_CHANNELS.dragPreview, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    const update = sanitizeDragPreview(value)
    if (!update) return
    applyDragPreview(update)
  })
}

function readArchiveEdit(value: unknown): {
  animalId: string
  seq: number
  patch: AnimalArchivePatch
} | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const animalId = readAnimalId(value)
  if (!animalId) return null
  if (
    typeof item.seq !== 'number' ||
    !Number.isInteger(item.seq) ||
    item.seq < 1
  ) {
    return null
  }
  const patch = sanitizeArchivePatch(item.patch)
  return patch ? { animalId, seq: item.seq, patch } : null
}

/**
 * A pin request from the pasture. It optionally carries the paper's current
 * contents so the pinned copy renders on its first frame instead of waiting
 * for the archive bridge echo.
 */
function readPinArchive(value: unknown): {
  animalId: string
  archive?: AnimalArchive | null
} | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  const animalId = readAnimalId(value)
  if (!animalId) return null
  if (!('archive' in item) || item.archive === undefined) {
    return { animalId }
  }
  const state = sanitizeArchiveState({
    animalId,
    ackedSeq: 0,
    archive: item.archive,
  })
  if (!state) return null
  return { animalId, archive: state.archive }
}

/** Height of the native caption buttons overlaid on the pasture. */
const TITLEBAR_HEIGHT = 32

function createWindow(): void {
  const isMac = process.platform === 'darwin'
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#98ab6c',
    title: 'Pen · 牛马圈',
    autoHideMenuBar: true,
    // Windows keeps the full-bleed pasture with native caption buttons
    // floating over it. macOS uses a normal title bar so the traffic lights
    // do not cover the top-left "back to pasture" sign.
    titleBarStyle: isMac ? 'default' : 'hidden',
    ...(isMac
      ? {}
      : {
          titleBarOverlay: {
            // Transparent so the pasture texture continues behind the buttons.
            color: '#00000000',
            symbolColor: '#313d24',
            height: TITLEBAR_HEIGHT,
          },
        }),
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // The renderer owns the reminder clock; keep it accurate while the
      // window is minimised or hidden.
      backgroundThrottling: false,
      // A reminder can fire before the user has clicked anything.
      autoplayPolicy: 'no-user-gesture-required',
    },
  })

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })

  // A mid-drag reload or renderer crash means the ending `{active:false}`
  // never arrives; forget the preview so it cannot pin the stage open or
  // reappear as a ghost on the next stage.
  mainWindow.webContents.on('did-start-loading', () => {
    clearDragPreview()
  })
  mainWindow.webContents.on('render-process-gone', () => {
    clearDragPreview()
  })

  mainWindow.on('closed', () => {
    if (overlayHideTimer) {
      clearTimeout(overlayHideTimer)
      overlayHideTimer = null
    }
    destroyOverlayWindow()
    mainWindow = null
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void mainWindow.loadURL(devUrl)
  } else {
    void mainWindow.loadURL('app://pen/index.html')
  }
}

async function start(): Promise<void> {
  await app.whenReady()

  if (!process.env.ELECTRON_RENDERER_URL && !existsSync(rendererDir())) {
    throw new Error('Renderer build missing: run `npm run build` first')
  }

  protocol.handle('app', serveRenderer)

  repository = new RanchRepository(resolvedDirs.dataDir)
  bootstrap = await repository.initialize()

  registerIpc()

  // Windows hides the application menu (the window has its own controls).
  // macOS keeps the standard menu so Cmd+Q / Cmd+C / Cmd+V keep working.
  if (app.isPackaged && process.platform !== 'darwin') {
    Menu.setApplicationMenu(null)
  }

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })

  app.on('second-instance', () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.on('before-quit', () => {
    repository.flushSync()
  })
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
