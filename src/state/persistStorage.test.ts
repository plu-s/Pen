import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * The debounce sits between every keystroke and localStorage, so it owns the
 * app's data-loss window — these tests pin down each flush path.
 */

function makeLocalStorage() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, value: string) => {
      map.set(key, value)
    },
    removeItem: (key: string) => {
      map.delete(key)
    },
  }
}

describe('debouncedLocalStorage', () => {
  let storage: ReturnType<typeof makeLocalStorage>
  let windowListeners: Record<string, () => void>
  let documentListeners: Record<string, () => void>
  let documentHidden: boolean

  beforeEach(() => {
    vi.useFakeTimers()
    vi.resetModules()
    storage = makeLocalStorage()
    windowListeners = {}
    documentListeners = {}
    documentHidden = false
    vi.stubGlobal('window', {
      setTimeout,
      clearTimeout,
      addEventListener: (name: string, listener: () => void) => {
        windowListeners[name] = listener
      },
    })
    vi.stubGlobal('document', {
      addEventListener: (name: string, listener: () => void) => {
        documentListeners[name] = listener
      },
      get hidden() {
        return documentHidden
      },
    })
    vi.stubGlobal('localStorage', storage)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  async function load() {
    return import('./persistStorage')
  }

  it('coalesces a burst of writes into one flush with the latest value', async () => {
    const { debouncedLocalStorage } = await load()
    debouncedLocalStorage.setItem('k', '1')
    debouncedLocalStorage.setItem('k', '2')
    debouncedLocalStorage.setItem('k', '3')
    expect(storage.map.has('k')).toBe(false)

    vi.advanceTimersByTime(399)
    expect(storage.map.has('k')).toBe(false)

    vi.advanceTimersByTime(1)
    expect(storage.map.get('k')).toBe('3')
  })

  it('flushes pending writes immediately on pagehide', async () => {
    const { debouncedLocalStorage } = await load()
    debouncedLocalStorage.setItem('k', 'v')
    expect(storage.map.has('k')).toBe(false)

    windowListeners.pagehide()
    expect(storage.map.get('k')).toBe('v')
  })

  it('flushes pending writes when the document becomes hidden', async () => {
    const { debouncedLocalStorage } = await load()
    debouncedLocalStorage.setItem('k', 'v')
    documentHidden = true
    documentListeners.visibilitychange()
    expect(storage.map.get('k')).toBe('v')
  })

  it('reads through a pending write in getItem', async () => {
    const { debouncedLocalStorage } = await load()
    debouncedLocalStorage.setItem('k', 'pending')
    expect(debouncedLocalStorage.getItem('k')).toBe('pending')
    // Read-through flushes, so the value also landed in storage.
    expect(storage.map.get('k')).toBe('pending')
  })

  it('removeItem cancels the pending write and removes the key', async () => {
    const { debouncedLocalStorage } = await load()
    storage.map.set('k', 'old')
    debouncedLocalStorage.setItem('k', 'new')
    debouncedLocalStorage.removeItem('k')
    vi.advanceTimersByTime(1000)
    expect(storage.map.has('k')).toBe(false)
  })

  it('returns null for a missing key', async () => {
    const { debouncedLocalStorage } = await load()
    expect(debouncedLocalStorage.getItem('missing')).toBeNull()
  })
})
