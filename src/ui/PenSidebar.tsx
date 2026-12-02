import { Fragment, useMemo } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { findPen, isAnimalDone, useFieldStore } from '../state/store'
import { ANGRY_TEMPER, ANNOYED_TEMPER, temperLevelOf } from '../lib/temper'
import type { Animal } from '../state/types'

type AnimalGroupKey = 'angry' | 'calm' | 'done'

interface AnimalGroup {
  key: AnimalGroupKey
  label: string
  animals: Animal[]
}

function toneOf(animal: Animal): 'angry' | 'annoyed' | 'calm' | 'done' {
  if (isAnimalDone(animal)) return 'done'
  return temperLevelOf(animal.temper)
}

function groupAnimals(animals: Animal[]): AnimalGroup[] {
  const angry: Animal[] = []
  const calm: Animal[] = []
  const done: Animal[] = []
  for (const animal of animals) {
    if (isAnimalDone(animal)) done.push(animal)
    else if (animal.temper >= ANNOYED_TEMPER) angry.push(animal)
    else calm.push(animal)
  }
  // The grumpiest animal sits closest to the top.
  angry.sort((a, b) => b.temper - a.temper)
  // The header names the dominant mood in the group, matching the row dots:
  // orange (烦躁) when only mildly grumpy animals are present, red (暴躁)
  // once a truly furious one joins them.
  const angryLabel = angry.some((animal) => animal.temper >= ANGRY_TEMPER)
    ? '暴躁'
    : '烦躁'
  return [
    { key: 'angry' as const, label: angryLabel, animals: angry },
    { key: 'calm' as const, label: '普通', animals: calm },
    { key: 'done' as const, label: '已吃饱', animals: done },
  ].filter((group) => group.animals.length > 0)
}

/**
 * Paper list hanging on the left of the screen while a pen is focused:
 * one row per animal, click to open that animal's journal.
 */
export function PenSidebar() {
  const pens = useFieldStore((state) => state.pens)
  const focusedPenId = useFieldStore((state) => state.focusedPenId)
  const selectedAnimalId = useFieldStore((state) => state.selectedAnimalId)
  const openJournal = useFieldStore((state) => state.openJournal)

  const pen = focusedPenId ? findPen(pens, focusedPenId) : null
  const groups = useMemo(() => groupAnimals(pen?.animals ?? []), [pen])

  return (
    <AnimatePresence>
      {pen && (
        <motion.aside
          className="pen-sidebar"
          aria-label={`${pen.name} 的牛马`}
          initial={{ opacity: 0, x: -36, rotate: -1.6 }}
          animate={{ opacity: 1, x: 0, rotate: -0.8 }}
          exit={{ opacity: 0, x: -36, rotate: -1.6 }}
          transition={{ type: 'spring', stiffness: 170, damping: 22 }}
        >
          <div className="pen-sidebar-head">
            <span className="pen-sidebar-title">{pen.name}</span>
            {pen.animals.length > 0 && (
              <span className="pen-sidebar-count">{pen.animals.length} 头牛马</span>
            )}
          </div>
          {pen.animals.length > 0 ? (
            <ul className="pen-sidebar-list">
              {groups.map((group) => (
                <Fragment key={group.key}>
                  <li
                    className="pen-sidebar-group"
                    data-group={group.key}
                    aria-hidden="true"
                  >
                    {group.label}
                  </li>
                  {group.animals.map((animal) => (
                    <li key={animal.id}>
                      <button
                        type="button"
                        className={`pen-sidebar-animal${
                          isAnimalDone(animal) ? ' is-done' : ''
                        }${
                          selectedAnimalId === animal.id ? ' is-selected' : ''
                        }`}
                        onClick={() => openJournal(animal.id)}
                        title={animal.title || '无题'}
                        aria-label={`打开 ${animal.title || '无题'} 的档案`}
                      >
                        <i
                          className="pen-sidebar-spot"
                          data-tone={toneOf(animal)}
                          aria-hidden="true"
                        />
                        <span className="pen-sidebar-name">
                          {animal.title || '无题'}
                        </span>
                      </button>
                    </li>
                  ))}
                </Fragment>
              ))}
            </ul>
          ) : (
            <p className="pen-sidebar-empty">圈里还没有牛马</p>
          )}
        </motion.aside>
      )}
    </AnimatePresence>
  )
}
