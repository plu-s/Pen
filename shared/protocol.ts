import type { AnimalKind, RanchDocument } from './ranch'

/** IPC channel names shared by main, preload and the two renderers. */
export const IPC_CHANNELS = {
  bootstrap: 'pen:bootstrap',
  save: 'pen:save',
  saveSync: 'pen:save-sync',
  /** Main renderer → main process: the current on-screen reminder set. */
  reminderState: 'pen:reminder-state',
  /** Main process → main renderer: the overlay dismissed one reminder. */
  reminderDismissed: 'pen:reminder-dismissed',
  /** Main process → overlay renderer: draw this reminder set. */
  overlayState: 'pen:overlay-state',
  /** Overlay renderer → main process: dismiss one reminder. */
  overlayDismiss: 'pen:overlay-dismiss',
  /** Overlay renderer → main process: pointer is/is not over an animal. */
  overlayInteractive: 'pen:overlay-interactive',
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
 * due reminder or one beast of a herd released to graze the screen.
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
  /** True when the beast is out grazing, not reminding: transient bubbles
      only, and never dismissible from the overlay. */
  grazing: boolean
  /** True when the beast never gets a grazing bubble (no name, or already
      fully grown). */
  mute: boolean
}

export interface ReminderDismissal {
  penId: string
  animalId: string
  at: number
}

/**
 * Cap for grazing beasts on one overlay stage. Due reminders always occupy
 * slots first and are never dropped by this limit; grazing animals only fill
 * the remaining slots. Both the renderer and the main process apply the same
 * rule so an animal is never hidden in the pasture without also being drawn
 * on the stage.
 */
export const OVERLAY_MAX_BEASTS = 100

/** The only bridge exposed to the main pasture renderer. */
export interface PenDesktopApi {
  readonly bootstrap: BootstrapPayload
  save(document: RanchDocument): Promise<SaveResult>
  saveSync(document: RanchDocument): void
  /** Replace the screen-overlay reminder set. */
  setReminders(reminders: ReminderView[]): void
  /** Listen for a dismissal coming from the screen overlay. */
  onReminderDismissed(listener: (dismissal: ReminderDismissal) => void): void
}

/** The minimal bridge exposed to the transparent overlay renderer. */
export interface PenOverlayApi {
  onReminders(listener: (reminders: ReminderView[]) => void): void
  dismiss(dismissal: ReminderDismissal): void
  setInteractive(interactive: boolean): void
}
