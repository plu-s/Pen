import { describe, expect, it } from 'vitest'
import {
  ANIMAL_ITEM_TEXT_MAX,
  type ChecklistItem,
} from '@shared/ranch'
import {
  deleteItem,
  eraseItemText,
  formatCopiedRows,
  insertSiblingAfter,
  moveItemWithinLevel,
  newChecklistItem,
  setItemText,
  shiftItemLevel,
  toggleItem,
  type ItemTextSpan,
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

  it('erases one row\'s selected span and keeps the rest', () => {
    const items = [make('a', 0, 'buy milk')]
    const spans = new Map<string, ItemTextSpan>([
      ['a', { start: 4, end: 8 }],
    ])
    expect(eraseItemText(items, spans)[0].text).toBe('buy ')
    expect(eraseItemText(items, spans)).not.toBe(items)
  })

  it('copies same-level rows without indentation', () => {
    expect(
      formatCopiedRows([
        { text: 'first', level: 1 },
        { text: 'second', level: 1 },
      ]),
    ).toBe('first\nsecond')
    expect(
      formatCopiedRows(
        [
          { text: 'first', level: 1 },
          { text: 'second', level: 1 },
        ],
        '\r\n',
      ),
    ).toBe('first\r\nsecond')
  })

  it('indents deeper rows four spaces per level when copying across levels', () => {
    expect(
      formatCopiedRows([
        { text: 'parent', level: 0 },
        { text: 'child', level: 1 },
        { text: 'grandchild', level: 2 },
        { text: 'sibling', level: 1 },
      ]),
    ).toBe('parent\n    child\n        grandchild\n    sibling')
  })

  it('indents relative to the shallowest row in the copied selection', () => {
    expect(
      formatCopiedRows([
        { text: 'child', level: 1 },
        { text: 'grandchild', level: 2 },
      ]),
    ).toBe('child\n    grandchild')
  })

  it('leaves a single row untouched even when it is deep', () => {
    expect(formatCopiedRows([{ text: 'deep', level: 2 }])).toBe('deep')
    expect(formatCopiedRows([])).toBe('')
  })

  it('erases a selection spanning several rows and drops emptied ones', () => {
    const items = [
      make('a', 0, 'first item'),
      make('b', 1, 'second'),
      make('c', 0, 'third'),
    ]
    // Selection starts mid-'a', covers 'b' whole, ends mid-'c'.
    const spans = new Map<string, ItemTextSpan>([
      ['a', { start: 6, end: 10 }],
      ['b', { start: 0, end: 6 }],
      ['c', { start: 0, end: 2 }],
    ])
    const next = eraseItemText(items, spans)
    expect(ids(next)).toEqual(['a', 'c'])
    expect(next.map((item) => item.text)).toEqual(['first ', 'ird'])
    expect(levels(next)).toEqual([0, 0])
  })

  it('removing an emptied parent promotes its children', () => {
    const items = [
      make('a', 0, 'parent'),
      make('b', 1, 'child'),
      make('c', 2, 'grandchild'),
      make('d', 0, 'next'),
    ]
    const next = eraseItemText(
      items,
      new Map([['a', { start: 0, end: 6 }]]),
    )
    expect(ids(next)).toEqual(['b', 'c', 'd'])
    expect(levels(next)).toEqual([0, 1, 0])
    expect(next.map((item) => item.text)).toEqual([
      'child',
      'grandchild',
      'next',
    ])
  })

  it('a partial row keeps its checked state', () => {
    const items = [
      make('a', 0, 'whole', true),
      make('b', 0, 'partial', true),
    ]
    const spans = new Map<string, ItemTextSpan>([
      ['a', { start: 0, end: 5 }],
      ['b', { start: 0, end: 2 }],
    ])
    const next = eraseItemText(items, spans)
    expect(ids(next)).toEqual(['b'])
    expect(next[0]).toMatchObject({ text: 'rtial', done: true })
  })

  it('leaves one empty draft row when the only row is erased', () => {
    const items = [make('a', 0, 'only', true)]
    const next = eraseItemText(
      items,
      new Map([['a', { start: 0, end: 4 }]]),
    )
    expect(ids(next)).toEqual(['a'])
    expect(next[0]).toMatchObject({ text: '', done: false })
  })

  it('clamps spans to the row and leaves untouched rows identical', () => {
    const items = [
      make('a', 0, 'abc'),
      make('b', 0, 'keep'),
      make('c', 0, ''),
    ]
    const spans = new Map<string, ItemTextSpan>([
      ['a', { start: -4, end: 99 }],
      ['b', { start: 2, end: 2 }],
    ])
    const next = eraseItemText(items, spans)
    expect(ids(next)).toEqual(['b', 'c'])
    expect(next[0]).toBe(items[1])
    expect(next[1]).toBe(items[2])
  })

  it('returns the same array when nothing is erased', () => {
    const items = [make('a', 0, 'abc')]
    expect(eraseItemText(items, new Map())).toBe(items)
    expect(
      eraseItemText(items, new Map([['missing', { start: 0, end: 1 }]])),
    ).toBe(items)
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

  it('swaps top-level neighbours without moving their levels', () => {
    const items = [make('a'), make('b'), make('c')]
    const up = moveItemWithinLevel(items, 'b', -1)
    expect(ids(up)).toEqual(['b', 'a', 'c'])
    expect(levels(up)).toEqual([0, 0, 0])
    expect(ids(moveItemWithinLevel(items, 'b', 1))).toEqual(['a', 'c', 'b'])
  })

  it('moves a parent together with its whole subtree', () => {
    const items = [
      make('a'),
      make('a1', 1),
      make('a11', 2),
      make('b'),
      make('b1', 1),
    ]
    const down = moveItemWithinLevel(items, 'a', 1)
    expect(ids(down)).toEqual(['b', 'b1', 'a', 'a1', 'a11'])
    expect(levels(down)).toEqual([0, 1, 0, 1, 2])
    const backUp = moveItemWithinLevel(down, 'a', -1)
    expect(ids(backUp)).toEqual(['a', 'a1', 'a11', 'b', 'b1'])
    expect(levels(backUp)).toEqual([0, 1, 2, 0, 1])
  })

  it('moves a child only among its own siblings', () => {
    const items = [
      make('a'),
      make('a1', 1),
      make('a2', 1),
      make('a3', 1),
      make('b'),
      make('b1', 1),
    ]
    expect(ids(moveItemWithinLevel(items, 'a2', -1))).toEqual([
      'a', 'a2', 'a1', 'a3', 'b', 'b1',
    ])
    expect(ids(moveItemWithinLevel(items, 'a2', 1))).toEqual([
      'a', 'a1', 'a3', 'a2', 'b', 'b1',
    ])
    // The last child of 'a' never jumps the parent boundary into 'b' family.
    expect(moveItemWithinLevel(items, 'a3', 1)).toBe(items)
    // The first child of 'b' never jumps up into another parent's family.
    expect(moveItemWithinLevel(items, 'b1', -1)).toBe(items)
  })

  it('keeps deep siblings together when one of them moves', () => {
    const items = [
      make('p'),
      make('a', 1),
      make('a1', 2),
      make('a2', 2),
      make('b'),
      make('b1', 1),
    ]
    const next = moveItemWithinLevel(items, 'a2', -1)
    expect(ids(next)).toEqual(['p', 'a', 'a2', 'a1', 'b', 'b1'])
    expect(levels(next)).toEqual([0, 1, 2, 2, 0, 1])
  })

  it('cannot move a first or last child past its parent', () => {
    const items = [make('a'), make('a1', 1), make('a2', 1), make('b')]
    expect(moveItemWithinLevel(items, 'a1', -1)).toBe(items)
    expect(moveItemWithinLevel(items, 'a2', 1)).toBe(items)
    expect(moveItemWithinLevel(items, 'a', -1)).toBe(items)
    expect(moveItemWithinLevel(items, 'b', 1)).toBe(items)
  })

  it('ignores an unknown row and a zero move', () => {
    const items = [make('a'), make('b')]
    expect(moveItemWithinLevel(items, 'missing', -1)).toBe(items)
    expect(moveItemWithinLevel(items, 'a', 0)).toBe(items)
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

  it('exhaustively reorders every legal 5-row layout as sibling swaps only', () => {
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
      const rows = layout.map((level, i) => make(`r${i}`, level))
      const levelsById = new Map(rows.map((row) => [row.id, row.level]))
      for (let index = 0; index < layout.length; index += 1) {
        const level = layout[index]
        const end = subtreeOf(layout, index)
        const movedIds = rows.slice(index, end).map((row) => row.id)

        // Up: only a previous same-level sibling unlocks a move.
        let previous = index - 1
        while (previous >= 0 && layout[previous] > level) previous -= 1
        const up = moveItemWithinLevel(rows, `r${index}`, -1)
        if (previous >= 0 && layout[previous] === level) {
          expect(up).not.toBe(rows)
          // The moved subtree lands where the sibling stood, the sibling
          // family follows it, and everything outside both is untouched.
          expect(
            up
              .slice(previous, previous + movedIds.length)
              .map((row) => row.id),
          ).toEqual(movedIds)
          expect(
            up
              .slice(previous + movedIds.length, end)
              .map((row) => row.id),
          ).toEqual(rows.slice(previous, index).map((row) => row.id))
          expect(up.slice(0, previous)).toEqual(rows.slice(0, previous))
          expect(up.slice(end)).toEqual(rows.slice(end))
        } else {
          expect(up).toBe(rows)
        }
        expect(wellFormed(up)).toBe(true)
        up.forEach((row) => expect(row.level).toBe(levelsById.get(row.id)))

        // Down: only a next same-level sibling unlocks a move.
        const hasNext = end < layout.length && layout[end] === level
        const down = moveItemWithinLevel(rows, `r${index}`, 1)
        if (hasNext) {
          const nextEnd = subtreeOf(layout, end)
          const nextIds = rows.slice(end, nextEnd).map((row) => row.id)
          expect(down).not.toBe(rows)
          expect(
            down
              .slice(index, index + nextIds.length)
              .map((row) => row.id),
          ).toEqual(nextIds)
          expect(
            down
              .slice(index + nextIds.length, nextEnd)
              .map((row) => row.id),
          ).toEqual(movedIds)
          expect(down.slice(0, index)).toEqual(rows.slice(0, index))
          expect(down.slice(nextEnd)).toEqual(rows.slice(nextEnd))
        } else {
          expect(down).toBe(rows)
        }
        expect(wellFormed(down)).toBe(true)
        down.forEach((row) => expect(row.level).toBe(levelsById.get(row.id)))
      }
    }
  })
})
