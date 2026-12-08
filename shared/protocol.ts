import {
  ANIMAL_ITEM_TEXT_MAX,
  ANIMAL_ITEMS_MAX,
  ANIMAL_TITLE_MAX,
  CHECKLIST_MAX_LEVEL,
  normalizeJournalOpacity,
  normalizeJournalSize,
  type AnimalKind,
  type ChecklistItem,
  type JournalSize,
  type RanchDocument,
} from './ranch'
import type { StageOuterEdges } from './displays'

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
  /**
   * Overlay renderer → main process: this stage observed Ctrl being held or
   * released. Pinned papers yield the pointer while it is held.
   */
  overlayControlThrough: 'pen:overlay-control-through',
  /**
   * Overlay renderer → main process: a paper/beast gesture currently owns
   * the pointer, so Ctrl must not yield the stage mid-capture.
   */
  overlayGesture: 'pen:overlay-gesture',
  /** Pasture renderer → main process: the pasture window observed Ctrl. */
  controlThrough: 'pen:control-through',
  /** Main process → overlay renderer: the shared Ctrl-through state. */
  overlayControlState: 'pen:overlay-control-state',
  /** Overlay renderer → main process: open this animal's archive on screen. */
  overlayArchiveOpen: 'pen:overlay-archive-open',
  /** Overlay renderer → main process: close the on-screen archive. */
  overlayArchiveClose: 'pen:overlay-archive-close',
  /** Overlay renderer → main process: pin the open archive on the screen. */
  overlayArchivePin: 'pen:overlay-archive-pin',
  /** Overlay renderer → main process: remove one pinned archive. */
  overlayArchiveUnpin: 'pen:overlay-archive-unpin',
  /** Main process → overlay renderer: close this stage's local modal paper. */
  overlayArchiveDismiss: 'pen:overlay-archive-dismiss',
  /** Main process → overlay renderer: the pinned archive ids on the stage. */
  overlayPinnedArchives: 'pen:overlay-pinned-archives',
  /** Pasture renderer → main process: pin this animal's archive on screen. */
  pinArchive: 'pen:pin-archive',
  /** Overlay renderer → main process: edit the open archive. */
  overlayArchiveEdit: 'pen:overlay-archive-edit',
  /** Main process → main renderer: this on-screen paper is open (or needs its state resent). */
  archiveOpened: 'pen:archive-opened',
  /** Main process → main renderer: this archive was pinned on the stage. */
  archivePinned: 'pen:archive-pinned',
  /** Main process → main renderer: this on-screen paper closed. */
  archiveClosed: 'pen:archive-closed',
  /** Main process → main renderer: apply this archive edit. */
  archiveEditRequest: 'pen:archive-edit-request',
  /** Main renderer → main process: the current state of the open archive. */
  archiveState: 'pen:archive-state',
  /** Main process → overlay renderer: the current archive state. */
  overlayArchiveState: 'pen:overlay-archive-state',
  /** Main process → overlay renderer: the stage's screen-edge facts. */
  overlayStageInfo: 'pen:overlay-stage-info',
  /** Overlay renderer → main process: a beast carried between displays. */
  overlayCarry: 'pen:overlay-carry',
  /** Main process → other overlay stages: draw this carried beast. */
  overlayCarryState: 'pen:overlay-carry-state',
  /** Overlay renderer → main process: release the carried beast here. */
  overlayCarryDrop: 'pen:overlay-carry-drop',
  /** Main process → overlay renderer: how that drop was resolved. */
  overlayCarryResult: 'pen:overlay-carry-result',
  /** Main renderer → main process: the beast currently being carried. */
  dragPreview: 'pen:drag-preview',
  /** Main process → overlay renderer: draw/move the carried beast. */
  overlayDragPreview: 'pen:overlay-drag-preview',
  /** Main renderer → main process: the pasture's mute switch changed. */
  soundState: 'pen:sound-state',
  /** Main process → overlay renderer: obey this mute switch. */
  overlaySoundState: 'pen:overlay-sound-state',
  /**
   * Main process → pasture renderer: the window became visible or was
   * minimised/hidden. The Page Visibility API cannot be used for this while
   * background throttling is disabled, so the window events are authoritative.
   */
  windowVisibility: 'pen:window-visibility',
} as const

export interface BootstrapPayload {
  document: RanchDocument
  /** App version, so the renderer can show version notices and remember them. */
  version: string
  /** Non-fatal notice, e.g. recovered from a backup after corruption. */
  warning?: string
}

export interface SaveResult {
  savedAt: number
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

/**
 * Strict IPC validation for a checklist snapshot. The archive renderer is a
 * separate window, so its edits cross a trust boundary before reaching the
 * pasture store. Returns null for any malformed row.
 */
export function readChecklistItems(
  value: unknown,
): ChecklistItem[] | null {
  if (!Array.isArray(value) || value.length > ANIMAL_ITEMS_MAX) return null
  const items: ChecklistItem[] = []
  const seen = new Set<string>()
  for (const entry of value) {
    if (!isRecord(entry)) return null
    const { id, text, done, level } = entry
    if (typeof id !== 'string' || id.length === 0 || id.length > 200) {
      return null
    }
    if (typeof text !== 'string') return null
    if (typeof done !== 'boolean') return null
    if (
      typeof level !== 'number' ||
      !Number.isInteger(level) ||
      level < 0 ||
      level > CHECKLIST_MAX_LEVEL
    ) {
      return null
    }
    if (seen.has(id)) return null
    seen.add(id)
    items.push({
      id,
      text: text.slice(0, ANIMAL_ITEM_TEXT_MAX),
      done,
      level,
    })
  }
  return items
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
  /** True when a released beast never gets a grazing bubble: already fully
      grown, or nothing left to quote (no unfinished row and no name). */
  mute: boolean
  /**
   * Texts of unfinished checklist rows that a released beast may quote in
   * its grazing bubble. Due reminders ignore this list and keep showing the
   * animal's title.
   */
  bubbleItems: string[]
  /**
   * Screen coordinates where a freshly added beast should land once. The
   * overlay uses it for a grazing beast dropped from the pasture and for any
   * beast carried between stage displays; afterwards the normal roaming
   * simulation takes over.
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
  items: ChecklistItem[]
  kind: AnimalKind
  seed: number
  reminderAt: number | null
  temper: number
  createdAt: number
  updatedAt: number
  done: boolean
  /** This animal's own paper size, or null for the default minimum. */
  journalSize: JournalSize | null
  /** Pinned-paper opacity, 0.2–1. The full-screen paper always stays opaque. */
  journalOpacity: number
  /** A newly created animal whose title has not been committed yet. */
  draft: boolean
}

/** A partial archive edit coming from the on-screen archive. */
export interface AnimalArchivePatch {
  title?: string
  items?: ChecklistItem[]
  reminderAt?: number | null
  journalSize?: JournalSize | null
  journalOpacity?: number
}

/**
 * Validate one archive edit patch from an untrusted renderer. Both the main
 * process and the pasture preload sit on this trust boundary; they share this
 * single whitelist so a new patch field can never be silently dropped by one
 * of two duplicated validators. Returns null for a malformed patch or one
 * that carries no recognised field.
 */
export function readAnimalArchivePatch(
  value: unknown,
): AnimalArchivePatch | null {
  if (!isRecord(value)) return null
  const patch: AnimalArchivePatch = {}
  let any = false
  if ('title' in value) {
    if (typeof value.title !== 'string') return null
    patch.title = value.title.slice(0, ANIMAL_TITLE_MAX)
    any = true
  }
  if ('items' in value) {
    const items = readChecklistItems(value.items)
    if (!items) return null
    patch.items = items
    any = true
  }
  if ('reminderAt' in value) {
    const at = value.reminderAt
    if (
      at !== null &&
      (typeof at !== 'number' ||
        !Number.isFinite(at) ||
        at <= 0 ||
        at > 253_402_300_799_000)
    ) {
      return null
    }
    patch.reminderAt = at === null ? null : Math.round(at)
    any = true
  }
  if ('journalSize' in value) {
    if (value.journalSize === null) {
      patch.journalSize = null
    } else {
      const size = normalizeJournalSize(value.journalSize)
      if (!size) return null
      patch.journalSize = size
    }
    any = true
  }
  if ('journalOpacity' in value) {
    if (
      typeof value.journalOpacity !== 'number' ||
      !Number.isFinite(value.journalOpacity)
    ) {
      return null
    }
    patch.journalOpacity = normalizeJournalOpacity(value.journalOpacity)
    any = true
  }
  return any ? patch : null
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

/**
 * A beast being dragged on the screen overlay. Its pose is expressed in
 * screen coordinates so the stage on the display under the pointer can draw
 * the body at exactly the same physical spot while the source stage keeps the
 * pointer captured.
 */
export interface CarriedBeastPose {
  key: string
  kind: AnimalKind
  seed: number
  temper: number
  /** The source stage's rendered body size, in CSS pixels. */
  width: number
  height: number
  facing: 1 | -1
  /** Screen coordinates of the body's visual centre. */
  x: number
  y: number
  /**
   * Pointer screen coordinates at the same instant. The target stage uses
   * them to show the same outer-edge dismissal cue as the source stage.
   */
  pointerX: number
  pointerY: number
}

export interface CarryDrop {
  key: string
  /** Pointer screen coordinates; they decide the target display. */
  x: number
  y: number
}

/**
 * How a drop was resolved: `kept` leaves the beast on its current stage,
 * `moved` reassigns it to the display under the pointer, and `removed`
 * dismisses the reminder or calls the grazing beast home.
 */
export type CarryDropOutcome = 'kept' | 'moved' | 'removed'

export interface CarryDropResult {
  key: string
  outcome: CarryDropOutcome
}

/** Facts about the stage's display that only the main process can know. */
export interface OverlayStageInfo {
  /** This stage display's bounds in screen coordinates. */
  bounds: { x: number; y: number; width: number; height: number }
  /** Edges of that display that border no other display. */
  outerEdges: StageOuterEdges
}

/** Main process → overlay: which animal's archive to open. */
export interface ArchiveOpenRequest {
  animalId: string
}

/**
 * Main process → pasture renderer: this on-screen archive is gone. Every open
 * paper (modal or pinned) is tracked by animal id, so a close is per-animal.
 */
export interface ArchiveCloseNotice {
  animalId: string
}

/** Main process → pasture renderer: this animal's archive was pinned. */
export interface ArchivePinNotice {
  animalId: string
}

/**
 * Overlay → main process: an edit of the currently open archive. `seq`
 * numbers the overlay's edits so the echoed state can be ordered against
 * them: an echo whose `ackedSeq` is lower than the latest edit is stale and
 * must not clobber the local document.
 */
export interface ArchiveEditRequest {
  animalId: string
  seq: number
  patch: AnimalArchivePatch
}

/**
 * The archive's current contents. `archive` is null when the animal no
 * longer exists in the ranch. `ackedSeq` counts how many of the overlay's
 * numbered edits the pasture store has already applied.
 */
export interface ArchiveStatePayload {
  animalId: string
  ackedSeq: number
  archive: AnimalArchive | null
}

/** Host platform, narrowed to what the renderer's window chrome needs. */
export type DesktopPlatform = 'win32' | 'darwin' | 'other'

/** The only bridge exposed to the main pasture renderer. */
export interface PenDesktopApi {
  readonly bootstrap: BootstrapPayload
  /** Used to clear the native caption buttons when anchoring top-right UI. */
  readonly platform: DesktopPlatform
  save(document: RanchDocument): Promise<SaveResult>
  saveSync(document: RanchDocument): void
  /** Replace the screen-overlay reminder set. */
  setReminders(reminders: ReminderView[]): void
  /** Listen for a beast removed on the screen overlay. */
  onOverlayRemoved(listener: (removal: OverlayRemoval) => void): () => void
  /** Listen for an on-screen paper that needs its data. */
  onArchiveOpened(listener: (request: ArchiveOpenRequest) => void): () => void
  /** Listen for an archive being pinned onto the screen stage. */
  onArchivePinned(listener: (notice: ArchivePinNotice) => void): () => void
  /** Listen for an on-screen paper closing. */
  onArchiveClosed(listener: (notice: ArchiveCloseNotice) => void): () => void
  /** Listen for edits made in the on-screen archive. */
  onArchiveEditRequest(
    listener: (request: ArchiveEditRequest) => void,
  ): () => void
  /** Publish the current state of the open archive. */
  setArchive(state: ArchiveStatePayload): void
  /** Pin this animal's archive onto the screen stage. */
  pinArchive(animalId: string, archive?: AnimalArchive | null): void
  /** Stream the beast being carried out of the app window (or end it). */
  setDragPreview(update: DragPreviewUpdate): void
  /** Keep the screen stages in sync with the pasture's mute switch. */
  setSoundEnabled(enabled: boolean): void
  /**
   * Report whether Ctrl is held in the pasture window. While it is held, the
   * stages that carry pinned papers yield the pointer so clicks reach the
   * window below the paper.
   */
  setControlThrough(enabled: boolean): void
  /**
   * Listen for the pasture window becoming visible or minimised/hidden. The
   * pasture's own voices stop while it is not visible; the screen stages are
   * independent and keep obeying only the mute switch.
   */
  onWindowVisibility(listener: (visible: boolean) => void): () => void
}

/** The minimal bridge exposed to the transparent overlay renderer. */
export interface PenOverlayApi {
  onReminders(listener: (reminders: ReminderView[]) => void): () => void
  /** Remove one beast from the stage (dismiss reminder / call it home). */
  removeBeast(removal: OverlayRemoval): void
  setInteractive(interactive: boolean): void
  /**
   * Report whether Ctrl is held on this stage. The main process combines it
   * with the stage's gesture flag to decide whether to yield the pointer.
   */
  setControlThrough(enabled: boolean): void
  /** Report a pointer-capturing paper/beast gesture on this stage. */
  setGesture(busy: boolean): void
  /** Listen for the shared Ctrl-through state (also replayed on load). */
  onControlThrough(listener: (enabled: boolean) => void): () => void
  /** Ask the pasture renderer for an animal's archive, shown on screen. */
  openArchive(animalId: string): void
  /** Close the on-screen archive. */
  closeArchive(): void
  /** Pin the currently open modal archive, turning it into a floating paper. */
  pinArchive(animalId: string): void
  /** Remove one pinned archive from the stage. */
  unpinArchive(animalId: string): void
  /** The pinned archive ids currently on the stage. */
  onPinnedArchives(listener: (animalIds: string[]) => void): () => void
  /**
   * The main process closed this stage's modal paper (a pinned paper owned
   * the animal, or another display's paper took the single modal slot).
   */
  onArchiveDismiss(listener: (notice: ArchiveCloseNotice) => void): () => void
  /** Edit the currently open archive. */
  editArchive(request: ArchiveEditRequest): void
  onArchiveState(
    listener: (state: ArchiveStatePayload) => void,
  ): () => void
  /** Receive the beast currently being carried out of the app window. */
  onDragPreview(
    listener: (update: DragPreviewUpdate) => void,
  ): () => void
  /**
   * Stream a stage beast carried towards another display, or end the carry
   * with null. The source stage keeps the pointer capture; every other stage
   * draws the body while it is inside its own display.
   */
  carryBeast(beast: CarriedBeastPose | null): void
  /** Release the carried beast at a pointer position in screen coordinates. */
  dropBeast(drop: CarryDrop): void
  /** Another stage is carrying a beast; draw it when it is on this display. */
  onCarryState(listener: (state: CarriedBeastPose | null) => void): () => void
  /** The main process resolved this stage's drop. */
  onCarryResult(listener: (result: CarryDropResult) => void): () => void
  /** Which edges of this stage continue into another display. */
  onStageInfo(listener: (info: OverlayStageInfo) => void): () => void
  /**
   * The pasture's current mute switch. The stage's own voices obey it, but
   * the switch is independent of whether the pasture window is minimised.
   */
  onSoundEnabled(listener: (enabled: boolean) => void): () => void
}

/**
 * Cap for grazing beasts on one overlay stage. Due reminders always occupy
 * slots first and are never dropped by this limit; grazing animals only fill
 * the remaining slots. Both the renderer and the main process apply the same
 * rule so an animal is never hidden in the pasture without also being drawn
 * on the stage.
 */
export const OVERLAY_MAX_BEASTS = 100
