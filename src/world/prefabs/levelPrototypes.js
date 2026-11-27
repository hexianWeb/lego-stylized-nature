import { biomePrefabs } from '../../assets/manifests/biomePrefabs.js'
import { createVariantEntries } from './placementRules.js'

// Model-independent identifiers are shared by resource selection, baking and workers.
export function levelVariants(biome) {
  return biome.prefabs.flatMap(rule => {
    const entry = biomePrefabs[rule.id]
    const weights = entry.category === 'tree' ? biome.trees?.variantWeights : null
    return createVariantEntries(entry, weights).map(({ value: index, weight }) => {
      const variant = entry.variants[index]
      const key = rule.id === 'volcanoRock' ? 'volcanoRock' : variant.source ?? variant.builder
      return { rule, entry, variant, index, key, weight }
    })
  })
}
