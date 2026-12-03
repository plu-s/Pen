/// <reference types="vite/client" />

import type { PenOverlayApi } from '@shared/protocol'

declare global {
  interface Window {
    penOverlay?: PenOverlayApi
  }
}
