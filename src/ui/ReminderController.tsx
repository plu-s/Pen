import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { OVERLAY_MAX_BEASTS, type ReminderView } from '@shared/protocol'
import { unfinishedItemTexts } from '@shared/ranch'
import { findAnimal, isAnimalDone, useFieldStore } from '../state/store'
import { findDueReminders } from '../lib/reminder'
import { playReminderTune } from '../audio/sound'
import { desktopApi } from '../state/boot'

const SCAN_MS = 1000

/**
 * Lives in the pasture renderer. It owns the reminder clock and the data,
 * hides the pasture copy of a reminding animal, and publishes serialisable
 * snapshots to the transparent, non-activating screen overlay.
 */
export function ReminderController() {
  const pens = useFieldStore((state) => state.pens)
  const grazingAnimalIds = useFieldStore(
    (state) => state.grazingAnimalIds,
  )
  const grazingSpawns = useFieldStore((state) => state.grazingSpawns)
  const setAnimalReminder = useFieldStore((state) => state.setAnimalReminder)
  const [views, setViews] = useState<ReminderView[]>([])
  const signatureRef = useRef('')
  const announcedRef = useRef(new Set<string>())

  const sync = useCallback(() => {
    const state = useFieldStore.getState()
    const pens = state.draftPenId
      ? state.pens.filter((pen) => pen.id !== state.draftPenId)
      : state.pens
    const skip = state.draftAnimalId
      ? new Set([state.draftAnimalId])
      : undefined
    const due = findDueReminders(
      pens,
      Date.now(),
      () => false,
      skip,
    )
    // The on-screen herd: due reminders first, then the individually
    // released animals. One animal is always one beast — a due reminder
    // simply takes over its grazing beast instead of spawning a second copy.
    // Reminders always get a slot; grazing animals only fill what is left of
    // the shared stage limit, so the pasture only hides what the overlay can
    // actually draw.
    const next: ReminderView[] = []
    const seen = new Set<string>()
    for (const entry of due) {
      seen.add(entry.animal.id)
      next.push({
        key: entry.animal.id,
        penId: entry.pen.id,
        animalId: entry.animal.id,
        at: entry.at,
        title: entry.animal.title,
        kind: entry.animal.kind,
        seed: entry.animal.seed,
        // A contented animal has its temper dormant in the pasture too.
        temper: isAnimalDone(entry.animal) ? 0 : entry.animal.temper,
        grazing: false,
        mute:
          isAnimalDone(entry.animal) || entry.animal.title.trim() === '',
        bubbleItems: unfinishedItemTexts(entry.animal),
      })
    }
    const released = new Set(state.grazingAnimalIds)
    grazing: for (const pen of pens) {
      for (const animal of pen.animals) {
        if (!released.has(animal.id)) continue
        if (next.length >= OVERLAY_MAX_BEASTS) break grazing
        if (skip?.has(animal.id) || seen.has(animal.id)) continue
        seen.add(animal.id)
        const spawn = state.grazingSpawns[animal.id]
        const bubbleItems = unfinishedItemTexts(animal)
        next.push({
          key: animal.id,
          penId: pen.id,
          animalId: animal.id,
          // A grazing beast carries no reminder time and is never dismissed
          // by a bubble double-click; dragging it off-screen calls it home.
          at: 0,
          title: animal.title,
          kind: animal.kind,
          seed: animal.seed,
          temper: isAnimalDone(animal) ? 0 : animal.temper,
          grazing: true,
          // A released beast speaks unfinished rows; the title only remains a
          // fallback for a checklist that has nothing left to quote.
          mute:
            isAnimalDone(animal) ||
            (animal.title.trim() === '' && bubbleItems.length === 0),
          bubbleItems,
          ...(spawn ? { spawn: { x: spawn.x, y: spawn.y } } : {}),
        })
      }
    }
    const signature = JSON.stringify(next)
    if (signature === signatureRef.current) return
    signatureRef.current = signature
    setViews(next)

    const announced = announcedRef.current
    // Only reminders get the fanfare; a herd going out to graze stays quiet.
    const liveReminderKeys = new Set(
      next.filter((view) => !view.grazing).map((view) => view.key),
    )
    let fresh: ReminderView | null = null
    for (const view of next) {
      if (view.grazing || announced.has(view.key)) continue
      announced.add(view.key)
      fresh ??= view
    }
    for (const key of announced) {
      if (!liveReminderKeys.has(key)) announced.delete(key)
    }
    if (fresh) playReminderTune(fresh.kind)
    desktopApi?.setReminders(next)
  }, [])

  useEffect(() => {
    sync()
    const timer = window.setInterval(sync, SCAN_MS)
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync()
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [sync])

  // A clear, retime, release or homecoming is reflected immediately.
  useEffect(() => {
    sync()
  }, [pens, grazingAnimalIds, grazingSpawns, sync])

  useEffect(() => {
    const unsubscribe = desktopApi?.onOverlayRemoved((removal) => {
      const state = useFieldStore.getState()
      const found = findAnimal(state.pens, removal.animalId)
      if (!found) return
      // Dragging a due reminder off-screen acknowledges it; a released beast
      // is called home. Either way it leaves the stage for good.
      if (!removal.grazing && found.animal.reminderAt === removal.at) {
        setAnimalReminder(found.pen.id, found.animal.id, null)
      }
      state.recallAnimal(found.animal.id)
    })
    return unsubscribe
  }, [setAnimalReminder])

  // The pasture animal steps out of the pen while it is on the screen
  // overlay — reminding or grazing — and comes back once it leaves the stage.
  useLayoutEffect(() => {
    const ids = new Set(views.map((view) => view.animalId))
    for (const element of document.querySelectorAll<HTMLElement>(
      '[data-animal-id]',
    )) {
      const reminding = ids.has(element.dataset.animalId ?? '')
      element.classList.toggle('is-reminding', reminding)
      const hit = element.querySelector<HTMLElement>('.animal-hit')
      if (!hit) continue
      if (reminding) {
        if (hit.dataset.reminderTabindex === undefined) {
          hit.dataset.reminderTabindex = hit.getAttribute('tabindex') ?? '0'
        }
        hit.setAttribute('tabindex', '-1')
        hit.setAttribute('aria-hidden', 'true')
      } else if (hit.dataset.reminderTabindex !== undefined) {
        hit.setAttribute('tabindex', hit.dataset.reminderTabindex)
        hit.removeAttribute('aria-hidden')
        delete hit.dataset.reminderTabindex
      }
    }
    return () => {
      for (const element of document.querySelectorAll<HTMLElement>(
        '.animal.is-reminding',
      )) {
        element.classList.remove('is-reminding')
      }
      for (const hit of document.querySelectorAll<HTMLElement>(
        '.animal-hit[data-reminder-tabindex]',
      )) {
        hit.setAttribute('tabindex', hit.dataset.reminderTabindex ?? '0')
        hit.removeAttribute('aria-hidden')
        delete hit.dataset.reminderTabindex
      }
    }
  }, [views])

  return null
}
