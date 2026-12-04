import { contextBridge, ipcRenderer } from 'electron'
import type {
  ArchiveEditRequest,
  ArchiveStatePayload,
  DragPreviewUpdate,
  OverlayRemoval,
  PenOverlayApi,
  ReminderView,
} from '@shared/protocol'

// Kept as literals so this sandboxed preload stays a single self-contained
// file (a shared chunk would not be loadable inside the sandbox).
const OVERLAY_STATE = 'pen:overlay-state'
const OVERLAY_REMOVAL = 'pen:overlay-removal'
const OVERLAY_INTERACTIVE = 'pen:overlay-interactive'
const OVERLAY_ARCHIVE_OPEN = 'pen:overlay-archive-open'
const OVERLAY_ARCHIVE_CLOSE = 'pen:overlay-archive-close'
const OVERLAY_ARCHIVE_EDIT = 'pen:overlay-archive-edit'
const OVERLAY_ARCHIVE_STATE = 'pen:overlay-archive-state'
const OVERLAY_DRAG_PREVIEW = 'pen:overlay-drag-preview'

/**
 * The overlay is a transparent stage, not the data owner. It receives
 * snapshots and only reports removals/edits/interaction back to the main
 * process.
 */
let latest: ReminderView[] = []
const reminderListeners = new Set<(reminders: ReminderView[]) => void>()

ipcRenderer.on(OVERLAY_STATE, (_event, value) => {
  if (!Array.isArray(value)) return
  latest = value as ReminderView[]
  for (const listener of reminderListeners) listener(latest)
})

let latestArchive: ArchiveStatePayload | null = null
const archiveListeners = new Set<(state: ArchiveStatePayload) => void>()

ipcRenderer.on(OVERLAY_ARCHIVE_STATE, (_event, value) => {
  if (!value || typeof value !== 'object') return
  latestArchive = value as ArchiveStatePayload
  for (const listener of archiveListeners) listener(latestArchive)
})

let latestDragPreview: DragPreviewUpdate | null = null
const dragPreviewListeners = new Set<
  (update: DragPreviewUpdate) => void
>()

ipcRenderer.on(OVERLAY_DRAG_PREVIEW, (_event, value) => {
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
    ipcRenderer.send(OVERLAY_REMOVAL, removal)
  },
  setInteractive(interactive: boolean): void {
    ipcRenderer.send(OVERLAY_INTERACTIVE, interactive)
  },
  openArchive(animalId: string): void {
    ipcRenderer.send(OVERLAY_ARCHIVE_OPEN, { animalId })
  },
  closeArchive(): void {
    ipcRenderer.send(OVERLAY_ARCHIVE_CLOSE)
  },
  editArchive(request: ArchiveEditRequest): void {
    ipcRenderer.send(OVERLAY_ARCHIVE_EDIT, request)
  },
  onArchiveState(
    listener: (state: ArchiveStatePayload) => void,
  ): () => void {
    archiveListeners.add(listener)
    // The state may have landed while the journal was still mounting.
    if (latestArchive) listener(latestArchive)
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
