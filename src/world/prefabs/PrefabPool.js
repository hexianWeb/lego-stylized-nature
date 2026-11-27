import * as THREE from 'three/webgpu'
import { attribute, float, Fn, hash, mix, normalGeometry, normalLocal, positionGeometry, renderGroup, select, texture, uint, uintBitsToFloat, uniform, uniformArray, varying, vec2, vec3 } from 'three/tsl'
import { compilePlacement, placeGroundCover } from './sparsePlacement.js'
import { shouldCastPrefabShadow } from './prefabShadows.js'

function rotateY(p, c, s) {
  return vec3(p.x.mul(c).add(p.z.mul(s)), p.y, p.z.mul(c).sub(p.x.mul(s)))
}

function treeHsl(hex) {
  const { h, s, l } = new THREE.Color(hex).getHSL({})
  return vec3(h, s, l)
}

function slotStart(counts, slot) {
  let start = 0
  for (let i = 0; i < slot; i++) start += counts[i]
  return start
}

function makeMaterial(pool, biome, palette, reveal, transparent, printMap) {
  const mat = new THREE.MeshPhysicalNodeMaterial({
    roughness: transparent ? 0.314 : 0.26, metalness: transparent ? 0.064 : 0,
    clearcoat: 0.65, clearcoatRoughness: 0.12, transparent, opacity: transparent ? 0.7 : 1,
    depthWrite: !transparent, side: transparent ? THREE.DoubleSide : THREE.FrontSide,
    forceSinglePass: true,
  })
  const record = attribute('prefabRecord', 'uvec4')
  const bits = record.w, local = uintBitsToFloat(record.xyz)
  const slot = bits.shiftRight(9).bitAnd(15)
  const origin = pool.originNode.element(slot)
  const state = pool.stateNode.element(slot)
  const angle = float(bits.bitAnd(15)).mul(Math.PI / 8), c = angle.cos(), s = angle.sin()
  const scale = select(bits.shiftRight(4).bitAnd(3).equal(1), float(0.75), float(1))
  const isTreePool = uniform(false).onObjectUpdate(({ object }) => object.userData.isTreePool === true)
  const lodScale = select(isTreePool, pool.uTreeLodScale, pool.uPrefabLodScale)
  const index = bits.shiftRight(13).bitAnd(16383), size = uint(pool.size)
  const cell = vec2(index.mod(size), index.div(size))
  mat.positionNode = Fn(() => {
    normalLocal.assign(rotateY(normalGeometry, c, s))
    const p = rotateY(positionGeometry.mul(scale.mul(lodScale)), c, s).add(local)
    return reveal.position(p, cell, state).add(vec3(origin.x, 0, origin.y))
  })()
  const mode = attribute('aColorMode', 'float')
  const base = attribute('aBaseColor', 'vec3')
  const offset = uniform(0, 'uint').onObjectUpdate(({ object }) => object.userData.paletteOffset ?? 0)
  const swatch = palette.element(offset.add(bits.shiftRight(6).bitAnd(7)))
  const hsl = select(mode.greaterThan(2.5), treeHsl(biome.trees?.trunkColor ?? '#6e4a28'), treeHsl(biome.trees?.leafColor ?? '#2e8b3c'))
  const xy = cell.add(origin.zw)
  const seed = uniform(0, 'uint').onRenderUpdate(() => pool.config.seed >>> 0)
  const key = uint(xy.x.toInt()).mul(374761393).add(uint(xy.y.toInt()).mul(668265263)).add(seed).add(uint(mode))
  const jitter = vec3(hash(key), hash(key.add(17)), hash(key.add(31))).sub(0.5).mul(vec3(0.16, 0.08, 0.08))
  const hs = hsl.add(jitter), light = hs.z.clamp()
  const rgb = hs.x.add(vec3(0, 2 / 3, 1 / 3)).fract().mul(6).sub(3).abs().sub(1).clamp()
  const tree = mix(vec3(light), vec3(light).add(rgb.mul(2).sub(1).mul(light.min(light.oneMinus()))), hs.y.clamp())
  mat.colorNode = varying(select(mode.greaterThan(1.5), tree, select(mode.greaterThan(0.5), swatch, base)))
  if (printMap) {
    const uv = attribute('printUV', 'vec3')
    mat.colorNode = mat.colorNode.mul(mix(vec3(1), texture(printMap, uv.xy).rgb, uv.z))
  }
  return mat
}

export default class PrefabPool {
  constructor(config, biome, prototypes, reveal) {
    this.config = config
    this.uPrefabLodScale = uniform(1).setName('uPrefabLodScale').setGroup(renderGroup)
    this.uTreeLodScale = uniform(1).setName('uTreeLodScale').setGroup(renderGroup)
    const chunked = config.chunks?.enabled
    this.size = chunked ? config.chunks.size : config.terrain.width
    const slots = chunked ? (2 * config.chunks.windowRadius + 1) ** 2 : 1
    this.group = new THREE.Group()
    this.group.name = 'LevelPrefabs'
    this.states = Array.from({ length: slots }, () => new THREE.Vector4(0, 0, 0, 0))
    this.origins = this.states.map(() => new THREE.Vector4(0, 0, 0, 0))
    this.stateNode = uniformArray(this.states)
    this.originNode = uniformArray(this.origins)
    this.radii = {}
    const colors = [], offsets = new Map()
    for (const [key, { geometry, entry }] of prototypes) {
      const { min, max } = geometry.boundingBox
      this.radii[key] = Math.hypot(Math.max(Math.abs(min.x), Math.abs(max.x)), Math.max(Math.abs(min.z), Math.abs(max.z)))
      offsets.set(key, colors.length)
      for (const hex of entry.instanceColors?.palette ?? ['#ffffff']) colors.push(new THREE.Color(hex))
    }
    const palette = uniformArray(colors.length ? colors : [new THREE.Color()])
    this.plan = compilePlacement(config, biome, this.radii)
    this.materials = new Map()
    this.pools = this.plan.keys.map(key => {
      const prototype = prototypes.get(key)
      if (!prototype) return null
      const { geometry: baked, entry, transparent = false } = prototype
      if (!this.materials.has(transparent)) {
        const printMap = prototypes.get('skullModel')?.printMap
        this.materials.set(transparent, makeMaterial(this, biome, palette, reveal, transparent, printMap))
      }
      const geometry = new THREE.InstancedBufferGeometry()
      geometry.index = baked.index
      for (const [name, attr] of Object.entries(baked.attributes)) geometry.setAttribute(name, attr)
      // Upper bound: up to five members per coarse seed, including the border.
      const rows = Math.ceil((this.size + 6) / 5) + 1
      const cols = chunked ? rows : Math.ceil((config.terrain.depth + 6) / 5) + 1
      const attr = new THREE.InstancedBufferAttribute(new Uint32Array(slots * rows * cols * 5 * 4), 4)
      attr.name = `PrefabRecord:${key}`
      // Upload on slot edits only; DynamicDrawUsage forces a write every frame.
      geometry.setAttribute('prefabRecord', attr)
      geometry.instanceCount = 0
      const mesh = new THREE.Mesh(geometry, this.materials.get(transparent))
      mesh.name = `Prefab:${key}`
      mesh.userData.paletteOffset = offsets.get(key)
      mesh.userData.isTreePool = entry.category === 'tree'
      mesh.castShadow = shouldCastPrefabShadow(entry)
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      this.group.add(mesh)
      return { mesh, attr, counts: new Uint32Array(slots), tree: mesh.userData.isTreePool }
    })
    this.syncVisibility()
  }

  syncVisibility() {
    for (const p of this.pools) {
      if (!p) continue
      const enabled = p.tree ? this.config.placement.enableTrees : this.config.placement.enablePrefabs
      const scale = p.tree ? this.uTreeLodScale : this.uPrefabLodScale
      p.mesh.visible = enabled !== false && scale.value > 0
    }
  }

  fillGroundCover(slot, terrainMap) {
    const trees = []
    for (const p of this.pools) {
      if (!p?.tree || !p.counts[slot]) continue
      const start = slotStart(p.counts, slot)
      trees.push(p.attr.array.subarray(start * 4, (start + p.counts[slot]) * 4))
    }
    const streams = placeGroundCover(this.plan, terrainMap.placementMap ?? terrainMap, slot, trees)
    this.setSlot(slot, streams, { preserveTrees: true })
  }

  setSlot(slot, streams, { preserveTrees = false } = {}) {
    for (let i = 0; i < this.pools.length; i++) {
      const p = this.pools[i]
      if (!p || (preserveTrees && p.tree)) continue
      const words = streams?.[i], next = (words?.length ?? 0) / 4
      const old = p.counts[slot]
      if (!old && !next) continue
      const start = slotStart(p.counts, slot)
      const geometry = p.mesh.geometry
      const total = geometry.instanceCount
      const end = total + next - old
      const array = p.attr.array
      if (next !== old && total > start + old)
        array.set(array.subarray((start + old) * 4, total * 4), (start + next) * 4)
      if (next) array.set(words, start * 4)
      geometry.instanceCount = end
      p.counts[slot] = next
      const dirtyEnd = next === old ? start + next : end
      if (dirtyEnd > start) {
        // A hidden category may go many frames without an upload. Bound the
        // pending range list and merge releases/promotions in the same frame.
        const pending = p.attr.updateRanges[0]
        if (pending) {
          const from = Math.min(pending.start, start * 4)
          pending.count = Math.max(dirtyEnd * 4, pending.start + pending.count) - from
          pending.start = from
        }
        else p.attr.addUpdateRange(start * 4, (dirtyEnd - start) * 4)
        p.attr.needsUpdate = true
      }
    }
  }

  dispose() {
    for (const p of this.pools) p?.mesh.geometry.dispose()
    for (const mat of this.materials.values()) mat.dispose()
    this.group.removeFromParent()
  }
}
