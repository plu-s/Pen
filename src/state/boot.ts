import { emptyDocument, type RanchDocument } from '@shared/ranch'
import type {
  BootstrapPayload,
  DesktopPlatform,
  PenDesktopApi,
} from '@shared/protocol'

declare global {
  interface Window {
    penDesktop?: PenDesktopApi
  }
}

const api =
  typeof window !== 'undefined' && window.penDesktop ? window.penDesktop : null

export const desktopApi: PenDesktopApi | null = api

/** Browser-only development falls back to the user agent. */
const detectedPlatform: DesktopPlatform =
  typeof navigator !== 'undefined' &&
  navigator.userAgent.includes('Macintosh')
    ? 'darwin'
    : 'other'

export const desktopPlatform: DesktopPlatform =
  api?.platform ?? detectedPlatform

/** Synchronously injected by preload; no async hydration or loading state. */
export const bootstrap: BootstrapPayload = api?.bootstrap ?? {
  document: emptyDocument(),
  // Browser-only development never shows the versioned update page.
  version: '0.0.0',
}

export const bootstrapDocument: RanchDocument = bootstrap.document
