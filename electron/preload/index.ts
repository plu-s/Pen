import { contextBridge, ipcRenderer } from 'electron'
import {
  IPC_CHANNELS,
  type BootstrapPayload,
  type PenDesktopApi,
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
}

contextBridge.exposeInMainWorld('penDesktop', api)
