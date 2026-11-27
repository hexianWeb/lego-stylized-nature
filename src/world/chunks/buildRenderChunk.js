import { writeBrickColors } from '../bricks/writeBrickColors.js'
import { placePrefabs } from '../prefabs/sparsePlacement.js'
import { surfaceWord } from './ChunkSurfaceGrid.js'

function batch(data, positions, stride, brick) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity]
  for (let i = 0; i < positions.length; i += stride) {
    for (let axis = 0; axis < 3; axis++) {
      min[axis] = Math.min(min[axis], positions[i + axis])
      max[axis] = Math.max(max[axis], positions[i + axis])
    }
  }
  for (let axis = 0; axis < 3; axis++) {
    min[axis] = data.length ? min[axis] + brick.min[axis] : 0
    max[axis] = data.length ? max[axis] + brick.max[axis] : 0
  }
  const center = min.map((v, i) => (v + max[i]) * 0.5)
  const radius = Math.hypot(max[0] - center[0], max[1] - center[1], max[2] - center[2])
  return { data, min, max, center, radius }
}

export function buildRenderChunk(builder, { origin, size, halo, slot, prefabDetail, brickBounds }) {
  const { config } = builder.plan
  const { cellSize, layerHeight, waterLevel } = config.terrain
  const started = performance.now()
  const map = builder.terrainGenerator.generateChunk({ origin, size, halo })
  const generated = performance.now()
  const placements = builder.layeredTerrainBuilder.buildPlacements(map)
  const placed = performance.now()
  const ao = builder.heightfieldAO.build(map, placements)
  const aoBuilt = performance.now()
  const coords = new Float32Array(placements.length * 4)
  const words = new Uint32Array(coords.buffer)
  const histogram = new Uint32Array(10)
  writeBrickColors(config, placements, origin, builder.colorResolver, ao, histogram, (i, color) => {
    const { x, y, z } = placements[i]
    coords[4 * i] = (x + 0.5) * cellSize
    coords[4 * i + 1] = y * layerHeight
    coords[4 * i + 2] = (z + 0.5) * cellSize
    words[4 * i + 3] = 0xff000000 | color.getHex()
  })
  const surface = new Int16Array(size * size)
  const hasWater = config.water?.enableWater !== false && !['volcano', 'desert'].includes(config.biomeId)
  const hasLava = config.biomeId === 'volcano'
  const water = [], lava = []
  for (let z = 0; z < size; z++) {
    for (let x = 0; x < size; x++) {
      const cell = map.getSurfaceCell(x + halo, z + halo)
      let layer = cell.height
      if (cell.isLava && hasLava) {
        layer = cell.lavaHeight ?? layer
        lava.push((x + 0.5) * cellSize, layer * layerHeight, (z + 0.5) * cellSize)
      }
      else if (cell.isWater && hasWater) {
        layer = waterLevel
        water.push((x + 0.5) * cellSize, layer * layerHeight, (z + 0.5) * cellSize)
      }
      surface[z * size + x] = surfaceWord(cell, layer)
    }
  }
  const detail = prefabDetail ?? config.placement?.prefabDetail ?? 'full'
  let placementCells
  if (detail === 'treesOnly') {
    const width = map.heightField.width
    placementCells = new Uint32Array(width * width)
    for (let z = 0; z < width; z++) {
      for (let x = 0; x < width; x++) {
        const c = map.getSurfaceCell(x, z)
        placementCells[z * width + x] = surfaceWord(c, c.height) | c.slope << 16
      }
    }
  }
  const liquidBatch = values => {
    const data = Float32Array.from(values)
    return batch(data, data, 3, brickBounds)
  }
  const result = {
    origin, size, halo, biomeId: config.biomeId, surface, placementCells, histogram,
    terrain: batch(words, coords, 4, brickBounds),
    water: hasWater ? liquidBatch(water) : null, lava: hasLava ? liquidBatch(lava) : null,
    prefabs: placePrefabs(builder.plan, map, slot, detail), prefabDetail: detail,
  }
  result.timings = { generationMs: generated - started, placementMs: placed - generated,
    aoMs: aoBuilt - placed, packMs: performance.now() - aoBuilt, workerMs: performance.now() - started }
  return result
}

export function renderChunkTransfer(packed) {
  return [packed.terrain.data, packed.water?.data, packed.lava?.data, packed.surface,
    packed.histogram, packed.placementCells, ...packed.prefabs].filter(Boolean).map(a => a.buffer)
}
