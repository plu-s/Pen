import { useEffect, useRef } from 'react'
import type { AnimalArchive } from '@shared/protocol'
import { desktopApi } from '../state/boot'
import {
  findAnimal,
  isAnimalDone,
  useFieldStore,
} from '../state/store'

/**
 * Bridges the on-screen archive to the pasture's data. The overlay never
 * owns ranch data: it asks for one animal, the main renderer answers with a
 * serialisable copy, edits are applied here, and every change is pushed back
 * while the archive stays open.
 */
function buildArchive(animalId: string): AnimalArchive | null {
  const state = useFieldStore.getState()
  const found = findAnimal(state.pens, animalId)
  if (!found) return null
  const { pen, animal } = found
  return {
    animalId: animal.id,
    penId: pen.id,
    penName: pen.name,
    title: animal.title,
    items: animal.items,
    kind: animal.kind,
    seed: animal.seed,
    reminderAt: animal.reminderAt,
    temper: animal.temper,
    createdAt: animal.createdAt,
    updatedAt: animal.updatedAt,
    done: isAnimalDone(animal),
    draft:
      state.draftAnimalId === animal.id || state.draftPenId === pen.id,
  }
}

export function ArchiveBridge() {
  const openIdRef = useRef<string | null>(null)

  useEffect(() => {
    const api = desktopApi
    if (!api) return
    // How many of the overlay's numbered edits the store has applied. Each
    // echo carries it, so the overlay can drop echoes that predate edits it
    // has already made locally (a stale echo would otherwise roll the
    // controlled inputs back mid-typing and lose keystrokes).
    let appliedSeq = 0
    const send = (animalId: string) => {
      api.setArchive({
        animalId,
        ackedSeq: appliedSeq,
        archive: buildArchive(animalId),
      })
    }

    const unsubscribeOpen = api.onArchiveOpened(({ animalId }) => {
      openIdRef.current = animalId
      appliedSeq = 0
      send(animalId)
    })

    const unsubscribeClose = api.onArchiveClosed(() => {
      openIdRef.current = null
    })

    const unsubscribeEdit = api.onArchiveEditRequest(
      ({ animalId, patch, seq }) => {
        appliedSeq = Math.max(appliedSeq, seq)
        const state = useFieldStore.getState()
        const found = findAnimal(state.pens, animalId)
        if (!found) {
          send(animalId)
          return
        }
        if (patch.title !== undefined) {
          state.updateAnimal(found.pen.id, animalId, { title: patch.title })
        }
        if (patch.items !== undefined) {
          state.updateAnimal(found.pen.id, animalId, { items: patch.items })
        }
        if (patch.reminderAt !== undefined) {
          state.setAnimalReminder(
            found.pen.id,
            animalId,
            patch.reminderAt,
          )
        }
        // The store subscription below pushes the updated archive back.
      },
    )

    // While an archive is open, every store change is reflected on screen.
    const unsubscribeStore = useFieldStore.subscribe((state, previous) => {
      if (state.pens === previous.pens) return
      const animalId = openIdRef.current
      if (animalId) send(animalId)
    })

    return () => {
      openIdRef.current = null
      unsubscribeOpen()
      unsubscribeClose()
      unsubscribeEdit()
      unsubscribeStore()
    }
  }, [])

  return null
}
