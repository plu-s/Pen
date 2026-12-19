import { emptyDocument, type RanchDocument } from '@shared/ranch'
import type {
  BootstrapPayload,
  DesktopPlatform,
  PenDesktopApi,
} from '@shared/protocol'

/**
 * The Tauri host is asynchronous, so the bridge is created by `initDesktop`
 * before React mounts and stored here as synchronous module exports. The
 * defaults below keep unit tests and the browser-only preview working: no
 * `desktopApi`, an empty document, version `0.0.0`.
 */
export let desktopApi: PenDesktopApi | null = null

const detectedPlatform: DesktopPlatform =
  typeof navigator !== 'undefined' &&
  navigator.userAgent.includes('Macintosh')
    ? 'darwin'
    : 'other'

export let desktopPlatform: DesktopPlatform = detectedPlatform

export let bootstrap: BootstrapPayload = {
  document: emptyDocument(),
  // Browser-only development never shows the versioned update page.
  version: '0.0.0',
}

export let bootstrapDocument: RanchDocument = bootstrap.document

/**
 * Install the bridge created by `src/desktop/tauri.ts` and resolve once the
 * synchronous exports above can be read. Must be called before importing or
 * rendering components that read `bootstrapDocument` (the app entry does).
 *
 * `setBootstrap` must run before any module that imports `bootstrapDocument`
 * is evaluated; `installDesktop` may then attach the live bridge at any time.
 */
export function setBootstrap(payload: BootstrapPayload): void {
  bootstrap = payload
  bootstrapDocument = payload.document
}

export function installDesktop(bridge: PenDesktopApi): void {
  desktopApi = bridge
  desktopPlatform = bridge.platform
  bootstrap = bridge.bootstrap
  bootstrapDocument = bridge.bootstrap.document
}
