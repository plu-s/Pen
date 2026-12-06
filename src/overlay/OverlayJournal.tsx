import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ANIMAL_TITLE_MAX,
  JOURNAL_MIN_HEIGHT,
  JOURNAL_MIN_WIDTH,
} from '@shared/ranch'
import type { AnimalArchive, AnimalArchivePatch } from '@shared/protocol'
import { clamp } from '../lib/random'
import { formatWhen } from '../lib/time'
import { useJournalReminder } from '../ui/useJournalReminder'
import { PinIcon } from '../ui/PinIcon'
import {
  ChecklistPaper,
  type ChecklistPaperHandle,
} from '../ui/ChecklistPaper'

/** Pointer handlers for the draggable header of a pinned paper. */
interface JournalDragProps {
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => void
  onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => void
  onLostPointerCapture: (event: ReactPointerEvent<HTMLDivElement>) => void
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
  /** Pinned only: drag the paper by its existing header margin/toolbar. */
  dragProps?: JournalDragProps
  /** Report the locally rendered archive so pin/unpin can hand it over. */
  onSnapshot?: (archive: AnimalArchive | null) => void
}

interface JournalSize {
  w: number
  h: number
}

/** The modal paper leaves 28px of stage padding on each side. */
const JOURNAL_STAGE_MARGIN = 56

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
  dragProps,
  onSnapshot,
}: OverlayJournalProps) {
  const [archive, setArchive] = useState<AnimalArchive | null>(initialArchive)
  const [missing, setMissing] = useState(false)
  /** Live size while the handle is dragged; the committed size is data. */
  const [dragSize, setDragSize] = useState<JournalSize | null>(null)
  const [viewport, setViewport] = useState(() => ({
    w: window.innerWidth,
    h: window.innerHeight,
  }))

  const storedSize = archive?.journalSize
  const journalSize: JournalSize | null =
    dragSize ??
    (storedSize
      ? { w: storedSize.width, h: storedSize.height }
      : null)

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

  const clampJournalSize = (size: JournalSize): JournalSize => ({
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
  })

  const commitJournalSize = (size: JournalSize | null) => {
    applyPatch({
      journalSize: size
        ? { width: size.w, height: size.h }
        : null,
    })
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
      latest = clampJournalSize({
        w: startWidth + moveEvent.clientX - startX,
        h: startHeight + moveEvent.clientY - startY,
      })
      setDragSize(latest)
    }
    const onUp = () => {
      handle.removeEventListener('pointermove', onMove)
      handle.removeEventListener('pointerup', onUp)
      handle.removeEventListener('pointercancel', onUp)
      if (latest) commitJournalSize(latest)
      setDragSize(null)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
  }

  const resetJournalSize = (event: ReactMouseEvent<HTMLDivElement>) => {
    event.stopPropagation()
    setDragSize(null)
    commitJournalSize(null)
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
    setDragSize(null)
    commitJournalSize(
      clampJournalSize({
        w: journal.offsetWidth + dw,
        h: journal.offsetHeight + dh,
      }),
    )
  }

  const sizeStyle = journalSize
    ? {
        width: Math.min(
          Math.max(journalSize.w, JOURNAL_MIN_WIDTH),
          Math.max(
            JOURNAL_MIN_WIDTH,
            viewport.w - JOURNAL_STAGE_MARGIN,
          ),
        ),
        height: Math.min(
          Math.max(journalSize.h, JOURNAL_MIN_HEIGHT),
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
        {...(dragProps ?? {})}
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
