import { createRoot } from 'react-dom/client'
import { OverlayApp } from './OverlayApp'
import '../styles.css'
import './overlay.css'
import type { PenOverlayApi } from '@shared/protocol'
import { createOverlayApi } from '../../desktop/tauri'

declare global {
  interface Window {
    penOverlay?: PenOverlayApi
  }
}

const container = document.getElementById('root')
if (!container) throw new Error('Pen overlay: #root element is missing')

const bridge = createOverlayApi()
window.penOverlay = bridge

/**
 * Register event listeners and the host pointer channel, then tell the host
 * the renderer is ready for its snapshot replay. React mounts right away;
 * the bridge buffers the replayed snapshots and delivers them to the
 * component's subscriptions as soon as they attach.
 */
void bridge.bind()
  .then(() => bridge)
  .catch((error) => {
    console.error('[pen] overlay bridge failed to bind:', error)
  })

createRoot(container).render(<OverlayApp />)
