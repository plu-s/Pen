import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { animalProgress } from '@shared/ranch'
import { useFieldStore } from '../state/store'
import type { Animal, Pen } from '../state/types'
import { desktopApi } from '../state/boot'
import {
  getSettings,
  setOnboardingDone,
  subscribeSettings,
} from '../state/settings'

type StepKey =
  | 'createPen'
  | 'addAnimal'
  | 'enterPen'
  | 'grazing'
  | 'pin'

interface GuideStep {
  key: StepKey
  label: string
  instruction: string
  detail: string
}

const STEPS: GuideStep[] = [
  {
    key: 'createPen',
    label: '建圈',
    instruction: '点牧场主，选「新建牛马圈」',
    detail: '他会递出小菜单；给圈起个名字。',
  },
  {
    key: 'addAnimal',
    label: '添牛马',
    instruction: '点圈里的「+」，添一头牛马',
    detail: '在档案里起个名字再合上，它就会留下。',
  },
  {
    key: 'enterPen',
    label: '进圈',
    instruction: '双击圈里的空地，进圈看看',
    detail: '围栏或圈牌也可以；进去后左侧会挂出牛马纸签。',
  },
  {
    key: 'grazing',
    label: '放养',
    instruction: '按住牛马，把它拖出窗口',
    detail:
      '拖到应用窗口外的桌面上就放养了；想收回时，把屏幕上的它再拖出屏幕边缘。',
  },
  {
    key: 'pin',
    label: '钉在屏幕',
    instruction: '打开档案，点图钉钉在屏幕上',
    detail:
      '双击牛马打开档案，点工具栏的图钉；纸就会浮在桌面上，可以继续编辑。',
  },
]

type CompletedMap = Record<StepKey, boolean>

function allAnimals(pens: Pen[]): Animal[] {
  return pens.flatMap((pen) => pen.animals)
}

function inferCompleted(
  pens: Pen[],
  focusedPenId: string | null,
  draftPenId: string | null,
): CompletedMap {
  const committed = draftPenId
    ? pens.filter((pen) => pen.id !== draftPenId)
    : pens
  const animals = allAnimals(committed)
  return {
    createPen: committed.length > 0,
    addAnimal: animals.length > 0,
    enterPen: focusedPenId !== null,
    // Releasing is transient and never persisted, so the mark effect
    // observes it live; a fresh mount always starts with nothing out.
    grazing: false,
    // Pinning is also a runtime gesture; the main process reports it.
    pin: false,
  }
}

/** Prefer the most progressed animal as the demonstration subject. */
function pickGuideAnimal(
  pens: Pen[],
  focusedPenId: string | null,
): Animal | null {
  const scoped = focusedPenId
    ? pens.filter((pen) => pen.id === focusedPenId)
    : []
  const pool = allAnimals(scoped.length > 0 ? scoped : pens)
  pool.sort(
    (a, b) => animalProgress(b).ratio - animalProgress(a).ratio,
  )
  return pool[0] ?? null
}

export function OnboardingGuide() {
  const pens = useFieldStore((state) => state.pens)
  const focusedPenId = useFieldStore((state) => state.focusedPenId)
  const journalAnimalId = useFieldStore((state) => state.journalAnimalId)
  const editingPenId = useFieldStore((state) => state.editingPenId)
  const draftPenId = useFieldStore((state) => state.draftPenId)
  const grazingAnimalIds = useFieldStore(
    (state) => state.grazingAnimalIds,
  )
  const onboardingDone = useSyncExternalStore(
    subscribeSettings,
    () => getSettings().onboardingDone,
    () => getSettings().onboardingDone,
  )

  const [completed, setCompleted] = useState<CompletedMap>(() => {
    const state = useFieldStore.getState()
    return inferCompleted(state.pens, state.focusedPenId, state.draftPenId)
  })
  const completedRef = useRef(completed)
  const [skipped, setSkipped] = useState(false)
  const [completion, setCompletion] = useState(false)
  const finishedRef = useRef(false)
  const ringRef = useRef<HTMLDivElement>(null)

  const mark = useCallback((key: StepKey) => {
    if (completedRef.current[key]) return
    const next = { ...completedRef.current, [key]: true }
    completedRef.current = next
    setCompleted(next)
  }, [])

  useEffect(() => {
    const committed = draftPenId
      ? pens.filter((pen) => pen.id !== draftPenId)
      : pens
    const animals = allAnimals(committed)
    if (committed.length > 0) mark('createPen')
    if (animals.length > 0 && journalAnimalId === null) mark('addAnimal')
    if (focusedPenId) mark('enterPen')
    if (grazingAnimalIds.length > 0) mark('grazing')
  }, [pens, focusedPenId, journalAnimalId, draftPenId, grazingAnimalIds, mark])

  const currentStep =
    STEPS.find((step) => !completed[step.key]) ?? null
  const active = !onboardingDone && !skipped
  const showCard = (active && currentStep !== null) || completion

  const guideAnimal = useMemo(
    () => pickGuideAnimal(pens, focusedPenId),
    [pens, focusedPenId],
  )
  const committedPens = useMemo(
    () => (draftPenId ? pens.filter((pen) => pen.id !== draftPenId) : pens),
    [pens, draftPenId],
  )
  const needsAnimal =
    currentStep?.key === 'grazing' || currentStep?.key === 'pin'
  const animalMissing = needsAnimal && !guideAnimal

  // Pinning can start from the pasture journal or from an archive already
  // floating on the screen; the main process reports both through one event.
  useEffect(() => {
    if (!active || !desktopApi) return
    return desktopApi.onArchivePinned(() => mark('pin'))
  }, [active, mark])

  useEffect(() => {
    if (!active || currentStep !== null || finishedRef.current) return
    finishedRef.current = true
    setCompletion(true)
    setOnboardingDone(true)
  }, [active, currentStep])

  const targetSelector = useMemo(() => {
    if (!active || !currentStep || completion) return null
    if (currentStep.key === 'createPen') {
      return editingPenId ? '.sign-editor input' : '.rancher-hit'
    }
    if (currentStep.key === 'addAnimal') {
      return '.pen-add-animal'
    }
    if (currentStep.key === 'enterPen') {
      return pens[0]
        ? `[data-pen-id="${CSS.escape(pens[0].id)}"] .pen-hit`
        : '.pen-hit'
    }
    if (currentStep.key === 'pin') {
      // Open the journal first, then the ring moves to its pin button.
      return journalAnimalId
        ? '.journal-pin'
        : guideAnimal
          ? `[data-animal-id="${CSS.escape(guideAnimal.id)}"] .animal-hit`
          : '.pen-add-animal'
    }
    if (currentStep.key === 'grazing') {
      // The release gesture starts on an animal: drag it out of the window.
      return guideAnimal
        ? `[data-animal-id="${CSS.escape(guideAnimal.id)}"] .animal-hit`
        : '.pen-add-animal'
    }
    return guideAnimal
      ? `[data-animal-id="${CSS.escape(guideAnimal.id)}"] .animal-hit`
      : '.pen-add-animal'
  }, [
    active,
    currentStep,
    completion,
    editingPenId,
    pens,
    guideAnimal,
    journalAnimalId,
  ])

  useEffect(() => {
    const ring = ringRef.current
    if (!ring) return
    if (!targetSelector) {
      ring.style.display = 'none'
      return
    }
    // The sign editor (z 80) and the journal layer (z 100) float above the
    // guide ring (z 64); lift the ring for the named input and the journal
    // pin button so they stay highlighted.
    ring.style.zIndex = targetSelector.includes('.sign-editor')
      ? '82'
      : targetSelector === '.journal-pin'
        ? '102'
        : ''
    let frame = 0
    const place = () => {
      const target = document.querySelector(targetSelector)
      if (!target) {
        ring.style.display = 'none'
        frame = requestAnimationFrame(place)
        return
      }
      const rect = target.getBoundingClientRect()
      if (
        rect.width <= 0 ||
        rect.height <= 0 ||
        rect.right < 0 ||
        rect.bottom < 0 ||
        rect.left > window.innerWidth ||
        rect.top > window.innerHeight
      ) {
        ring.style.display = 'none'
      } else {
        const pad = 8
        ring.style.display = 'block'
        ring.style.left = `${rect.left - pad}px`
        ring.style.top = `${rect.top - pad}px`
        ring.style.width = `${rect.width + pad * 2}px`
        ring.style.height = `${rect.height + pad * 2}px`
      }
      frame = requestAnimationFrame(place)
    }
    place()
    return () => cancelAnimationFrame(frame)
  }, [targetSelector])

  const skip = () => {
    setSkipped(true)
    setOnboardingDone(true)
  }

  const stepNumber = currentStep
    ? STEPS.findIndex((step) => step.key === currentStep.key) + 1
    : STEPS.length

  const namingPen =
    currentStep?.key === 'createPen' && editingPenId !== null
  const pinning =
    currentStep?.key === 'pin' && journalAnimalId !== null
  const noHerdToRelease =
    currentStep?.key === 'grazing' &&
    !committedPens.some((pen) => pen.animals.length > 0)
  const instruction = namingPen
    ? '先给牛马圈起个名字'
    : pinning
      ? '点档案工具栏的图钉'
      : noHerdToRelease
        ? '先点圈里的「+」添一头牛马'
        : animalMissing
          ? '先点「+」添一头牛马'
          : currentStep?.instruction ?? ''
  const detail = namingPen
    ? '回车落名；没有名字就不会建圈。'
    : pinning
      ? '钉住后它会浮在桌面上，可以继续编辑；再点一次图钉取消。'
      : noHerdToRelease
        ? '放养需要至少一头牛马；添好并起名后，再把它拖出窗口。'
        : animalMissing
          ? '记得在档案里起个名字，它才会留下。'
          : currentStep?.detail ?? ''

  return (
    <>
      <div className="guide-ring" ref={ringRef} aria-hidden="true" />
      <AnimatePresence>
        {showCard && (
          <motion.aside
            className={`guide-card${completion ? ' is-complete' : ''}`}
            initial={{ opacity: 0, y: -12, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 320, damping: 28 }}
            role="region"
            aria-label="新手引导"
          >
            {completion ? (
              <>
                <div className="guide-head">
                  <span className="guide-kicker">新手引导</span>
                  <span className="guide-count">完成</span>
                  <button
                    className="guide-skip"
                    type="button"
                    onClick={() => setCompletion(false)}
                  >
                    知道了
                  </button>
                </div>
                <p className="guide-instruction">
                  {STEPS.length} 步都学会了
                </p>
                <p className="guide-detail">
                  另外还有三个功能可以慢慢试，引导不会再来打扰你：
                </p>
                <ul className="guide-extra">
                  <li>
                    <strong>设提醒</strong>：点档案里的铃铛，选个时间。
                  </li>
                  <li>
                    <strong>调脾气</strong>：按住牛马不放，按得越久越暴躁。
                  </li>
                  <li>
                    <strong>吃饱</strong>：打开档案，把草料全部勾上。
                  </li>
                </ul>
              </>
            ) : (
              <>
                <div className="guide-head">
                  <span className="guide-kicker">新手引导</span>
                  <span className="guide-count">
                    第 {stepNumber} / {STEPS.length} 步
                  </span>
                  <button
                    className="guide-skip"
                    type="button"
                    onClick={skip}
                  >
                    跳过
                  </button>
                </div>
                <ol className="guide-track">
                  {STEPS.map((step) => {
                    const state = completed[step.key]
                      ? 'done'
                      : step.key === currentStep?.key
                        ? 'current'
                        : 'todo'
                    return (
                      <li
                        key={step.key}
                        data-state={state}
                        aria-current={state === 'current' ? 'step' : undefined}
                      >
                        <i aria-hidden="true">
                          {state === 'done'
                            ? '✓'
                            : STEPS.findIndex((item) => item.key === step.key) +
                              1}
                        </i>
                        <span>{step.label}</span>
                      </li>
                    )
                  })}
                </ol>
                <p className="guide-instruction">{instruction}</p>
                <p className="guide-detail">{detail}</p>
              </>
            )}
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  )
}
