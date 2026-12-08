import { useEffect } from 'react'
import { useFieldStore } from '../state/store'
import { AnimalJournal } from './AnimalJournal'
import { PenMenu } from './PenMenu'
import { ConfirmSheet } from './ConfirmSheet'
import { SignEditor } from './SignEditor'
import { AnimalSearch } from './AnimalSearch'
import { FieldNotice } from './FieldNotice'
import { OnboardingGuide } from './OnboardingGuide'
import { SettingsSheet } from './SettingsSheet'
import { HelpPage } from './HelpPage'
import { UpdateNotice } from './UpdateNotice'
import { dismissUpdateNotice } from '../state/updateNotice'

export function SceneOverlays() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (event.isComposing) return
      const state = useFieldStore.getState()
      if (state.whatsNewOpen) {
        dismissUpdateNotice()
        return
      }
      if (state.confirm) {
        state.cancelConfirm()
        return
      }
      if (state.helpOpen) {
        state.closeHelp()
        return
      }
      if (state.settingsOpen) {
        state.closeSettings()
        return
      }
      if (state.searchOpen) {
        state.closeSearch()
        return
      }
      if (state.journalAnimalId) {
        state.openJournal(null)
        return
      }
      if (state.penMenuId) {
        state.setPenMenu(null)
        return
      }
      if (state.rancherMenu) {
        state.closeRancherMenu()
        return
      }
      if (state.editingPenId) {
        state.setEditingPen(null)
        return
      }
      if (state.selectedAnimalId) {
        state.selectAnimal(null)
        return
      }
      if (state.focusedPenId) {
        state.focusPen(null)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  return (
    <>
      <AnimalJournal />
      <PenMenu />
      <SignEditor />
      <ConfirmSheet />
      <SettingsSheet />
      <HelpPage />
      <UpdateNotice />
      <AnimalSearch />
      <FieldNotice />
      <OnboardingGuide />
    </>
  )
}
