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
    notes: animal.notes,
    kind: animal.kind,
    seed: animal.seed,
    reminderAt: animal.reminderAt,
    scale: animal.scale,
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
    const send = (animalId: string) => {
      api.setArchive({
        animalId,
        archive: buildArchive(animalId),
      })
    }

    const unsubscribeOpen = api.onArchiveOpened(({ animalId }) => {
      openIdRef.current = animalId
      send(animalId)
    })

    const unsubscribeClose = api.onArchiveClosed(() => {
      openIdRef.current = null
    })

    const unsubscribeEdit = api.onArchiveEditRequest(
      ({ animalId, patch }) => {
        const state = useFieldStore.getState()
        const found = findAnimal(state.pens, animalId)
        if (!found) {
          send(animalId)
          return
        }
        if (patch.title !== undefined) {
          state.updateAnimal(found.pen.id, animalId, { title: patch.title })
        }
        if (patch.notes !== undefined) {
          state.updateAnimal(found.pen.id, animalId, { notes: patch.notes })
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
