import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/protocol'
import type {
  ArchiveEditRequest,
  ArchiveStatePayload,
  DragPreviewUpdate,
  OverlayRemoval,
  PenOverlayApi,
  ReminderView,
} from '@shared/protocol'

/**
 * The overlay is a transparent stage, not the data owner. It receives
 * snapshots and only reports removals/edits/interaction back to the main
 * process.
 */
let latest: ReminderView[] = []
const reminderListeners = new Set<(reminders: ReminderView[]) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayState, (_event, value) => {
  if (!Array.isArray(value)) return
  latest = value as ReminderView[]
  for (const listener of reminderListeners) listener(latest)
})

/**
 * The stage may hold several papers at once (a modal one and any number of
 * pinned ones), so archive state is buffered per animal id rather than as a
 * single slot. A paper that mounts late still receives the newest echo.
 */
const latestArchives = new Map<string, ArchiveStatePayload>()
const archiveListeners = new Set<(state: ArchiveStatePayload) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayArchiveState, (_event, value) => {
  if (!value || typeof value !== 'object') return
  const state = value as ArchiveStatePayload
  if (typeof state.animalId !== 'string' || state.animalId.length === 0) {
    return
  }
  latestArchives.set(state.animalId, state)
  for (const listener of archiveListeners) listener(state)
})

let latestPinnedArchives: string[] = []
const pinnedArchiveListeners = new Set<(animalIds: string[]) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayPinnedArchives, (_event, value) => {
  if (!Array.isArray(value)) return
  latestPinnedArchives = value.filter(
    (item): item is string => typeof item === 'string' && item.length > 0,
  )
  for (const listener of pinnedArchiveListeners) {
    listener(latestPinnedArchives)
  }
})

let latestDragPreview: DragPreviewUpdate | null = null
const dragPreviewListeners = new Set<
  (update: DragPreviewUpdate) => void
>()

ipcRenderer.on(IPC_CHANNELS.overlayDragPreview, (_event, value) => {
  if (!value || typeof value !== 'object') return
  if (typeof (value as { active?: unknown }).active !== 'boolean') return
  latestDragPreview = value as DragPreviewUpdate
  for (const listener of dragPreviewListeners) listener(latestDragPreview)
})

const api: PenOverlayApi = {
  onReminders(listener: (reminders: ReminderView[]) => void): () => void {
    reminderListeners.add(listener)
    // Deliver the buffered snapshot even if the main process posted it
    // before React mounted.
    listener(latest)
    return () => {
      reminderListeners.delete(listener)
    }
  },
  removeBeast(removal: OverlayRemoval): void {
    ipcRenderer.send(IPC_CHANNELS.overlayRemoval, removal)
  },
  setInteractive(interactive: boolean): void {
    ipcRenderer.send(IPC_CHANNELS.overlayInteractive, interactive)
  },
  openArchive(animalId: string): void {
    ipcRenderer.send(IPC_CHANNELS.overlayArchiveOpen, { animalId })
  },
  closeArchive(): void {
    ipcRenderer.send(IPC_CHANNELS.overlayArchiveClose)
  },
  pinArchive(animalId: string): void {
    ipcRenderer.send(IPC_CHANNELS.overlayArchivePin, { animalId })
  },
  unpinArchive(animalId: string): void {
    ipcRenderer.send(IPC_CHANNELS.overlayArchiveUnpin, { animalId })
  },
  onPinnedArchives(
    listener: (animalIds: string[]) => void,
  ): () => void {
    pinnedArchiveListeners.add(listener)
    listener(latestPinnedArchives)
    return () => {
      pinnedArchiveListeners.delete(listener)
    }
  },
  editArchive(request: ArchiveEditRequest): void {
    ipcRenderer.send(IPC_CHANNELS.overlayArchiveEdit, request)
  },
  onArchiveState(
    listener: (state: ArchiveStatePayload) => void,
  ): () => void {
    archiveListeners.add(listener)
    // The state may have landed while the journal was still mounting.
    for (const state of latestArchives.values()) listener(state)
    return () => {
      archiveListeners.delete(listener)
    }
  },
  onDragPreview(
    listener: (update: DragPreviewUpdate) => void,
  ): () => void {
    dragPreviewListeners.add(listener)
    if (latestDragPreview) listener(latestDragPreview)
    return () => {
      dragPreviewListeners.delete(listener)
    }
  },
}

contextBridge.exposeInMainWorld('penOverlay', api)
