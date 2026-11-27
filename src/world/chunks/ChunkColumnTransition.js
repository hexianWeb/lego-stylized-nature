import { Vector4 } from 'three/webgpu'

export const CHUNK_TRANSITION_DEFAULTS = Object.freeze({
  enabled: true, columnDuration: 0.4, waveDuration: 0.65, riseDistance: 3,
})

export default class ChunkColumnTransition {
  constructor({ state = new Vector4(0, 0, 0, 0), chunkSize = 1 } = {}) {
    this.state = state
    this.chunkSize = chunkSize
    this.meshes = new Map()
    this.active = false
  }

  start(target, direction, settings = CHUNK_TRANSITION_DEFAULTS) {
    this.settings = settings
    const alongX = Math.abs(direction?.x ?? 0) >= Math.abs(direction?.z ?? 0)
    this.state.set(0, Number(alongX), Number((alongX ? direction?.x : direction?.z) < 0), 1)
    this.elapsed = 0
    this.active = true
  }

  capture(group) {
    if (!this.active) return
    group?.traverse(mesh => {
      if (!mesh.isMesh || this.meshes.has(mesh)) return
      this.meshes.set(mesh, mesh.frustumCulled)
      mesh.userData.columnReveal = this.state
      mesh.frustumCulled = false
    })
  }

  // Coarse cover only samples its four corners; detailed columns use the shader.
  progressAt(index) {
    if (!this.active) return 1
    const c = this.state.y ? index % this.chunkSize : Math.floor(index / this.chunkSize)
    const span = this.chunkSize - 1
    const order = (this.state.z ? span - c : c) / Math.max(1, span)
    const t = Math.max(0, Math.min(1, (this.state.x - order * this.settings.waveDuration) / Math.max(1e-4, this.settings.columnDuration)))
    return t * t * (3 - 2 * t)
  }

  update(dt, altitudeScale = 1) {
    if (!this.active) return true
    if (Number.isFinite(dt)) this.elapsed += Math.max(0, dt)
    const duration = this.settings.columnDuration + this.settings.waveDuration
    this.state.x = Math.min(this.elapsed, altitudeScale * duration)
    if (this.elapsed >= duration && altitudeScale >= 1) this.reset()
    return !this.active
  }

  reset() {
    this.state.w = 0
    this.active = false
    for (const [mesh, culled] of this.meshes) {
      delete mesh.userData.columnReveal
      mesh.frustumCulled = culled
    }
    this.meshes.clear()
  }

  discard() { this.reset() }
}
