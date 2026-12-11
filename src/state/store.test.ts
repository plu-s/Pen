import { beforeEach, describe, expect, it } from 'vitest'
import type { Animal, Pen } from './types'
import { DEFAULT_PEN_RADIUS } from '@shared/ranch'
import { useFieldStore } from './store'

function makeAnimal(overrides: Partial<Animal> = {}): Animal {
  return {
    id: 'animal-1',
    kind: 'cow',
    title: '干活',
    items: [],
    temper: 0,
    reminderAt: null,
    journalSize: null,
    journalOpacity: 1,
    seed: 7,
    createdAt: 0,
    updatedAt: 0,
    ...overrides,
  }
}

function makePen(overrides: Partial<Pen> = {}): Pen {
  return {
    id: 'pen-a',
    name: '甲圈',
    seed: 1234,
    x: 900,
    y: 900,
    radius: DEFAULT_PEN_RADIUS,
    animals: [],
    createdAt: 0,
    ...overrides,
  }
}

beforeEach(() => {
  useFieldStore.setState({
    pens: [],
    focusedPenId: null,
    journalAnimalId: null,
    selectedAnimalId: null,
    penMenuId: null,
    editingPenId: null,
    draftPenId: null,
    draftAnimalId: null,
    confirm: null,
    grazingAnimalIds: [],
    grazingSpawns: {},
    dropTargetPenId: null,
    arrivalSpawns: {},
  })
})

describe('moveAnimal', () => {
  it('moves the animal to the target pen and records the arrival point', () => {
    const animal = makeAnimal()
    const penA = makePen({ id: 'pen-a', animals: [animal] })
    const penB = makePen({ id: 'pen-b', x: 2700, y: 1600, seed: 99 })
    useFieldStore.setState({
      pens: [penA, penB],
      dropTargetPenId: 'pen-b',
    })

    const moved = useFieldStore
      .getState()
      .moveAnimal('pen-a', animal.id, 'pen-b', { x: 12, y: -8 })

    expect(moved).toBe(true)
    const state = useFieldStore.getState()
    expect(state.pens[0].animals).toEqual([])
    expect(state.pens[1].animals).toEqual([animal])
    expect(state.arrivalSpawns[animal.id]).toEqual({ x: 12, y: -8 })
    expect(state.dropTargetPenId).toBeNull()
  })

  it('drops the arrival point when moving without one', () => {
    const animal = makeAnimal()
    useFieldStore.setState({
      pens: [
        makePen({ id: 'pen-a', animals: [animal] }),
        makePen({ id: 'pen-b', x: 2700, y: 1600, seed: 99 }),
      ],
      arrivalSpawns: { [animal.id]: { x: 1, y: 2 } },
    })

    expect(
      useFieldStore.getState().moveAnimal('pen-a', animal.id, 'pen-b'),
    ).toBe(true)
    expect(useFieldStore.getState().arrivalSpawns[animal.id]).toBeUndefined()
  })

  it('refuses a move into the same pen', () => {
    const animal = makeAnimal()
    useFieldStore.setState({
      pens: [makePen({ id: 'pen-a', animals: [animal] })],
    })
    expect(
      useFieldStore.getState().moveAnimal('pen-a', animal.id, 'pen-a'),
    ).toBe(false)
  })

  it('refuses a move into an unnamed draft pen', () => {
    const animal = makeAnimal()
    useFieldStore.setState({
      pens: [
        makePen({ id: 'pen-a', animals: [animal] }),
        makePen({ id: 'draft', x: 2700, y: 1600 }),
      ],
      draftPenId: 'draft',
    })
    expect(
      useFieldStore.getState().moveAnimal('pen-a', animal.id, 'draft'),
    ).toBe(false)
    expect(useFieldStore.getState().pens[0].animals).toEqual([animal])
  })

  it('refuses to move an unnamed draft animal', () => {
    const animal = makeAnimal({ id: 'draft-animal', title: '' })
    useFieldStore.setState({
      pens: [
        makePen({ id: 'pen-a', animals: [animal] }),
        makePen({ id: 'pen-b', x: 2700, y: 1600 }),
      ],
      draftAnimalId: animal.id,
    })
    expect(
      useFieldStore.getState().moveAnimal('pen-a', animal.id, 'pen-b'),
    ).toBe(false)
  })

  it('refuses to move an animal that is grazing on the screen', () => {
    const animal = makeAnimal()
    useFieldStore.setState({
      pens: [
        makePen({ id: 'pen-a', animals: [animal] }),
        makePen({ id: 'pen-b', x: 2700, y: 1600 }),
      ],
      grazingAnimalIds: [animal.id],
    })
    expect(
      useFieldStore.getState().moveAnimal('pen-a', animal.id, 'pen-b'),
    ).toBe(false)
  })
})
