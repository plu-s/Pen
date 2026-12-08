import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
  screen,
  type Display,
  type WebContents,
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import {
  IPC_CHANNELS,
  OVERLAY_MAX_BEASTS,
  readAnimalArchivePatch,
  readChecklistItems,
  type AnimalArchive,
  type AnimalArchivePatch,
  type ArchiveStatePayload,
  type BootstrapPayload,
  type CarriedBeastPose,
  type CarryDrop,
  type CarryDropResult,
  type DragPreviewBeast,
  type DragPreviewUpdate,
  type OverlayRemoval,
  type OverlayStageInfo,
  type ReminderView,
} from '@shared/protocol'
import {
  DRAG_OUT_EDGE_PX,
  nearestDisplay,
  resolveBeastDrop,
  stageOuterEdges,
} from '@shared/displays'
import {
  ANIMAL_BUBBLE_ITEMS_MAX,
  ANIMAL_ITEM_TEXT_MAX,
  JOURNAL_OPACITY_DEFAULT,
  normalizeJournalOpacity,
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
let repository: RanchRepository
let bootstrap: BootstrapPayload

/**
 * One transparent stage per display. Stages are created on demand and owned
 * by the round that gives them something to draw: each beast, pinned paper
 * and modal archive belongs to exactly one display's stage. This is what lets
 * a herd stand on several monitors at once and a dragged beast cross a screen
 * boundary instead of being thrown off the stage.
 */
interface OverlayStage {
  win: BrowserWindow
  displayId: number
  ready: boolean
  hideTimer: NodeJS.Timeout | null
  /**
   * The renderer's latest hit-test intent: true when the pointer is over
   * something that should receive clicks on this stage. The main process
   * combines it with the Ctrl-through gate when arming the window.
   */
  interactive: boolean
  /** A paper/beast gesture owns the pointer; Ctrl must not steal it. */
  busy: boolean
}

const overlayStages = new Map<number, OverlayStage>()
let currentReminders: ReminderView[] = []
/**
 * The pasture's mute switch. Screen stages obey it, but it is independent of
 * whether the pasture window is minimised. Initialised from the persisted
 * document so a stage can be silent from its very first frame.
 */
let soundEnabled = true
/**
 * Whether Ctrl is currently held. While it is, stages that carry pinned
 * papers yield the pointer so clicks land on the window below the paper.
 * This is a transient observation, never persisted.
 */
let controlThrough = false
/** The animal whose modal archive is currently open, and its stage display. */
let archiveOpenId: string | null = null
let archiveOpenDisplayId: number | null = null
/** Pinned papers on the stages. Each paper is independent. */
const pinnedArchiveIds: string[] = []
const pinnedArchiveDisplay = new Map<string, number>()
/** Latest archive snapshot per open paper, replayed after a stage reload. */
const archiveStates = new Map<string, ArchiveStatePayload>()
/** The beast currently carried out of the app window, if any. */
let dragPreview: DragPreviewBeast | null = null
/** The beast a stage is carrying between displays, with screen-space pose. */
let carriedBeast: CarriedBeastPose | null = null
let carriedSourceDisplayId: number | null = null
/** Which display each on-screen beast lives on. */
const beastDisplay = new Map<string, number>()
/** Last landing point per beast, for cross-stage handoff and rescue. */
const spawnOverrides = new Map<string, { x: number; y: number }>()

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
  // A paper archived by an older build has no opacity field; such papers are
  // fully opaque, which is also the fresh default.
  const journalOpacity =
    raw.journalOpacity === undefined
      ? JOURNAL_OPACITY_DEFAULT
      : normalizeJournalOpacity(raw.journalOpacity)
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
    journalOpacity,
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

/* -------------------------------------------------------------------------
 * Screen stages: one transparent window per display
 * ---------------------------------------------------------------------- */

function stageBounds(display: Display): {
  x: number
  y: number
  width: number
  height: number
} {
  const { x, y, width, height } = display.workArea
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.round(width),
    height: Math.round(height),
  }
}

/**
 * Windows can re-add a taskbar button for a frameless window when it is
 * shown or focused, even with `skipTaskbar: true` at construction time. The
 * reminder stage must never look like a second app window, so re-assert the
 * shell state whenever it becomes visible or takes focus.
 */
function keepStageOffTaskbar(win: BrowserWindow): void {
  if (process.platform === 'darwin' || win.isDestroyed()) return
  win.setSkipTaskbar(true)
}

function displayForPoint(x: number, y: number): Display {
  const displays = screen.getAllDisplays()
  return (
    nearestDisplay(displays, { x, y }) ??
    screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) })
  )
}

function cursorDisplay(): Display {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
}

function displayExists(displayId: number): boolean {
  return screen.getAllDisplays().some((display) => display.id === displayId)
}

function stageInfoFor(display: Display): OverlayStageInfo {
  const bounds = { ...display.bounds }
  const others = screen
    .getAllDisplays()
    .filter((other) => other.id !== display.id)
    .map((other) => ({ ...other.bounds }))
  return { bounds, outerEdges: stageOuterEdges(bounds, others) }
}

function stageOfSender(sender: WebContents): OverlayStage | null {
  for (const stage of overlayStages.values()) {
    if (stage.win.webContents === sender) return stage
  }
  return null
}

function stageIsAlive(stage: OverlayStage): boolean {
  return overlayStages.get(stage.displayId) === stage && !stage.win.isDestroyed()
}

function stageArchiveIds(displayId: number): string[] {
  const ids = new Set<string>()
  if (archiveOpenId !== null && archiveOpenDisplayId === displayId) {
    ids.add(archiveOpenId)
  }
  for (const animalId of pinnedArchiveIds) {
    if (pinnedArchiveDisplay.get(animalId) === displayId) ids.add(animalId)
  }
  return [...ids]
}

function pinnedIdsOn(displayId: number): string[] {
  return pinnedArchiveIds.filter(
    (animalId) => pinnedArchiveDisplay.get(animalId) === displayId,
  )
}

/** Send to the pasture renderer only while it can still receive messages. */
function sendToMain(channel: string, ...args: unknown[]): void {
  const win = mainWindow
  if (!win || win.isDestroyed() || win.webContents.isDestroyed()) return
  win.webContents.send(channel, ...args)
}

function sendStageReminders(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  const views: ReminderView[] = []
  for (const view of currentReminders) {
    if (beastDisplay.get(view.key) !== stage.displayId) continue
    const spawn = spawnOverrides.get(view.key)
    views.push(spawn ? { ...view, spawn } : view)
  }
  stage.win.webContents.send(IPC_CHANNELS.overlayState, views)
}

function sendStagePinned(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(
    IPC_CHANNELS.overlayPinnedArchives,
    pinnedIdsOn(stage.displayId),
  )
}

function sendStageInfo(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  const display = screen
    .getAllDisplays()
    .find((entry) => entry.id === stage.displayId)
  if (!display) return
  stage.win.webContents.send(
    IPC_CHANNELS.overlayStageInfo,
    stageInfoFor(display),
  )
}

function sendStageSound(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(IPC_CHANNELS.overlaySoundState, soundEnabled)
}

function sendStageControlThrough(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(
    IPC_CHANNELS.overlayControlState,
    controlThrough,
  )
}

function sendStageDragPreview(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(
    IPC_CHANNELS.overlayDragPreview,
    dragPreview ?? { active: false },
  )
}

function broadcastStageDragPreview(): void {
  for (const stage of overlayStages.values()) sendStageDragPreview(stage)
}

function sendStageCarry(stage: OverlayStage): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(IPC_CHANNELS.overlayCarryState, carriedBeast)
}

function broadcastCarry(except: OverlayStage | null): void {
  for (const stage of overlayStages.values()) {
    if (stage === except) continue
    sendStageCarry(stage)
  }
}

function sendCarryResult(
  stage: OverlayStage,
  result: CarryDropResult,
): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(IPC_CHANNELS.overlayCarryResult, result)
}

/** Close a modal paper a stage opened optimistically. */
function dismissStageArchive(stage: OverlayStage, animalId: string): void {
  if (!stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(IPC_CHANNELS.overlayArchiveDismiss, {
    animalId,
  })
}

function isArchiveOpen(animalId: string): boolean {
  return archiveOpenId === animalId || pinnedArchiveIds.includes(animalId)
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

function sendOverlayArchiveState(state: ArchiveStatePayload): void {
  let displayId: number | null | undefined = pinnedArchiveDisplay.get(
    state.animalId,
  )
  if (archiveOpenId === state.animalId) {
    displayId = archiveOpenDisplayId
  }
  if (displayId === null || displayId === undefined) return
  const stage = overlayStages.get(displayId)
  if (!stage || !stage.ready || stage.win.isDestroyed()) return
  stage.win.webContents.send(IPC_CHANNELS.overlayArchiveState, state)
}

/** Forget one paper's cached echo and tell the pasture renderer it is gone. */
function forgetArchive(animalId: string): void {
  archiveStates.delete(animalId)
  notifyArchiveClosed(animalId)
}

/** Drop every paper that belongs to one stage and report each as closed. */
function clearStagePapers(displayId: number): string[] {
  const closed = new Set<string>()
  if (archiveOpenId !== null && archiveOpenDisplayId === displayId) {
    closed.add(archiveOpenId)
    archiveOpenId = null
    archiveOpenDisplayId = null
  }
  for (let index = pinnedArchiveIds.length - 1; index >= 0; index -= 1) {
    const animalId = pinnedArchiveIds[index]
    if (pinnedArchiveDisplay.get(animalId) !== displayId) continue
    pinnedArchiveIds.splice(index, 1)
    pinnedArchiveDisplay.delete(animalId)
    closed.add(animalId)
  }
  for (const animalId of closed) {
    archiveStates.delete(animalId)
    notifyArchiveClosed(animalId)
  }
  // The Ctrl gate depends on whether this display still carries papers and
  // on whether its modal slot is occupied.
  const stage = overlayStages.get(displayId)
  if (stage) applyStageHitTest(stage)
  return [...closed]
}

function closeStageArchives(stage: OverlayStage): void {
  clearStagePapers(stage.displayId)
  if (stage.ready && !stage.win.isDestroyed()) sendStagePinned(stage)
}

/**
 * Whether one stage still has something to draw. A beast carried towards a
 * neighbouring display keeps both the source stage (it owns the pointer
 * capture) and the target stage alive.
 */
function stageHasOccupants(displayId: number): boolean {
  if (archiveOpenId !== null && archiveOpenDisplayId === displayId) {
    return true
  }
  if (
    pinnedArchiveIds.some(
      (animalId) => pinnedArchiveDisplay.get(animalId) === displayId,
    )
  ) {
    return true
  }
  if (
    currentReminders.some(
      (view) => beastDisplay.get(view.key) === displayId,
    )
  ) {
    return true
  }
  if (carriedSourceDisplayId === displayId) return true
  if (
    carriedBeast &&
    displayForPoint(carriedBeast.x, carriedBeast.y).id === displayId
  ) {
    return true
  }
  if (dragPreview?.outside) {
    if (displayForPoint(dragPreview.x, dragPreview.y).id === displayId) {
      return true
    }
  }
  return false
}

/**
 * Whether Ctrl should make this stage yield the pointer to the window below.
 * `setIgnoreMouseEvents` is window-wide, so this is the only way to let a
 * click pass through a pinned paper (and anything drawn above it). No modal
 * may be open on the stage: its full-screen backdrop must keep receiving the
 * click that dismisses it.
 */
function stageCtrlGate(stage: OverlayStage): boolean {
  if (!controlThrough) return false
  if (stage.busy) return false
  if (pinnedIdsOn(stage.displayId).length === 0) return false
  if (archiveOpenId !== null && archiveOpenDisplayId === stage.displayId) {
    return false
  }
  return true
}

/**
 * Arm the stage's pointer hit-testing from the renderer's last hit-test
 * intent plus the Ctrl gate. Keep every setIgnoreMouseEvents call routed
 * through here while papers exist so the two inputs cannot disagree.
 */
function applyStageHitTest(stage: OverlayStage): void {
  if (stage.win.isDestroyed()) return
  const ignore =
    !stage.interactive || stageCtrlGate(stage)
  stage.win.setIgnoreMouseEvents(ignore, { forward: true })
}

/**
 * Record an observed Ctrl state (last writer wins; forwarded mouse moves are
 * the continuous, self-healing source) and re-arm every stage immediately.
 */
function setGlobalControlThrough(value: boolean): void {
  if (value === controlThrough) return
  controlThrough = value
  for (const stage of overlayStages.values()) {
    sendStageControlThrough(stage)
    applyStageHitTest(stage)
  }
}

function presentStage(stage: OverlayStage): void {
  const win = stage.win
  if (win.isDestroyed() || !stage.ready) return
  if (stage.hideTimer) {
    clearTimeout(stage.hideTimer)
    stage.hideTimer = null
  }
  if (win.isVisible()) return
  // Bounds were chosen at creation; moving the window here would race the
  // renderer's first layout and shift the landing spots.
  win.setAlwaysOnTop(true, 'floating')
  // A freshly presented stage starts click-through; the renderer arms it
  // again from the next forwarded pointer move.
  stage.interactive = false
  stage.busy = false
  win.setIgnoreMouseEvents(true, { forward: true })
  win.showInactive()
  keepStageOffTaskbar(win)
}

function restoreStagePassive(stage: OverlayStage): void {
  const win = stage.win
  if (win.isDestroyed()) return
  win.blur()
  win.setFocusable(false)
  stage.interactive = false
  stage.busy = false
  win.setIgnoreMouseEvents(true, { forward: true })
  keepStageOffTaskbar(win)
}

function scheduleStageTeardown(stage: OverlayStage): void {
  if (stage.hideTimer) return
  stage.hideTimer = setTimeout(() => {
    stage.hideTimer = null
    if (!stageIsAlive(stage)) return
    if (stageHasOccupants(stage.displayId)) return
    destroyStage(stage)
  }, 320)
}

function destroyStage(stage: OverlayStage): void {
  if (!stageIsAlive(stage)) return
  overlayStages.delete(stage.displayId)
  if (stage.hideTimer) {
    clearTimeout(stage.hideTimer)
    stage.hideTimer = null
  }
  cleanupStageState(stage.displayId)
  if (!stage.win.isDestroyed()) stage.win.destroy()
}

/**
 * Release everything that belonged to a stage's display. Runs both for a
 * deliberate teardown (before the window is destroyed) and for an unexpected
 * close/crash (from the `closed` handler), exactly once.
 */
function cleanupStageState(displayId: number): void {
  clearStagePapers(displayId)
  if (carriedSourceDisplayId === displayId) {
    carriedBeast = null
    carriedSourceDisplayId = null
    broadcastCarry(null)
  }
  // An unplugged display must not take its herd with it. `rehomeBeasts`
  // no-ops while the app itself is shutting down.
  rehomeBeasts(displayId)
}

function destroyAllStages(): void {
  for (const stage of [...overlayStages.values()]) destroyStage(stage)
}

function reconcileStages(): void {
  for (const stage of [...overlayStages.values()]) {
    if (!stageIsAlive(stage)) continue
    if (stageHasOccupants(stage.displayId)) presentStage(stage)
    else scheduleStageTeardown(stage)
  }
}

function ensureStage(displayId: number): OverlayStage | null {
  const existing = overlayStages.get(displayId)
  if (existing && stageIsAlive(existing)) return existing
  const display = screen
    .getAllDisplays()
    .find((entry) => entry.id === displayId)
  if (!display) return null
  createStage(display)
  return overlayStages.get(display.id) ?? null
}

/**
 * Create the transparent always-on-top stage for one display. The stage is
 * single-use per show cycle: it is created on demand, presented only once its
 * page has loaded, and destroyed when nothing on that display needs it. A
 * hidden stage is therefore either still loading or already gone — never a
 * hide() + showInactive() transition, which on Windows would stop mouse
 * clicks from reaching the renderer.
 */
function createStage(display: Display): void {
  if (overlayStages.has(display.id)) return
  let loadedOnce = false
  const win = new BrowserWindow({
    // Size and place the stage before the page ever lays out. Creating it at
    // Electron's default 800×600 and moving it later would let the renderer
    // compute the display centre from the default size.
    ...stageBounds(display),
    // On Windows a tool window is structurally excluded from the taskbar and
    // Alt+Tab (WS_EX_TOOLWINDOW), so a reminder stage can never look like a
    // second app window even after it is shown or focused.
    ...(process.platform === 'win32'
      ? { type: 'toolbar' as const }
      : {}),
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
      // The stage never receives a user gesture (it is click-through and
      // usually unfocused), but the on-screen herd must still be audible.
      autoplayPolicy: 'no-user-gesture-required',
    },
  })
  const stage: OverlayStage = {
    win,
    displayId: display.id,
    ready: false,
    hideTimer: null,
    interactive: false,
    busy: false,
  }
  overlayStages.set(display.id, stage)

  win.setAlwaysOnTop(true, 'floating')
  // Keep the stage click-through, but ask Chromium to forward pointer moves
  // so the renderer can decide when a beast, bubble or paper becomes
  // interactive.
  win.setIgnoreMouseEvents(true, { forward: true })
  keepStageOffTaskbar(win)
  win.on('show', () => keepStageOffTaskbar(win))
  win.on('focus', () => keepStageOffTaskbar(win))
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })
  win.webContents.on('did-start-loading', () => {
    if (!stageIsAlive(stage)) return
    stage.ready = false
    // A carried beast belongs to the page that was driving the drag; a
    // reload drops the gesture, so no other stage may keep drawing it.
    if (carriedSourceDisplayId === display.id) {
      carriedBeast = null
      carriedSourceDisplayId = null
      broadcastCarry(null)
    }
    // A page (re)load starts with its click-through mirror reset; make the
    // main process match so a reload can never leave the stage capturing
    // clicks meant for the desktop. Only this display's papers died.
    if (loadedOnce) closeStageArchives(stage)
    stage.interactive = false
    stage.busy = false
    win.setFocusable(false)
    win.setIgnoreMouseEvents(true, { forward: true })
  })
  win.webContents.on('did-finish-load', () => {
    if (!stageIsAlive(stage)) return
    stage.ready = true
    loadedOnce = true
    win.setFocusable(
      (archiveOpenId !== null &&
        archiveOpenDisplayId === display.id) ||
        pinnedIdsOn(display.id).length > 0,
    )
    // Replay archive data before the pinned list: the overlay preload
    // buffers it, so a pinned paper can paint its content on the first
    // frame. Only this display's papers belong to this stage.
    for (const animalId of stageArchiveIds(display.id)) {
      const state = archiveStates.get(animalId)
      if (state) sendOverlayArchiveState(state)
      notifyArchiveOpened(animalId)
    }
    sendStageInfo(stage)
    sendStageSound(stage)
    sendStageControlThrough(stage)
    sendStagePinned(stage)
    sendStageReminders(stage)
    sendStageDragPreview(stage)
    if (carriedSourceDisplayId === display.id) {
      // The source stage keeps drawing its own grabbed beast.
      win.webContents.send(IPC_CHANNELS.overlayCarryState, null)
    } else {
      sendStageCarry(stage)
    }
    if (!stageHasOccupants(display.id)) {
      // A loaded stage with nothing to draw (for example a drag that ended
      // while it was loading) should not linger as an invisible window.
      scheduleStageTeardown(stage)
      return
    }
    if (win.isVisible()) {
      stage.interactive = false
      stage.busy = false
      win.setIgnoreMouseEvents(true, { forward: true })
      return
    }
    presentStage(stage)
  })
  win.on('closed', () => {
    if (overlayStages.get(display.id) !== stage) {
      // destroyStage already removed the entry and cleaned it up.
      return
    }
    overlayStages.delete(display.id)
    if (stage.hideTimer) {
      clearTimeout(stage.hideTimer)
      stage.hideTimer = null
    }
    cleanupStageState(display.id)
  })

  const devUrl = process.env.ELECTRON_RENDERER_URL
  if (devUrl) {
    void win.loadURL(`${devUrl}/overlay.html`)
  } else {
    void win.loadURL('app://pen/overlay.html')
  }
}

/**
 * A display was unplugged or its stage crashed. Keep its herd visible by
 * moving every beast there to the display under the pointer.
 */
function rehomeBeasts(removedDisplayId: number): void {
  // During app shutdown the pasture is gone; do not create a new stage.
  if (!mainWindow || mainWindow.isDestroyed()) return
  const fallback = cursorDisplay()
  let changed = false
  for (const [key, displayId] of beastDisplay) {
    if (displayId !== removedDisplayId) continue
    beastDisplay.set(key, fallback.id)
    spawnOverrides.delete(key)
    changed = true
  }
  if (!changed) return
  const stage = ensureStage(fallback.id)
  for (const other of overlayStages.values()) sendStageReminders(other)
  if (stage) presentStage(stage)
  reconcileStages()
}

/**
 * Drop a stale carried-beast state. The pasture streams the preview only
 * while it is alive: a reload, a crash, or the main window closing mid-drag
 * means the ending `{active:false}` never arrives.
 */
function clearDragPreview(): void {
  if (!dragPreview) return
  dragPreview = null
  broadcastStageDragPreview()
  reconcileStages()
}

function openOverlayArchive(animalId: string, stage: OverlayStage): void {
  const win = stage.win
  if (win.isDestroyed() || !stage.ready) return
  // A pinned paper already owns this animal; keep it where the user put it.
  const pinnedDisplay = pinnedArchiveDisplay.get(animalId)
  if (pinnedDisplay !== undefined) {
    // The requesting stage may have opened a local modal optimistically.
    if (pinnedDisplay !== stage.displayId) {
      dismissStageArchive(stage, animalId)
    }
    const pinnedStage = overlayStages.get(pinnedDisplay)
    if (pinnedStage && !pinnedStage.win.isDestroyed()) {
      pinnedStage.win.setFocusable(true)
      presentStage(pinnedStage)
      pinnedStage.win.focus()
      keepStageOffTaskbar(pinnedStage.win)
      sendStagePinned(pinnedStage)
      applyStageHitTest(pinnedStage)
    }
    return
  }
  if (archiveOpenId !== null && archiveOpenId !== animalId) {
    const previousId = archiveOpenId
    const previousDisplay = archiveOpenDisplayId
    archiveOpenId = null
    archiveOpenDisplayId = null
    archiveStates.delete(previousId)
    notifyArchiveClosed(previousId)
    if (previousDisplay !== null) {
      const previousStage = overlayStages.get(previousDisplay)
      if (previousStage && !previousStage.win.isDestroyed()) {
        // That stage's renderer still shows its own copy of the modal.
        dismissStageArchive(previousStage, previousId)
        if (pinnedIdsOn(previousDisplay).length === 0) {
          restoreStagePassive(previousStage)
        }
        sendStagePinned(previousStage)
        // Its modal slot is free again; Ctrl may yield its papers now.
        applyStageHitTest(previousStage)
      }
    }
  }
  archiveOpenId = animalId
  archiveOpenDisplayId = stage.displayId
  win.setFocusable(true)
  presentStage(stage)
  win.focus()
  keepStageOffTaskbar(win)
  applyStageHitTest(stage)
  notifyArchiveOpened(animalId)
  reconcileStages()
}

function closeOverlayArchive(): void {
  if (archiveOpenId === null) return
  const animalId = archiveOpenId
  const displayId = archiveOpenDisplayId
  archiveOpenId = null
  archiveOpenDisplayId = null
  forgetArchive(animalId)
  if (displayId !== null) {
    const stage = overlayStages.get(displayId)
    if (stage && !stage.win.isDestroyed()) {
      // Pinned papers on that stage keep it focusable; the last one leaving
      // puts the stage back to sleep.
      if (pinnedIdsOn(displayId).length === 0) restoreStagePassive(stage)
      sendStagePinned(stage)
      // The modal slot is free; the Ctrl gate may apply again.
      applyStageHitTest(stage)
    }
  }
  reconcileStages()
}

/**
 * Pin a paper to one display's stage. Pinning absorbs a modal paper with the
 * same animal and otherwise leaves any other papers where they are. `focus`
 * is false when the request comes from the pasture: the user keeps typing
 * there and can click the floating paper when they want to.
 */
function pinOverlayArchive(
  animalId: string,
  focus: boolean,
  initialArchive: AnimalArchive | null | undefined,
  requestedDisplayId: number | null,
): void {
  const targetDisplayId =
    pinnedArchiveDisplay.get(animalId) ??
    requestedDisplayId ??
    cursorDisplay().id
  // Re-pinning keeps the paper's display; a new pin lands where the user is.
  const index = pinnedArchiveIds.indexOf(animalId)
  if (index >= 0) pinnedArchiveIds.splice(index, 1)
  pinnedArchiveIds.push(animalId)
  pinnedArchiveDisplay.set(animalId, targetDisplayId)

  // A modal copy of the same animal folds into the pinned one.
  if (archiveOpenId === animalId) {
    const previousDisplay = archiveOpenDisplayId
    archiveOpenId = null
    archiveOpenDisplayId = null
    if (previousDisplay !== null) {
      const previousStage = overlayStages.get(previousDisplay)
      if (previousStage && !previousStage.win.isDestroyed()) {
        // An overlay pin is the same renderer switching modes locally; a
        // pasture pin (requestedDisplayId null) or a move to another display
        // leaves that stage's optimistic modal behind, so close it.
        if (
          requestedDisplayId === null ||
          previousDisplay !== targetDisplayId
        ) {
          dismissStageArchive(previousStage, animalId)
        }
        if (
          previousDisplay !== targetDisplayId &&
          pinnedIdsOn(previousDisplay).length === 0
        ) {
          restoreStagePassive(previousStage)
        }
        sendStagePinned(previousStage)
        // Its modal slot may have just emptied; the gate conditions changed.
        applyStageHitTest(previousStage)
      }
    }
  }

  notifyArchivePinned(animalId)
  notifyArchiveOpened(animalId)
  // The pasture can hand over the paper's current contents with the pin, so
  // the first pinned frame is already complete (no "loading" blink).
  if (initialArchive !== undefined) {
    const state: ArchiveStatePayload = {
      animalId,
      ackedSeq: 0,
      archive: initialArchive,
    }
    archiveStates.set(animalId, state)
  }
  const stage = ensureStage(targetDisplayId)
  if (!stage) return
  stage.win.setFocusable(true)
  keepStageOffTaskbar(stage.win)
  if (!stage.ready) return // did-finish-load replays the cached state
  const cached = archiveStates.get(animalId)
  if (cached) sendOverlayArchiveState(cached)
  sendStagePinned(stage)
  presentStage(stage)
  // The stage now carries a paper; if Ctrl is held, it yields the pointer.
  applyStageHitTest(stage)
  if (focus) {
    stage.win.focus()
    keepStageOffTaskbar(stage.win)
  }
}

function unpinOverlayArchive(animalId: string): void {
  const index = pinnedArchiveIds.indexOf(animalId)
  if (index < 0) return
  const displayId = pinnedArchiveDisplay.get(animalId)
  pinnedArchiveIds.splice(index, 1)
  pinnedArchiveDisplay.delete(animalId)
  const stage =
    displayId !== undefined ? overlayStages.get(displayId) : undefined
  if (stage && !stage.win.isDestroyed()) {
    sendStagePinned(stage)
    // Paper count changed: re-evaluate the Ctrl gate right away.
    applyStageHitTest(stage)
  }
  forgetArchive(animalId)
  if (displayId !== undefined) {
    // Unpinning to a modal is two IPC messages (unpin, then open). Give the
    // open a moment to arrive before dropping focus and click-through.
    setTimeout(() => {
      if (pinnedIdsOn(displayId).length > 0) return
      const current = overlayStages.get(displayId)
      if (!current || current.win.isDestroyed()) return
      if (archiveOpenId === null || archiveOpenDisplayId !== displayId) {
        restoreStagePassive(current)
      }
      applyStageHitTest(current)
    }, 30)
  }
  reconcileStages()
}

/**
 * Keep a carried beast visible after it leaves the app window: warm the
 * stage on the pointer's display, then show it and stream the beast while
 * the pointer is outside. The stage never takes focus, so the drag keeps
 * going, and the pasture window's clip can no longer hide the animal.
 */
function applyDragPreview(update: DragPreviewUpdate): void {
  if (!update.active) {
    dragPreview = null
    broadcastStageDragPreview()
    reconcileStages()
    return
  }
  dragPreview = update
  if (update.outside) {
    const display = displayForPoint(update.x, update.y)
    const stage = ensureStage(display.id)
    if (stage) presentStage(stage)
  }
  broadcastStageDragPreview()
  reconcileStages()
}

function sanitizeCarriedBeast(value: unknown): CarriedBeastPose | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.key !== 'string' ||
    item.key.length === 0 ||
    item.key.length > 200 ||
    (item.kind !== 'cow' && item.kind !== 'horse') ||
    typeof item.seed !== 'number' ||
    !Number.isFinite(item.seed) ||
    typeof item.temper !== 'number' ||
    !Number.isFinite(item.temper) ||
    typeof item.width !== 'number' ||
    !Number.isFinite(item.width) ||
    typeof item.height !== 'number' ||
    !Number.isFinite(item.height) ||
    (item.facing !== 1 && item.facing !== -1) ||
    typeof item.x !== 'number' ||
    !Number.isFinite(item.x) ||
    typeof item.y !== 'number' ||
    !Number.isFinite(item.y) ||
    typeof item.pointerX !== 'number' ||
    !Number.isFinite(item.pointerX) ||
    typeof item.pointerY !== 'number' ||
    !Number.isFinite(item.pointerY)
  ) {
    return null
  }
  return {
    key: item.key,
    kind: item.kind,
    seed: item.seed,
    temper: Math.max(0, Math.min(1, item.temper)),
    width: Math.max(16, Math.min(2000, item.width)),
    height: Math.max(12, Math.min(1600, item.height)),
    facing: item.facing,
    x: item.x,
    y: item.y,
    pointerX: item.pointerX,
    pointerY: item.pointerY,
  }
}

function sanitizeCarryDrop(value: unknown): CarryDrop | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.key !== 'string' ||
    item.key.length === 0 ||
    item.key.length > 200 ||
    typeof item.x !== 'number' ||
    !Number.isFinite(item.x) ||
    typeof item.y !== 'number' ||
    !Number.isFinite(item.y)
  ) {
    return null
  }
  return { key: item.key, x: item.x, y: item.y }
}

/** One stage is carrying a beast; let every other stage draw it. */
function applyCarry(value: unknown, source: OverlayStage): void {
  if (value === null) {
    carriedBeast = null
    carriedSourceDisplayId = null
    broadcastCarry(null)
    reconcileStages()
    return
  }
  const beast = sanitizeCarriedBeast(value)
  if (!beast) return
  carriedBeast = beast
  carriedSourceDisplayId = source.displayId
  const target = displayForPoint(beast.x, beast.y)
  const stage = ensureStage(target.id)
  if (stage) presentStage(stage)
  broadcastCarry(source)
  reconcileStages()
}

/**
 * The authoritative end of a carried-beast gesture. A release on the outer
 * edge of the whole virtual desktop dismisses the reminder or calls the
 * grazing beast home; a release anywhere else keeps it on (or moves it to)
 * the display under its body. Internal screen boundaries never recall it.
 */
function applyCarryDrop(drop: CarryDrop, source: OverlayStage): void {
  const view = currentReminders.find((entry) => entry.key === drop.key)
  const beast =
    carriedBeast && carriedBeast.key === drop.key ? carriedBeast : null
  carriedBeast = null
  carriedSourceDisplayId = null
  broadcastCarry(null)
  if (!view) {
    sendCarryResult(source, { key: drop.key, outcome: 'removed' })
    reconcileStages()
    return
  }
  const resolution = resolveBeastDrop({
    pointer: { x: drop.x, y: drop.y },
    body: beast ? { x: beast.x, y: beast.y } : null,
    displays: screen.getAllDisplays().map((display) => ({
      id: display.id,
      bounds: display.bounds,
    })),
    currentDisplayId: beastDisplay.get(view.key) ?? null,
    removeBand: DRAG_OUT_EDGE_PX,
  })
  if (!resolution) {
    sendCarryResult(source, { key: drop.key, outcome: 'kept' })
    reconcileStages()
    return
  }
  if (resolution.outcome === 'removed') {
    sendCarryResult(source, { key: drop.key, outcome: 'removed' })
    sendToMain(IPC_CHANNELS.overlayRemoved, {
      penId: view.penId,
      animalId: view.animalId,
      at: view.at,
      grazing: view.grazing,
    })
    reconcileStages()
    return
  }
  if (resolution.outcome === 'kept') {
    sendCarryResult(source, { key: drop.key, outcome: 'kept' })
    reconcileStages()
    return
  }
  // The body crossed a display boundary: reassign it and let the source
  // fade while the target lands it at the drop point.
  beastDisplay.set(view.key, resolution.displayId)
  spawnOverrides.set(view.key, resolution.spawn)
  const targetStage = ensureStage(resolution.displayId)
  sendStageReminders(source)
  if (targetStage) {
    sendStageReminders(targetStage)
    presentStage(targetStage)
  }
  sendCarryResult(source, { key: drop.key, outcome: 'moved' })
  reconcileStages()
}

/** Give every beast an owner display before its snapshot is routed. */
function reconcileBeastDisplays(): void {
  const present = new Set<string>()
  for (const view of currentReminders) {
    present.add(view.key)
    const current = beastDisplay.get(view.key)
    if (current !== undefined && displayExists(current)) continue
    const display = view.spawn
      ? displayForPoint(view.spawn.x, view.spawn.y)
      : cursorDisplay()
    beastDisplay.set(view.key, display.id)
    if (view.spawn) {
      spawnOverrides.set(view.key, { ...view.spawn })
    } else {
      spawnOverrides.delete(view.key)
    }
  }
  for (const key of [...beastDisplay.keys()]) {
    if (present.has(key)) continue
    beastDisplay.delete(key)
    spawnOverrides.delete(key)
  }
}

function applyReminderState(list: ReminderView[]): void {
  currentReminders = list
  reconcileBeastDisplays()
  for (const displayId of new Set(beastDisplay.values())) {
    ensureStage(displayId)
  }
  for (const stage of overlayStages.values()) sendStageReminders(stage)
  reconcileStages()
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

  ipcMain.on(IPC_CHANNELS.soundState, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    if (typeof value !== 'boolean' || value === soundEnabled) return
    soundEnabled = value
    for (const stage of overlayStages.values()) sendStageSound(stage)
  })

  ipcMain.on(IPC_CHANNELS.overlayRemoval, (event, value: unknown) => {
    if (!stageOfSender(event.sender)) return
    const removal = sanitizeRemoval(value)
    if (!removal) return
    sendToMain(IPC_CHANNELS.overlayRemoved, removal)
  })

  ipcMain.on(IPC_CHANNELS.overlayInteractive, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage || stage.win.isDestroyed()) return
    stage.interactive = value === true
    // Ctrl may be yielding the pointer right now; the gate is applied here
    // too so a late hit-test message cannot re-arm the paper mid-hold.
    applyStageHitTest(stage)
  })

  ipcMain.on(IPC_CHANNELS.overlayControlThrough, (event, value: unknown) => {
    if (!stageOfSender(event.sender)) return
    if (typeof value !== 'boolean') return
    setGlobalControlThrough(value)
  })

  ipcMain.on(IPC_CHANNELS.overlayGesture, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage || stage.win.isDestroyed()) return
    if (typeof value !== 'boolean') return
    stage.busy = value
    // Starting a gesture must immediately un-yield the pointer; ending one
    // may re-apply the Ctrl gate.
    applyStageHitTest(stage)
  })

  ipcMain.on(IPC_CHANNELS.controlThrough, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    if (typeof value !== 'boolean') return
    setGlobalControlThrough(value)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveOpen, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    const animalId = readAnimalId(value)
    if (!animalId) return
    openOverlayArchive(animalId, stage)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveClose, (event) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    // A stage may only close the modal it currently hosts. A blur-driven
    // close from the display whose paper was just superseded must not close
    // the new paper on another display.
    if (
      archiveOpenId === null ||
      archiveOpenDisplayId !== stage.displayId
    ) {
      return
    }
    closeOverlayArchive()
  })

  ipcMain.on(IPC_CHANNELS.overlayArchivePin, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    const animalId = readAnimalId(value)
    if (
      !animalId ||
      archiveOpenId !== animalId ||
      archiveOpenDisplayId !== stage.displayId
    ) {
      return
    }
    pinOverlayArchive(animalId, true, undefined, stage.displayId)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveUnpin, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    const animalId = readAnimalId(value)
    if (
      !animalId ||
      pinnedArchiveDisplay.get(animalId) !== stage.displayId
    ) {
      return
    }
    unpinOverlayArchive(animalId)
  })

  ipcMain.on(IPC_CHANNELS.pinArchive, (event, value: unknown) => {
    if (event.sender !== mainWindow?.webContents) return
    const request = readPinArchive(value)
    if (!request) return
    // A pasture pin lands on the display under the user's pointer; a paper
    // that is already pinned keeps the display it lives on.
    pinOverlayArchive(request.animalId, false, request.archive, null)
  })

  ipcMain.on(IPC_CHANNELS.overlayArchiveEdit, (event, value: unknown) => {
    if (!stageOfSender(event.sender)) return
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

  ipcMain.on(IPC_CHANNELS.overlayCarry, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    applyCarry(value, stage)
  })

  ipcMain.on(IPC_CHANNELS.overlayCarryDrop, (event, value: unknown) => {
    const stage = stageOfSender(event.sender)
    if (!stage) return
    const drop = sanitizeCarryDrop(value)
    if (!drop) return
    applyCarryDrop(drop, stage)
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
  const patch = readAnimalArchivePatch(item.patch)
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

  // `backgroundThrottling: false` keeps the reminder clock accurate while the
  // window is minimised, but it also pins the renderer's Page Visibility state
  // to "visible". Report the real window state from here so the pasture can
  // silence its own audio without relying on `document.hidden`; the screen
  // stages intentionally stay audible.
  const sendWindowVisibility = (visible: boolean) => {
    sendToMain(IPC_CHANNELS.windowVisibility, visible)
  }
  mainWindow.on('minimize', () => sendWindowVisibility(false))
  mainWindow.on('hide', () => sendWindowVisibility(false))
  mainWindow.on('restore', () => sendWindowVisibility(true))
  mainWindow.on('show', () => sendWindowVisibility(true))

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedUrl(url)) event.preventDefault()
  })

  // A mid-drag reload or renderer crash means the ending `{active:false}`
  // never arrives; forget the preview so it cannot pin the stage open or
  // reappear as a ghost on the next stage.
  mainWindow.webContents.on('did-start-loading', () => {
    clearDragPreview()
    // A reload drops the renderer that observed Ctrl; a lost keyup must not
    // leave the stages permanently yielded.
    setGlobalControlThrough(false)
  })
  mainWindow.webContents.on('render-process-gone', () => {
    clearDragPreview()
    setGlobalControlThrough(false)
  })

  mainWindow.on('closed', () => {
    destroyAllStages()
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
  bootstrap = {
    ...(await repository.initialize()),
    version: app.getVersion(),
  }
  soundEnabled = bootstrap.document.settings.soundEnabled

  registerIpc()

  // Displays may be unplugged, rescaled or rearranged while the app runs.
  // Keep every live stage on its display's current work area, and drop the
  // stage (rehoming its herd) when its display disappears.
  screen.on('display-metrics-changed', () => {
    for (const stage of overlayStages.values()) {
      if (stage.win.isDestroyed()) continue
      const display = screen
        .getAllDisplays()
        .find((entry) => entry.id === stage.displayId)
      if (!display) continue
      stage.win.setBounds(stageBounds(display))
      sendStageInfo(stage)
    }
  })
  screen.on('display-added', () => {
    // A new neighbour can turn an existing stage's outer edge into an
    // internal monitor boundary; refresh every cue.
    for (const stage of overlayStages.values()) sendStageInfo(stage)
  })
  screen.on('display-removed', (_event, display) => {
    const stage = overlayStages.get(display.id)
    if (stage) destroyStage(stage)
    for (const other of overlayStages.values()) sendStageInfo(other)
  })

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
