import type { AnimalKind } from '../state/types'
import type { TemperLevel } from '../lib/temper'
import {
  getSettings,
  setSoundEnabled as persistSoundEnabled,
  subscribeSettings,
} from '../state/settings'

/**
 * A tiny hand-built Web Audio soundscape: no audio files, everything is
 * synthesised on the fly. The palette stays soft and organic — paper, wood,
 * grass, a low moo — to match the paper-and-pasture look.
 */

const MASTER_GAIN = 0.6

let unlocked = false
let ctx: AudioContext | null = null
let master: GainNode | null = null
let noise: AudioBuffer | null = null
let ambience: AmbienceBed | null = null

interface AmbienceBed {
  windGain: GainNode
  airGain: GainNode
  sources: AudioScheduledSourceNode[]
  lfos: OscillatorNode[]
  birdTimer: number
}

const lastPlayed = new Map<string, number>()

function soundOn(): boolean {
  return getSettings().soundEnabled
}

export function isSoundEnabled(): boolean {
  return soundOn()
}

export function subscribeSound(listener: () => void): () => void {
  return subscribeSettings(listener)
}

export function setSoundEnabled(next: boolean): void {
  if (next === soundOn()) return
  persistSoundEnabled(next)
  if (next) {
    unlocked = true
    const ac = ensureContext()
    if (ac) startAmbience(ac)
  } else {
    stopAmbience()
  }
}

/** Flip the switch, with a small click either way as feedback. */
export function toggleSound(): boolean {
  if (soundOn()) {
    playCue('tick')
    setSoundEnabled(false)
  } else {
    setSoundEnabled(true)
    playCue('tick')
  }
  return soundOn()
}

function makeNoiseBuffer(ac: AudioContext): AudioBuffer {
  const length = Math.floor(ac.sampleRate * 2)
  const buffer = ac.createBuffer(1, length, ac.sampleRate)
  const data = buffer.getChannelData(0)
  for (let index = 0; index < length; index += 1) {
    data[index] = Math.random() * 2 - 1
  }
  return buffer
}

function ensureContext(): AudioContext | null {
  if (!soundOn() || !unlocked) return null
  if (ctx && ctx.state === 'closed') {
    // A closed context can never be revived; drop it so a fresh one (and a
    // fresh ambience bed) can be built on the next call.
    ctx = null
    master = null
    noise = null
    ambience = null
  }
  if (!ctx) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext
    if (!Ctor) return null
    const ac = new Ctor()
    const compressor = ac.createDynamicsCompressor()
    compressor.threshold.value = -18
    compressor.knee.value = 20
    compressor.ratio.value = 5
    compressor.attack.value = 0.004
    compressor.release.value = 0.2
    const gain = ac.createGain()
    gain.gain.value = MASTER_GAIN
    gain.connect(compressor)
    compressor.connect(ac.destination)
    ctx = ac
    master = gain
    noise = makeNoiseBuffer(ac)
    startAmbience(ac)
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined)
  }
  return ctx
}

/**
 * Shared gate: respects the mute switch, the first-gesture unlock, and a
 * per-cue cooldown so rapid wheel/click streams never machine-gun.
 */
function acquire(key: string, gapMs: number): AudioContext | null {
  if (!soundOn() || !unlocked) return null
  const now = performance.now()
  if (now - (lastPlayed.get(key) ?? -Infinity) < gapMs) return null
  const ac = ensureContext()
  if (!ac || !master || !noise) return null
  lastPlayed.set(key, now)
  return ac
}

function noiseSource(ac: AudioContext): AudioBufferSourceNode {
  const src = ac.createBufferSource()
  src.buffer = noise
  src.loop = true
  return src
}

/**
 * One distant bird, two to four short notes from a random side of the
 * meadow. Kept very quiet and infrequent so it never competes with events.
 */
function birdChirp(ac: AudioContext, t: number): void {
  const panner = ac.createStereoPanner()
  panner.pan.value = Math.random() * 1.6 - 0.8
  panner.connect(master!)
  const notes = 2 + Math.floor(Math.random() * 3)
  const base = 2100 + Math.random() * 1100
  for (let index = 0; index < notes; index += 1) {
    const start = t + index * (0.075 + Math.random() * 0.05)
    const osc = ac.createOscillator()
    osc.type = 'sine'
    const frequency = base * (0.9 + Math.random() * 0.24)
    osc.frequency.setValueAtTime(frequency * 0.86, start)
    osc.frequency.exponentialRampToValueAtTime(
      frequency * 1.16,
      start + 0.035,
    )
    osc.frequency.exponentialRampToValueAtTime(
      frequency * 0.94,
      start + 0.075,
    )
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.011, start + 0.012)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.09)
    osc.connect(gain)
    gain.connect(panner)
    osc.start(start)
    osc.stop(start + 0.1)
  }
}

function scheduleBird(): void {
  if (!ambience) return
  const delay = 9000 + Math.random() * 15000
  ambience.birdTimer = window.setTimeout(() => {
    if (!ambience || !ctx || !soundOn() || document.hidden) return
    birdChirp(ctx, ctx.currentTime + 0.02)
    scheduleBird()
  }, delay)
}

/** A soft wind bed with a drifting upper air layer, plus far-off birds. */
function startAmbience(ac: AudioContext): void {
  if (ambience || !master || !noise || document.hidden) return
  const t = ac.currentTime
  const sources: AudioScheduledSourceNode[] = []
  const lfos: OscillatorNode[] = []

  const wind = ac.createBufferSource()
  wind.buffer = noise
  wind.loop = true
  const windFilter = ac.createBiquadFilter()
  windFilter.type = 'lowpass'
  windFilter.frequency.value = 420
  windFilter.Q.value = 0.7
  const windGain = ac.createGain()
  windGain.gain.setValueAtTime(0.0001, t)
  windGain.gain.exponentialRampToValueAtTime(0.03, t + 1.8)
  wind.connect(windFilter)
  windFilter.connect(windGain)
  windGain.connect(master)
  wind.start(t, Math.random())
  sources.push(wind)

  const sway = ac.createOscillator()
  sway.type = 'sine'
  sway.frequency.value = 0.06
  const swayGain = ac.createGain()
  swayGain.gain.value = 180
  sway.connect(swayGain)
  swayGain.connect(windFilter.frequency)
  sway.start(t)
  lfos.push(sway)

  const gust = ac.createOscillator()
  gust.type = 'sine'
  gust.frequency.value = 0.115
  const gustGain = ac.createGain()
  gustGain.gain.value = 0.009
  gust.connect(gustGain)
  gustGain.connect(windGain.gain)
  gust.start(t)
  lfos.push(gust)

  const air = ac.createBufferSource()
  air.buffer = noise
  air.loop = true
  const airFilter = ac.createBiquadFilter()
  airFilter.type = 'bandpass'
  airFilter.frequency.value = 1700
  airFilter.Q.value = 0.8
  const airGain = ac.createGain()
  airGain.gain.setValueAtTime(0.0001, t)
  airGain.gain.exponentialRampToValueAtTime(0.0065, t + 2.2)
  air.connect(airFilter)
  airFilter.connect(airGain)
  airGain.connect(master)
  air.start(t, Math.random())
  sources.push(air)

  const drift = ac.createOscillator()
  drift.type = 'sine'
  drift.frequency.value = 0.043
  const driftGain = ac.createGain()
  driftGain.gain.value = 320
  drift.connect(driftGain)
  driftGain.connect(airFilter.frequency)
  drift.start(t)
  lfos.push(drift)

  ambience = { windGain, airGain, sources, lfos, birdTimer: 0 }
  scheduleBird()
}

function stopAmbience(): void {
  const bed = ambience
  if (!bed) return
  ambience = null
  window.clearTimeout(bed.birdTimer)
  // Stop the modulators first so the fade can actually reach silence.
  for (const lfo of bed.lfos) {
    try {
      lfo.stop()
    } catch {
      // Already stopped.
    }
  }
  if (ctx) {
    const t = ctx.currentTime
    for (const gain of [bed.windGain.gain, bed.airGain.gain]) {
      gain.cancelScheduledValues(t)
      gain.setValueAtTime(Math.max(0.0001, gain.value), t)
      gain.exponentialRampToValueAtTime(0.0001, t + 0.6)
    }
    for (const source of bed.sources) {
      try {
        source.stop(t + 0.65)
      } catch {
        // Already stopped.
      }
    }
  } else {
    for (const source of bed.sources) {
      try {
        source.stop()
      } catch {
        // Already stopped.
      }
    }
  }
}

function paper(
  ac: AudioContext,
  t: number,
  from: number,
  to: number,
  duration: number,
  peak: number,
): void {
  const src = noiseSource(ac)
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 0.9
  band.frequency.setValueAtTime(from, t)
  band.frequency.exponentialRampToValueAtTime(to, t + duration * 0.85)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.025)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  src.connect(band)
  band.connect(gain)
  gain.connect(master!)
  src.start(t, Math.random() * 1.2)
  src.stop(t + duration + 0.05)
}

function woodTap(
  ac: AudioContext,
  t: number,
  base = 235,
  peak = 0.07,
): void {
  const osc = ac.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(base, t)
  osc.frequency.exponentialRampToValueAtTime(base * 0.6, t + 0.085)
  const lowpass = ac.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.setValueAtTime(1500, t)
  lowpass.frequency.exponentialRampToValueAtTime(520, t + 0.1)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.004)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11)
  osc.connect(lowpass)
  lowpass.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.14)

  const click = noiseSource(ac)
  const highpass = ac.createBiquadFilter()
  highpass.type = 'highpass'
  highpass.frequency.value = 1600
  const clickGain = ac.createGain()
  clickGain.gain.setValueAtTime(0.0001, t)
  clickGain.gain.exponentialRampToValueAtTime(peak * 0.22, t + 0.002)
  clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.035)
  click.connect(highpass)
  highpass.connect(clickGain)
  clickGain.connect(master!)
  click.start(t, Math.random() * 1.5)
  click.stop(t + 0.06)
}

function pop(ac: AudioContext, t: number): void {
  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(520, t)
  osc.frequency.exponentialRampToValueAtTime(300, t + 0.09)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.055, t + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12)
  osc.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.14)

  const body = ac.createOscillator()
  body.type = 'triangle'
  body.frequency.setValueAtTime(1040, t)
  body.frequency.exponentialRampToValueAtTime(760, t + 0.05)
  const bodyGain = ac.createGain()
  bodyGain.gain.setValueAtTime(0.0001, t)
  bodyGain.gain.exponentialRampToValueAtTime(0.014, t + 0.004)
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.07)
  body.connect(bodyGain)
  bodyGain.connect(master!)
  body.start(t)
  body.stop(t + 0.09)
}

function tick(ac: AudioContext, t: number): void {
  const osc = ac.createOscillator()
  osc.type = 'triangle'
  osc.frequency.setValueAtTime(1250, t)
  osc.frequency.exponentialRampToValueAtTime(940, t + 0.035)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.02, t + 0.003)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.045)
  osc.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.06)
}

function stamp(ac: AudioContext, t: number): void {
  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(150, t)
  osc.frequency.exponentialRampToValueAtTime(52, t + 0.14)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.09, t + 0.005)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
  osc.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.22)

  const src = noiseSource(ac)
  const lowpass = ac.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 850
  const noiseGain = ac.createGain()
  noiseGain.gain.setValueAtTime(0.0001, t)
  noiseGain.gain.exponentialRampToValueAtTime(0.045, t + 0.004)
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.12)
  src.connect(lowpass)
  lowpass.connect(noiseGain)
  noiseGain.connect(master!)
  src.start(t, Math.random() * 1.5)
  src.stop(t + 0.14)
}

function creak(ac: AudioContext, t: number): void {
  const duration = 0.5
  const osc = ac.createOscillator()
  osc.type = 'sawtooth'
  const shape = [128, 108, 122, 104, 118, 106]
  osc.frequency.setValueAtTime(shape[0], t)
  for (let index = 1; index < shape.length; index += 1) {
    osc.frequency.linearRampToValueAtTime(
      shape[index],
      t + (duration * index) / (shape.length - 1),
    )
  }
  const lowpass = ac.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.Q.value = 3.5
  lowpass.frequency.setValueAtTime(520, t)
  lowpass.frequency.linearRampToValueAtTime(380, t + duration)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.linearRampToValueAtTime(0.026, t + 0.05)
  gain.gain.linearRampToValueAtTime(0.018, t + duration * 0.7)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  osc.connect(lowpass)
  lowpass.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + duration + 0.05)

  const src = noiseSource(ac)
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 1.4
  band.frequency.setValueAtTime(340, t)
  band.frequency.exponentialRampToValueAtTime(240, t + duration)
  const noiseGain = ac.createGain()
  noiseGain.gain.setValueAtTime(0.0001, t)
  noiseGain.gain.exponentialRampToValueAtTime(0.014, t + 0.06)
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  src.connect(band)
  band.connect(noiseGain)
  noiseGain.connect(master!)
  src.start(t, Math.random() * 1.2)
  src.stop(t + duration + 0.05)
}

function whoosh(ac: AudioContext, t: number, inward: boolean): void {
  const duration = 0.55
  const src = noiseSource(ac)
  const lowpass = ac.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.Q.value = 0.8
  if (inward) {
    lowpass.frequency.setValueAtTime(240, t)
    lowpass.frequency.exponentialRampToValueAtTime(1900, t + duration * 0.42)
    lowpass.frequency.exponentialRampToValueAtTime(420, t + duration)
  } else {
    lowpass.frequency.setValueAtTime(1700, t)
    lowpass.frequency.exponentialRampToValueAtTime(260, t + duration)
  }
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.045, t + duration * 0.35)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + duration)
  src.connect(lowpass)
  lowpass.connect(gain)
  gain.connect(master!)
  src.start(t, Math.random() * 1.2)
  src.stop(t + duration + 0.05)
}

/** Grass being cropped: two tiny filtered noise bites. */
export function playMunch(progress: number): void {
  const ac = acquire('munch', 70)
  if (!ac) return
  const t = ac.currentTime + 0.004
  const base = 520 + Math.min(1, Math.max(0, progress)) * 460
  const bites = [
    { offset: 0, ratio: 1, peak: 0.032 },
    { offset: 0.07, ratio: 0.82, peak: 0.024 },
  ]
  for (const bite of bites) {
    const start = t + bite.offset
    const src = noiseSource(ac)
    const band = ac.createBiquadFilter()
    band.type = 'bandpass'
    band.Q.value = 1.3
    band.frequency.setValueAtTime(base * bite.ratio, start)
    band.frequency.exponentialRampToValueAtTime(
      base * bite.ratio * 0.72,
      start + 0.05,
    )
    const lowpass = ac.createBiquadFilter()
    lowpass.type = 'lowpass'
    lowpass.frequency.value = 2600
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(bite.peak, start + 0.006)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.06)
    src.connect(band)
    band.connect(lowpass)
    lowpass.connect(gain)
    gain.connect(master!)
    src.start(start, Math.random() * 1.4)
    src.stop(start + 0.08)
  }
}

function chime(ac: AudioContext, t: number): void {
  const notes = [1046.5, 1318.5, 1568, 2093]
  notes.forEach((frequency, index) => {
    const start = t + index * 0.055
    const osc = ac.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = frequency
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.026 - index * 0.004, start + 0.012)
    gain.gain.exponentialRampToValueAtTime(
      0.0001,
      start + 0.95 - index * 0.12,
    )
    osc.connect(gain)
    gain.connect(master!)
    osc.start(start)
    osc.stop(start + 1)
  })
}

function moo(ac: AudioContext, t: number, peak: number): void {
  const osc = ac.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(117, t)
  osc.frequency.linearRampToValueAtTime(131, t + 0.16)
  osc.frequency.linearRampToValueAtTime(120, t + 0.42)
  osc.frequency.linearRampToValueAtTime(98, t + 0.75)

  const vibrato = ac.createOscillator()
  vibrato.type = 'sine'
  vibrato.frequency.value = 5.2
  const vibratoGain = ac.createGain()
  vibratoGain.gain.value = 2.4
  vibrato.connect(vibratoGain)
  vibratoGain.connect(osc.frequency)

  const formant1 = ac.createBiquadFilter()
  formant1.type = 'bandpass'
  formant1.frequency.value = 520
  formant1.Q.value = 3.4
  const formant2 = ac.createBiquadFilter()
  formant2.type = 'bandpass'
  formant2.frequency.value = 1080
  formant2.Q.value = 4.5
  const mix1 = ac.createGain()
  mix1.gain.value = 1
  const mix2 = ac.createGain()
  mix2.gain.value = 0.55

  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.07)
  gain.gain.setValueAtTime(peak, t + 0.38)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.8)

  osc.connect(formant1)
  formant1.connect(mix1)
  mix1.connect(gain)
  osc.connect(formant2)
  formant2.connect(mix2)
  mix2.connect(gain)
  gain.connect(master!)

  osc.start(t)
  osc.stop(t + 0.85)
  vibrato.start(t)
  vibrato.stop(t + 0.85)
}

function whinny(ac: AudioContext, t: number, peak: number): void {
  const osc = ac.createOscillator()
  osc.type = 'sawtooth'
  osc.frequency.setValueAtTime(500, t)
  osc.frequency.linearRampToValueAtTime(690, t + 0.12)
  osc.frequency.linearRampToValueAtTime(430, t + 0.46)

  const vibrato = ac.createOscillator()
  vibrato.type = 'sine'
  vibrato.frequency.value = 8
  const vibratoGain = ac.createGain()
  vibratoGain.gain.value = 46
  vibrato.connect(vibratoGain)
  vibratoGain.connect(osc.frequency)

  const formant1 = ac.createBiquadFilter()
  formant1.type = 'bandpass'
  formant1.frequency.value = 900
  formant1.Q.value = 4
  const formant2 = ac.createBiquadFilter()
  formant2.type = 'bandpass'
  formant2.frequency.value = 1750
  formant2.Q.value = 5
  const mix1 = ac.createGain()
  mix1.gain.value = 1
  const mix2 = ac.createGain()
  mix2.gain.value = 0.5

  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.04)
  gain.gain.setValueAtTime(peak, t + 0.25)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.55)

  osc.connect(formant1)
  formant1.connect(mix1)
  mix1.connect(gain)
  osc.connect(formant2)
  formant2.connect(mix2)
  mix2.connect(gain)
  gain.connect(master!)

  osc.start(t)
  osc.stop(t + 0.6)
  vibrato.start(t)
  vibrato.stop(t + 0.6)
}

export function playComplete(kind: AnimalKind): void {
  const ac = acquire('complete', 400)
  if (!ac) return
  const t = ac.currentTime + 0.01
  chime(ac, t)
  if (kind === 'horse') whinny(ac, t + 0.05, 0.032)
  else moo(ac, t + 0.05, 0.05)
}

/**
 * A short, bright motif for reminders. Multiple animals can arrive in the
 * same second, so the 1.5s gate keeps the fanfare from stacking.
 */
export function playReminderTune(kind: AnimalKind): void {
  if (!soundOn()) return
  // A reminder can fire before the first click. Electron's autoplay policy
  // allows it; unlocking here keeps the alarm from being silently swallowed.
  unlocked = true
  const ac = acquire('reminder-tune', 1500)
  if (!ac) return
  const t = ac.currentTime + 0.01
  const melody = [587.33, 739.99, 880, 1174.66, 880, 739.99, 587.33, 880]
  const offsets = [0, 0.11, 0.22, 0.36, 0.5, 0.62, 0.74, 0.9]
  melody.forEach((frequency, index) => {
    const start = t + offsets[index]
    const osc = ac.createOscillator()
    osc.type = 'triangle'
    osc.frequency.setValueAtTime(frequency, start)
    const filter = ac.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 3400
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(
      0.022 - index * 0.0012,
      start + 0.012,
    )
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28)
    osc.connect(filter)
    filter.connect(gain)
    gain.connect(master!)
    osc.start(start)
    osc.stop(start + 0.3)
  })

  const bassNotes = [146.83, 110]
  bassNotes.forEach((frequency, index) => {
    const start = t + index * 0.5
    const osc = ac.createOscillator()
    osc.type = 'sine'
    osc.frequency.value = frequency
    const gain = ac.createGain()
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.028, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.44)
    osc.connect(gain)
    gain.connect(master!)
    osc.start(start)
    osc.stop(start + 0.46)
  })

  if (kind === 'horse') whinny(ac, t + 1.02, 0.018)
  else moo(ac, t + 1.02, 0.026)
}

export function playBubbleVoice(kind: AnimalKind, temper: number): void {
  const ac = acquire(`bubble-${kind}`, 1600)
  if (!ac) return
  const t = ac.currentTime + 0.01
  const heat = 0.55 + Math.min(1, Math.max(0, temper)) * 0.45
  if (kind === 'horse') whinny(ac, t, 0.013 * heat)
  else moo(ac, t, 0.02 * heat)
}

function snort(ac: AudioContext, t: number, intensity: number): void {
  const src = noiseSource(ac)
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 1.1
  band.frequency.setValueAtTime(520 - intensity * 120, t)
  band.frequency.exponentialRampToValueAtTime(240, t + 0.18)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.05, t + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
  src.connect(band)
  band.connect(gain)
  gain.connect(master!)
  src.start(t, Math.random() * 1.4)
  src.stop(t + 0.22)

  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(95, t)
  osc.frequency.exponentialRampToValueAtTime(62, t + 0.16)
  const bodyGain = ac.createGain()
  bodyGain.gain.setValueAtTime(0.0001, t)
  bodyGain.gain.exponentialRampToValueAtTime(0.025, t + 0.01)
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
  osc.connect(bodyGain)
  bodyGain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.2)
}

function huff(ac: AudioContext, t: number, peak = 0.03): void {
  const src = noiseSource(ac)
  const band = ac.createBiquadFilter()
  band.type = 'bandpass'
  band.Q.value = 1.3
  band.frequency.setValueAtTime(540, t)
  band.frequency.exponentialRampToValueAtTime(330, t + 0.09)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(peak, t + 0.014)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.1)
  src.connect(band)
  band.connect(gain)
  gain.connect(master!)
  src.start(t, Math.random() * 1.4)
  src.stop(t + 0.12)
}

/** Feedback as the long-press meter crosses into a grumpier tier. */
export function playTemperShift(level: TemperLevel): void {
  if (level === 'angry') {
    const ac = acquire('snort', 260)
    if (ac) snort(ac, ac.currentTime + 0.005, 0.9)
  } else if (level === 'annoyed') {
    const ac = acquire('huff', 200)
    if (ac) huff(ac, ac.currentTime + 0.005, 0.026)
  }
}

/** The breath released when a long press ends and the temper is saved. */
export function playTemperRelease(temper: number): void {
  if (temper >= 0.25) {
    const ac = acquire('snort', 260)
    if (ac) snort(ac, ac.currentTime + 0.005, temper)
  } else {
    const ac = acquire('huff', 200)
    if (ac) huff(ac, ac.currentTime + 0.005, 0.02)
  }
}

export function playThud(): void {
  const ac = acquire('thud', 180)
  if (!ac) return
  const t = ac.currentTime + 0.005
  const osc = ac.createOscillator()
  osc.type = 'sine'
  osc.frequency.setValueAtTime(96, t)
  osc.frequency.exponentialRampToValueAtTime(48, t + 0.16)
  const gain = ac.createGain()
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(0.07, t + 0.006)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.2)
  osc.connect(gain)
  gain.connect(master!)
  osc.start(t)
  osc.stop(t + 0.22)

  const src = noiseSource(ac)
  const lowpass = ac.createBiquadFilter()
  lowpass.type = 'lowpass'
  lowpass.frequency.value = 480
  const noiseGain = ac.createGain()
  noiseGain.gain.setValueAtTime(0.0001, t)
  noiseGain.gain.exponentialRampToValueAtTime(0.035, t + 0.005)
  noiseGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.11)
  src.connect(lowpass)
  lowpass.connect(noiseGain)
  noiseGain.connect(master!)
  src.start(t, Math.random() * 1.5)
  src.stop(t + 0.13)
}

export type SoundCue =
  | 'paper-open'
  | 'paper-close'
  | 'paper-flip'
  | 'wood'
  | 'tick'
  | 'stamp'
  | 'pop'
  | 'creak'
  | 'whoosh-in'
  | 'whoosh-out'

const CUE_GAPS: Record<SoundCue, number> = {
  'paper-open': 100,
  'paper-close': 100,
  'paper-flip': 80,
  wood: 50,
  tick: 40,
  stamp: 150,
  pop: 80,
  creak: 200,
  'whoosh-in': 300,
  'whoosh-out': 300,
}

export function playCue(cue: SoundCue): void {
  const ac = acquire(cue, CUE_GAPS[cue])
  if (!ac) return
  const t = ac.currentTime + 0.005
  switch (cue) {
    case 'paper-open':
      paper(ac, t, 520, 2600, 0.24, 0.05)
      break
    case 'paper-close':
      paper(ac, t, 2200, 480, 0.18, 0.045)
      break
    case 'paper-flip':
      paper(ac, t, 1300, 900, 0.09, 0.05)
      break
    case 'wood':
      woodTap(ac, t)
      break
    case 'tick':
      tick(ac, t)
      break
    case 'stamp':
      stamp(ac, t)
      break
    case 'pop':
      pop(ac, t)
      break
    case 'creak':
      creak(ac, t)
      break
    case 'whoosh-in':
      whoosh(ac, t, true)
      break
    case 'whoosh-out':
      whoosh(ac, t, false)
      break
  }
}

// Browsers only allow audio after a user gesture; unlock on the first one.
if (typeof window !== 'undefined') {
  const unlock = () => {
    if (!unlocked) {
      unlocked = true
      ensureContext()
    }
  }
  window.addEventListener('pointerdown', unlock, {
    capture: true,
    passive: true,
  })
  window.addEventListener('keydown', unlock, { capture: true })
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      stopAmbience()
      return
    }
    if (!soundOn() || !unlocked) return
    const ac = ensureContext()
    if (ac) startAmbience(ac)
  })
}
