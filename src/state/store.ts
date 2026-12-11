import { create } from 'zustand'
import { playComplete, playCue } from '../audio/sound'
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
  ANIMAL_SCALE_MAX,
  ANIMAL_SCALE_MIN,
  ANIMAL_TITLE_MAX,
  JOURNAL_OPACITY_DEFAULT,
  animalScale,
  isAnimalDone,
  normalizeChecklistItems,
  normalizeJournalOpacity,
  type Animal,
  type AnimalKind,
  type ChecklistItem,
  type JournalSize,
  type Pen,
} from '@shared/ranch'
import { newChecklistItem } from '../lib/checklist'
import type { ConfirmRequest } from './types'
import { bootstrapDocument } from './boot'

export { ANIMAL_SCALE_MAX, ANIMAL_SCALE_MIN, isAnimalDone }

export const PASTURE_FULL_MESSAGE =
  '牧场已经满了：牛马圈面积达到上限。先拆掉一些牛马圈，再创建或扩大吧。'
export const NO_ROOM_MESSAGE = '牧场放不下啦：先拆掉一些牛马圈吧'
export const MOVE_VIEW_MESSAGE =
  '当前视野里没有足够的空地，先回到整片牧场或移动到别处再试。'

export interface FieldStore {
  pens: Pen[]
  focusedPenId: string | null
  journalAnimalId: string | null
  selectedAnimalId: string | null
  penMenuId: string | null
  editingPenId: string | null
  /** A newly created pen that has not been given a name yet. */
  draftPenId: string | null
  /** A newly created animal whose journal has not been given a name yet. */
  draftAnimalId: string | null
  confirm: ConfirmRequest | null
  searchOpen: boolean
  rancherMenu: boolean
  settingsOpen: boolean
  helpOpen: boolean
  /** The one-time update page for this app version is open. */
  whatsNewOpen: boolean
  notice: { id: number; message: string } | null
  /**
   * Animals released to graze the screen, by id. This is a purely on-screen
   * herd: it is never persisted, and an animal can be released and called
   * back individually.
   */
  grazingAnimalIds: string[]
  /** Screen coordinates where each released animal was dropped. */
  grazingSpawns: Record<string, { x: number; y: number }>
  /**
   * The pen a carried animal would join if dropped right now. Purely visual:
   * it drives the landing-zone highlight while a drag is over another pen.
   */
  dropTargetPenId: string | null
  /**
   * One-shot local spawns for animals that just changed pens, in the new
   * pen's coordinates. Transient like grazing state: never persisted, and
   * consumed by the animal when it mounts in its new pen.
   */
  arrivalSpawns: Record<string, { x: number; y: number }>

  createPen: (x: number, y: number) => void
  renamePen: (id: string, name: string) => void
  expandPen: (id: string) => void
  /**
   * Put one animal out on the screen at the given screen coordinates.
   * Returns false when the animal cannot be released (draft/unknown).
   */
  releaseAnimal: (
    penId: string,
    animalId: string,
    spawn: { x: number; y: number } | null,
  ) => boolean
  /** Call one animal back from the screen into its pen. */
  recallAnimal: (animalId: string) => void
  /**
   * Move one animal from one pen to another. `spawn` is the drop point in the
   * target pen's local coordinates, so the animal lands where it was let go.
   */
  moveAnimal: (
    fromPenId: string,
    animalId: string,
    toPenId: string,
    spawn?: { x: number; y: number } | null,
  ) => boolean
  /** Highlight the pen a carried animal would drop into. */
  setDropTargetPen: (id: string | null) => void
  /** Drop the one-shot arrival spawn once the animal has used it. */
  clearArrivalSpawn: (animalId: string) => void
  addAnimal: (penId: string) => void
  requestAddAnimal: (penId: string) => void
  updateAnimal: (
    penId: string,
    animalId: string,
    patch: {
      title?: string
      items?: ChecklistItem[]
      journalSize?: JournalSize | null
      journalOpacity?: number
    },
  ) => void
  setAnimalReminder: (
    penId: string,
    animalId: string,
    reminderAt: number | null,
  ) => void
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
  openSettings: () => void
  closeSettings: () => void
  openHelp: () => void
  closeHelp: () => void
  openWhatsNew: () => void
  closeWhatsNew: () => void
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

/**
 * Whether one more animal would leave the herd without breathing room.
 * Each animal claims an area proportional to its scale squared; the pen's
 * usable ground is a little smaller than its fence radius.
 */
export function isPenCrowded(pen: Pen): boolean {
  const innerRadius = penRadius(pen) * 0.74
  const capacity = Math.max(1, (innerRadius / 52) ** 2 * 0.8)
  const used = pen.animals.reduce(
    (sum, animal) => sum + animalScale(animal) ** 2,
    0,
  )
  return used + 1 > capacity
}

/** Remove one pen without touching anything else. */
function withoutPen(pens: Pen[], penId: string | null): Pen[] {
  return penId ? pens.filter((pen) => pen.id !== penId) : pens
}

/** Remove one animal without touching anything else. */
function withoutAnimal(pens: Pen[], animalId: string | null): Pen[] {
  if (!animalId) return pens
  return pens.map((pen) =>
    pen.animals.some((animal) => animal.id === animalId)
      ? {
          ...pen,
          animals: pen.animals.filter((animal) => animal.id !== animalId),
        }
      : pen,
  )
}

function pensContainAnimal(pens: Pen[], animalId: string): boolean {
  return pens.some((pen) =>
    pen.animals.some((animal) => animal.id === animalId),
  )
}

/**
 * Drop the on-screen grazing state of animals that no longer exist (their
 * pen was removed or they were deleted). Released state is transient and
 * lives alongside the persisted pens, so it must be pruned with them.
 */
function retainGrazing(
  pens: Pen[],
  ids: string[],
  spawns: Record<string, { x: number; y: number }>,
): {
  grazingAnimalIds: string[]
  grazingSpawns: Record<string, { x: number; y: number }>
} {
  const grazingAnimalIds = ids.filter((id) =>
    pensContainAnimal(pens, id),
  )
  if (grazingAnimalIds.length === ids.length) {
    return { grazingAnimalIds, grazingSpawns: spawns }
  }
  const nextSpawns: Record<string, { x: number; y: number }> = {}
  for (const id of grazingAnimalIds) {
    const spawn = spawns[id]
    if (spawn) nextSpawns[id] = spawn
  }
  return { grazingAnimalIds, grazingSpawns: nextSpawns }
}

/**
 * Drop arrival spawns belonging to animals that no longer exist, mirroring
 * {@link retainGrazing}: the map is transient and must not keep stale ids.
 */
function retainArrivalSpawns(
  pens: Pen[],
  spawns: Record<string, { x: number; y: number }>,
): Record<string, { x: number; y: number }> {
  const next: Record<string, { x: number; y: number }> = {}
  for (const [id, spawn] of Object.entries(spawns)) {
    if (pensContainAnimal(pens, id)) next[id] = spawn
  }
  return next
}

let noticeSeq = 0

export const useFieldStore = create<FieldStore>()((set, get) => ({
  pens: bootstrapDocument.pens,
  focusedPenId: null,
  journalAnimalId: null,
  selectedAnimalId: null,
  penMenuId: null,
  editingPenId: null,
  draftPenId: null,
  draftAnimalId: null,
  confirm: null,
  searchOpen: false,
  rancherMenu: false,
  settingsOpen: false,
  helpOpen: false,
  whatsNewOpen: false,
  notice: null,
  grazingAnimalIds: [],
  grazingSpawns: {},
  dropTargetPenId: null,
  arrivalSpawns: {},

      createPen: (x, y) => {
        const radius = DEFAULT_PEN_RADIUS
        const spacing = penSpacingRadius(radius)
        const previous = get()
        // A half-named pen or animal is discarded when another creation starts.
        const pens = withoutAnimal(
          withoutPen(previous.pens, previous.draftPenId),
          previous.draftAnimalId,
        )
        const pen: Pen = {
          id: uid(),
          name: '',
          seed: randomSeed(),
          x: clamp(x, spacing, WORLD_WIDTH - spacing),
          y: clamp(y, spacing, WORLD_HEIGHT - spacing),
          radius,
          animals: [],
          createdAt: Date.now(),
        }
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
          draftPenId: pen.id,
          draftAnimalId: null,
          editingPenId: pen.id,
          focusedPenId: null,
          journalAnimalId: null,
          penMenuId: null,
        })
        playCue('wood')
      },

      renamePen: (id, name) => {
        const clean = name.trim().slice(0, 40)
        const { pens, draftPenId } = get()
        if (!pens.some((pen) => pen.id === id)) {
          set({ editingPenId: null })
          return
        }
        if (!clean) {
          if (draftPenId === id) {
            // An unnamed pen never becomes part of the ranch.
            set({
              pens: withoutPen(pens, id),
              draftPenId: null,
              editingPenId: null,
            })
            playCue('paper-close')
          } else {
            // Renaming an existing pen to blank keeps its current name.
            set({ editingPenId: null })
          }
          return
        }
        set({
          pens: updatePen(pens, id, (pen) => ({
            ...pen,
            name: clean,
          })),
          draftPenId: draftPenId === id ? null : draftPenId,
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

      releaseAnimal: (penId, animalId, spawn) => {
        const state = get()
        if (
          penId === state.draftPenId ||
          animalId === state.draftAnimalId
        ) {
          return false
        }
        const pen = state.pens.find((item) => item.id === penId)
        if (!pen?.animals.some((item) => item.id === animalId)) return false
        if (state.grazingAnimalIds.includes(animalId)) return false
        const spawns = { ...state.grazingSpawns }
        if (spawn) spawns[animalId] = { ...spawn }
        else delete spawns[animalId]
        set({
          grazingAnimalIds: [...state.grazingAnimalIds, animalId],
          grazingSpawns: spawns,
          selectedAnimalId:
            state.selectedAnimalId === animalId
              ? null
              : state.selectedAnimalId,
        })
        playCue('whoosh-out')
        return true
      },

      recallAnimal: (animalId) => {
        const state = get()
        if (!state.grazingAnimalIds.includes(animalId)) return
        const spawns = { ...state.grazingSpawns }
        delete spawns[animalId]
        set({
          grazingAnimalIds: state.grazingAnimalIds.filter(
            (id) => id !== animalId,
          ),
          grazingSpawns: spawns,
        })
        playCue('whoosh-in')
      },

      moveAnimal: (fromPenId, animalId, toPenId, spawn) => {
        const state = get()
        if (fromPenId === toPenId) return false
        // Drafts are not part of the ranch yet: an unnamed pen has no home
        // to offer, and an unnamed animal is discarded when its paper closes.
        if (toPenId === state.draftPenId) return false
        if (animalId === state.draftAnimalId) return false
        const fromPen = state.pens.find((pen) => pen.id === fromPenId)
        const animal = fromPen?.animals.find((item) => item.id === animalId)
        const toPen = state.pens.find((pen) => pen.id === toPenId)
        if (!fromPen || !animal || !toPen) return false
        // A beast already grazing the screen is drawn by the overlay; it has
        // no in-pen body to carry to another pen.
        if (state.grazingAnimalIds.includes(animalId)) return false
        const pens = state.pens.map((pen) => {
          if (pen.id === fromPenId) {
            return {
              ...pen,
              animals: pen.animals.filter((item) => item.id !== animalId),
            }
          }
          if (pen.id === toPenId) {
            return { ...pen, animals: [...pen.animals, animal] }
          }
          return pen
        })
        const arrivalSpawns = { ...state.arrivalSpawns }
        if (spawn) arrivalSpawns[animalId] = { ...spawn }
        else delete arrivalSpawns[animalId]
        set({
          pens,
          arrivalSpawns,
          dropTargetPenId: null,
        })
        playCue('pop')
        return true
      },

      setDropTargetPen: (id) => {
        const state = get()
        const next =
          id !== null &&
          (id === state.draftPenId ||
            !state.pens.some((pen) => pen.id === id))
            ? null
            : id
        if (state.dropTargetPenId === next) return
        set({ dropTargetPenId: next })
      },

      clearArrivalSpawn: (animalId) => {
        const state = get()
        if (!(animalId in state.arrivalSpawns)) return
        const arrivalSpawns = { ...state.arrivalSpawns }
        delete arrivalSpawns[animalId]
        set({ arrivalSpawns })
      },

      addAnimal: (penId) => {
        const state = get()
        // An unnamed pen is not a real pen yet; naming comes first.
        if (
          penId === state.draftPenId ||
          !state.pens.some((pen) => pen.id === penId)
        ) {
          return
        }
        const now = Date.now()
        // Each new task comes as either a cow or a horse, by chance.
        const kind: AnimalKind = Math.random() < 0.5 ? 'cow' : 'horse'
        const animal: Animal = {
          id: uid(),
          kind,
          title: '',
          // A fresh task starts with one empty checklist row to type into.
          items: [newChecklistItem()],
          temper: 0,
          reminderAt: null,
          journalSize: null,
          journalOpacity: JOURNAL_OPACITY_DEFAULT,
          seed: randomSeed(),
          createdAt: now,
          updatedAt: now,
        }
        const basePens = withoutAnimal(
          withoutPen(state.pens, state.draftPenId),
          state.draftAnimalId,
        )
        const pens = updatePen(basePens, penId, (pen) => ({
          ...pen,
          animals: [...pen.animals, animal],
        }))
        set({
          pens,
          journalAnimalId: animal.id,
          draftPenId: null,
          draftAnimalId: animal.id,
          penMenuId: null,
          editingPenId: null,
        })
        playCue('pop')
      },

      requestAddAnimal: (penId) => {
        const pen = get().pens.find((item) => item.id === penId)
        if (!pen || penId === get().draftPenId) return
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
        const state = get()
        const pen = state.pens.find((item) => item.id === penId)
        const animal = pen?.animals.find((item) => item.id === animalId)
        if (!pen || !animal) return
        const now = Date.now()
        const nextAnimal: Animal = {
          ...animal,
          title:
            patch.title !== undefined
              ? patch.title.slice(0, ANIMAL_TITLE_MAX)
              : animal.title,
          items:
            patch.items !== undefined
              ? normalizeChecklistItems(patch.items)
              : animal.items,
          journalSize:
            patch.journalSize !== undefined
              ? patch.journalSize
                ? {
                    width: patch.journalSize.width,
                    height: patch.journalSize.height,
                  }
                : null
              : animal.journalSize,
          journalOpacity:
            patch.journalOpacity !== undefined
              ? normalizeJournalOpacity(patch.journalOpacity)
              : animal.journalOpacity,
          updatedAt: now,
        }
        const named =
          patch.title !== undefined && patch.title.trim().length > 0
        set({
          pens: updatePen(state.pens, penId, (current) => ({
            ...current,
            animals: current.animals.map((item) =>
              item.id === animalId ? nextAnimal : item,
            ),
          })),
          draftAnimalId:
            named && state.draftAnimalId === animalId
              ? null
              : state.draftAnimalId,
        })
        if (!isAnimalDone(animal) && isAnimalDone(nextAnimal)) {
          playComplete(nextAnimal.kind)
        }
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

      setAnimalReminder: (penId, animalId, reminderAt) => {
        const pens = get().pens
        const pen = pens.find((item) => item.id === penId)
        const animal = pen?.animals.find((item) => item.id === animalId)
        if (!animal) return
        const next =
          reminderAt !== null &&
          Number.isFinite(reminderAt) &&
          reminderAt > 0
            ? Math.round(reminderAt)
            : null
        if (animal.reminderAt === next) return
        set({
          pens: updatePen(pens, penId, (current) => ({
            ...current,
            animals: current.animals.map((item) =>
              item.id === animalId
                ? {
                    ...item,
                    reminderAt: next,
                    updatedAt: Date.now(),
                  }
                : item,
            ),
          })),
        })
      },

      focusPen: (id) => {
        const {
          journalAnimalId,
          pens,
          focusedPenId,
          selectedAnimalId,
          draftPenId,
          draftAnimalId,
        } = get()
        const discardAnimalId =
          draftAnimalId !== null && journalAnimalId === draftAnimalId
            ? draftAnimalId
            : null
        const nextPens = withoutPen(
          withoutAnimal(pens, discardAnimalId),
          draftPenId,
        )
        const nextFocus = id === draftPenId ? null : id
        const discardedSelection =
          discardAnimalId !== null && selectedAnimalId === discardAnimalId
        set({
          focusedPenId: nextFocus,
          journalAnimalId: null,
          pens: nextPens,
          selectedAnimalId: discardedSelection ? null : selectedAnimalId,
          penMenuId: null,
          editingPenId: null,
          draftPenId: null,
          draftAnimalId: discardAnimalId ? null : draftAnimalId,
        })
        if (focusedPenId !== nextFocus) {
          playCue(nextFocus ? 'whoosh-in' : 'whoosh-out')
        }
      },

      openJournal: (id) => {
        const {
          journalAnimalId,
          pens,
          selectedAnimalId,
          draftPenId,
          draftAnimalId,
        } = get()
        // Closing or switching away from an unnamed new animal drops it.
        const discardAnimalId =
          draftAnimalId !== null &&
          journalAnimalId === draftAnimalId &&
          id !== draftAnimalId
            ? draftAnimalId
            : null
        const nextPens = withoutPen(
          withoutAnimal(pens, discardAnimalId),
          draftPenId,
        )
        const discardedSelection =
          discardAnimalId !== null && selectedAnimalId === discardAnimalId
        set({
          pens: nextPens,
          journalAnimalId: id,
          selectedAnimalId:
            id ?? (discardedSelection ? null : selectedAnimalId),
          penMenuId: null,
          editingPenId: null,
          rancherMenu: false,
          draftPenId: null,
          draftAnimalId: discardAnimalId ? null : draftAnimalId,
        })
      },

      selectAnimal: (id) => {
        set({ selectedAnimalId: id })
      },

      setPenMenu: (id) => {
        const { pens, draftPenId, editingPenId } = get()
        if (id && id === draftPenId) return
        const dropDraft =
          id !== null && draftPenId !== null && draftPenId !== id
        if (id) playCue('wood')
        set({
          pens: dropDraft ? withoutPen(pens, draftPenId) : pens,
          draftPenId: dropDraft ? null : draftPenId,
          editingPenId: dropDraft ? null : editingPenId,
          penMenuId: id,
        })
      },

      setEditingPen: (id) => {
        const { pens, draftPenId } = get()
        const dropDraft = draftPenId !== null && draftPenId !== id
        set({
          pens: dropDraft ? withoutPen(pens, draftPenId) : pens,
          draftPenId: dropDraft ? null : draftPenId,
          editingPenId: id,
          penMenuId: null,
        })
        if (dropDraft) playCue('paper-close')
        else playCue(id ? 'paper-open' : 'paper-close')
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
          dropTargetPenId: null,
          confirm: {
            kind: 'delete-animal',
            penId,
            animalId,
            title: `赶走「${animal.title || '无题'}」？`,
            message: '把牛马拖到圈外的牧场空地上，就是要把它赶出牧场。这头牛马会离开，无法找回。',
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
          draftPenId,
          draftAnimalId,
          grazingAnimalIds,
          grazingSpawns,
          arrivalSpawns,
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
          const grazing = retainGrazing(
            nextPens,
            grazingAnimalIds,
            grazingSpawns,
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
            ...grazing,
            arrivalSpawns: retainArrivalSpawns(nextPens, arrivalSpawns),
            draftPenId:
              draftPenId === confirm.penId ? null : draftPenId,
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
          ...retainGrazing(nextPens, grazingAnimalIds, grazingSpawns),
          arrivalSpawns: retainArrivalSpawns(nextPens, arrivalSpawns),
          journalAnimalId:
            journalAnimalId === confirm.animalId ? null : journalAnimalId,
          selectedAnimalId:
            selectedAnimalId &&
            pensContainAnimal(nextPens, selectedAnimalId)
              ? selectedAnimalId
              : null,
          draftAnimalId:
            draftAnimalId === confirm.animalId ? null : draftAnimalId,
        })
      },

      cancelConfirm: () => {
        playCue('paper-close')
        set({ confirm: null })
      },

      openSearch: () => {
        const { pens, draftPenId } = get()
        playCue('paper-open')
        set({
          pens: withoutPen(pens, draftPenId),
          searchOpen: true,
          penMenuId: null,
          editingPenId: null,
          draftPenId: null,
          rancherMenu: false,
        })
      },

      closeSearch: () => {
        playCue('paper-close')
        set({ searchOpen: false })
      },

      openRancherMenu: () => {
        const { pens, draftPenId } = get()
        playCue('wood')
        set({
          pens: withoutPen(pens, draftPenId),
          rancherMenu: true,
          penMenuId: null,
          editingPenId: null,
          draftPenId: null,
        })
      },

      closeRancherMenu: () => {
        set({ rancherMenu: false })
      },

      openSettings: () => {
        playCue('paper-open')
        // The entry lives above the pasture but below other sheets, so this
        // normally clears nothing; close the transient menus just in case.
        set({
          settingsOpen: true,
          helpOpen: false,
          rancherMenu: false,
          penMenuId: null,
        })
      },

      closeSettings: () => {
        playCue('paper-close')
        set({ settingsOpen: false, helpOpen: false })
      },

      openHelp: () => {
        playCue('paper-flip')
        set({ settingsOpen: true, helpOpen: true })
      },

      closeHelp: () => {
        playCue('paper-close')
        set({ helpOpen: false })
      },

      openWhatsNew: () => {
        set({ whatsNewOpen: true })
      },

      closeWhatsNew: () => {
        set({ whatsNewOpen: false })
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
