import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import type { ReminderView } from '@shared/protocol'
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
    const next: ReminderView[] = due.map((entry) => ({
      key: `${entry.animal.id}:${entry.at}`,
      penId: entry.pen.id,
      animalId: entry.animal.id,
      at: entry.at,
      title: entry.animal.title,
      kind: entry.animal.kind,
      seed: entry.animal.seed,
      // A contented animal has its temper dormant in the pasture too.
      temper: isAnimalDone(entry.animal) ? 0 : entry.animal.temper,
    }))
    const signature = JSON.stringify(next)
    if (signature === signatureRef.current) return
    signatureRef.current = signature
    setViews(next)

    const announced = announcedRef.current
    const liveKeys = new Set(next.map((view) => view.key))
    let fresh: ReminderView | null = null
    for (const view of next) {
      if (!announced.has(view.key)) {
        announced.add(view.key)
        fresh ??= view
      }
    }
    for (const key of announced) {
      if (!liveKeys.has(key)) announced.delete(key)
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

  // A clear or retime is reflected in the store immediately.
  useEffect(() => {
    sync()
  }, [pens, sync])

  useEffect(() => {
    desktopApi?.onReminderDismissed((dismissal) => {
      const found = findAnimal(
        useFieldStore.getState().pens,
        dismissal.animalId,
      )
      if (!found || found.animal.reminderAt !== dismissal.at) return
      setAnimalReminder(found.pen.id, found.animal.id, null)
    })
  }, [setAnimalReminder])

  // The pasture animal steps out of the pen while its reminder is on the
  // screen overlay, and comes back when that reminder is dismissed.
  useLayoutEffect(() => {
    const root = document.documentElement
    const ids = new Set(views.map((view) => view.animalId))
    root.classList.toggle('reminders-active', ids.size > 0)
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
      root.classList.remove('reminders-active')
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
