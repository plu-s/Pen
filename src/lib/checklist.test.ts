import { describe, expect, it } from 'vitest'
import {
  ANIMAL_ITEM_TEXT_MAX,
  type ChecklistItem,
} from '@shared/ranch'
import {
  appendItem,
  deleteItem,
  insertSiblingAfter,
  newChecklistItem,
  setItemText,
  shiftItemLevel,
  toggleItem,
} from './checklist'

function make(
  id: string,
  level = 0,
  text = id,
  done = false,
): ChecklistItem {
  return { id, text, done, level }
}

const levels = (items: ChecklistItem[]) => items.map((item) => item.level)
const ids = (items: ChecklistItem[]) => items.map((item) => item.id)

describe('checklist operations', () => {
  it('creates an empty top-level row by default', () => {
    const item = newChecklistItem()
    expect(item).toMatchObject({ text: '', done: false, level: 0 })
    expect(item.id).toBeTruthy()
    expect(newChecklistItem(9).level).toBe(2)
  })

  it('updates text, trims the cap, and clears done when emptied', () => {
    const items = [make('a', 0, 'old', true)]
    const updated = setItemText(
      items,
      'a',
      'x'.repeat(ANIMAL_ITEM_TEXT_MAX + 20),
    )
    expect(updated[0].text).toHaveLength(ANIMAL_ITEM_TEXT_MAX)
    expect(updated[0].done).toBe(true)
    const cleared = setItemText(updated, 'a', '   ')
    expect(cleared[0].done).toBe(false)
    expect(cleared[0].level).toBe(0)
    expect(cleared[0]).not.toBe(updated[0])
  })

  it('toggles only non-empty rows', () => {
    const items = [make('a'), make('b', 0, '   ')]
    const toggled = toggleItem(items, 'a')
    expect(toggled[0].done).toBe(true)
    expect(toggleItem(items, 'b')).toBe(items)
  })

  it('inserts a sibling after the whole subtree', () => {
    const items = [
      make('parent'),
      make('child', 1),
      make('grandchild', 2),
      make('next'),
    ]
    const result = insertSiblingAfter(items, 'parent')
    expect(result.focusId).toBeTruthy()
    expect(ids(result.items)).toEqual([
      'parent',
      'child',
      'grandchild',
      result.focusId,
      'next',
    ])
    expect(result.items[3].level).toBe(0)
  })

  it('inserts a leaf sibling right after it', () => {
    const items = [make('a'), make('b')]
    const result = insertSiblingAfter(items, 'a')
    expect(ids(result.items).slice(0, 2)).toEqual(['a', result.focusId])
    expect(result.items[1].level).toBe(0)
  })

  it('deletes an empty row and promotes its children', () => {
    const items = [
      make('before'),
      make('parent', 0, ''),
      make('child', 1),
      make('grandchild', 2),
      make('after'),
    ]
    const result = deleteItem(items, 'parent')
    expect(ids(result.items)).toEqual([
      'before',
      'child',
      'grandchild',
      'after',
    ])
    expect(levels(result.items)).toEqual([0, 0, 1, 0])
    expect(result.focusId).toBe('before')
  })

  it('leaves a non-empty row or the only row alone', () => {
    const nonEmpty = [make('a'), make('b')]
    expect(deleteItem(nonEmpty, 'a').items).toBe(nonEmpty)
    const only = [make('a', 0, '')]
    expect(deleteItem(only, 'a').items).toBe(only)
  })

  it('focuses the next row when the first is deleted', () => {
    const items = [make('a', 0, ''), make('b')]
    const result = deleteItem(items, 'a')
    expect(ids(result.items)).toEqual(['b'])
    expect(result.focusId).toBe('b')
  })

  it('appends a new top-level row and returns its focus id', () => {
    const items = [make('a', 2, 'deep')]
    const result = appendItem(items)
    expect(result.focusId).toBeTruthy()
    expect(result.items[1]).toMatchObject({
      id: result.focusId,
      level: 0,
      text: '',
    })
  })

  it('cannot indent the first row', () => {
    const items = [make('a'), make('b')]
    expect(shiftItemLevel(items, 'a', 1)).toBe(items)
  })

  it('indents a row and its descendants', () => {
    const items = [make('x'), make('a'), make('b', 1)]
    const next = shiftItemLevel(items, 'a', 1)
    expect(levels(next)).toEqual([0, 1, 2])
  })

  it('refuses an indent that would exceed three levels', () => {
    const items = [make('x'), make('a'), make('b', 1), make('c', 2)]
    expect(shiftItemLevel(items, 'a', 1)).toBe(items)
  })

  it('refuses a jump deeper than the previous row allows', () => {
    const items = [make('x'), make('a', 1)]
    expect(shiftItemLevel(items, 'a', 1)).toBe(items)
  })

  it('outdents a row and its descendants', () => {
    const items = [make('x'), make('a', 1), make('b', 2)]
    const next = shiftItemLevel(items, 'a', -1)
    expect(levels(next)).toEqual([0, 0, 1])
  })

  it('cannot outdent past the top level', () => {
    const items = [make('a')]
    expect(shiftItemLevel(items, 'a', -1)).toBe(items)
  })
})
