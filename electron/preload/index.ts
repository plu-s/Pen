import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type BootstrapPayload,
  type PenDesktopApi,
  type ReminderDismissal,
  type ReminderView,
  type SaveResult,
} from '@shared/protocol'
import type { RanchDocument } from '@shared/ranch'

const bootstrap = ipcRenderer.sendSync(
  IPC_CHANNELS.bootstrap,
) as BootstrapPayload

const api: PenDesktopApi = {
  bootstrap,
  save(document: RanchDocument): Promise<SaveResult> {
    return ipcRenderer.invoke(IPC_CHANNELS.save, document) as Promise<SaveResult>
  },
  saveSync(document: RanchDocument): void {
    ipcRenderer.sendSync(IPC_CHANNELS.saveSync, document)
  },
  setReminders(reminders: ReminderView[]): void {
    ipcRenderer.send(IPC_CHANNELS.reminderState, reminders)
  },
  onReminderDismissed(
    listener: (dismissal: ReminderDismissal) => void,
  ): void {
    ipcRenderer.on(IPC_CHANNELS.reminderDismissed, (_event, value) => {
      if (!value || typeof value !== 'object') return
      const dismissal = value as Partial<ReminderDismissal>
      if (
        typeof dismissal.penId !== 'string' ||
        typeof dismissal.animalId !== 'string' ||
        typeof dismissal.at !== 'number' ||
        !Number.isFinite(dismissal.at)
      ) {
        return
      }
      listener({
        penId: dismissal.penId,
        animalId: dismissal.animalId,
        at: dismissal.at,
      })
    })
  },
}

contextBridge.exposeInMainWorld('penDesktop', api)
