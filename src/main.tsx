import { createRoot } from 'react-dom/client'
import './styles.css'
import { invoke } from '@tauri-apps/api/core'
import type { BootstrapPayload } from '@shared/protocol'
import { createDesktopApi } from '../desktop/tauri'
import { installDesktop, setBootstrap } from './state/boot'

const container = document.getElementById('root')
if (!container) throw new Error('Pen: #root element is missing')

/**
 * The Tauri bridge is asynchronous. The persisted document is read first and
 * installed via `setBootstrap` before the app modules are evaluated (the
 * store seeds its state from `bootstrapDocument` at import time); the live
 * bridge is attached just before React renders.
 */
async function boot(): Promise<void> {
  try {
    // Read the persisted document before the store module is imported: the
    // store seeds its state from `bootstrapDocument` at import time.
    setBootstrap(await invoke<BootstrapPayload>('bootstrap'))
  } catch (error) {
    console.error('[pen] failed to read the bootstrap payload:', error)
  }
  const [{ default: App }, { ErrorBoundary }] = await Promise.all([
    import('./App'),
    import('./ui/ErrorBoundary'),
  ])
  try {
    const bridge = await createDesktopApi()
    installDesktop(bridge)
  } catch (error) {
    console.error('[pen] desktop bridge failed to initialise:', error)
  }
  createRoot(container!).render(
    <ErrorBoundary>
      <App />
    </ErrorBoundary>,
  )
}

void boot()
