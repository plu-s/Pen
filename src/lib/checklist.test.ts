import { describe, expect, it } from 'vitest'
import {
  ANIMAL_ITEM_TEXT_MAX,
  type ChecklistItem,
} from '@shared/ranch'
import {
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

  it('deleting a mid-list empty row leaves later families untouched', () => {
    // 'b' (empty) owns only 'c'; 'd'/'e'/'f' are a different family.
    const items = [
      make('a'),
      make('b', 1, ''),
      make('c', 2),
      make('d'),
      make('e', 1),
      make('f', 2),
    ]
    const result = deleteItem(items, 'b')
    expect(ids(result.items)).toEqual(['a', 'c', 'd', 'e', 'f'])
    expect(levels(result.items)).toEqual([0, 1, 0, 1, 2])
  })

  it('deleting the first empty row leaves the whole later family alone', () => {
    // The empty head row's subtree is only 'b'; 'c'/'d'/'e' belong together.
    const items = [
      make('a', 0, ''),
      make('b', 1),
      make('c'),
      make('d', 1),
      make('e', 2),
    ]
    const result = deleteItem(items, 'a')
    expect(ids(result.items)).toEqual(['b', 'c', 'd', 'e'])
    expect(levels(result.items)).toEqual([0, 0, 1, 2])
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

  it('outdenting a childless row leaves later families untouched', () => {
    // 'a' has no children; 'b'/'c' belong to another parent.
    const items = [
      make('x'),
      make('a', 1),
      make('b'),
      make('c', 1),
      make('d', 2),
    ]
    const next = shiftItemLevel(items, 'a', -1)
    expect(levels(next)).toEqual([0, 0, 0, 1, 2])
  })

  it('indenting a childless row leaves later families untouched', () => {
    const items = [
      make('x'),
      make('a'),
      make('b'),
      make('c', 1),
      make('d', 2),
    ]
    const next = shiftItemLevel(items, 'a', 1)
    expect(levels(next)).toEqual([0, 1, 0, 1, 2])
  })

  it('indenting a family with descendants keeps it well-formed', () => {
    const items = [
      make('x'),
      make('a'),
      make('a-child', 1),
      make('b'),
      make('b-child', 1),
    ]
    const next = shiftItemLevel(items, 'a', 1)
    expect(levels(next)).toEqual([0, 1, 2, 0, 1])
  })

  it('cannot outdent past the top level', () => {
    const items = [make('a')]
    expect(shiftItemLevel(items, 'a', -1)).toBe(items)
  })

  it('exhaustively deletes, indents and outdents every legal 5-row layout', () => {
    /** Every well-formed level layout: first row top, each at most one deeper. */
    const layouts: number[][] = []
    const build = (prefix: number[]): void => {
      if (prefix.length === 5) {
        layouts.push(prefix.slice())
        return
      }
      const deepest =
        prefix.length === 0 ? 0 : Math.min(2, prefix[prefix.length - 1] + 1)
      for (let level = 0; level <= deepest; level += 1) {
        build([...prefix, level])
      }
    }
    build([])

    const wellFormed = (items: ChecklistItem[]): boolean =>
      items.every(
        (item, index) =>
          item.level >= 0 &&
          item.level <= 2 &&
          (index === 0 ? item.level === 0 : item.level <= items[index - 1].level + 1),
      )

    /** Rows after index whose level exceeds the row's own (its subtree). */
    const subtreeOf = (levels: number[], index: number): number => {
      let end = index + 1
      while (end < levels.length && levels[end] > levels[index]) end += 1
      return end
    }

    for (const layout of layouts) {
      for (let index = 0; index < layout.length; index += 1) {
        // Delete an empty row: only its own subtree is promoted; every other
        // family keeps its level, and the result stays well-formed.
        const rows = layout.map((level, i) =>
          make(`r${i}`, level, i === index ? '' : `t${i}`),
        )
        const deleted = deleteItem(rows, `r${index}`)
        if (rows.length === 1) {
          expect(deleted.items).toBe(rows)
          continue
        }
        const end = subtreeOf(layout, index)
        const expected = layout.flatMap((level, i) => {
          if (i === index) return []
          return [i > index && i < end ? level - 1 : level]
        })
        expect(deleted.items.map((item) => item.level)).toEqual(expected)
        expect(deleted.items.map((item) => item.text)).toEqual(
          rows
            .filter((_, i) => i !== index)
            .map((item) => item.text),
        )
        expect(wellFormed(deleted.items)).toBe(true)

        // Indent/outdent: rows outside the operated subtree never move, and
        // the result stays well-formed whichever way the operation resolves.
        for (const delta of [1, -1]) {
          const next = shiftItemLevel(rows, `r${index}`, delta)
          const shifted = next !== rows
          next.forEach((item, i) => {
            if (i === index) return
            if (shifted && i > index && i < end) return // subtree may move
            expect(item.level).toBe(layout[i])
          })
          expect(wellFormed(next)).toBe(true)
        }
      }
    }
  })
})
