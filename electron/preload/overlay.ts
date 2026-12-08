import { contextBridge, ipcRenderer } from 'electron'
import { IPC_CHANNELS } from '@shared/protocol'
import type {
  ArchiveCloseNotice,
  ArchiveEditRequest,
  ArchiveStatePayload,
  CarriedBeastPose,
  CarryDrop,
  CarryDropResult,
  DragPreviewUpdate,
  OverlayRemoval,
  OverlayStageInfo,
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

const archiveDismissListeners = new Set<
  (notice: ArchiveCloseNotice) => void
>()

ipcRenderer.on(IPC_CHANNELS.overlayArchiveDismiss, (_event, value) => {
  if (!value || typeof value !== 'object') return
  const notice = value as ArchiveCloseNotice
  if (typeof notice.animalId !== 'string' || notice.animalId.length === 0) {
    return
  }
  for (const listener of archiveDismissListeners) listener(notice)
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

let latestStageInfo: OverlayStageInfo | null = null
const stageInfoListeners = new Set<(info: OverlayStageInfo) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayStageInfo, (_event, value) => {
  if (!value || typeof value !== 'object') return
  const info = value as OverlayStageInfo
  if (!info.outerEdges || typeof info.outerEdges !== 'object') return
  latestStageInfo = info
  for (const listener of stageInfoListeners) listener(info)
})

/**
 * The pasture's mute switch. It defaults to muted until the first snapshot
 * arrives: an overlay must never speak while the user has sound turned off.
 */
let latestSoundEnabled = false
const soundEnabledListeners = new Set<(enabled: boolean) => void>()

ipcRenderer.on(IPC_CHANNELS.overlaySoundState, (_event, value) => {
  if (typeof value !== 'boolean') return
  latestSoundEnabled = value
  for (const listener of soundEnabledListeners) listener(value)
})

/**
 * The shared Ctrl-through state. Buffered like the mute switch so a stage
 * that subscribes after the load-time replay still sees the current value.
 */
let latestControlThrough = false
const controlThroughListeners = new Set<(enabled: boolean) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayControlState, (_event, value) => {
  if (typeof value !== 'boolean') return
  latestControlThrough = value
  for (const listener of controlThroughListeners) listener(value)
})

/**
 * A beast carried by another stage. `null` ends the carry; it is buffered
 * and replayed so a stage that finishes loading mid-drag still draws it.
 */
let latestCarry: CarriedBeastPose | null = null
const carryListeners = new Set<(state: CarriedBeastPose | null) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayCarryState, (_event, value) => {
  if (value !== null && (typeof value !== 'object' || !value)) return
  latestCarry = value as CarriedBeastPose | null
  for (const listener of carryListeners) listener(latestCarry)
})

const carryResultListeners = new Set<(result: CarryDropResult) => void>()

ipcRenderer.on(IPC_CHANNELS.overlayCarryResult, (_event, value) => {
  if (!value || typeof value !== 'object') return
  const result = value as CarryDropResult
  if (typeof result.key !== 'string') return
  for (const listener of carryResultListeners) listener(result)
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
  setControlThrough(enabled: boolean): void {
    ipcRenderer.send(IPC_CHANNELS.overlayControlThrough, enabled)
  },
  setGesture(busy: boolean): void {
    ipcRenderer.send(IPC_CHANNELS.overlayGesture, busy)
  },
  onControlThrough(listener: (enabled: boolean) => void): () => void {
    controlThroughListeners.add(listener)
    // Deliver the buffered state even if it landed before this subscription.
    listener(latestControlThrough)
    return () => {
      controlThroughListeners.delete(listener)
    }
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
  onArchiveDismiss(
    listener: (notice: ArchiveCloseNotice) => void,
  ): () => void {
    archiveDismissListeners.add(listener)
    return () => {
      archiveDismissListeners.delete(listener)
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
  carryBeast(beast: CarriedBeastPose | null): void {
    ipcRenderer.send(IPC_CHANNELS.overlayCarry, beast)
  },
  dropBeast(drop: CarryDrop): void {
    ipcRenderer.send(IPC_CHANNELS.overlayCarryDrop, drop)
  },
  onCarryState(
    listener: (state: CarriedBeastPose | null) => void,
  ): () => void {
    carryListeners.add(listener)
    listener(latestCarry)
    return () => {
      carryListeners.delete(listener)
    }
  },
  onCarryResult(listener: (result: CarryDropResult) => void): () => void {
    carryResultListeners.add(listener)
    return () => {
      carryResultListeners.delete(listener)
    }
  },
  onStageInfo(listener: (info: OverlayStageInfo) => void): () => void {
    stageInfoListeners.add(listener)
    if (latestStageInfo) listener(latestStageInfo)
    return () => {
      stageInfoListeners.delete(listener)
    }
  },
  onSoundEnabled(listener: (enabled: boolean) => void): () => void {
    soundEnabledListeners.add(listener)
    // Deliver the buffered switch even if the snapshot landed early.
    listener(latestSoundEnabled)
    return () => {
      soundEnabledListeners.delete(listener)
    }
  },
}

contextBridge.exposeInMainWorld('penOverlay', api)
