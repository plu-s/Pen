import type { JournalSize, RanchSettings } from '@shared/ranch'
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

export function setJournalSize(size: JournalSize | null): void {
  const current = settings.journalSize
  const unchanged =
    size === null
      ? current === null
      : current !== null &&
        current.width === size.width &&
        current.height === size.height
  if (unchanged) return
  update({ journalSize: size ? { ...size } : null })
}

export function dismissWheelHint(): void {
  if (settings.wheelHintDismissed) return
  update({ wheelHintDismissed: true })
}

export function setOnboardingDone(done: boolean): void {
  if (settings.onboardingDone === done) return
  update({ onboardingDone: done })
}
