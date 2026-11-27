import * as THREE from 'three/webgpu'
import { createReveal } from './chunks/chunkReveal.js'
import { createLavaMaterial } from '../materials/tsl/lavaMaterial.js'
import { createLegoMaterial } from '../materials/tsl/legoMaterial.js'
import { createWaterMaterial } from '../materials/tsl/waterMaterial.js'
import { resolveInstanceColorMaterial } from './prefabs/prefabInstanceColor.js'
import { resolvePrefabMaterial } from './prefabs/prefabMaterialTint.js'
import { resolveTreeMaterial } from './prefabs/treeMaterial.js'

// The World owns these materials; slots and warmup meshes only borrow them.
export default class WorldMaterials {
  constructor({ config = {}, waterNoiseTexture = null, lavaConfig = {}, studLayout = null } = {}) {
    const waterConfig = config.water ?? {}
    const lavaSurface = config.lava ?? waterConfig
    this.legoMaterial = createLegoMaterial({ studs: studLayout, studShading: config.terrain?.studShading })
    this.legoMaterial.setValues(config.terrain?.material)
    this.previewMaterial = new THREE.MeshBasicNodeMaterial()
    this.waterMaterial = ['desert', 'volcano'].includes(config.biomeId) ? null : createWaterMaterial(waterConfig, waterNoiseTexture)
    this.lavaMaterial = !config.biomeId || config.biomeId === 'volcano' ? createLavaMaterial({
      textureScale: waterConfig.textureScale,
      flowSpeed: waterConfig.flowSpeed,
      flowStrength: waterConfig.flowStrength,
      flowVariance: waterConfig.flowVariance,
      roughness: lavaSurface.roughness,
      clearcoat: lavaSurface.clearcoat,
      clearcoatRoughness: lavaSurface.clearcoatRoughness,
      darkColor: lavaConfig.darkColor,
      midColor: lavaConfig.midColor,
      lightColor: lavaConfig.lightColor,
    }, waterNoiseTexture, this.waterMaterial?.userData.uniforms) : null
    this.reveal = createReveal(config)
    for (const material of [this.legoMaterial, this.previewMaterial, this.waterMaterial, this.lavaMaterial]) {
      if (material) material.positionNode = this.reveal.terrainPosition
    }
    this.treeMaterials = new Map()
    this.tintMaterials = new Map()
    this.instanceColorMaterials = new Map()
    this.disposed = false
  }

  resolveTreeMaterial(mesh, biomeId) {
    return resolveTreeMaterial(mesh, biomeId, this.treeMaterials)
  }

  resolvePrefabMaterial(source, tint) {
    return resolvePrefabMaterial(source, tint, this.tintMaterials)
  }

  resolveInstanceColorMaterial(source) {
    return resolveInstanceColorMaterial(source, this.instanceColorMaterials)
  }

  dispose() {
    if (this.disposed) {
      return
    }
    this.disposed = true
    const materials = new Set([
      this.legoMaterial,
      this.previewMaterial,
      this.waterMaterial,
      this.lavaMaterial,
      ...this.treeMaterials.values(),
      ...this.instanceColorMaterials.values(),
    ])
    for (const sourceCache of this.tintMaterials.values()) {
      for (const material of sourceCache.values()) {
        materials.add(material)
      }
    }
    for (const material of materials) {
      material?.dispose()
    }
    this.treeMaterials.clear()
    this.tintMaterials.clear()
    this.instanceColorMaterials.clear()
  }
}
