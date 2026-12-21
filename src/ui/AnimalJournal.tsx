import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import {
  ANIMAL_TITLE_MAX,
  JOURNAL_MIN_HEIGHT,
  JOURNAL_MIN_WIDTH,
} from '@shared/ranch'
import {
  findAnimal,
  isAnimalDone,
  useFieldStore,
} from '../state/store'
import { formatWhen } from '../lib/time'
import { clamp } from '../lib/random'
import { buildAnimalArchive } from '../lib/archive'
import { playCue } from '../audio/sound'
import { desktopApi } from '../state/boot'
import { useJournalReminder } from './useJournalReminder'
import { PinIcon } from './PinIcon'
import {
  ChecklistPaper,
  type ChecklistPaperHandle,
} from './ChecklistPaper'

interface JournalSize {
  w: number
  h: number
}

export function AnimalJournal() {
  const pens = useFieldStore((state) => state.pens)
  const journalAnimalId = useFieldStore((state) => state.journalAnimalId)
  const openJournal = useFieldStore((state) => state.openJournal)
  const updateAnimal = useFieldStore((state) => state.updateAnimal)
  const setAnimalReminder = useFieldStore((state) => state.setAnimalReminder)
  const draftAnimalId = useFieldStore((state) => state.draftAnimalId)

  const found = journalAnimalId ? findAnimal(pens, journalAnimalId) : null
  const done = found ? isAnimalDone(found.animal) : false
  const titleRef = useRef<HTMLInputElement>(null)
  const paperRef = useRef<HTMLDivElement>(null)
  const checklistRef = useRef<ChecklistPaperHandle>(null)
  /**
   * The live size while the resize handle is being dragged. The committed
   * size lives on the animal itself, so each animal keeps its own paper.
   */
  const [dragSize, setDragSize] = useState<{
    animalId: string
    size: JournalSize
  } | null>(null)
  // Tracked separately so a window resize re-clamps the *displayed* paper
  // without destroying the remembered size (it stays on the animal).
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))
  const soundedAnimalRef = useRef<string | null>(null)

  const storedSize = found?.animal.journalSize
  const journalSize: JournalSize | null =
    dragSize && found && dragSize.animalId === found.animal.id
      ? dragSize.size
      : storedSize
        ? { w: storedSize.width, h: storedSize.height }
        : null

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Paper for the journal itself: opening, closing, and switching entries.
  useEffect(() => {
    const id = found?.animal.id ?? null
    if (id && id !== soundedAnimalRef.current) playCue('paper-open')
    else if (!id && soundedAnimalRef.current) playCue('paper-close')
    soundedAnimalRef.current = id
  }, [found?.animal.id])

  // Opening focus: an existing animal's last checklist row, so writing the
  // next task needs no extra navigation. A brand-new animal still starts in
  // the title, because it must be named before the paper is kept.
  useEffect(() => {
    if (!found) return
    if (draftAnimalId === found.animal.id) {
      const input = titleRef.current
      input?.focus()
      if (!found.animal.title) input?.setSelectionRange(0, 0)
      else if (['新牛', '新马'].includes(found.animal.title)) input?.select()
      return
    }
    checklistRef.current?.focusLast()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [found?.animal.id])

  // A live drag belongs to one animal; switching papers drops it.
  useEffect(() => {
    setDragSize(null)
  }, [found?.animal.id])

  const reminderAt = found?.animal.reminderAt ?? null
  // Reminders belong to a named, non-draft entry — an unnamed animal could
  // vanish when the journal closes, and a reminder on it would mislead.
  const reminder = useJournalReminder({
    reminderAt,
    disabled: Boolean(
      found &&
        (draftAnimalId === found.animal.id ||
          found.animal.title.trim() === ''),
    ),
    rowId: 'journal-reminder-row',
    resetKey: found?.animal.id ?? null,
    onSet: (at) => {
      if (found) setAnimalReminder(found.pen.id, found.animal.id, at)
    },
    onClear: () => {
      if (found) setAnimalReminder(found.pen.id, found.animal.id, null)
    },
    onCue: playCue,
  })

  const clampJournalSize = (size: JournalSize): JournalSize => ({
    w: clamp(
      size.w,
      JOURNAL_MIN_WIDTH,
      Math.max(JOURNAL_MIN_WIDTH, window.innerWidth - 64),
    ),
    h: clamp(
      size.h,
      JOURNAL_MIN_HEIGHT,
      Math.max(JOURNAL_MIN_HEIGHT, window.innerHeight - 64),
    ),
  })

  const commitJournalSize = (
    animalId: string,
    size: JournalSize | null,
  ) => {
    const current = findAnimal(useFieldStore.getState().pens, animalId)
    if (!current) return
    updateAnimal(current.pen.id, animalId, {
      journalSize: size
        ? { width: size.w, height: size.h }
        : null,
    })
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !found) return
    event.preventDefault()
    event.stopPropagation()
    const animalId = found.animal.id
    const handle = event.currentTarget
    const journal = handle.closest('.journal') as HTMLElement | null
    if (!journal) return
    const startX = event.clientX
    const startY = event.clientY
    // Layout size, not the rotated bounding box: the paper is tilted a
    // fraction of a degree and rect width would fold that tilt into the size.
    const startWidth = journal.offsetWidth
    const startHeight = journal.offsetHeight
    let latest: JournalSize | null = null
    const onMove = (moveEvent: PointerEvent) => {
      latest = clampJournalSize({
        w: startWidth + moveEvent.clientX - startX,
        h: startHeight + moveEvent.clientY - startY,
      })
      setDragSize({ animalId, size: latest })
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      if (latest) commitJournalSize(animalId, latest)
      setDragSize((current) =>
        current?.animalId === animalId ? null : current,
      )
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  const resetJournalSize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    if (!found) return
    setDragSize(null)
    commitJournalSize(found.animal.id, null)
  }

  const handleResizeKeyDown = (
    event: ReactKeyboardEvent<HTMLDivElement>,
  ) => {
    const step = event.shiftKey ? 64 : 20
    let dw = 0
    let dh = 0
    if (event.key === 'ArrowRight') dw = step
    else if (event.key === 'ArrowLeft') dw = -step
    else if (event.key === 'ArrowDown') dh = step
    else if (event.key === 'ArrowUp') dh = -step
    else return
    event.preventDefault()
    event.stopPropagation()
    if (!found) return
    const journal = event.currentTarget.closest('.journal') as HTMLElement | null
    if (!journal) return
    setDragSize(null)
    commitJournalSize(
      found.animal.id,
      clampJournalSize({
        w: journal.offsetWidth + dw,
        h: journal.offsetHeight + dh,
      }),
    )
  }

  // Clamp a remembered size against the current viewport at render time;
  // `viewport` is tracked so window resizes re-clamp while the journal is open.
  const sizeStyle = journalSize
    ? {
        width: Math.min(
          Math.max(journalSize.w, JOURNAL_MIN_WIDTH),
          Math.max(JOURNAL_MIN_WIDTH, viewport.w - 64),
        ),
        height: Math.min(
          Math.max(journalSize.h, JOURNAL_MIN_HEIGHT),
          Math.max(JOURNAL_MIN_HEIGHT, viewport.h - 64),
        ),
      }
    : undefined

  return (
    <AnimatePresence>
      {found && (
        <motion.div
          className="overlay journal-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) openJournal(null)
          }}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) {
              event.stopPropagation()
              openJournal(null)
            }
          }}
        >
          <motion.div
            ref={paperRef}
            className="journal"
            role="dialog"
            aria-modal="true"
            aria-label={`${found.animal.title || '无题'} 的档案`}
            aria-keyshortcuts="Control+Enter Meta+Enter Alt+ArrowUp Alt+ArrowDown Control+ArrowUp Control+ArrowDown Meta+ArrowUp Meta+ArrowDown"
            style={sizeStyle}
            initial={{ opacity: 0, y: 24, scale: 0.97, rotate: -0.4 }}
            animate={{ opacity: 1, y: 0, scale: 1, rotate: -0.35 }}
            exit={{ opacity: 0, y: 18, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 340, damping: 30 }}
          >
            <div className="journal-bar">
              <input
                ref={titleRef}
                className="journal-title"
                title={[
                  found.pen.name,
                  done ? '已吃饱' : '在干活',
                  `记录于 ${formatWhen(found.animal.createdAt)}`,
                  `更新于 ${formatWhen(found.animal.updatedAt)}`,
                ].join('\n')}
                value={found.animal.title}
                placeholder="这头牛马叫什么？"
                maxLength={ANIMAL_TITLE_MAX}
                spellCheck={false}
                onChange={(event) =>
                  updateAnimal(found.pen.id, found.animal.id, {
                    title: event.target.value,
                  })
                }
                onBlur={() => {
                  const trimmed = found.animal.title.trim()
                  if (trimmed !== found.animal.title) {
                    updateAnimal(found.pen.id, found.animal.id, {
                      title: trimmed,
                    })
                  }
                }}
                onKeyDown={(event) => {
                  if (
                    event.key === 'Enter' &&
                    !event.nativeEvent.isComposing &&
                    !event.ctrlKey &&
                    !event.metaKey
                  ) {
                    event.preventDefault()
                    checklistRef.current?.focusLast()
                  }
                }}
              />
              {reminder.button}
              {desktopApi && (
                <button
                  className="journal-pin"
                  title={
                    draftAnimalId === found.animal.id
                      ? '先给这头牛马起个名字'
                      : '钉在屏幕上'
                  }
                  aria-label="钉在屏幕上"
                  disabled={draftAnimalId === found.animal.id}
                  onClick={(event) => {
                    if (draftAnimalId === found.animal.id) return
                    // Hand the paper's current screen centre to the host so
                    // the pinned copy appears exactly where the modal was.
                    const paper = paperRef.current
                    let position: { x: number; y: number } | null = null
                    if (paper) {
                      const rect = paper.getBoundingClientRect()
                      const centerX = rect.left + rect.width / 2
                      const centerY = rect.top + rect.height / 2
                      position = {
                        x: event.screenX + (centerX - event.clientX),
                        y: event.screenY + (centerY - event.clientY),
                      }
                    }
                    desktopApi?.pinArchive(
                      found.animal.id,
                      buildAnimalArchive(
                        found.pen,
                        found.animal,
                        draftAnimalId === found.animal.id,
                      ),
                      position,
                    )
                    openJournal(null)
                  }}
                >
                  <PinIcon />
                </button>
              )}
              <button
                className="journal-close"
                aria-label="合上档案"
                onClick={() => openJournal(null)}
              >
                ×
              </button>
            </div>

            {reminder.row}

            <div className="journal-body">
              <ChecklistPaper
                key={found.animal.id}
                ref={checklistRef}
                items={found.animal.items}
                onChange={(items) =>
                  updateAnimal(found.pen.id, found.animal.id, { items })
                }
                onToggle={() => playCue('tick')}
              />
            </div>

            <div
              className="journal-resize"
              role="separator"
              aria-label="调整档案大小"
              tabIndex={0}
              onPointerDown={startResize}
              onDoubleClick={resetJournalSize}
              onKeyDown={handleResizeKeyDown}
            >
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M5 15 L15 5 M9.5 15 L15 9.5 M5 9.5 L9.5 5" />
              </svg>
            </div>

            {done && (
              <span className="journal-seal" aria-hidden="true">
                已吃饱
              </span>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
