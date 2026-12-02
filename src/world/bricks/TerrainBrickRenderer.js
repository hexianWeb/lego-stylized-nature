import * as THREE from 'three/webgpu'
import { isTerrainPreview } from './terrainColorScheme.js'
import { writeBrickColors } from './writeBrickColors.js'

export default class TerrainBrickRenderer {
  constructor({ config, brickGeometry, materials }) {
    this.config = config
    this.brickGeometry = brickGeometry
    this.material = materials.legoMaterial
    this.previewMaterial = materials.previewMaterial
    this.group = new THREE.Group()
    this.group.name = 'TerrainBricks'
    this.mesh = null
    this.capacity = 0
    this._placements = []
    this._colorResolver = null
    this._heightfieldAO = null
    this._origin = { x: 0, z: 0 }
    this.colorHistogram = new Uint32Array(10)
  }

  build(placements, colorResolver, heightfieldAO = null, origin = { x: 0, z: 0 }) {
    const { cellSize, layerHeight } = this.config.terrain

    this._placements = placements
    this._colorResolver = colorResolver
    this._heightfieldAO = heightfieldAO
    this._origin = origin

    if (!this.mesh || placements.length > this.capacity) {
      this.mesh?.dispose()
      if (this.mesh) {
        this.group.remove(this.mesh)
      }
      this.capacity = Math.ceil(Math.max(placements.length, 1) * 1.2)
      this.mesh = new THREE.InstancedMesh(this.brickGeometry, this.material, this.capacity)
      this.mesh.name = 'TerrainBrickInstances'
      this.mesh.userData.streamingChunk = true
      this.mesh.castShadow = this.config.terrain?.castShadow !== false
      this.mesh.receiveShadow = true
      this.group.add(this.mesh)
    }

    const matrix = new THREE.Matrix4()

    placements.forEach((p, i) => {
      matrix.setPosition(
        (p.x + 0.5) * cellSize,
        p.y * layerHeight,
        (p.z + 0.5) * cellSize,
      )
      this.mesh.setMatrixAt(i, matrix)
    })

    this.mesh.count = placements.length
    this.mesh.instanceMatrix.needsUpdate = true
    this.mesh.computeBoundingSphere()
    if (this.mesh.boundingBox) {
      this.mesh.computeBoundingBox()
    }
    this.updateInstanceColors()

    return this.group
  }

  updateInstanceColors() {
    if (!this.mesh || !this._colorResolver) {
      return
    }

    this.mesh.material = this.isPreview() ? this.previewMaterial : this.material
    writeBrickColors(this.config, this._placements, this._origin, this._colorResolver,
      this._heightfieldAO, this.colorHistogram, (i, color) => this.mesh.setColorAt(i, color))

    if (this.mesh.instanceColor) {
      this.mesh.instanceColor.needsUpdate = true
    }
  }

  isPreview() {
    return isTerrainPreview(this.config)
  }

  dispose() {
    this.mesh?.dispose()
    this.group.parent?.remove(this.group)
    this.group.clear()
    this.mesh = null
    this.capacity = 0
    this._placements = []
    this._colorResolver = null
    this._heightfieldAO = null
    this.colorHistogram.fill(0)
  }
}
