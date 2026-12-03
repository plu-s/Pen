import { create } from 'zustand'
import { playCue } from '../audio/sound'
import { clamp, randomSeed, uid } from '../lib/random'
import {
  DEFAULT_PEN_RADIUS,
  MAX_PEN_RADIUS,
  PEN_EXPAND_STEP,
  WORLD_HEIGHT,
  WORLD_WIDTH,
  pastureOverCapacity,
  pastureOverCapacityWithRadius,
  penFitsWithCorridor,
  penRadius,
  penSpacingRadius,
  pensOverlap,
  relaxPens,
} from '../world/geometry'
import {
  ANIMAL_NOTES_MAX,
  ANIMAL_SCALE_MAX,
  ANIMAL_SCALE_MIN,
  ANIMAL_TITLE_MAX,
  type Animal,
  type AnimalKind,
  type Pen,
} from '@shared/ranch'
import type { ConfirmRequest } from './types'
import { bootstrapDocument } from './boot'

export { ANIMAL_NOTES_MAX, ANIMAL_SCALE_MAX, ANIMAL_SCALE_MIN }

export const PASTURE_FULL_MESSAGE =
  '牧场已经满了：牛马圈面积达到上限。先拆掉一些牛马圈，再创建或扩大吧。'
export const NO_ROOM_MESSAGE = '牧场放不下啦：先拆掉一些牛马圈吧'
export const MOVE_VIEW_MESSAGE =
  '当前视野里没有足够的空地，先回到整片牧场或移动到别处再试。'

const DEFAULT_TITLES = ['新牛', '新马']

export interface FieldStore {
  pens: Pen[]
  focusedPenId: string | null
  journalAnimalId: string | null
  selectedAnimalId: string | null
  penMenuId: string | null
  editingPenId: string | null
  confirm: ConfirmRequest | null
  searchOpen: boolean
  rancherMenu: boolean
  notice: { id: number; message: string } | null

  createPen: (x: number, y: number) => void
  renamePen: (id: string, name: string) => void
  expandPen: (id: string) => void
  addAnimal: (penId: string) => void
  requestAddAnimal: (penId: string) => void
  updateAnimal: (
    penId: string,
    animalId: string,
    patch: { title?: string; notes?: string },
  ) => void
  setAnimalScale: (penId: string, animalId: string, scale: number) => void
  setAnimalTemper: (penId: string, animalId: string, temper: number) => void
  focusPen: (id: string | null) => void
  openJournal: (id: string | null) => void
  selectAnimal: (id: string | null) => void
  setPenMenu: (id: string | null) => void
  setEditingPen: (id: string | null) => void
  requestDeletePen: (id: string) => void
  requestDeleteAnimal: (penId: string, animalId: string) => void
  requestConfirm: (confirm: ConfirmRequest) => void
  confirmDelete: () => void
  cancelConfirm: () => void
  openSearch: () => void
  closeSearch: () => void
  openRancherMenu: () => void
  closeRancherMenu: () => void
  showNotice: (message: string) => void
  dismissNotice: () => void
}

function updatePen(
  pens: Pen[],
  penId: string,
  update: (pen: Pen) => Pen,
): Pen[] {
  return pens.map((pen) => (pen.id === penId ? update(pen) : pen))
}

/** A just-added animal the user never filled in — no name, no notes. */
function isBlankAnimal(animal: Animal): boolean {
  return (
    (DEFAULT_TITLES.includes(animal.title) || animal.title.trim() === '') &&
    animal.notes.trim() === ''
  )
}

/** Progress is body size: a fully grown animal has finished its task. */
export function isAnimalDone(animal: Animal): boolean {
  return animal.scale >= ANIMAL_SCALE_MAX - 0.001
}

/**
 * Whether one more animal would leave the herd without breathing room.
 * Each animal claims an area proportional to its scale squared; the pen's
 * usable ground is a little smaller than its fence radius.
 */
export function isPenCrowded(pen: Pen): boolean {
  const innerRadius = penRadius(pen) * 0.74
  const capacity = Math.max(1, (innerRadius / 52) ** 2 * 0.8)
  const used = pen.animals.reduce(
    (sum, animal) => sum + animal.scale * animal.scale,
    0,
  )
  return used + 1 > capacity
}

/** Abandoning such an animal quietly removes it instead of littering the pen. */
function discardBlankAnimal(pens: Pen[], animalId: string): Pen[] {
  const found = findAnimal(pens, animalId)
  if (!found || !isBlankAnimal(found.animal)) return pens
  return updatePen(pens, found.pen.id, (pen) => ({
    ...pen,
    animals: pen.animals.filter((animal) => animal.id !== animalId),
  }))
}

function pensContainAnimal(pens: Pen[], animalId: string): boolean {
  return pens.some((pen) =>
    pen.animals.some((animal) => animal.id === animalId),
  )
}

let noticeSeq = 0

export const useFieldStore = create<FieldStore>()((set, get) => ({
  pens: bootstrapDocument.pens,
  focusedPenId: null,
  journalAnimalId: null,
  selectedAnimalId: null,
  penMenuId: null,
  editingPenId: null,
  confirm: null,
  searchOpen: false,
  rancherMenu: false,
  notice: null,

      createPen: (x, y) => {
        const radius = DEFAULT_PEN_RADIUS
        const spacing = penSpacingRadius(radius)
        const pen: Pen = {
          id: uid(),
          name: '新牛马圈',
          seed: randomSeed(),
          x: clamp(x, spacing, WORLD_WIDTH - spacing),
          y: clamp(y, spacing, WORLD_HEIGHT - spacing),
          radius,
          animals: [],
          createdAt: Date.now(),
        }
        const pens = get().pens
        if (pastureOverCapacityWithRadius(pens, radius)) {
          get().showNotice(PASTURE_FULL_MESSAGE)
          return
        }
        if (!penFitsWithCorridor(pens, pen.x, pen.y, radius)) {
          get().showNotice(NO_ROOM_MESSAGE)
          return
        }
        set({
          pens: [...pens, pen],
          editingPenId: pen.id,
          focusedPenId: null,
          journalAnimalId: null,
          penMenuId: null,
        })
        playCue('wood')
      },

      renamePen: (id, name) => {
        const clean = name.trim() || '牛马圈'
        set({
          pens: updatePen(get().pens, id, (pen) => ({
            ...pen,
            name: clean.slice(0, 40),
          })),
          editingPenId: null,
        })
        playCue('wood')
      },

      expandPen: (id) => {
        const pens = get().pens
        const pen = pens.find((item) => item.id === id)
        if (!pen || pen.radius >= MAX_PEN_RADIUS) {
          set({ penMenuId: null })
          return
        }
        const grownRadius = Math.min(
          MAX_PEN_RADIUS,
          pen.radius + PEN_EXPAND_STEP,
        )
        const grown: Pen = { ...pen, radius: grownRadius }
        const candidate = pens.map((item) => (item.id === id ? grown : item))
        if (pastureOverCapacity(candidate)) {
          set({ penMenuId: null })
          get().showNotice(PASTURE_FULL_MESSAGE)
          return
        }
        // Grow in place and let the rest of the pasture settle around it,
        // like before. The fit decision is global: if the whole layout still
        // overlaps somewhere after pushing, refuse the expansion.
        const relaxed = relaxPens(candidate, id)
        if (pensOverlap(relaxed)) {
          set({ penMenuId: null })
          get().showNotice(NO_ROOM_MESSAGE)
          return
        }
        set({ pens: relaxed, penMenuId: null })
        playCue('creak')
      },

      addAnimal: (penId) => {
        const now = Date.now()
        // Each new task comes as either a cow or a horse, by chance.
        const kind: AnimalKind = Math.random() < 0.5 ? 'cow' : 'horse'
        const animal: Animal = {
          id: uid(),
          kind,
          title: kind === 'horse' ? '新马' : '新牛',
          notes: '',
          // A new task starts at the smallest body/progress tier.
          scale: ANIMAL_SCALE_MIN,
          temper: 0,
          seed: randomSeed(),
          createdAt: now,
          updatedAt: now,
        }
        const pens = updatePen(get().pens, penId, (pen) => ({
          ...pen,
          animals: [...pen.animals, animal],
        }))
        set({
          pens,
          journalAnimalId: animal.id,
          penMenuId: null,
          editingPenId: null,
        })
        playCue('pop')
      },

      requestAddAnimal: (penId) => {
        const pen = get().pens.find((item) => item.id === penId)
        if (!pen) return
        if (!isPenCrowded(pen)) {
          get().addAnimal(penId)
          return
        }
        set({
          confirm: {
            kind: 'add-animal',
            penId,
            title: '牛马圈挤得慌',
            message: '当前牛马已经喘不过气了，确定不要命吗',
            confirmLabel: '硬添一头',
          },
        })
        playCue('paper-open')
      },

      updateAnimal: (penId, animalId, patch) => {
        const now = Date.now()
        set({
          pens: updatePen(get().pens, penId, (pen) => ({
            ...pen,
            animals: pen.animals.map((animal) =>
              animal.id === animalId
                ? {
                    ...animal,
                    ...patch,
                    title:
                      patch.title !== undefined
                        ? patch.title.slice(0, ANIMAL_TITLE_MAX)
                        : animal.title,
                    notes:
                      patch.notes !== undefined
                        ? patch.notes.slice(0, ANIMAL_NOTES_MAX)
                        : animal.notes,
                    updatedAt: now,
                  }
                : animal,
            ),
          })),
        })
      },

      setAnimalTemper: (penId, animalId, temper) => {
        const next = Math.round(clamp(temper, 0, 1) * 100) / 100
        set({
          pens: updatePen(get().pens, penId, (pen) => ({
            ...pen,
            animals: pen.animals.map((animal) =>
              animal.id === animalId
                ? {
                    ...animal,
                    // A full animal keeps its temper dormant; feeding it
                    // less later brings the original mood back.
                    temper: isAnimalDone(animal) ? animal.temper : next,
                    updatedAt: Date.now(),
                  }
                : animal,
            ),
          })),
        })
      },

      setAnimalScale: (penId, animalId, scale) => {
        const next = Math.round(
          clamp(scale, ANIMAL_SCALE_MIN, ANIMAL_SCALE_MAX) * 100,
        ) / 100
        set({
          pens: updatePen(get().pens, penId, (pen) => ({
            ...pen,
            animals: pen.animals.map((animal) =>
              animal.id === animalId
                ? {
                    ...animal,
                    scale: next,
                    updatedAt: Date.now(),
                  }
                : animal,
            ),
          })),
        })
      },

      focusPen: (id) => {
        const { journalAnimalId, pens, focusedPenId, selectedAnimalId } = get()
        const nextPens = journalAnimalId
          ? discardBlankAnimal(pens, journalAnimalId)
          : pens
        const discardedSelection =
          nextPens !== pens && selectedAnimalId === journalAnimalId
        set({
          focusedPenId: id,
          journalAnimalId: null,
          pens: nextPens,
          selectedAnimalId: discardedSelection ? null : selectedAnimalId,
          penMenuId: null,
          editingPenId: null,
        })
        if (focusedPenId !== id) playCue(id ? 'whoosh-in' : 'whoosh-out')
      },

      openJournal: (id) => {
        const { journalAnimalId, pens, selectedAnimalId } = get()
        const nextPens =
          journalAnimalId && journalAnimalId !== id
            ? discardBlankAnimal(pens, journalAnimalId)
            : pens
        const discardedSelection =
          nextPens !== pens && selectedAnimalId === journalAnimalId
        set({
          // Closing or switching away from a never-filled-in animal removes it.
          pens: nextPens,
          journalAnimalId: id,
          selectedAnimalId:
            id ?? (discardedSelection ? null : selectedAnimalId),
          penMenuId: null,
          editingPenId: null,
          rancherMenu: false,
        })
      },

      selectAnimal: (id) => {
        set({ selectedAnimalId: id })
      },

      setPenMenu: (id) => {
        if (id) playCue('wood')
        set({ penMenuId: id })
      },

      setEditingPen: (id) => {
        playCue(id ? 'paper-open' : 'paper-close')
        set({ editingPenId: id, penMenuId: null })
      },

      requestDeletePen: (id) => {
        const pen = get().pens.find((item) => item.id === id)
        if (!pen) return
        set({
          penMenuId: null,
          confirm: {
            kind: 'delete-pen',
            penId: id,
            title: `拆掉「${pen.name}」？`,
            message:
              pen.animals.length > 0
                ? `圈里的 ${pen.animals.length} 头牛马会一起离开，无法找回。`
                : '这是一块空牛马圈，可以放心拆掉。',
            confirmLabel: '拆掉牛马圈',
          },
        })
        playCue('paper-open')
      },

      requestDeleteAnimal: (penId, animalId) => {
        const pen = get().pens.find((item) => item.id === penId)
        const animal = pen?.animals.find((item) => item.id === animalId)
        if (!pen || !animal) return
        set({
          confirm: {
            kind: 'delete-animal',
            penId,
            animalId,
            title: `赶走「${animal.title || '无题'}」？`,
            message: '这头牛马会从圈里消失，无法找回。',
            confirmLabel: '赶走这头牛马',
          },
        })
        playCue('paper-open')
      },

      requestConfirm: (confirm) => {
        set({ confirm })
      },

      confirmDelete: () => {
        const {
          confirm,
          pens,
          focusedPenId,
          journalAnimalId,
          selectedAnimalId,
        } = get()
        if (!confirm) return

        if (confirm.kind === 'add-animal') {
          get().addAnimal(confirm.penId)
          set({ confirm: null })
          return
        }

        if (confirm.kind === 'custom') {
          const run = confirm.onConfirm
          playCue('stamp')
          set({ confirm: null })
          run()
          return
        }

        playCue('stamp')

        if (confirm.kind === 'delete-pen') {
          const nextPens = relaxPens(
            pens.filter((pen) => pen.id !== confirm.penId),
          )
          set({
            pens: nextPens,
            confirm: null,
            focusedPenId:
              focusedPenId === confirm.penId ? null : focusedPenId,
            journalAnimalId: null,
            selectedAnimalId:
              selectedAnimalId &&
              pensContainAnimal(nextPens, selectedAnimalId)
                ? selectedAnimalId
                : null,
            penMenuId: null,
            editingPenId:
              get().editingPenId &&
              !nextPens.some((pen) => pen.id === get().editingPenId)
                ? null
                : get().editingPenId,
          })
          return
        }

        const nextPens = updatePen(pens, confirm.penId, (pen) => ({
          ...pen,
          animals: pen.animals.filter(
            (animal) => animal.id !== confirm.animalId,
          ),
        }))
        set({
          pens: nextPens,
          confirm: null,
          journalAnimalId:
            journalAnimalId === confirm.animalId ? null : journalAnimalId,
          selectedAnimalId:
            selectedAnimalId &&
            pensContainAnimal(nextPens, selectedAnimalId)
              ? selectedAnimalId
              : null,
        })
      },

      cancelConfirm: () => {
        playCue('paper-close')
        set({ confirm: null })
      },

      openSearch: () => {
        playCue('paper-open')
        set({
          searchOpen: true,
          penMenuId: null,
          editingPenId: null,
          rancherMenu: false,
        })
      },

      closeSearch: () => {
        playCue('paper-close')
        set({ searchOpen: false })
      },

      openRancherMenu: () => {
        playCue('wood')
        set({ rancherMenu: true, penMenuId: null, editingPenId: null })
      },

      closeRancherMenu: () => {
        set({ rancherMenu: false })
      },

      showNotice: (message) => {
        noticeSeq += 1
        set({ notice: { id: noticeSeq, message } })
      },

      dismissNotice: () => {
        set({ notice: null })
      },
    }))

export function findPen(pens: Pen[], id: string): Pen | null {
  return pens.find((pen) => pen.id === id) ?? null
}

export function findAnimal(
  pens: Pen[],
  animalId: string,
): { pen: Pen; animal: Animal } | null {
  for (const pen of pens) {
    const animal = pen.animals.find((item) => item.id === animalId)
    if (animal) return { pen, animal }
  }
  return null
}
