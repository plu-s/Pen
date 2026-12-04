import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useFieldStore, isAnimalDone } from '../state/store'
import type { AnimalKind, Pen } from '../state/types'
import { temperLevelOf } from '../lib/temper'
import { playBubbleVoice } from '../audio/sound'

interface Bubble {
  id: string
  penId: string
  animalId: string
  title: string
  kind: AnimalKind
  temper: number
  bornAt: number
  lifetime: number
}

/** How long one bubble stays up. */
const BUBBLE_LIFETIME_MIN = 3800
const BUBBLE_LIFETIME_MAX = 5200
/** Gap between two bubbles in the same pen. */
const SPAWN_GAP_MIN = 3400
const SPAWN_GAP_MAX = 6200
/** After a pen shows two bubbles, give it a long quiet stretch. */
const PAIR_REST_MIN = 15000
const PAIR_REST_MAX = 26000
/** One animal should not keep talking over and over. */
const ANIMAL_COOLDOWN = 24000
/** Keep different pens from starting to talk in unison. */
const GLOBAL_SPAWN_GAP = 1100
const MAX_BUBBLES_PER_PEN = 2
const TICK_MS = 400

function isAnimalOnScreen(id: string): boolean {
  const element = document.querySelector(
    `[data-animal-id="${id}"] .animal-hit`,
  )
  if (!element) return false
  // A beast out on the screen stage is hidden in the pasture; its floating
  // name must not linger above an empty spot.
  if (element.closest('.animal')?.classList.contains('is-reminding')) {
    return false
  }
  const rect = element.getBoundingClientRect()
  return (
    rect.bottom > 0 &&
    rect.top < window.innerHeight &&
    rect.right > 0 &&
    rect.left < window.innerWidth
  )
}

function pickSpeaker(
  pen: Pen,
  active: Bubble[],
  lastSpoke: Map<string, number>,
  now: number,
) {
  const busy = new Set(active.map((bubble) => bubble.animalId))
  const candidates = pen.animals.filter((animal) => {
    if (isAnimalDone(animal) || animal.title.trim() === '') return false
    if (busy.has(animal.id)) return false
    const cooldown = ANIMAL_COOLDOWN * (1 - animal.temper * 0.65)
    return now - (lastSpoke.get(animal.id) ?? -Infinity) > cooldown
  })
  if (candidates.length === 0) return null
  // Grumpy animals are much more likely to pipe up.
  const weights = candidates.map((animal) => 0.2 + animal.temper * 5)
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let roll = Math.random() * total
  for (let index = 0; index < candidates.length; index += 1) {
    if (roll < weights[index]) return candidates[index]
    roll -= weights[index]
  }
  return candidates[candidates.length - 1]
}

function SpeechBubble({ bubble }: { bubble: Bubble }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    let frame = 0
    let element: Element | null = null

    const place = () => {
      const tag = ref.current
      if (!tag) return
      if (!element || !element.isConnected) {
        element = document.querySelector(
          `[data-animal-id="${bubble.animalId}"] .animal-hit`,
        )
      }
      if (!element) {
        tag.style.visibility = 'hidden'
        return
      }
      if (
        element.closest('.animal')?.classList.contains('is-reminding')
      ) {
        tag.style.visibility = 'hidden'
        return
      }
      const rect = element.getBoundingClientRect()
      if (
        rect.bottom < 0 ||
        rect.top > window.innerHeight ||
        rect.right < 0 ||
        rect.left > window.innerWidth
      ) {
        tag.style.visibility = 'hidden'
        return
      }
      const left = Math.min(
        Math.max(rect.left + rect.width / 2, 92),
        window.innerWidth - 92,
      )
      const top = Math.max(rect.top - 8, 72)
      tag.style.visibility = 'visible'
      tag.style.left = `${left}px`
      tag.style.top = `${top}px`
    }

    place()
    const loop = () => {
      place()
      frame = requestAnimationFrame(loop)
    }
    frame = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(frame)
  }, [bubble.animalId])

  return (
    <div
      ref={ref}
      className="hover-tag"
      data-temper={temperLevelOf(bubble.temper)}
      style={{ visibility: 'hidden' }}
      aria-hidden="true"
    >
      <span className="hover-tag-title" style={{ fontFamily: '"KaiTi", serif' }}>
        {bubble.title}
      </span>
    </div>
  )
}

export function AnimalBubbles() {
  const pens = useFieldStore((state) => state.pens)
  const focusedPenId = useFieldStore((state) => state.focusedPenId)
  const pensRef = useRef(pens)
  pensRef.current = pens

  const [bubbles, setBubbles] = useState<Bubble[]>([])
  const bubblesRef = useRef<Bubble[]>([])
  const nextAtRef = useRef(new Map<string, number>())
  const lastSpokeRef = useRef(new Map<string, number>())
  const lastSpawnRef = useRef(-Infinity)

  // Focused pen: only its own animals may talk. Drop anything that was
  // already floating above another pen right away.
  useEffect(() => {
    if (!focusedPenId) return
    const next = bubblesRef.current.filter(
      (bubble) => bubble.penId === focusedPenId,
    )
    if (next.length !== bubblesRef.current.length) {
      bubblesRef.current = next
      setBubbles(next)
    }
  }, [focusedPenId])

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = performance.now()
      const state = useFieldStore.getState()
      const penIds = new Set(pensRef.current.map((pen) => pen.id))
      // Prune bookkeeping for pens and animals that no longer exist, so the
      // maps never grow without bound over a long session.
      for (const penId of nextAtRef.current.keys()) {
        if (!penIds.has(penId)) nextAtRef.current.delete(penId)
      }
      const liveAnimalIds = new Set<string>()
      for (const pen of pensRef.current) {
        for (const animal of pen.animals) liveAnimalIds.add(animal.id)
      }
      for (const animalId of lastSpokeRef.current.keys()) {
        if (!liveAnimalIds.has(animalId)) lastSpokeRef.current.delete(animalId)
      }
      let changed = false

      const alive = bubblesRef.current.filter((bubble) => {
        if (!penIds.has(bubble.penId)) return false
        if (state.focusedPenId && bubble.penId !== state.focusedPenId) {
          return false
        }
        return now < bubble.bornAt + bubble.lifetime
      })
      if (alive.length !== bubblesRef.current.length) {
        bubblesRef.current = alive
        changed = true
      }

      const paused =
        document.hidden ||
        Boolean(state.journalAnimalId) ||
        Boolean(state.confirm) ||
        state.searchOpen

      if (!paused) {
        const focusId = state.focusedPenId
        for (const pen of pensRef.current) {
          if (focusId && pen.id !== focusId) continue
          const nextAt = nextAtRef.current.get(pen.id)
          if (nextAt === undefined) {
            const heat = pen.animals.reduce(
              (highest, animal) =>
                isAnimalDone(animal)
                  ? highest
                  : Math.max(highest, animal.temper),
              0,
            )
            nextAtRef.current.set(
              pen.id,
              now +
                (1200 + Math.random() * 3000) * (1 - heat * 0.4),
            )
            continue
          }
          if (now < nextAt) continue

          const active = bubblesRef.current.filter(
            (bubble) => bubble.penId === pen.id,
          )
          if (active.length >= MAX_BUBBLES_PER_PEN) continue
          if (now - lastSpawnRef.current < GLOBAL_SPAWN_GAP) continue

          const speaker = pickSpeaker(pen, active, lastSpokeRef.current, now)
          if (!speaker) {
            nextAtRef.current.set(pen.id, now + 5000)
            continue
          }

          bubblesRef.current = [
            ...bubblesRef.current,
            {
              id: `${speaker.id}:${now}`,
              penId: pen.id,
              animalId: speaker.id,
              title: speaker.title.trim(),
              kind: speaker.kind,
              temper: speaker.temper,
              bornAt: now,
              lifetime:
                BUBBLE_LIFETIME_MIN +
                Math.random() *
                  (BUBBLE_LIFETIME_MAX - BUBBLE_LIFETIME_MIN),
            },
          ]
          lastSpokeRef.current.set(speaker.id, now)
          lastSpawnRef.current = now
          // A soft voice from the animal that just spoke, if it is in view.
          if (isAnimalOnScreen(speaker.id)) {
            playBubbleVoice(speaker.kind, speaker.temper)
          }
          const shown = active.length + 1
          const gapScale = 1 - speaker.temper * 0.6
          nextAtRef.current.set(
            pen.id,
            now +
              (shown >= MAX_BUBBLES_PER_PEN
                ? PAIR_REST_MIN +
                  Math.random() * (PAIR_REST_MAX - PAIR_REST_MIN)
                : SPAWN_GAP_MIN +
                  Math.random() * (SPAWN_GAP_MAX - SPAWN_GAP_MIN)) *
                gapScale,
          )
          changed = true
        }
      }

      if (changed) setBubbles([...bubblesRef.current])
    }, TICK_MS)

    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="bubble-layer">
      {bubbles.map((bubble) => (
        <SpeechBubble key={bubble.id} bubble={bubble} />
      ))}
    </div>
  )
}
