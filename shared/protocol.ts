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
  /** Main process → overlay renderer: global cursor position (window DIP). */
  overlayCursor: 'pen:overlay-cursor',
  /** Overlay renderer → main process: dismiss one reminder. */
  overlayDismiss: 'pen:overlay-dismiss',
  /** Overlay renderer → main process: cursor is/is not over an animal. */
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
 * The serialisable snapshot an animal reminder sends to the screen overlay.
 * It is intentionally free of store references and file paths.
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
}

export interface ReminderDismissal {
  penId: string
  animalId: string
  at: number
}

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
  onCursor(listener: (point: { x: number; y: number }) => void): void
  dismiss(dismissal: ReminderDismissal): void
  setInteractive(interactive: boolean): void
}
