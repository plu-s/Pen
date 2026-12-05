import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import { ANIMAL_TITLE_MAX } from '@shared/ranch'
import type { AnimalArchive, AnimalArchivePatch } from '@shared/protocol'
import { clamp } from '../lib/random'
import { formatWhen } from '../lib/time'
import { useJournalReminder } from '../ui/useJournalReminder'
import { PinIcon } from '../ui/PinIcon'
import {
  ChecklistPaper,
  type ChecklistPaperHandle,
} from '../ui/ChecklistPaper'

interface JournalGripProps {
  onPointerDown: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLButtonElement>) => void
  onLostPointerCapture: (event: ReactPointerEvent<HTMLButtonElement>) => void
}

interface OverlayJournalProps {
  animalId: string
  /** Pinned papers float over the desktop instead of capturing the screen. */
  pinned?: boolean
  /** Data already known before mounting, so mode switches never flash. */
  initialArchive?: AnimalArchive | null
  /** Skip the modal entry animation: this paper was already on screen. */
  restored?: boolean
  /** Where the restored modal paper should sit, in stage coordinates. */
  modalPosition?: { x: number; y: number } | null
  onClose: () => void
  /** Modal ⇄ pinned. Omitted only if pinning is unavailable. */
  onTogglePin?: () => void
  /** Pinned only: drag handlers for the move grip in the toolbar. */
  gripProps?: JournalGripProps
  /** Report the locally rendered archive so pin/unpin can hand it over. */
  onSnapshot?: (archive: AnimalArchive | null) => void
}

interface JournalSize {
  w: number
  h: number
}

const JOURNAL_MIN_WIDTH = 340
const JOURNAL_MIN_HEIGHT = 380
/** The modal paper leaves 28px of stage padding on each side. */
const JOURNAL_STAGE_MARGIN = 56
const JOURNAL_SIZE_KEY = 'pen.overlay-journal-size'

function readStoredSize(): JournalSize | null {
  try {
    const raw = window.localStorage.getItem(JOURNAL_SIZE_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as { w?: unknown; h?: unknown }
    if (
      typeof value.w !== 'number' ||
      !Number.isFinite(value.w) ||
      typeof value.h !== 'number' ||
      !Number.isFinite(value.h) ||
      value.w <= 0 ||
      value.h <= 0
    ) {
      return null
    }
    return { w: value.w, h: value.h }
  } catch {
    return null
  }
}

function writeStoredSize(size: JournalSize | null): void {
  try {
    if (size) {
      window.localStorage.setItem(JOURNAL_SIZE_KEY, JSON.stringify(size))
    } else {
      window.localStorage.removeItem(JOURNAL_SIZE_KEY)
    }
  } catch {
    // A locked-down storage area only costs us the remembered size.
  }
}

/**
 * The animal's paper, opened directly on the screen stage instead of inside
 * the pasture window. It is a full editor backed by the pasture renderer
 * over IPC; closing it never removes the beast. A pinned paper is the same
 * editor, but it floats freely on the desktop and survives the herd.
 */
export function OverlayJournal({
  animalId,
  pinned = false,
  initialArchive = null,
  restored = false,
  modalPosition = null,
  onClose,
  onTogglePin,
  gripProps,
  onSnapshot,
}: OverlayJournalProps) {
  const [archive, setArchive] = useState<AnimalArchive | null>(initialArchive)
  const [missing, setMissing] = useState(false)
  const [journalSize, setJournalSize] = useState<JournalSize | null>(
    () => readStoredSize(),
  )
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))

  const checklistRef = useRef<ChecklistPaperHandle>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const focusedOnceRef = useRef(false)
  /**
   * Ordering guard against the full-state echo. Every edit carries a rising
   * sequence number and the echo reports how many have been applied; an echo
   * that predate our newest edit would roll the controlled inputs back
   * mid-typing, so it is dropped — the echo for the newest edit follows.
   */
  const lastEditSeqRef = useRef(0)
  const lastEditAtRef = useRef(0)
  const onSnapshotRef = useRef(onSnapshot)
  onSnapshotRef.current = onSnapshot

  // Keep the stage's snapshot cache in step with what this paper actually
  // shows, including optimistic edits that have not echoed yet.
  useEffect(() => {
    onSnapshotRef.current?.(archive)
  }, [archive])

  useEffect(() => {
    const onResize = () =>
      setViewport({ w: window.innerWidth, h: window.innerHeight })
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  useEffect(() => {
    const api = window.penOverlay
    if (!api) return
    lastEditSeqRef.current = 0
    lastEditAtRef.current = 0
    const unsubscribe = api.onArchiveState((state) => {
      if (state.animalId !== animalId) return
      if (state.archive) {
        const stale =
          state.ackedSeq < lastEditSeqRef.current &&
          Date.now() - lastEditAtRef.current < 2500
        if (stale) return
        setArchive(state.archive)
        setMissing(false)
      } else {
        setArchive(null)
        setMissing(true)
      }
    })
    // A modal paper asks the pasture for its data and owns the focus while
    // it is open. A pinned paper was already registered by the main process
    // (either from the pasture or from a pinned modal); it only needs to
    // receive the echoed state.
    if (!pinned) api.openArchive(animalId)
    return () => {
      unsubscribe()
      if (pinned) api.unpinArchive(animalId)
      else api.closeArchive()
    }
  }, [animalId, pinned])

  // The modal paper starts editing its last checklist row, matching the
  // pasture journal. An unnamed draft still needs its title first so it
  // cannot be discarded unnamed. Pinned papers never steal focus.
  useEffect(() => {
    if (!archive || pinned || focusedOnceRef.current) return
    focusedOnceRef.current = true
    if (archive.draft) {
      titleRef.current?.focus()
      return
    }
    checklistRef.current?.focusLast()
  }, [archive, pinned])

  // Escape closes the modal paper from anywhere in the stage. Pinned papers
  // are independent windows: close them with their own close button.
  useEffect(() => {
    if (pinned) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      event.preventDefault()
      onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [pinned, onClose])

  // Losing window focus means the user went elsewhere (another display, the
  // taskbar, or a keyboard app switch); dismiss a modal like Escape. A
  // pinned paper is meant to stay exactly where it is.
  useEffect(() => {
    if (pinned) return
    let armed = false
    const timer = window.setTimeout(() => {
      armed = true
    }, 250)
    const onBlur = () => {
      if (armed) onClose()
    }
    window.addEventListener('blur', onBlur)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('blur', onBlur)
    }
  }, [pinned, onClose])

  // A deleted animal should not leave a pinned paper behind forever.
  useEffect(() => {
    if (!pinned || !missing) return
    const timer = window.setTimeout(onClose, 700)
    return () => window.clearTimeout(timer)
  }, [pinned, missing, onClose])

  const applyPatch = (patch: AnimalArchivePatch) => {
    setArchive((previous) => (previous ? { ...previous, ...patch } : previous))
    lastEditSeqRef.current += 1
    lastEditAtRef.current = Date.now()
    window.penOverlay?.editArchive({
      animalId,
      seq: lastEditSeqRef.current,
      patch,
    })
  }

  const applyJournalSize = (size: JournalSize): JournalSize => {
    const next = {
      w: clamp(
        size.w,
        JOURNAL_MIN_WIDTH,
        Math.max(JOURNAL_MIN_WIDTH, window.innerWidth - JOURNAL_STAGE_MARGIN),
      ),
      h: clamp(
        size.h,
        JOURNAL_MIN_HEIGHT,
        Math.max(
          JOURNAL_MIN_HEIGHT,
          window.innerHeight - JOURNAL_STAGE_MARGIN,
        ),
      ),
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
    // Layout size, not the rotated bounding box: the paper carries a small
    // hand-placed tilt, and using getBoundingClientRect() would let that tilt
    // inflate the size on every adjustment.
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
      if (latest) writeStoredSize(latest)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  const resetJournalSize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    setJournalSize(null)
    writeStoredSize(null)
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
    const journal = event.currentTarget.closest(
      '.journal',
    ) as HTMLElement | null
    if (!journal) return
    writeStoredSize(
      applyJournalSize({
        w: journal.offsetWidth + dw,
        h: journal.offsetHeight + dh,
      }),
    )
  }

  const sizeStyle = journalSize
    ? {
        width: Math.min(
          journalSize.w,
          Math.max(
            JOURNAL_MIN_WIDTH,
            viewport.w - JOURNAL_STAGE_MARGIN,
          ),
        ),
        height: Math.min(
          journalSize.h,
          Math.max(
            JOURNAL_MIN_HEIGHT,
            viewport.h - JOURNAL_STAGE_MARGIN,
          ),
        ),
      }
    : undefined

  // A paper unpinned at a custom spot keeps that spot as a modal too: no
  // recentering jump on the way in. Its animation is disabled in this mode.
  const modalStyle = {
    ...(sizeStyle ?? {}),
    ...(restored && modalPosition
      ? {
          position: 'absolute' as const,
          left: modalPosition.x,
          top: modalPosition.y,
          transform: 'translate(-50%, -50%) rotate(-0.35deg)',
        }
      : {}),
  }

  const reminderAt = archive?.reminderAt ?? null
  const reminder = useJournalReminder({
    reminderAt,
    disabled: Boolean(
      archive && (archive.draft || archive.title.trim() === ''),
    ),
    rowId: pinned
      ? `overlay-pinned-reminder-${animalId}`
      : 'overlay-journal-reminder-row',
    resetKey: animalId,
    onSet: (at) => applyPatch({ reminderAt: at }),
    onClear: () => applyPatch({ reminderAt: null }),
  })

  const pinButton = onTogglePin && archive && (
    <button
      type="button"
      className={`journal-pin${pinned ? ' is-pinned' : ''}`}
      title={pinned ? '取消钉住' : '钉在屏幕上'}
      aria-label={pinned ? '取消钉住' : '钉在屏幕上'}
      aria-pressed={pinned}
      disabled={archive.draft}
      onClick={(event) => {
        event.stopPropagation()
        onTogglePin()
      }}
    >
      <PinIcon />
    </button>
  )

  const paperClass = `journal${archive ? '' : ' journal-screen-notice'}${
    pinned ? ' journal-pinned-paper' : ''
  }${restored && !pinned ? ' is-restored' : ''}`

  const paper = (
    <>
      {archive ? (
        <>
          <div className="journal-bar">
            {pinned && gripProps && (
              <button
                type="button"
                className="journal-grip"
                title="拖动档案"
                aria-label="拖动档案"
                {...gripProps}
              >
                <svg viewBox="0 0 20 20" aria-hidden="true">
                  <path d="M6.5 6.5h.01M10 6.5h.01M13.5 6.5h.01M6.5 10h.01M10 10h.01M13.5 10h.01M6.5 13.5h.01M10 13.5h.01M13.5 13.5h.01" />
                </svg>
              </button>
            )}
            <input
              ref={titleRef}
              className="journal-title"
              title={[
                archive.penName,
                archive.done ? '已吃饱' : '在干活',
                `记录于 ${formatWhen(archive.createdAt)}`,
                `更新于 ${formatWhen(archive.updatedAt)}`,
              ].join('\n')}
              value={archive.title}
              placeholder="这头牛马叫什么？"
              maxLength={ANIMAL_TITLE_MAX}
              spellCheck={false}
              onChange={(event) =>
                applyPatch({ title: event.target.value })
              }
              onBlur={() => {
                const trimmed = archive.title.trim()
                if (trimmed !== archive.title) {
                  applyPatch({ title: trimmed })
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
            {pinButton}
            <button
              className="journal-close"
              aria-label="合上档案"
              onClick={onClose}
            >
              ×
            </button>
          </div>

          {reminder.row}

          <div className="journal-body">
            <ChecklistPaper
              key={archive.animalId}
              ref={checklistRef}
              items={archive.items}
              onChange={(items) => applyPatch({ items })}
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
            title="拖拽调整大小，双击恢复默认"
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M5 15 L15 5 M9.5 15 L15 9.5 M5 9.5 L9.5 5" />
            </svg>
          </div>

          {archive.done && (
            <span className="journal-seal" aria-hidden="true">
              已吃饱
            </span>
          )}
        </>
      ) : (
        <>
          <p>
            {missing
              ? '这头牛马已经不在牧场了。'
              : '正在翻档案……'}
          </p>
          <button className="journal-close" onClick={onClose}>
            合上
          </button>
        </>
      )}
    </>
  )

  if (pinned) {
    return (
      <div
        className={paperClass}
        role="dialog"
        aria-label={
          archive ? `${archive.title || '无题'} 的档案` : '档案'
        }
        aria-keyshortcuts="Control+Enter Meta+Enter"
        style={archive ? sizeStyle : undefined}
      >
        {paper}
      </div>
    )
  }

  return (
    <div
      className="journal-screen"
      onPointerDown={(event) => {
        if (event.button !== 0) return
        // The transparent backdrop owns the pointer while the paper is open;
        // a click outside the paper dismisses it, like Escape.
        if ((event.target as Element).closest('.journal')) return
        onClose()
      }}
    >
      <div
        className={paperClass}
        role="dialog"
        aria-label={
          archive ? `${archive.title || '无题'} 的档案` : '档案'
        }
        aria-keyshortcuts="Control+Enter Meta+Enter"
        style={archive ? modalStyle : undefined}
      >
        {paper}
      </div>
    </div>
  )
}
