import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  protocol,
} from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { extname, join, normalize, sep } from 'node:path'
import { IPC_CHANNELS, type BootstrapPayload } from '@shared/protocol'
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
let repository: RanchRepository
let bootstrap: BootstrapPayload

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
}

/** Height of the native caption buttons overlaid on the pasture. */
const TITLEBAR_HEIGHT = 32

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 960,
    minHeight: 640,
    show: false,
    backgroundColor: '#98ab6c',
    title: 'Pen · 牛马圈',
    autoHideMenuBar: true,
    // Let the pasture fill the window all the way to the top edge; the
    // native minimize/maximize/close buttons hover over it instead of
    // sitting on a white title bar.
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      // Transparent so the pasture texture continues behind the buttons.
      color: '#00000000',
      symbolColor: '#313d24',
      height: TITLEBAR_HEIGHT,
    },
    webPreferences: {
      preload: join(__dirname, '../preload/index.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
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

  if (app.isPackaged) {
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
