export type { Animal, AnimalKind, Pen } from '@shared/ranch'

interface ConfirmBase {
  title: string
  message: string
  confirmLabel: string
  cancelLabel?: string
}

export type ConfirmRequest =
  | (ConfirmBase & {
      kind: 'delete-pen' | 'delete-animal' | 'add-animal'
      penId: string
      animalId?: string
    })
  | (ConfirmBase & {
      kind: 'custom'
      onConfirm: () => void
    })
