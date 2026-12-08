import { useEffect, useRef } from 'react'
import type { AnimalArchive } from '@shared/protocol'
import { buildAnimalArchive } from '../lib/archive'
import { desktopApi } from '../state/boot'
import {
  findAnimal,
  useFieldStore,
} from '../state/store'

/**
 * Bridges every on-screen archive to the pasture's data. The overlay never
 * owns ranch data: it asks for one animal, the main renderer answers with a
 * serialisable copy, edits are applied here, and every change is pushed back
 * while the archive stays open. Several papers may be open at once (a modal
 * one plus any number of pinned ones), so open ids and their edit counters
 * are tracked per animal.
 */
function buildArchive(animalId: string): AnimalArchive | null {
  const state = useFieldStore.getState()
  const found = findAnimal(state.pens, animalId)
  if (!found) return null
  const { pen, animal } = found
  return buildAnimalArchive(
    pen,
    animal,
    state.draftAnimalId === animal.id || state.draftPenId === pen.id,
  )
}

export function ArchiveBridge() {
  const openIdsRef = useRef(new Set<string>())
  /**
   * How many of each overlay's numbered edits the store has applied. Each
   * echo carries it, so the overlay can drop echoes that predate edits it
   * has already made locally (a stale echo would otherwise roll the
   * controlled inputs back mid-typing and lose keystrokes).
   */
  const ackedSeqRef = useRef(new Map<string, number>())

  useEffect(() => {
    const api = desktopApi
    if (!api) return

    const send = (animalId: string) => {
      if (!openIdsRef.current.has(animalId)) return
      api.setArchive({
        animalId,
        ackedSeq: ackedSeqRef.current.get(animalId) ?? 0,
        archive: buildArchive(animalId),
      })
    }

    const unsubscribeOpen = api.onArchiveOpened(({ animalId }) => {
      if (!openIdsRef.current.has(animalId)) {
        openIdsRef.current.add(animalId)
        ackedSeqRef.current.set(animalId, 0)
      }
      send(animalId)
    })

    const unsubscribeClose = api.onArchiveClosed(({ animalId }) => {
      openIdsRef.current.delete(animalId)
      ackedSeqRef.current.delete(animalId)
    })

    const unsubscribeEdit = api.onArchiveEditRequest(
      ({ animalId, patch, seq }) => {
        ackedSeqRef.current.set(
          animalId,
          Math.max(ackedSeqRef.current.get(animalId) ?? 0, seq),
        )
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
        if (patch.journalSize !== undefined) {
          state.updateAnimal(found.pen.id, animalId, {
            journalSize: patch.journalSize,
          })
        }
        if (patch.journalOpacity !== undefined) {
          state.updateAnimal(found.pen.id, animalId, {
            journalOpacity: patch.journalOpacity,
          })
        }
        // Acknowledging even an edit that changed nothing keeps the overlay's
        // sequence guard from mistaking the next real echo for a stale one.
        send(animalId)
      },
    )

    // While any archive is open, every store change is reflected on screen.
    const unsubscribeStore = useFieldStore.subscribe((state, previous) => {
      if (state.pens === previous.pens) return
      for (const animalId of openIdsRef.current) send(animalId)
    })

    return () => {
      openIdsRef.current.clear()
      ackedSeqRef.current.clear()
      unsubscribeOpen()
      unsubscribeClose()
      unsubscribeEdit()
      unsubscribeStore()
    }
  }, [])

  return null
}
