export type AnimalKind = 'cow' | 'horse'

export interface Animal {
  id: string
  kind: AnimalKind
  title: string
  notes: string
  /** Body size: doubles as task progress. Max size means completed. */
  scale: number
  /** Persisted temper, 0 (calm) to 1 (furious). Changed only by long-press. */
  temper: number
  seed: number
  createdAt: number
  updatedAt: number
}

export interface Pen {
  id: string
  name: string
  seed: number
  x: number
  y: number
  radius: number
  animals: Animal[]
  createdAt: number
}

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
