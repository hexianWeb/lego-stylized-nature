import { biomePrefabs } from '../../assets/manifests/biomePrefabs.js'
import { prefabBuilders } from './builders/index.js'
import { levelVariants } from './levelPrototypes.js'
import { bakePrototype } from './bakePrototype.js'

// Loaded assets belong to Resources; this registry owns only the builder output.
export default class PrefabRegistry {
  constructor(resources, manifest = biomePrefabs, builders = prefabBuilders) {
    this.resources = resources
    this.manifest = manifest
    this.builders = builders
    this.builtAssets = new Map()
    this.disposed = false
  }

  get(prefabId) {
    const entry = this.manifest[prefabId]
    if (!entry) {
      return null
    }
    return { id: prefabId, entry }
  }

  bakeLevel(biome) {
    const prototypes = new Map()
    for (const { rule, entry, key, index } of levelVariants(biome)) {
      if (prototypes.has(key)) continue
      const scene = this.getVariantAsset(rule.id, index)?.scene
      if (!scene) continue
      let printMap
      if (rule.id === 'skull') scene.traverse(child => { printMap ??= child.material?.map })
      const geometry = bakePrototype(scene, entry, biome, false, Boolean(printMap))
      if (geometry) prototypes.set(key, { geometry, entry, printMap })
      if (rule.id === 'volcanoRock') {
        const crystals = bakePrototype(scene, entry, biome, true)
        if (crystals) prototypes.set('crystals', { geometry: crystals, entry, transparent: true })
      }
    }
    return prototypes
  }

  getVariantAsset(prefabId, variantIndex) {
    if (this.disposed) {
      return null
    }
    const entry = this.manifest[prefabId]
    const variant = entry?.variants?.[variantIndex]
    if (!variant) {
      return null
    }
    if (variant.builder) {
      return this.getBuiltAsset(`${prefabId}:${variantIndex}`, variant)
    }
    return this.resources.items[variant.source]
  }

  getBuiltAsset(key, variant) {
    if (this.disposed) {
      return null
    }
    if (!this.builtAssets.has(key)) {
      const build = Object.hasOwn(this.builders, variant.builder)
        ? this.builders[variant.builder]
        : null
      const asset = typeof build === 'function' ? { scene: build(variant.params) } : null
      this.builtAssets.set(key, asset)
    }
    return this.builtAssets.get(key)
  }

  dispose() {
    if (this.disposed) {
      return
    }
    this.disposed = true
    const geometries = new Set()
    const materials = new Set()
    for (const asset of this.builtAssets.values()) {
      asset?.scene.traverse((node) => {
        if (!node.isMesh) {
          return
        }
        if (node.geometry) {
          geometries.add(node.geometry)
        }
        for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
          if (material) {
            materials.add(material)
          }
        }
      })
    }
    this.builtAssets.clear()
    for (const geometry of geometries) {
      geometry.dispose()
    }
    for (const material of materials) {
      material.dispose()
    }
  }
}
