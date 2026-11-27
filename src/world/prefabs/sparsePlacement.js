import { hashString, random01 } from '../../utils/random.js'
import { canPlacePrefab, samplePlacementDensity } from './placementRules.js'
import { levelVariants } from './levelPrototypes.js'

const LARGE_PROPS = new Set(['desertCactusSmall', 'skull', 'iceCluster'])
const SMALL_CLUSTERS = new Set(['volcanoRock', 'commonRock', 'deadBush', 'waterBubble'])
// Lists contain different cells only, all inside the disk. A cluster walks a
// rotated segment of one list instead of retrying duplicate random offsets.
const disks = [1, 2, 3].map(radius => {
  const offsets = []
  for (let z = -radius; z <= radius; z++)
    for (let x = -radius; x <= radius; x++)
      if ((x || z) && x * x + z * z <= radius * radius) offsets.push([x, z])
  return offsets
})

// A rolling window has exactly one coordinate of each residue pair, including
// at negative coordinates. Workers can encode its slot before main-thread upload.
export function poolSlot(coord, windowRadius) {
  const side = 2 * windowRadius + 1
  if (side * side > 16) throw new RangeError('Prefab layout supports at most 16 slots')
  const mod = n => ((n % side) + side) % side
  return mod(coord.z) * side + mod(coord.x)
}

export function compilePlacement(config, biome, radii = {}) {
  const rules = new Map()
  const keys = new Map()
  function poolIndex(key) {
    if (!keys.has(key)) keys.set(key, keys.size)
    return keys.get(key)
  }
  for (const { rule, entry, variant, weight, key, index } of levelVariants(biome)) {
    if (!rules.has(rule.id)) rules.set(rule.id, {
      ...rule, entry, variants: [], total: 0, salt: config.seed + hashString(rule.id),
      patchSalt: config.seed + hashString(`${rule.id}:patch`),
      paletteSize: entry.instanceColors?.palette.length ?? 1,
    })
    const compiled = rules.get(rule.id)
    compiled.total += weight
    const scale = variant.params?.scale ?? 1
    compiled.variants.push({
      index: poolIndex(key), weightEnd: compiled.total, scaleIndex: Number(scale === 0.75),
      extra: rule.id === 'volcanoRock' && index === 0 ? poolIndex('crystals') : -1,
      radius: (radii[key] ?? 0) * scale / config.terrain.cellSize,
    })
  }
  const large = [], small = []
  for (const rule of rules.values()) {
    if (rule.entry.category === 'tree' || LARGE_PROPS.has(rule.id)) large.push(rule)
    else small.push(rule)
  }
  const maxRadius = Math.max(0, ...large.flatMap(r => r.variants.map(v => v.radius)))
  return { config, large, small, keys: [...keys.keys()], largeStep: Math.max(5, 2 * Math.ceil(maxRadius) + 1) }
}

function variantAt(rule, x, z) {
  const roll = random01(x, z, rule.salt + 17) * rule.total
  for (const v of rule.variants) if (roll < v.weightEnd) return v
  return rule.variants.at(-1)
}

function placementWriter(plan, map, slot) {
  const { config } = plan
  const { halo, origin, heightField } = map
  const width = heightField.width - 2 * halo, depth = heightField.depth - 2 * halo
  if (width * depth > 16384) throw new RangeError('Prefab cell index exceeds 14 bits')
  const occupied = new Uint8Array(width * depth)
  const streams = plan.keys.map(() => ({ words: new Uint32Array(64), length: 0 }))
  const scratch = new Float32Array(4), bits = new Uint32Array(scratch.buffer)
  const { cellSize, layerHeight, waterLevel } = config.terrain
  const step = config.placement?.rotationStep ?? Math.PI / 2
  const biomeCell = map.getBiomeCell(0, 0)
  function surface(x, z) {
    return map.getSurfaceCell(x - origin.x + halo, z - origin.z + halo)
  }
  function eligible(rule, cell) {
    return cell && canPlacePrefab(rule, rule.entry, biomeCell, cell, waterLevel)
  }
  function append(index) {
    const stream = streams[index]
    if (stream.length === stream.words.length) {
      const grown = new Uint32Array(stream.length * 2)
      grown.set(stream.words)
      stream.words = grown
    }
    stream.words.set(bits, stream.length)
    stream.length += 4
  }
  function emit(rule, variant, x, z, palette) {
    const lx = x - origin.x, lz = z - origin.z
    if (lx < 0 || lz < 0 || lx >= width || lz >= depth) return
    const index = lz * width + lx
    const cell = surface(x, z)
    if (occupied[index] || !eligible(rule, cell)) return
    occupied[index] = 1
    const angle = rule.entry.randomRotation ? Math.round(random01(x, z, config.seed + 17) * 2 * Math.PI / step) * step : 0
    scratch[0] = (lx + 0.5) * cellSize
    scratch[1] = ((cell.isWater ? waterLevel : cell.height) + 1) * layerHeight
    scratch[2] = (lz + 0.5) * cellSize
    bits[3] = (Math.round(angle * 8 / Math.PI) & 15) | variant.scaleIndex << 4 | palette << 6 | slot << 9 | index << 13
    append(variant.index)
    if (variant.extra >= 0) append(variant.extra)
  }
  function scan(step, haloRadius, visit) {
    for (let gz = Math.floor((origin.z - haloRadius) / step); gz <= Math.floor((origin.z + depth - 1 + haloRadius) / step); gz++)
      for (let gx = Math.floor((origin.x - haloRadius) / step); gx <= Math.floor((origin.x + width - 1 + haloRadius) / step); gx++)
        visit(gx, gz)
  }
  return {
    scan, emit, eligible, surface, origin, width, depth, occupied,
    finish: () => streams.map(({ words, length }) => words.slice(0, length)),
  }
}

function placeLarge(plan, writer, trees) {
  const { large, largeStep, config } = plan
  if (!large.some(rule => (rule.entry.category === 'tree') === trees)) return
  const { scan, emit } = writer
  scan(largeStep, 0, (gx, gz) => {
    // Each crown's swept disk fits wholly inside its own coarse cell.
    for (const rule of large) {
      const v = variantAt(rule, gx, gz)
      const pad = Math.ceil(v.radius)
      const span = Math.max(1, largeStep - 2 * pad)
      const x = largeStep * gx + pad + Math.min(span - 1, Math.floor(random01(gx, gz, rule.salt + 3) * span))
      const z = largeStep * gz + pad + Math.min(span - 1, Math.floor(random01(gx, gz, rule.salt + 4) * span))
      // Choose the coarse cell's owner before clipping or checking its terrain:
      // both sides of a seam must reserve it for the same candidate.
      if (random01(gx, gz, rule.salt) >= samplePlacementDensity(rule, x, z, config.seed) * largeStep ** 2) continue
      // Both passes elect the same owner in mixed coarse cells (pine/ice).
      // Only its pass samples the surface and writes the instance.
      if ((rule.entry.category === 'tree') === trees) emit(rule, v, x, z, 0)
      break
    }
  })
}

function placeTrees(plan, writer) {
  placeLarge(plan, writer, true)
}

function placeGround(plan, writer) {
  const { small, config } = plan
  const { scan, surface, eligible, emit, origin, width, depth } = writer
  placeLarge(plan, writer, false)
  scan(5, 3, (gx, gz) => {
    for (const rule of small) {
      const salt = rule.salt
      const x = gx * 5 + Math.min(4, Math.floor(random01(gx, gz, salt + 1) * 5))
      const z = gz * 5 + Math.min(4, Math.floor(random01(gx, gz, salt + 2) * 5))
      if (x < origin.x - 3 || z < origin.z - 3 || x >= origin.x + width + 3 || z >= origin.z + depth + 3) continue
      const few = SMALL_CLUSTERS.has(rule.id)
      if (random01(gx, gz, salt) >= samplePlacementDensity(rule, x, z, config.seed) * 25 / (few ? 2 : 3.5) || !eligible(rule, surface(x, z))) continue
      const members = (few ? 1 : 2) + Math.min(few ? 2 : 3, Math.floor(random01(gx, gz, salt + 3) * (few ? 3 : 4)))
      const color = Math.min(rule.paletteSize - 1, Math.floor(random01(x, z, salt + 4) * rule.paletteSize))
      const offsets = disks[Math.min(2, Math.floor(random01(gx, gz, salt + 10) * 3))]
      const start = Math.floor(random01(gx, gz, salt + 20) * offsets.length)
      for (let i = 0; i < members; i++) {
        const offset = offsets[(start + i) % offsets.length]
        const mx = i ? x + offset[0] : x
        const mz = i ? z + offset[1] : z
        const mixed = i && random01(mx, mz, salt + 5) < 0.12
        emit(rule, variantAt(rule, mx, mz), mx, mz, mixed ? (color + 1) % rule.paletteSize : color)
      }
    }
  })
}

// Rebuild just the non-tree streams against an already loaded map. Reserve
// tree anchors from their existing slot slices; no terrain or tree rebuild.
export function placeGroundCover(plan, map, slot, treeStreams) {
  const writer = placementWriter(plan, map, slot)
  for (const words of treeStreams) {
    for (let i = 3; i < words.length; i += 4) writer.occupied[(words[i] >>> 13) & 0x3fff] = 1
  }
  placeGround(plan, writer)
  return writer.finish()
}

export function placePrefabs(plan, map, slot, prefabDetail = plan.config.placement?.prefabDetail ?? 'full') {
  if (prefabDetail === 'none') return plan.keys.map(() => new Uint32Array(0))
  if (prefabDetail !== 'full' && prefabDetail !== 'treesOnly')
    throw new RangeError(`Unknown prefabDetail: ${prefabDetail}`)
  const writer = placementWriter(plan, map, slot)
  placeTrees(plan, writer)
  if (prefabDetail === 'full') placeGround(plan, writer)
  return writer.finish()
}
