import {
  RANCH_SCHEMA_VERSION,
  type RanchDocument,
} from '@shared/ranch'
import { bootstrap, desktopApi } from './boot'
import { getSettings, subscribeSettings } from './settings'
import { useFieldStore } from './store'

const SAVE_DEBOUNCE_MS = 500
/** During continuous changes, still write this often. */
const SAVE_MAX_WAIT_MS = 3000

let initialized = false
let saveTimer: number | undefined
let pendingSince = 0
let lastNoticeAt = 0

function buildDocument(): RanchDocument {
  const state = useFieldStore.getState()
  // A pen or animal still waiting for its name is a draft: it is visible in
  // the scene, but it never reaches the data file until it has a name.
  const pens = state.pens
    .filter((pen) => pen.id !== state.draftPenId)
    .map((pen) =>
      state.draftAnimalId
        ? {
            ...pen,
            animals: pen.animals.filter(
              (animal) => animal.id !== state.draftAnimalId,
            ),
          }
        : pen,
    )
  return {
    schemaVersion: RANCH_SCHEMA_VERSION,
    updatedAt: new Date().toISOString(),
    pens,
    settings: getSettings(),
  }
}

function notify(message: string): void {
  const now = Date.now()
  if (now - lastNoticeAt < 10_000) return
  lastNoticeAt = now
  useFieldStore.getState().showNotice(message)
}

async function flush(): Promise<void> {
  window.clearTimeout(saveTimer)
  saveTimer = undefined
  pendingSince = 0
  if (!desktopApi) return
  try {
    await desktopApi.save(buildDocument())
  } catch (error) {
    notify('数据保存失败，请稍后重试')
    throw error
  }
}

function scheduleSave(): void {
  if (!desktopApi) return
  window.clearTimeout(saveTimer)
  const now = Date.now()
  if (!pendingSince) pendingSince = now
  const delay =
    now - pendingSince > SAVE_MAX_WAIT_MS ? 0 : SAVE_DEBOUNCE_MS
  saveTimer = window.setTimeout(() => {
    flush().catch(() => undefined)
  }, delay)
}

/**
 * Bind the in-memory stores to the desktop data file. The renderer never
 * touches a path or a file; the main process owns all persistence.
 */
export function initPersistence(): void {
  if (initialized) return
  initialized = true

  if (!desktopApi) {
    notify('请通过桌面应用启动以保存数据')
    return
  }

  if (bootstrap.warning) notify(bootstrap.warning)

  useFieldStore.subscribe((state, previous) => {
    if (state.pens === previous.pens) return
    scheduleSave()
  })
  subscribeSettings(() => scheduleSave())

  // The host runs this before destroying the window (window close button,
  // Alt+F4 or the host's own quit path). Returning the promise lets the
  // close handshake wait for the write to reach disk.
  desktopApi.onCloseRequested(async () => {
    try {
      await flush()
    } catch {
      // Best effort on the way out; the last debounced save is already on disk.
    }
  })
}
