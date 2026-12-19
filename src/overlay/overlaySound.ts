import type { AnimalKind } from '@shared/ranch'
import { moo, whinny } from '../audio/voice'

/**
 * The screen stage owns its own tiny Web Audio output. It is independent of
 * the pasture window's lifetime (minimising the pasture does not silence the
 * herd), but it obeys the pasture's mute switch.
 */
const MASTER_GAIN = 0.7
/** One beast of a kind should not repeat its voice right after another. */
const VOICE_GAP_MS = 1800

let ctx: AudioContext | null = null
let master: GainNode | null = null
const lastPlayed = new Map<string, number>()
/** Muted until the main process delivers the pasture's current switch. */
let soundEnabled = false

function ensureContext(): AudioContext | null {
  if (!soundEnabled || document.hidden) return null
  if (ctx && ctx.state === 'closed') {
    // A closed context can never be revived; build a fresh one and output.
    ctx = null
    master = null
  }
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctor) return null
    const ac = new Ctor()
    const gain = ac.createGain()
    gain.gain.value = MASTER_GAIN
    gain.connect(ac.destination)
    ctx = ac
    master = gain
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined)
  }
  return ctx
}

/** Respect the mute switch, the stage's own visibility, and a cooldown. */
function acquire(key: string, gapMs: number): AudioContext | null {
  if (!soundEnabled || document.hidden) return null
  const now = performance.now()
  if (now - (lastPlayed.get(key) ?? -Infinity) < gapMs) return null
  const ac = ensureContext()
  if (!ac || !master) return null
  lastPlayed.set(key, now)
  return ac
}

/** Muting must also cut a voice that is already ringing. */
function silenceStageSound(): void {
  const ac = ctx
  ctx = null
  master = null
  lastPlayed.clear()
  if (!ac) return
  try {
    void ac.close().catch(() => undefined)
  } catch {
    // Already closed.
  }
}

let stageSoundBridgeInitialized = false

/**
 * Wire the stage's audio to the overlay bridge. Called once after
 * `window.penOverlay` is installed (it does not exist at module-evaluation
 * time). Idempotent.
 */
export function initStageSoundBridge(): void {
  if (stageSoundBridgeInitialized || typeof window === 'undefined') return
  stageSoundBridgeInitialized = true
  window.penOverlay?.onSoundEnabled((enabled) => {
    soundEnabled = enabled
    if (!enabled) silenceStageSound()
  })
}

/** A soft moo or whinny as a released beast shows a grazing bubble. */
export function playStageBubbleVoice(kind: AnimalKind, temper: number): void {
  const ac = acquire(`stage-bubble-${kind}`, VOICE_GAP_MS)
  if (!ac || !master) return
  const t = ac.currentTime + 0.01
  const heat = 0.55 + Math.min(1, Math.max(0, temper)) * 0.45
  if (kind === 'horse') whinny(ac, master, t, 0.011 * heat)
  else moo(ac, master, t, 0.017 * heat)
}
