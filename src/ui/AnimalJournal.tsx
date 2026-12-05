import {
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { ANIMAL_TITLE_MAX } from '@shared/ranch'
import {
  findAnimal,
  isAnimalDone,
  useFieldStore,
} from '../state/store'
import { formatWhen } from '../lib/time'
import { clamp } from '../lib/random'
import { buildAnimalArchive } from '../lib/archive'
import { playCue } from '../audio/sound'
import { getSettings, setJournalSize } from '../state/settings'
import { desktopApi } from '../state/boot'
import { useJournalReminder } from './useJournalReminder'
import { PinIcon } from './PinIcon'
import {
  ChecklistPaper,
  type ChecklistPaperHandle,
} from './ChecklistPaper'

const JOURNAL_MIN_WIDTH = 360
const JOURNAL_MIN_HEIGHT = 420

interface JournalSize {
  w: number
  h: number
}

function loadJournalSize(): JournalSize | null {
  const size = getSettings().journalSize
  return size ? { w: size.width, h: size.height } : null
}

function saveJournalSize(size: JournalSize | null): void {
  setJournalSize(size ? { width: size.w, height: size.h } : null)
}

export function AnimalJournal() {
  const pens = useFieldStore((state) => state.pens)
  const journalAnimalId = useFieldStore((state) => state.journalAnimalId)
  const openJournal = useFieldStore((state) => state.openJournal)
  const updateAnimal = useFieldStore((state) => state.updateAnimal)
  const setAnimalReminder = useFieldStore((state) => state.setAnimalReminder)
  const draftAnimalId = useFieldStore((state) => state.draftAnimalId)
  const requestDeleteAnimal = useFieldStore(
    (state) => state.requestDeleteAnimal,
  )

  const found = journalAnimalId ? findAnimal(pens, journalAnimalId) : null
  const done = found ? isAnimalDone(found.animal) : false
  const titleRef = useRef<HTMLInputElement>(null)
  const checklistRef = useRef<ChecklistPaperHandle>(null)
  const [journalSize, setJournalSize] = useState<JournalSize | null>(
    () => loadJournalSize(),
  )
  // Tracked separately so a window resize re-clamps the *displayed* paper
  // without destroying the remembered size (it stays in journalSize).
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))
  const soundedAnimalRef = useRef<string | null>(null)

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

  const applyJournalSize = (size: JournalSize): JournalSize => {
    const next = {
      w: clamp(size.w, JOURNAL_MIN_WIDTH, window.innerWidth - 64),
      h: clamp(size.h, JOURNAL_MIN_HEIGHT, window.innerHeight - 64),
    }
    setJournalSize(next)
    return next
  }

  const startResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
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
      latest = applyJournalSize({
        w: startWidth + moveEvent.clientX - startX,
        h: startHeight + moveEvent.clientY - startY,
      })
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      if (latest) saveJournalSize(latest)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  const resetJournalSize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    setJournalSize(null)
    saveJournalSize(null)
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
    const journal = event.currentTarget.closest('.journal') as HTMLElement | null
    if (!journal) return
    saveJournalSize(
      applyJournalSize({
        w: journal.offsetWidth + dw,
        h: journal.offsetHeight + dh,
      }),
    )
  }

  // Clamp a remembered size against the current viewport at render time;
  // `viewport` is tracked so window resizes re-clamp while the journal is open.
  const sizeStyle = journalSize
    ? {
        width: Math.min(journalSize.w, viewport.w - 64),
        height: Math.min(journalSize.h, viewport.h - 64),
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
            className="journal"
            role="dialog"
            aria-modal="true"
            aria-label={`${found.animal.title || '无题'} 的档案`}
            aria-keyshortcuts="Control+Enter Meta+Enter"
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
                  onClick={() => {
                    if (draftAnimalId === found.animal.id) return
                    desktopApi?.pinArchive(
                      found.animal.id,
                      buildAnimalArchive(
                        found.pen,
                        found.animal,
                        draftAnimalId === found.animal.id,
                      ),
                    )
                    openJournal(null)
                  }}
                >
                  <PinIcon />
                </button>
              )}
              <button
                className="ink-danger journal-delete"
                onClick={() =>
                  requestDeleteAnimal(found.pen.id, found.animal.id)
                }
              >
                赶走
              </button>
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
