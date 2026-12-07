import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  readChecklistItems,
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
import { normalizeJournalSize, type RanchDocument } from '@shared/ranch'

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
  const patch: ArchiveEditRequest['patch'] = {}
  const source = value.patch
  if ('title' in source) {
    if (typeof source.title !== 'string') return null
    patch.title = source.title
  }
  if ('items' in source) {
    const items = readChecklistItems(source.items)
    if (!items) return null
    patch.items = items
  }
  if ('reminderAt' in source) {
    if (
      source.reminderAt !== null &&
      (typeof source.reminderAt !== 'number' ||
        !Number.isFinite(source.reminderAt))
    ) {
      return null
    }
    patch.reminderAt = source.reminderAt
  }
  if ('journalSize' in source) {
    if (source.journalSize === null) {
      patch.journalSize = null
    } else {
      const size = normalizeJournalSize(source.journalSize)
      if (!size) return null
      patch.journalSize = size
    }
  }
  return { animalId, seq: value.seq, patch }
}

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
}

contextBridge.exposeInMainWorld('penDesktop', api)
