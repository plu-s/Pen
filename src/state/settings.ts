import type { RanchSettings } from '@shared/ranch'
import { bootstrapDocument } from './boot'

let settings: RanchSettings = { ...bootstrapDocument.settings }
const listeners = new Set<() => void>()

function emit(): void {
  for (const listener of listeners) listener()
}

function update(patch: Partial<RanchSettings>): void {
  settings = { ...settings, ...patch }
  emit()
}

export function getSettings(): RanchSettings {
  return settings
}

export function subscribeSettings(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function setSoundEnabled(enabled: boolean): void {
  if (settings.soundEnabled === enabled) return
  update({ soundEnabled: enabled })
}

export function setOnboardingDone(done: boolean): void {
  if (settings.onboardingDone === done) return
  update({ onboardingDone: done })
}

export function setLastSeenVersion(version: string): void {
  if (settings.lastSeenVersion === version) return
  update({ lastSeenVersion: version })
}
