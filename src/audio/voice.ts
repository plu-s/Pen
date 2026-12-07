/**
 * Small Web Audio voices shared by the pasture soundscape and the screen
 * overlay. Everything is synthesised on the fly; `out` is the destination
 * gain/submix node owned by the calling window, so the same voice can play
 * through the pasture's compressed master or an overlay stage's own output.
 */

export function chime(ac: AudioContext, out: AudioNode, t: number): void {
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
    gain.connect(out)
    osc.start(start)
    osc.stop(start + 1)
  })
}

export function moo(
  ac: AudioContext,
  out: AudioNode,
  t: number,
  peak: number,
): void {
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
  gain.connect(out)

  osc.start(t)
  osc.stop(t + 0.85)
  vibrato.start(t)
  vibrato.stop(t + 0.85)
}

export function whinny(
  ac: AudioContext,
  out: AudioNode,
  t: number,
  peak: number,
): void {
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
  gain.connect(out)

  osc.start(t)
  osc.stop(t + 0.6)
  vibrato.start(t)
  vibrato.stop(t + 0.6)
}
