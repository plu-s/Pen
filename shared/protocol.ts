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

/** Event names used by the Tauri host bridge (`desktop/tauri.ts`). */
export const HOST_EVENTS = {
  overlayState: 'pen:overlay-state',
  overlayRemoved: 'pen:overlay-removed',
  archiveOpened: 'pen:archive-opened',
  archivePinned: 'pen:archive-pinned',
  archiveClosed: 'pen:archive-closed',
  archiveEditRequest: 'pen:archive-edit-request',
  overlayArchiveState: 'pen:overlay-archive-state',
  overlayArchiveDismiss: 'pen:overlay-archive-dismiss',
  overlayPinnedArchives: 'pen:overlay-pinned-archives',
  overlayStageInfo: 'pen:overlay-stage-info',
  overlayCarryState: 'pen:overlay-carry-state',
  overlayCarryResult: 'pen:overlay-carry-result',
  overlayDragPreview: 'pen:overlay-drag-preview',
  overlaySoundState: 'pen:overlay-sound-state',
  overlayControlState: 'pen:overlay-control-state',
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

/** A point in screen DIP coordinates (the virtual desktop origin is 0,0). */
export interface ScreenPoint {
  x: number
  y: number
}

/**
 * One pinned archive on a stage. `position` is the paper centre in screen
 * coordinates when the pin came from the pasture, so the floating paper
 * appears exactly where the in-app archive was; it is absent for papers
 * pinned on the stage itself (which already know their position).
 */
export interface PinnedArchiveView {
  animalId: string
  position?: ScreenPoint | null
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
  /** Populated once during async bridge initialisation, before render. */
  readonly bootstrap: BootstrapPayload
  /** Used to clear the native caption buttons when anchoring top-right UI. */
  readonly platform: DesktopPlatform
  save(document: RanchDocument): Promise<SaveResult>
  /**
   * The host (window close button or close-requested event) asks the
   * renderer to finish its pending work; resolve once the snapshot is saved
   * and the host may destroy the window.
   */
  onCloseRequested(listener: () => Promise<void>): () => void
  /** Ask the host to close the main window (runs the close handshake). */
  closeWindow(): void
  minimizeWindow(): void
  toggleMaximizeWindow(): void
  startWindowDrag(): void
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
  pinArchive(
    animalId: string,
    archive?: AnimalArchive | null,
    position?: ScreenPoint | null,
  ): void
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

/**
 * One sample of the global pointer streamed by the host. `screenX/screenY`
 * are screen DIPs (Electron's `event.screenX/screenY`); `clientX/clientY`
 * are CSS pixels relative to the stage window; `inside` is false when the
 * pointer is not on this stage's display. `buttons` uses the DOM bitmask
 * (1 = left, 2 = right, 4 = middle, 8 = x-button).
 */
export interface PointerSample {
  screenX: number
  screenY: number
  clientX: number
  clientY: number
  buttons: number
  ctrl: boolean
  inside: boolean
}

/** The minimal bridge exposed to the transparent overlay renderer. */
export interface PenOverlayApi {
  /**
   * Register this stage renderer's event listeners and pointer channel with
   * the host, then resolve. The host replays the current snapshots once the
   * returned promise resolves (all listeners and commands are now live).
   */
  bind(): Promise<void>
  /**
   * The global pointer as polled by the host: replacing Electron's
   * `setIgnoreMouseEvents(true, { forward: true })`. Always available in the
   * Tauri host.
   */
  onPointerSample(listener: (sample: PointerSample) => void): () => void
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
  /** The pinned archives currently on the stage, with optional screen positions. */
  onPinnedArchives(listener: (archives: PinnedArchiveView[]) => void): () => void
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
