import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import {
  ANIMAL_TITLE_MAX,
  JOURNAL_MIN_HEIGHT,
  JOURNAL_MIN_WIDTH,
  JOURNAL_OPACITY_DEFAULT,
  JOURNAL_OPACITY_MAX,
  JOURNAL_OPACITY_MIN,
  JOURNAL_OPACITY_STEP,
  JOURNAL_PINNED_MIN_HEIGHT,
} from '@shared/ranch'
import type { AnimalArchive, AnimalArchivePatch } from '@shared/protocol'
import { clamp } from '../lib/random'
import { formatWhen } from '../lib/time'
import { useJournalReminder } from '../ui/useJournalReminder'
import { OpacityIcon } from '../ui/OpacityIcon'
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
  /**
   * Pinned only: true after the user clicked the paper while the pointer was
   * over it. The title/toolbar row hides while the paper is asleep and comes
   * back only for a clicked paper.
   */
  revealed?: boolean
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
  revealed = false,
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
  /** The pinned paper's opacity slider is an open paper tool. */
  const [opacityOpen, setOpacityOpen] = useState(false)
  /**
   * The measured height of the title/toolbar row. A pinned paper hides its
   * title band by sliding the sheet's top edge down, and that edge must land
   * exactly above the content: an off measurement would leave a gap or clip
   * into the first row.
   */
  const [toolbarHeight, setToolbarHeight] = useState(0)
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
  // The pinned paper's tighter gutters floor it 8px lower, still at exactly
  // one visible checklist row of content.
  const minHeight = pinned ? JOURNAL_PINNED_MIN_HEIGHT : JOURNAL_MIN_HEIGHT

  const checklistRef = useRef<ChecklistPaperHandle>(null)
  const titleRef = useRef<HTMLInputElement>(null)
  const toolbarRef = useRef<HTMLDivElement>(null)
  const opacityButtonRef = useRef<HTMLButtonElement>(null)
  const opacityPanelRef = useRef<HTMLDivElement>(null)
  const opacitySliderRef = useRef<HTMLInputElement>(null)
  const opacityPanelId = useId()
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

  const hasArchive = archive !== null

  // Measure the toolbar row so the hidden sheet edge lands exactly above the
  // content. This runs before paint: showing the idle edge with a stale 0
  // height would flash paper where the title belongs.
  useLayoutEffect(() => {
    if (!hasArchive) return
    const bar = toolbarRef.current
    if (!bar) return
    const measure = () => setToolbarHeight(bar.offsetHeight)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(bar)
    return () => observer.disconnect()
  }, [hasArchive])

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

  // The opacity popover is a transient pinned-paper tool: Escape closes it
  // (pinned papers otherwise ignore Escape), a click elsewhere dismisses it,
  // and opening focuses the slider so the keyboard can adjust it right away.
  useEffect(() => {
    if (!pinned || !opacityOpen) return
    const focusTimer = window.setTimeout(() => {
      opacitySliderRef.current?.focus()
    }, 0)
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (opacityPanelRef.current?.contains(target)) return
      if (opacityButtonRef.current?.contains(target)) return
      setOpacityOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.isComposing) return
      // A full-screen paper sits above pinned papers and owns Escape; the
      // panel may still be open behind its backdrop.
      if (document.querySelector('.journal-screen')) return
      event.preventDefault()
      event.stopPropagation()
      setOpacityOpen(false)
      opacityButtonRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown, true)
    return () => {
      window.clearTimeout(focusTimer)
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown, true)
    }
  }, [pinned, opacityOpen])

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
      minHeight,
      Math.max(
        minHeight,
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
    // A translucent paper must stay readable while the handle is dragged;
    // the pointer may leave the paper before the button comes up.
    journal.classList.add('is-resizing')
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
      handle.removeEventListener('lostpointercapture', onUp)
      journal.classList.remove('is-resizing')
      if (latest) commitJournalSize(latest)
      setDragSize(null)
    }
    handle.setPointerCapture(event.pointerId)
    handle.addEventListener('pointermove', onMove)
    handle.addEventListener('pointerup', onUp)
    handle.addEventListener('pointercancel', onUp)
    handle.addEventListener('lostpointercapture', onUp)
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
          Math.max(journalSize.h, minHeight),
          Math.max(
            minHeight,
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

  const journalOpacity =
    archive?.journalOpacity ?? JOURNAL_OPACITY_DEFAULT
  const opacityPercent = Math.round(journalOpacity * 100)
  const opacityMinPercent = Math.round(JOURNAL_OPACITY_MIN * 100)
  const opacityMaxPercent = Math.round(JOURNAL_OPACITY_MAX * 100)
  const opacityStepPercent = Math.round(JOURNAL_OPACITY_STEP * 100)
  const opacitySliderId = `${opacityPanelId}-range`

  const applyOpacityPercent = (percent: number) => {
    applyPatch({
      journalOpacity:
        clamp(percent, opacityMinPercent, opacityMaxPercent) / 100,
    })
  }

  // The opacity tool lives beside the pin. It only exists on a pinned paper:
  // the full-screen archive always stays opaque.
  const opacityButton = pinned && archive && (
    <button
      ref={opacityButtonRef}
      type="button"
      className={`journal-pin journal-opacity-toggle${
        opacityOpen ? ' is-open' : ''
      }`}
      title="调整透明度"
      aria-label="调整档案透明度"
      aria-expanded={opacityOpen}
      aria-controls={opacityPanelId}
      onClick={(event) => {
        event.stopPropagation()
        setOpacityOpen((open) => !open)
      }}
    >
      <OpacityIcon />
    </button>
  )

  // The panel is rendered next to the paper, not inside it: the paper's
  // opacity never dims its own controls, and moving the pointer onto the
  // panel takes it off the paper so the chosen opacity previews live.
  const opacityPanel = pinned && archive && opacityOpen && (
    <div
      id={opacityPanelId}
      ref={opacityPanelRef}
      className="journal-opacity-panel"
      role="group"
      aria-label="调整档案透明度"
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <div className="journal-opacity-head">
        <span>透明度</span>
        <output htmlFor={opacitySliderId}>{opacityPercent}%</output>
      </div>
      <input
        id={opacitySliderId}
        ref={opacitySliderRef}
        className="journal-opacity-range"
        type="range"
        min={opacityMinPercent}
        max={opacityMaxPercent}
        step={opacityStepPercent}
        value={opacityPercent}
        aria-label="档案透明度"
        aria-valuetext={`${opacityPercent}%`}
        onChange={(event) => {
          const percent = Number(event.target.value)
          if (!Number.isFinite(percent)) return
          applyOpacityPercent(percent)
        }}
      />
    </div>
  )

  // The CSS variable, not an inline opacity, so the awake rule can always
  // override it. The measured title-band height feeds the idle slide of the
  // sheet edge.
  const pinnedPaperStyle = archive
    ? ({
        ...(sizeStyle ?? {}),
        '--journal-opacity': String(journalOpacity),
        ...(toolbarHeight > 0
          ? { '--journal-bar-height': `${toolbarHeight}px` }
          : {}),
      } as CSSProperties)
    : undefined

  const paperClass = `journal${archive ? '' : ' journal-screen-notice'}${
    pinned ? ' journal-pinned-paper' : ''
  }${
    pinned && archive && !revealed && !opacityOpen
      ? ' is-toolbar-hidden'
      : ''
  }${restored && !pinned ? ' is-restored' : ''}`

  const paper = (
    <>
      {archive ? (
        <>
          <div className="journal-bar-slot">
            <div ref={toolbarRef} className="journal-bar">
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
              {opacityButton}
              <button
                className="journal-close"
                aria-label="合上档案"
                onClick={onClose}
              >
                ×
              </button>
            </div>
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
      <>
        <div
          className={paperClass}
          role="dialog"
          aria-label={
            archive ? `${archive.title || '无题'} 的档案` : '档案'
          }
          aria-keyshortcuts="Control+Enter Meta+Enter Alt+ArrowUp Alt+ArrowDown Control+ArrowUp Control+ArrowDown Meta+ArrowUp Meta+ArrowDown"
          style={pinnedPaperStyle}
          {...(dragProps ?? {})}
        >
          {/* The sheet's paper chrome lives on its own layer so the idle
              title-band hide can slide the visible top edge down with a
              normal border, corners, hem and shadow. */}
          {archive && <div className="journal-sheet" aria-hidden="true" />}
          {paper}
        </div>
        {opacityPanel}
      </>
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
        aria-keyshortcuts="Control+Enter Meta+Enter Alt+ArrowUp Alt+ArrowDown"
        style={archive ? modalStyle : undefined}
      >
        {paper}
      </div>
    </div>
  )
}
