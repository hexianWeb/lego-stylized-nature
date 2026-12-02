import * as THREE from 'three/webgpu'
import { isTerrainPreview } from './terrainColorScheme.js'

export default class CompactBrickRenderer {
  constructor(kind, config, base, material, previewMaterial = null) {
    this.kind = kind
    this.config = config
    this.base = base
    this.material = material
    this.previewMaterial = previewMaterial
    this.group = new THREE.Group()
    this.group.name = `${kind}Bricks`
    this.wrappers = new Map()
    this.bounds = new THREE.Box3()
    this.sphere = new THREE.Sphere()
    this.instanceCount = 0
    this.colorHistogram = new Uint32Array(10)
    this.mesh = null
  }

  setBase(base) {
    this.base = base
    if (!this.attribute) return
    let geometry = this.wrappers.get(base)
    if (!geometry) {
      geometry = new THREE.InstancedBufferGeometry()
      geometry.index = base.index
      for (const [name, attribute] of Object.entries(base.attributes)) geometry.setAttribute(name, attribute)
      geometry.setAttribute(this.attribute.name, this.attribute)
      geometry.boundingBox = this.bounds
      geometry.boundingSphere = this.sphere
      this.wrappers.set(base, geometry)
    }
    geometry.instanceCount = this.instanceCount
    if (this.mesh) this.mesh.geometry = geometry
    else {
      this.mesh = new THREE.Mesh(geometry, this.material)
      this.mesh.name = `${this.kind}BrickInstances`
      this.mesh.userData.streamingChunk = true
      this.mesh.receiveShadow = true
      this.mesh.setBrickLOD = base => this.setBase(base)
      this.group.add(this.mesh)
    }
  }

  install(batch, histogram) {
    const colored = this.kind === 'terrain'
    const stride = colored ? 4 : 3
    const data = batch?.data
    this.instanceCount = (data?.length ?? 0) / stride
    if (histogram) this.colorHistogram.set(histogram)
    if (!this.instanceCount) {
      if (this.mesh) {
        this.mesh.geometry.instanceCount = 0
        this.mesh.visible = false
      }
      return
    }
    if (!this.attribute || this.attribute.array.length < data.length) {
      // r187 releases every attached vertex/index buffer on geometry disposal.
      // While resizing this slot, the other slots still draw the shared bases.
      for (const [base, wrapper] of this.wrappers) {
        wrapper.setIndex(null)
        for (const name of Object.keys(base.attributes)) wrapper.deleteAttribute(name)
        wrapper.dispose()
      }
      this.wrappers.clear()
      const array = new data.constructor(Math.ceil(this.instanceCount * 1.2) * stride)
      // r187 uploads DynamicDrawUsage attributes even when the version is
      // unchanged. Mark only the newly installed range dirty below.
      this.attribute = new THREE.InstancedBufferAttribute(array, stride)
      this.attribute.name = colored ? 'brickRecord' : 'liquidOffset'
    }
    this.attribute.array.set(data)
    this.attribute.clearUpdateRanges()
    this.attribute.addUpdateRange(0, data.length)
    this.attribute.needsUpdate = true
    this.bounds.min.fromArray(batch.min)
    this.bounds.max.fromArray(batch.max)
    this.sphere.center.fromArray(batch.center)
    this.sphere.radius = batch.radius
    this.setBase(this.base)
    this.mesh.castShadow = this.kind === 'terrain'
      ? this.config.terrain?.castShadow !== false
      : this.kind !== 'water' || this.config.water?.castShadow !== false
    this.mesh.visible = true
    this.updateInstanceColors()
  }

  isPreview() { return isTerrainPreview(this.config) }

  updateInstanceColors() {
    if (this.mesh) this.mesh.material = this.previewMaterial && this.isPreview() ? this.previewMaterial : this.material
  }

  dispose() {
    this.mesh?.dispatchEvent({ type: 'dispose' })
    for (const wrapper of this.wrappers.values()) wrapper.dispose()
    this.wrappers.clear()
    this.group.clear()
    this.group.removeFromParent()
    this.attribute = this.mesh = null
  }
}
