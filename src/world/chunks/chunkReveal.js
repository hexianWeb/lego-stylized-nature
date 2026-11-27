import { Vector4 } from 'three/webgpu'
import { float, mix, positionGeometry, positionLocal, select, smoothstep, uniform, vec3 } from 'three/tsl'
import { CHUNK_TRANSITION_DEFAULTS } from './ChunkColumnTransition.js'

export function createReveal(config) {
  const size = config.chunks?.enabled === false ? config.terrain.width : config.chunks?.size ?? 72
  const pitch = config.terrain?.cellSize ?? 1
  const settings = () => config.chunks?.transition ?? CHUNK_TRANSITION_DEFAULTS
  const wave = uniform(0).onRenderUpdate(() => settings().waveDuration)
  const duration = uniform(1).onRenderUpdate(() => Math.max(1e-4, settings().columnDuration))
  const rise = uniform(0).onRenderUpdate(() => settings().riseDistance)
  function position(p, cell, state) {
    const c = select(state.y.greaterThan(0.5), cell.x, cell.y)
    const order = select(state.z.greaterThan(0.5), float(size - 1).sub(c), c).div(Math.max(1, size - 1))
    const progress = select(state.w.greaterThan(0.5), smoothstep(0, 1, state.x.sub(order.mul(wave)).div(duration)), float(1))
    const xz = mix(cell.add(0.5).mul(pitch), p.xz, smoothstep(0, 1, progress.mul(4)))
    return vec3(xz.x, p.y.mul(progress).sub(rise.mul(progress.oneMinus())), xz.y)
  }
  const idle = new Vector4(0, 0, 0, 0)
  const state = uniform(idle).onObjectUpdate(({ object }) => object.userData.columnReveal ?? idle)
  const cell = positionLocal.xz.sub(positionGeometry.xz).div(pitch).floor()
  const translated = offset => position(positionGeometry.add(offset), offset.xz.div(pitch).floor(), state)
  return { position, translated, terrainPosition: position(positionLocal, cell, state) }
}
