import { contextBridge, ipcRenderer } from 'electron'
import type {
  PenOverlayApi,
  ReminderDismissal,
  ReminderView,
} from '@shared/protocol'

// Kept as literals so this sandboxed preload stays a single self-contained
// file (a shared chunk would not be loadable inside the sandbox).
const OVERLAY_STATE = 'pen:overlay-state'
const OVERLAY_DISMISS = 'pen:overlay-dismiss'
const OVERLAY_INTERACTIVE = 'pen:overlay-interactive'

/**
 * The overlay is a transparent stage, not the data owner. It receives
 * snapshots and only reports dismissals/interaction back to the main process.
 */
let latest: ReminderView[] = []
const listeners = new Set<(reminders: ReminderView[]) => void>()

ipcRenderer.on(OVERLAY_STATE, (_event, value) => {
  if (!Array.isArray(value)) return
  latest = value as ReminderView[]
  for (const listener of listeners) listener(latest)
})

const api: PenOverlayApi = {
  onReminders(listener: (reminders: ReminderView[]) => void): void {
    listeners.add(listener)
    // Deliver the buffered snapshot even if the main process posted it
    // before React mounted.
    listener(latest)
  },
  dismiss(dismissal: ReminderDismissal): void {
    ipcRenderer.send(OVERLAY_DISMISS, dismissal)
  },
  setInteractive(interactive: boolean): void {
    ipcRenderer.send(OVERLAY_INTERACTIVE, interactive)
  },
}

contextBridge.exposeInMainWorld('penOverlay', api)
