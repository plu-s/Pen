import type { AnimalKind, RanchDocument } from './ranch'

/** IPC channel names shared by main, preload and the two renderers. */
export const IPC_CHANNELS = {
  bootstrap: 'pen:bootstrap',
  save: 'pen:save',
  saveSync: 'pen:save-sync',
  /** Main renderer → main process: the current on-screen reminder set. */
  reminderState: 'pen:reminder-state',
  /** Main process → main renderer: the overlay removed one beast. */
  overlayRemoved: 'pen:overlay-removed',
  /** Main process → overlay renderer: draw this reminder set. */
  overlayState: 'pen:overlay-state',
  /** Overlay renderer → main process: remove one beast from the stage. */
  overlayRemoval: 'pen:overlay-removal',
  /** Overlay renderer → main process: pointer is/is not over an animal. */
  overlayInteractive: 'pen:overlay-interactive',
  /** Overlay renderer → main process: open this animal's archive on screen. */
  overlayArchiveOpen: 'pen:overlay-archive-open',
  /** Overlay renderer → main process: close the on-screen archive. */
  overlayArchiveClose: 'pen:overlay-archive-close',
  /** Overlay renderer → main process: edit the open archive. */
  overlayArchiveEdit: 'pen:overlay-archive-edit',
  /** Main process → main renderer: the overlay wants this archive. */
  archiveOpened: 'pen:archive-opened',
  /** Main process → main renderer: the on-screen archive closed. */
  archiveClosed: 'pen:archive-closed',
  /** Main process → main renderer: apply this archive edit. */
  archiveEditRequest: 'pen:archive-edit-request',
  /** Main renderer → main process: the current state of the open archive. */
  archiveState: 'pen:archive-state',
  /** Main process → overlay renderer: the current archive state. */
  overlayArchiveState: 'pen:overlay-archive-state',
  /** Main renderer → main process: the beast currently being carried. */
  dragPreview: 'pen:drag-preview',
  /** Main process → overlay renderer: draw/move the carried beast. */
  overlayDragPreview: 'pen:overlay-drag-preview',
} as const

export interface BootstrapPayload {
  document: RanchDocument
  /** Non-fatal notice, e.g. recovered from a backup after corruption. */
  warning?: string
}

export interface SaveResult {
  savedAt: number
}

/**
 * The serialisable snapshot of one animal on the screen overlay. It is
 * intentionally free of store references and file paths. A view is either a
 * due reminder or one beast released to graze the screen.
 */
export interface ReminderView {
  key: string
  penId: string
  animalId: string
  at: number
  title: string
  kind: AnimalKind
  seed: number
  temper: number
  /** True when the beast is out grazing, not reminding: it shows transient
      bubbles only and is called home by dragging it off the screen. */
  grazing: boolean
  /** True when the beast never gets a grazing bubble (no name, or already
      fully grown). */
  mute: boolean
  /**
   * Screen coordinates where a freshly released beast was dropped. The
   * overlay uses them once to land the beast under the cursor; afterwards
   * the normal roaming simulation takes over.
   */
  spawn?: { x: number; y: number }
}

/**
 * One beast removed from the screen stage. Dragging an animal off-screen is
 * the only removal gesture: a due reminder is dismissed, and a released
 * animal is called back to its pen.
 */
export interface OverlayRemoval {
  penId: string
  animalId: string
  /** The reminder timestamp the overlay was showing, or 0 for grazing. */
  at: number
  /** Whether the removed view was a released (grazing) beast. */
  grazing: boolean
}

/**
 * Everything the on-screen archive needs to render one animal. It is a
 * serialisable copy owned by the pasture renderer, refreshed over IPC while
 * the archive is open.
 */
export interface AnimalArchive {
  animalId: string
  penId: string
  penName: string
  title: string
  notes: string
  kind: AnimalKind
  seed: number
  reminderAt: number | null
  scale: number
  temper: number
  createdAt: number
  updatedAt: number
  done: boolean
  /** A newly created animal whose title has not been committed yet. */
  draft: boolean
}

/** A partial archive edit coming from the on-screen archive. */
export interface AnimalArchivePatch {
  title?: string
  notes?: string
  reminderAt?: number | null
}

/**
 * The beast carried out of the app window. The pasture renderer follows the
 * pointer and streams this state; the overlay draws a full copy so the beast
 * stays visible once the app window's clip cuts it off.
 */
export interface DragPreviewBeast {
  active: true
  animalId: string
  kind: AnimalKind
  seed: number
  temper: number
  done: boolean
  /** Rendered size of the pasture beast, in CSS pixels. */
  width: number
  height: number
  facing: 1 | -1
  /** Screen coordinates of the beast's visual centre. */
  x: number
  y: number
  /** True once the pointer is beyond the app window's content area. */
  outside: boolean
}

export type DragPreviewUpdate = DragPreviewBeast | { active: false }

/** Main process → overlay: which animal's archive to open. */
export interface ArchiveOpenRequest {
  animalId: string
}

/** Overlay → main process: an edit of the currently open archive. */
export interface ArchiveEditRequest {
  animalId: string
  patch: AnimalArchivePatch
}

/**
 * The archive's current contents. `archive` is null when the animal no
 * longer exists in the ranch.
 */
export interface ArchiveStatePayload {
  animalId: string
  archive: AnimalArchive | null
}

/** The only bridge exposed to the main pasture renderer. */
export interface PenDesktopApi {
  readonly bootstrap: BootstrapPayload
  save(document: RanchDocument): Promise<SaveResult>
  saveSync(document: RanchDocument): void
  /** Replace the screen-overlay reminder set. */
  setReminders(reminders: ReminderView[]): void
  /** Listen for a beast removed on the screen overlay. */
  onOverlayRemoved(listener: (removal: OverlayRemoval) => void): () => void
  /** Listen for an archive requested by the screen overlay. */
  onArchiveOpened(listener: (request: ArchiveOpenRequest) => void): () => void
  /** Listen for the on-screen archive closing. */
  onArchiveClosed(listener: () => void): () => void
  /** Listen for edits made in the on-screen archive. */
  onArchiveEditRequest(
    listener: (request: ArchiveEditRequest) => void,
  ): () => void
  /** Publish the current state of the open archive. */
  setArchive(state: ArchiveStatePayload): void
  /** Stream the beast being carried out of the app window (or end it). */
  setDragPreview(update: DragPreviewUpdate): void
}

/** The minimal bridge exposed to the transparent overlay renderer. */
export interface PenOverlayApi {
  onReminders(listener: (reminders: ReminderView[]) => void): () => void
  /** Remove one beast from the stage (dismiss reminder / call it home). */
  removeBeast(removal: OverlayRemoval): void
  setInteractive(interactive: boolean): void
  /** Ask the pasture renderer for an animal's archive, shown on screen. */
  openArchive(animalId: string): void
  /** Close the on-screen archive. */
  closeArchive(): void
  /** Edit the currently open archive. */
  editArchive(request: ArchiveEditRequest): void
  onArchiveState(
    listener: (state: ArchiveStatePayload) => void,
  ): () => void
  /** Receive the beast currently being carried out of the app window. */
  onDragPreview(
    listener: (update: DragPreviewUpdate) => void,
  ): () => void
}

/**
 * Cap for grazing beasts on one overlay stage. Due reminders always occupy
 * slots first and are never dropped by this limit; grazing animals only fill
 * the remaining slots. Both the renderer and the main process apply the same
 * rule so an animal is never hidden in the pasture without also being drawn
 * on the stage.
 */
export const OVERLAY_MAX_BEASTS = 100
