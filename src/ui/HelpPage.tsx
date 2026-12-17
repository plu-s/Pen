import { AnimatePresence, motion } from 'framer-motion'
import { useFieldStore } from '../state/store'
import {
  GUIDE_STEPS,
  HELP_GROUPS,
} from './guideContent'

const SECTIONS = [
  { id: 'help-start', label: '上手' },
  { id: 'help-actions', label: '操作' },
]

export function HelpPage() {
  const helpOpen = useFieldStore((state) => state.helpOpen)
  const closeHelp = useFieldStore((state) => state.closeHelp)

  const jumpTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({
      block: 'start',
      behavior: 'smooth',
    })
  }

  return (
    <AnimatePresence>
      {helpOpen && (
        <motion.div
          className="overlay help-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onPointerDown={(event) => {
            if (event.target === event.currentTarget) closeHelp()
          }}
        >
          <motion.div
            className="help-page"
            role="dialog"
            aria-modal="true"
            aria-label="牛马圈使用指南"
            initial={{ opacity: 0, y: 18, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.99 }}
            transition={{ type: 'spring', stiffness: 360, damping: 32 }}
          >
            <header className="help-head">
              <div className="help-title">
                <span className="help-kicker">牛马圈</span>
                <h2>使用指南</h2>
              </div>
              <nav className="help-toc" aria-label="指南目录">
                {SECTIONS.map((section) => (
                  <button
                    key={section.id}
                    type="button"
                    onClick={() => jumpTo(section.id)}
                  >
                    {section.label}
                  </button>
                ))}
              </nav>
              <button
                type="button"
                className="help-close"
                onClick={closeHelp}
                aria-label="关闭使用指南"
              >
                ×
              </button>
            </header>

            <div className="help-body">
              <section id="help-start" className="help-section">
                <h3>五分钟上手</h3>
                <ol className="help-steps">
                  {GUIDE_STEPS.map((step, index) => (
                    <li key={step.key}>
                      <span className="help-step-no" aria-hidden="true">
                        {index + 1}
                      </span>
                      <div>
                        <strong>{step.label}</strong>
                        <p>
                          {step.instruction}
                          <span>{step.detail}</span>
                        </p>
                      </div>
                    </li>
                  ))}
                </ol>
              </section>

              <section id="help-actions" className="help-section">
                <h3>常用操作</h3>
                {HELP_GROUPS.map((group) => (
                  <div key={group.title} className="help-group">
                    <h4>{group.title}</h4>
                    <table className="help-actions">
                      <tbody>
                        {group.actions.map((row) => (
                          <tr key={row.action}>
                            <td>{row.action}</td>
                            <td>{row.result}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </section>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
