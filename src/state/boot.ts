import { emptyDocument, type RanchDocument } from '@shared/ranch'
import type { BootstrapPayload, PenDesktopApi } from '@shared/protocol'

declare global {
  interface Window {
    penDesktop?: PenDesktopApi
  }
}

const api =
  typeof window !== 'undefined' && window.penDesktop ? window.penDesktop : null

export const desktopApi: PenDesktopApi | null = api

/** Synchronously injected by preload; no async hydration or loading state. */
export const bootstrap: BootstrapPayload = api?.bootstrap ?? {
  document: emptyDocument(),
}

export const bootstrapDocument: RanchDocument = bootstrap.document
