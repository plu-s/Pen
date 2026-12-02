import type { StateStorage } from 'zustand/middleware'

/**
 * localStorage wrapper for zustand persist that coalesces bursts of writes.
 *
 * Typing in the journal and rolling the wheel over an animal both call `set`
 * many times per second; without this, every call serialises the whole ranch
 * and blocks the main thread on a synchronous `localStorage.setItem`. Writes
 * are batched and flushed on a short timer, plus immediately when the page is
 * being hidden or unloaded so no more than FLUSH_DELAY_MS of input is at risk.
 */

const FLUSH_DELAY_MS = 400

interface PendingWrite {
  value: string
  timer: number
}

const pending = new Map<string, PendingWrite>()

type PersistErrorListener = (error: unknown) => void
const errorListeners = new Set<PersistErrorListener>()

/** Observe failed localStorage writes so the app can warn the user. */
export function subscribePersistError(
  listener: PersistErrorListener,
): () => void {
  errorListeners.add(listener)
  return () => {
    errorListeners.delete(listener)
  }
}

function notifyPersistError(error: unknown): void {
  for (const listener of errorListeners) {
    try {
      listener(error)
    } catch {
      // A failing listener must not break other writes.
    }
  }
}

function flushKey(key: string): void {
  const entry = pending.get(key)
  if (!entry) return
  window.clearTimeout(entry.timer)
  pending.delete(key)
  try {
    localStorage.setItem(key, entry.value)
  } catch (error) {
    // Storage unavailable: the in-memory state remains the source of truth.
    notifyPersistError(error)
  }
}

function flushAll(): void {
  for (const key of [...pending.keys()]) {
    flushKey(key)
  }
}

/** Flush queued writes now; used before reloading after an import. */
export function flushPersistedStorage(): void {
  flushAll()
}

if (typeof window !== 'undefined') {
  // The last resort safety net: whatever the user just typed must reach
  // storage before the tab goes away. pagehide also covers bfcache restores.
  window.addEventListener('pagehide', flushAll)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) flushAll()
  })
}

export const debouncedLocalStorage: StateStorage = {
  getItem: (name) => {
    // Read-through: surface a pending write so rehydration never sees a
    // stale value (matters if the store is ever recreated mid-session).
    flushKey(name)
    try {
      return localStorage.getItem(name)
    } catch {
      return null
    }
  },
  setItem: (name, value) => {
    const existing = pending.get(name)
    if (existing) window.clearTimeout(existing.timer)
    pending.set(name, {
      value,
      timer: window.setTimeout(() => flushKey(name), FLUSH_DELAY_MS),
    })
  },
  removeItem: (name) => {
    const entry = pending.get(name)
    if (entry) {
      window.clearTimeout(entry.timer)
      pending.delete(name)
    }
    try {
      localStorage.removeItem(name)
    } catch {
      // Storage unavailable: nothing to remove.
    }
  },
}
