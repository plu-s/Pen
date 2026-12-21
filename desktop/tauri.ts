/**
 * Tauri host client. Builds the `PenDesktopApi` (pasture window) and
 * `PenOverlayApi` (stage windows) objects from the same contract the Electron
 * preload exposed, so `src/**` needs almost no knowledge of the host.
 */
import { Channel, invoke } from '@tauri-apps/api/core'
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow'
import { HOST_EVENTS as EVENTS } from '@shared/protocol'
import type {
  AnimalArchive,
  AnimalArchivePatch,
  ArchiveCloseNotice,
  ArchiveEditRequest,
  ArchiveOpenRequest,
  ArchivePinNotice,
  ArchiveStatePayload,
  BootstrapPayload,
  CarriedBeastPose,
  CarryDrop,
  CarryDropResult,
  DragPreviewUpdate,
  OverlayRemoval,
  OverlayStageInfo,
  PenDesktopApi,
  PenOverlayApi,
  PinnedArchiveView,
  PointerSample,
  ReminderView,
  ScreenPoint,
} from '@shared/protocol'
import type { RanchDocument } from '@shared/ranch'

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function readAnimalId(value: unknown): string | null {
  if (!isRecord(value)) return null
  return typeof value.animalId === 'string' && value.animalId.length > 0
    ? value.animalId
    : null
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
  if (typeof value.seq !== 'number' || !Number.isInteger(value.seq) || value.seq < 1) {
    return null
  }
  return {
    animalId,
    seq: value.seq,
    patch: value.patch as AnimalArchivePatch,
  }
}

/**
 * One async event subscription managed as a set of local listeners. Tauri's
 * `listen` returns a Promise<unlisten>; listeners registered before it
 * resolves must still receive events, so the unlisten is awaited and then
 * attached.
 */
class EventBus<T> {
  private readonly listeners = new Set<(payload: T) => void>()
  private armed: Promise<void> | null = null
  private readonly event: string
  private readonly parse: (raw: unknown) => T | null | undefined
  /** Last parsed payload, replayed to late subscribers (like the Electron
   * preloads did for host snapshots). */
  private hasLast = false
  private last: T | undefined
  /** Optional keyed buffer (archive states are kept per animal id). */
  private readonly keyOf: ((payload: T) => string) | null
  private readonly keyed = new Map<string, T>()
  /** When true, the bus does not replay its last value to new subscribers. */
  private readonly transient: boolean

  constructor(
    event: string,
    parse: (raw: unknown) => T | null | undefined,
    options: { buffer?: boolean; keyOf?: (payload: T) => string } = {},
  ) {
    this.event = event
    this.parse = parse
    this.transient = options.buffer === false
    this.keyOf = options.keyOf ?? null
  }

  arm(): Promise<void> {
    if (this.armed) return this.armed
    this.armed = (async () => {
      try {
        const window = getCurrentWebviewWindow()
        await window.listen<unknown>(this.event, (event) => {
          const payload = this.parse(event.payload)
          if (payload === null || payload === undefined) return
          this.store(payload)
          for (const listener of this.listeners) listener(payload)
        })
      } catch (error) {
        console.error(`[pen] listen ${this.event}:`, error)
      }
    })()
    return this.armed
  }

  private store(payload: T): void {
    if (this.transient) return
    if (this.keyOf) {
      this.keyed.set(this.keyOf(payload), payload)
      return
    }
    this.last = payload
    this.hasLast = true
  }

  subscribe(listener: (payload: T) => void): () => void {
    this.listeners.add(listener)
    void this.arm()
    if (!this.transient) {
      if (this.keyOf) {
        for (const value of this.keyed.values()) listener(value)
      } else if (this.hasLast) {
        listener(this.last as T)
      }
    }
    return () => {
      this.listeners.delete(listener)
    }
  }
}

class DesktopBridge implements PenDesktopApi {
  bootstrap: BootstrapPayload
  readonly platform = 'win32' as const
  private readonly overlayRemovedBus: EventBus<OverlayRemoval>
  private readonly archiveOpenedBus: EventBus<ArchiveOpenRequest>
  private readonly archivePinnedBus: EventBus<ArchivePinNotice>
  private readonly archiveClosedBus: EventBus<ArchiveCloseNotice>
  private readonly archiveEditBus: EventBus<ArchiveEditRequest>
  private readonly visibilityBus: EventBus<boolean>
  private closeBusy = false
  private readonly closeHandlers = new Set<() => Promise<void>>()
  private lastDocument: RanchDocument | null = null

  constructor(bootstrap: BootstrapPayload) {
    this.bootstrap = bootstrap
    this.overlayRemovedBus = new EventBus(EVENTS.overlayRemoved, readRemoval)
    this.archiveOpenedBus = new EventBus(EVENTS.archiveOpened, (value) => {
      const animalId = readAnimalId(value)
      return animalId ? { animalId } : null
    }, { buffer: false })
    this.archivePinnedBus = new EventBus(EVENTS.archivePinned, (value) => {
      const animalId = readAnimalId(value)
      return animalId ? { animalId } : null
    }, { buffer: false })
    this.archiveClosedBus = new EventBus(EVENTS.archiveClosed, (value) => {
      const animalId = readAnimalId(value)
      return animalId ? { animalId } : null
    }, { buffer: false })
    this.archiveEditBus = new EventBus<ArchiveEditRequest>(
      EVENTS.archiveEditRequest,
      readEditRequest,
      { buffer: false },
    )
    this.visibilityBus = new EventBus(EVENTS.windowVisibility, (value) =>
      typeof value === 'boolean' ? value : null,
    )
  }

  /** Register the host's close-requested handler with the native window. */
  async attachCloseHandshake(): Promise<void> {
    const window = getCurrentWebviewWindow()
    await window.onCloseRequested(async (event) => {
      // The host asked to close; keep the window alive until the snapshot is
      // on disk, then destroy it explicitly.
      event.preventDefault()
      if (this.closeBusy) return
      this.closeBusy = true
      try {
        await this.flushForClose()
        await invoke('close_main_window')
      } finally {
        this.closeBusy = false
      }
    })
  }

  private async flushForClose(): Promise<void> {
    for (const handler of this.closeHandlers) {
      try {
        await handler()
      } catch (error) {
        console.error('[pen] close handler failed:', error)
      }
    }
    try {
      if (this.lastDocument) await this.save(this.lastDocument)
    } catch {
      // Best effort at shutdown; the last debounced save is already on disk.
    }
  }

  save(document: RanchDocument): Promise<{ savedAt: number }> {
    this.lastDocument = document
    return invoke<{ savedAt: number }>('save_document', { document })
  }

  onCloseRequested(listener: () => Promise<void>): () => void {
    this.closeHandlers.add(listener)
    return () => {
      this.closeHandlers.delete(listener)
    }
  }

  closeWindow(): void {
    void this.flushForClose().finally(() => {
      void invoke('close_main_window')
    })
  }

  minimizeWindow(): void {
    void invoke('window_minimize')
  }

  toggleMaximizeWindow(): void {
    void invoke('window_toggle_maximize')
  }

  startWindowDrag(): void {
    void invoke('window_start_drag')
  }

  setReminders(reminders: ReminderView[]): void {
    void invoke('reminder_state', { list: reminders })
  }

  onOverlayRemoved(listener: (removal: OverlayRemoval) => void): () => void {
    return this.overlayRemovedBus.subscribe(listener)
  }

  onArchiveOpened(listener: (request: ArchiveOpenRequest) => void): () => void {
    return this.archiveOpenedBus.subscribe(listener)
  }

  onArchivePinned(listener: (notice: ArchivePinNotice) => void): () => void {
    return this.archivePinnedBus.subscribe(listener)
  }

  onArchiveClosed(listener: (notice: ArchiveCloseNotice) => void): () => void {
    return this.archiveClosedBus.subscribe(listener)
  }

  onArchiveEditRequest(listener: (request: ArchiveEditRequest) => void): () => void {
    return this.archiveEditBus.subscribe(listener)
  }

  setArchive(state: ArchiveStatePayload): void {
    void invoke('archive_state', { statePayload: state })
  }

  pinArchive(
    animalId: string,
    archive?: AnimalArchive | null,
    position?: ScreenPoint | null,
  ): void {
    const value: Record<string, unknown> = { animalId }
    if (archive !== undefined) value.archive = archive
    if (position !== undefined) value.position = position
    void invoke('pin_archive', { value })
  }

  closeArchive(animalId: string): void {
    void invoke('close_archive_from_pasture', { animalId })
  }

  setDragPreview(update: DragPreviewUpdate): void {
    void invoke('drag_preview', { update })
  }

  setSoundEnabled(enabled: boolean): void {
    void invoke('sound_state', { enabled })
  }

  setControlThrough(enabled: boolean): void {
    void invoke('control_through', { enabled })
  }

  onWindowVisibility(listener: (visible: boolean) => void): () => void {
    return this.visibilityBus.subscribe(listener)
  }
}

/**
 * Create the pasture bridge. Runs `bootstrap` first; the returned promise
 * resolves only once every event listener has been armed, so no host event
 * can sneak in between listener registration and render.
 */
export async function createDesktopApi(): Promise<PenDesktopApi> {
  const payload = await invoke<BootstrapPayload>('bootstrap')
  const bridge = new DesktopBridge(payload)
  await Promise.all([
    bridge['overlayRemovedBus'].arm(),
    bridge['archiveOpenedBus'].arm(),
    bridge['archivePinnedBus'].arm(),
    bridge['archiveClosedBus'].arm(),
    bridge['archiveEditBus'].arm(),
    bridge['visibilityBus'].arm(),
  ])
  await bridge.attachCloseHandshake()
  return bridge
}

// ---------------------------------------------------------------------------
// Stage (overlay) bridge
// ---------------------------------------------------------------------------

class OverlayBridge implements PenOverlayApi {
  private readonly remindersBus: EventBus<ReminderView[]>
  private readonly pinnedBus: EventBus<PinnedArchiveView[]>
  private readonly dismissBus: EventBus<ArchiveCloseNotice>
  private readonly archiveStateBus: EventBus<ArchiveStatePayload>
  private readonly dragPreviewBus: EventBus<DragPreviewUpdate>
  private readonly stageInfoBus: EventBus<OverlayStageInfo>
  private readonly soundBus: EventBus<boolean>
  private readonly controlBus: EventBus<boolean>
  private readonly carryBus: EventBus<CarriedBeastPose | null>
  private readonly carryResultBus: EventBus<{
    key: string
    outcome: 'kept' | 'moved' | 'removed'
  }>
  private readonly pointerBus = new Set<(sample: PointerSample) => void>()
  private readonly pointerChannel: Channel<PointerSample>
  private bound: Promise<void> | null = null

  constructor() {
    this.remindersBus = new EventBus(EVENTS.overlayState, (value) =>
      Array.isArray(value) ? (value as ReminderView[]) : null,
    )
    this.pinnedBus = new EventBus(EVENTS.overlayPinnedArchives, (value) => {
      if (!Array.isArray(value)) return null
      const views: PinnedArchiveView[] = []
      for (const item of value) {
        if (typeof item === 'string') {
          views.push({ animalId: item })
          continue
        }
        const animalId = readAnimalId(item)
        if (!animalId) continue
        let position: ScreenPoint | null = null
        if (isRecord(item) && isRecord(item.position)) {
          const x = item.position.x
          const y = item.position.y
          if (
            typeof x === 'number' &&
            Number.isFinite(x) &&
            typeof y === 'number' &&
            Number.isFinite(y)
          ) {
            position = { x, y }
          }
        }
        views.push({ animalId, position })
      }
      return views
    })
    this.dismissBus = new EventBus(EVENTS.overlayArchiveDismiss, (value) => {
      const animalId = readAnimalId(value)
      return animalId ? { animalId } : null
    }, { buffer: false })
    this.archiveStateBus = new EventBus(EVENTS.overlayArchiveState, (value) =>
      isRecord(value) && typeof value.animalId === 'string' && value.animalId.length > 0
        ? (value as unknown as ArchiveStatePayload)
        : null,
      { keyOf: (state) => state.animalId },
    )
    this.dragPreviewBus = new EventBus(EVENTS.overlayDragPreview, (value) =>
      isRecord(value) && typeof value.active === 'boolean'
        ? (value as unknown as DragPreviewUpdate)
        : null,
    )
    this.stageInfoBus = new EventBus<OverlayStageInfo>(
      EVENTS.overlayStageInfo,
      (value) =>
        isRecord(value) && isRecord(value.outerEdges)
          ? (value as unknown as OverlayStageInfo)
          : null,
    )
    this.soundBus = new EventBus(EVENTS.overlaySoundState, (value) =>
      typeof value === 'boolean' ? value : null,
    )
    this.controlBus = new EventBus(EVENTS.overlayControlState, (value) =>
      typeof value === 'boolean' ? value : null,
    )
    this.carryBus = new EventBus<CarriedBeastPose | null>(
      EVENTS.overlayCarryState,
      (value) =>
        value === null || isRecord(value)
          ? (value as unknown as CarriedBeastPose | null)
          : null,
    )
    this.carryResultBus = new EventBus(EVENTS.overlayCarryResult, (value) => {
      if (!isRecord(value) || typeof value.key !== 'string') return null
      const outcome = value.outcome
      if (outcome !== 'kept' && outcome !== 'moved' && outcome !== 'removed') return null
      return { key: value.key, outcome }
    }, { buffer: false })
    this.pointerChannel = new Channel<PointerSample>()
    this.pointerChannel.onmessage = (sample) => {
      for (const listener of this.pointerBus) listener(sample)
    }
  }

  /**
   * Register event listeners and the pointer channel, then tell the host the
   * renderer is ready to receive replayed snapshots.
   */
  bind(): Promise<void> {
    if (this.bound) return this.bound
    this.bound = (async () => {
      await Promise.all([
        this.remindersBus.arm(),
        this.pinnedBus.arm(),
        this.dismissBus.arm(),
        this.archiveStateBus.arm(),
        this.dragPreviewBus.arm(),
        this.stageInfoBus.arm(),
        this.soundBus.arm(),
        this.controlBus.arm(),
        this.carryBus.arm(),
        this.carryResultBus.arm(),
      ])
      await invoke('overlay_pointer_channel', { channel: this.pointerChannel })
    })()
    return this.bound
  }

  onPointerSample(listener: (sample: PointerSample) => void): () => void {
    this.pointerBus.add(listener)
    return () => {
      this.pointerBus.delete(listener)
    }
  }

  onReminders(listener: (reminders: ReminderView[]) => void): () => void {
    return this.remindersBus.subscribe(listener)
  }

  removeBeast(removal: OverlayRemoval): void {
    void invoke('overlay_removal', { removal })
  }

  setInteractive(interactive: boolean): void {
    void invoke('overlay_interactive', { interactive })
  }

  setControlThrough(enabled: boolean): void {
    void invoke('overlay_control_through', { enabled })
  }

  setGesture(busy: boolean): void {
    void invoke('overlay_gesture', { busy })
  }

  onControlThrough(listener: (enabled: boolean) => void): () => void {
    return this.controlBus.subscribe(listener)
  }

  openArchive(animalId: string): void {
    void invoke('overlay_archive_open', { value: { animalId } })
  }

  closeArchive(): void {
    void invoke('overlay_archive_close')
  }

  pinArchive(animalId: string): void {
    void invoke('overlay_archive_pin', { value: { animalId } })
  }

  unpinArchive(animalId: string): void {
    void invoke('overlay_archive_unpin', { value: { animalId } })
  }

  onPinnedArchives(listener: (archives: PinnedArchiveView[]) => void): () => void {
    return this.pinnedBus.subscribe(listener)
  }

  onArchiveDismiss(listener: (notice: ArchiveCloseNotice) => void): () => void {
    return this.dismissBus.subscribe(listener)
  }

  editArchive(request: ArchiveEditRequest): void {
    void invoke('overlay_archive_edit', { value: request })
  }

  onArchiveState(listener: (state: ArchiveStatePayload) => void): () => void {
    return this.archiveStateBus.subscribe(listener)
  }

  onDragPreview(listener: (update: DragPreviewUpdate) => void): () => void {
    return this.dragPreviewBus.subscribe(listener)
  }

  carryBeast(beast: CarriedBeastPose | null): void {
    void invoke('overlay_carry', { value: beast })
  }

  dropBeast(drop: CarryDrop): void {
    void invoke('overlay_carry_drop', { value: drop })
  }

  onCarryState(listener: (state: CarriedBeastPose | null) => void): () => void {
    return this.carryBus.subscribe(listener)
  }

  onCarryResult(listener: (result: CarryDropResult) => void): () => void {
    return this.carryResultBus.subscribe(listener)
  }

  onStageInfo(listener: (info: OverlayStageInfo) => void): () => void {
    return this.stageInfoBus.subscribe(listener)
  }

  onSoundEnabled(listener: (enabled: boolean) => void): () => void {
    return this.soundBus.subscribe(listener)
  }
}

/** Create the stage bridge and expose it as `window.penOverlay`. */
export function createOverlayApi(): PenOverlayApi {
  const bridge = new OverlayBridge()
  return bridge
}
