import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  readAnimalArchivePatch,
  type AnimalArchive,
  type ArchiveCloseNotice,
  type ArchiveEditRequest,
  type ArchiveOpenRequest,
  type ArchivePinNotice,
  type ArchiveStatePayload,
  type BootstrapPayload,
  type DragPreviewUpdate,
  type OverlayRemoval,
  type PenDesktopApi,
  type ReminderView,
  type SaveResult,
} from '@shared/protocol'
import type { RanchDocument } from '@shared/ranch'

const bootstrap = ipcRenderer.sendSync(
  IPC_CHANNELS.bootstrap,
) as BootstrapPayload

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readAnimalId(value: unknown): string | null {
  if (!isRecord(value)) return null
  return typeof value.animalId === 'string' && value.animalId.length > 0
    ? value.animalId
    : null
}

function readCloseNotice(value: unknown): ArchiveCloseNotice | null {
  const animalId = readAnimalId(value)
  return animalId ? { animalId } : null
}

function readRemoval(value: unknown): OverlayRemoval | null {
  if (!isRecord(value)) return null
  if (
    typeof value.penId !== 'string' ||
    typeof value.animalId !== 'string' ||
    typeof value.at !== 'number' ||
    !Number.isFinite(value.at) ||
    typeof value.grazing !== 'boolean'
  ) {
    return null
  }
  return {
    penId: value.penId,
    animalId: value.animalId,
    at: Math.round(value.at),
    grazing: value.grazing,
  }
}

function readEditRequest(value: unknown): ArchiveEditRequest | null {
  if (!isRecord(value)) return null
  const animalId = readAnimalId(value)
  if (!animalId || !isRecord(value.patch)) return null
  if (
    typeof value.seq !== 'number' ||
    !Number.isInteger(value.seq) ||
    value.seq < 1
  ) {
    return null
  }
  const patch = readAnimalArchivePatch(value.patch)
  if (!patch) return null
  return { animalId, seq: value.seq, patch }
}

/**
 * The real visibility of the pasture window, reported by the main process.
 * `null` means the first window event has not arrived yet; the renderer
 * treats that as visible so a reminder due at launch can still ring.
 */
let latestWindowVisible: boolean | null = null
const windowVisibilityListeners = new Set<(visible: boolean) => void>()

ipcRenderer.on(IPC_CHANNELS.windowVisibility, (_event, value) => {
  if (typeof value !== 'boolean') return
  latestWindowVisible = value
  for (const listener of windowVisibilityListeners) listener(value)
})

const api: PenDesktopApi = {
  bootstrap,
  platform:
    process.platform === 'win32'
      ? 'win32'
      : process.platform === 'darwin'
        ? 'darwin'
        : 'other',
  save(document: RanchDocument): Promise<SaveResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.save, document) as Promise<SaveResult>
  },
  saveSync(document: RanchDocument): void {
    ipcRenderer.sendSync(IPC_CHANNELS.saveSync, document)
  },
  setReminders(reminders: ReminderView[]): void {
    ipcRenderer.send(IPC_CHANNELS.reminderState, reminders)
  },
  onOverlayRemoved(listener: (removal: OverlayRemoval) => void): () => void {
    const handler = (_event: unknown, value: unknown) => {
      const removal = readRemoval(value)
      if (removal) listener(removal)
    }
    ipcRenderer.on(IPC_CHANNELS.overlayRemoved, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.overlayRemoved, handler)
    }
  },
  onArchiveOpened(
    listener: (request: ArchiveOpenRequest) => void,
  ): () => void {
    const handler = (_event: unknown, value: unknown) => {
      const animalId = readAnimalId(value)
      if (animalId) listener({ animalId })
    }
    ipcRenderer.on(IPC_CHANNELS.archiveOpened, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.archiveOpened, handler)
    }
  },
  onArchivePinned(listener: (notice: ArchivePinNotice) => void): () => void {
    const handler = (_event: unknown, value: unknown) => {
      const animalId = readAnimalId(value)
      if (animalId) listener({ animalId })
    }
    ipcRenderer.on(IPC_CHANNELS.archivePinned, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.archivePinned, handler)
    }
  },
  onArchiveClosed(listener: (notice: ArchiveCloseNotice) => void): () => void {
    const handler = (_event: unknown, value: unknown) => {
      const notice = readCloseNotice(value)
      if (notice) listener(notice)
    }
    ipcRenderer.on(IPC_CHANNELS.archiveClosed, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.archiveClosed, handler)
    }
  },
  onArchiveEditRequest(
    listener: (request: ArchiveEditRequest) => void,
  ): () => void {
    const handler = (_event: unknown, value: unknown) => {
      const request = readEditRequest(value)
      if (request) listener(request)
    }
    ipcRenderer.on(IPC_CHANNELS.archiveEditRequest, handler)
    return () => {
      ipcRenderer.removeListener(IPC_CHANNELS.archiveEditRequest, handler)
    }
  },
  setArchive(state: ArchiveStatePayload): void {
    ipcRenderer.send(IPC_CHANNELS.archiveState, state)
  },
  pinArchive(animalId: string, archive?: AnimalArchive | null): void {
    ipcRenderer.send(
      IPC_CHANNELS.pinArchive,
      archive === undefined ? { animalId } : { animalId, archive },
    )
  },
  setDragPreview(update: DragPreviewUpdate): void {
    ipcRenderer.send(IPC_CHANNELS.dragPreview, update)
  },
  setSoundEnabled(enabled: boolean): void {
    ipcRenderer.send(IPC_CHANNELS.soundState, enabled)
  },
  setControlThrough(enabled: boolean): void {
    ipcRenderer.send(IPC_CHANNELS.controlThrough, enabled)
  },
  onWindowVisibility(listener: (visible: boolean) => void): () => void {
    windowVisibilityListeners.add(listener)
    // Deliver the buffered state even if the window event landed before the
    // renderer subscribed. `null` deliberately stays silent.
    if (latestWindowVisible !== null) listener(latestWindowVisible)
    return () => {
      windowVisibilityListeners.delete(listener)
    }
  },
}

contextBridge.exposeInMainWorld('penDesktop', api)
