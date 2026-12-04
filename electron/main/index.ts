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
  type BootstrapPayload,
  type ReminderDismissal,
  type ReminderView,
} from '@shared/protocol'
import type { RanchDocument } from '@shared/ranch'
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
    views.push({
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
    })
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

function sanitizeDismissal(value: unknown): ReminderDismissal | null {
  if (!value || typeof value !== 'object') return null
  const item = value as Record<string, unknown>
  if (
    typeof item.penId !== 'string' ||
    typeof item.animalId !== 'string' ||
    typeof item.at !== 'number' ||
    !Number.isFinite(item.at)
  ) {
    return null
  }
  return {
    penId: item.penId,
    animalId: item.animalId,
    at: Math.round(item.at),
  }
}

/**
 * A transparent, always-on-top stage. It is deliberately not focusable and
 * is shown with showInactive(), so reminders never bring the pasture window
 * forward or steal the keyboard from whatever the user is doing.
 *
 * The stage is single-use per show cycle: it is created on demand, shown only
 * once its page has finished loading, and destroyed after the last beast has
 * faded. A hidden window is therefore either still loading or already gone —
 * never a hide() + showInactive() transition, which on Windows would stop
 * mouse clicks from reaching the renderer.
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
  win.webContents.on('did-start-loading', () => {
    if (overlayWindow !== win) return
    overlayReady = false
    // A page (re)load starts with its click-through mirror reset; make the
    // main process match so a reload can never leave the stage capturing
    // clicks meant for the desktop.
    win.setIgnoreMouseEvents(true, { forward: true })
  })
  win.webContents.on('did-finish-load', () => {
    if (overlayWindow !== win) return
    overlayReady = true
    sendOverlayState()
    if (currentReminders.length === 0 || win.isDestroyed()) return
    if (win.isVisible()) {
      win.setIgnoreMouseEvents(true, { forward: true })
      return
    }
    // Never flash an empty stage while the page is still loading: present it
    // only once it can actually draw the reminder set.
    presentOverlayWindow(win)
  })
  win.on('closed', () => {
    if (overlayWindow !== win) return
    overlayWindow = null
    overlayReady = false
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

/** End a show cycle; hidden stages are never reused. */
function destroyOverlayWindow(): void {
  const win = overlayWindow
  overlayWindow = null
  overlayReady = false
  if (win && !win.isDestroyed()) win.destroy()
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

function applyReminderState(list: ReminderView[]): void {
  currentReminders = list
  if (overlayHideTimer) {
    clearTimeout(overlayHideTimer)
    overlayHideTimer = null
  }

  if (list.length === 0) {
    sendOverlayState()
    // Give the overlay a moment to fade the last animal, then end the cycle.
    overlayHideTimer = setTimeout(() => {
      overlayHideTimer = null
      if (currentReminders.length > 0) return
      destroyOverlayWindow()
    }, 320)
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

  ipcMain.on(IPC_CHANNELS.overlayDismiss, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const dismissal = sanitizeDismissal(value)
    if (!dismissal) return
    mainWindow?.webContents.send(IPC_CHANNELS.reminderDismissed, dismissal)
  })

  ipcMain.on(IPC_CHANNELS.overlayInteractive, (event, value: unknown) => {
    if (event.sender !== overlayWindow?.webContents) return
    const win = overlayWindow
    if (!win || win.isDestroyed()) return
    win.setIgnoreMouseEvents(value !== true, { forward: true })
  })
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
