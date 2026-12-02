import type { RanchDocument } from './ranch'

/** IPC channel names shared by main and preload. */
export const IPC_CHANNELS = {
  bootstrap: 'pen:bootstrap',
  save: 'pen:save',
  saveSync: 'pen:save-sync',
} as const

export interface BootstrapPayload {
  document: RanchDocument
  /** Non-fatal notice, e.g. recovered from a backup after corruption. */
  warning?: string
}

export interface SaveResult {
  savedAt: number
}

/** The only bridge exposed to the renderer. */
export interface PenDesktopApi {
  readonly bootstrap: BootstrapPayload
  save(document: RanchDocument): Promise<SaveResult>
  saveSync(document: RanchDocument): void
}
