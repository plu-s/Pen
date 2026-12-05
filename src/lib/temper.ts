export type TemperLevel = 'calm' | 'annoyed' | 'angry'

/** At or above this temper the animal is visibly grumpy. */
export const ANNOYED_TEMPER = 0.25
/**
 * At or above this temper the animal reads as furious: the angriest face
 * and the quickest amble. It never lunges or shoves — a furious herd is
 * still an orderly one.
 */
export const ANGRY_TEMPER = 0.55

export function temperLevelOf(temper: number): TemperLevel {
  if (temper >= ANGRY_TEMPER) return 'angry'
  if (temper >= ANNOYED_TEMPER) return 'annoyed'
  return 'calm'
}
