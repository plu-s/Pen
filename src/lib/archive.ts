import type { AnimalArchive } from '@shared/protocol'
import { isAnimalDone, type Animal, type Pen } from '@shared/ranch'

/**
 * The serialisable copy of one animal's paper. The pasture renderer owns
 * ranch data and uses this both when answering the screen overlay and when
 * handing a freshly pinned paper its first paint.
 */
export function buildAnimalArchive(
  pen: Pick<Pen, 'id' | 'name'>,
  animal: Animal,
  draft: boolean,
): AnimalArchive {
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
    journalSize: animal.journalSize,
    journalOpacity: animal.journalOpacity,
    draft,
  }
}
