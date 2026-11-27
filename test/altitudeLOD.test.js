import assert from 'node:assert/strict'
import test from 'node:test'
import { BoxGeometry, Group } from 'three/webgpu'
import { worldConfig } from '../src/world/WorldConfig.js'
import WorldMaterials from '../src/world/WorldMaterials.js'
import AltitudeLOD from '../src/world/chunks/AltitudeLOD.js'
import ChunkManager from '../src/world/chunks/ChunkManager.js'
import VoxelTerrainPlaceholder from '../src/world/chunks/VoxelTerrainPlaceholder.js'
import { createChunkBuilder } from '../src/world/chunks/chunkBuildData.js'
import { buildRenderChunk } from '../src/world/chunks/buildRenderChunk.js'
import PrefabPool from '../src/world/prefabs/PrefabPool.js'
import World from '../src/world/world.js'

test('a reversal inside a fade holds its current scale until the return threshold', () => {
  const lod = new AltitudeLOD(worldConfig.chunks.altitudeLOD)
  lod.update(17, 3)
  const partial = lod.groundScale
  assert.ok(partial > 0 && partial < 1)
  lod.update(16.5, -2)
  assert.equal(lod.groundScale, partial)
  lod.update(18.1, 2)
  lod.update(17, -1)
  assert.equal(lod.level, 1)
  assert.equal(lod.groundScale, 0)
  lod.update(72, 10)
  assert.equal(lod.level, 2)
  assert.ok(lod.suspended)
  lod.update(43, -8)
  assert.equal(lod.level, 2)
  assert.ok(!lod.suspended)
  assert.equal(lod.treeScale, 0)
  lod.update(5.5, -8)
  assert.equal(lod.level, 0)
  assert.equal(lod.groundScale, 1)
  assert.equal(lod.treeScale, 1)
})

test('pending-chunk clearance matches the water and dry tops and never underestimates a lava pool', t => {
  for (const biomeId of ['wetland', 'desert', 'volcano']) {
    const config = structuredClone(worldConfig)
    config.biomeId = biomeId
    const builder = createChunkBuilder(config)
    const placeholder = new VoxelTerrainPlaceholder({ config, parentGroup: new Group() })
    t.after(() => placeholder.dispose())
    const world = Object.create(World.prototype)
    world.config = config
    world.brickGeometry = { boundingBox: { max: { y: 0.12 } } }
    world.terrainChunkManager = { activeSlots: new Map(), terrainPlaceholder: placeholder }
    const origin = { x: -72, z: 0 }
    const map = builder.terrainGenerator.generateChunk({ origin, size: 72, halo: 8 })
    for (let row = 0; row < 72; row += 3) {
      for (let col = 0; col < 72; col += 3) {
        const x = (origin.x + col + 0.5) * config.terrain.cellSize
        const z = (origin.z + row + 0.5) * config.terrain.cellSize
        const cell = map.getSurfaceCell(8 + col, 8 + row)
        const height = cell.isLava ? cell.lavaHeight
          : cell.isWater && biomeId !== 'volcano' ? config.terrain.waterLevel : cell.height
        const fine = height * config.terrain.layerHeight + 0.12
        const coarse = world.sampleSurface(x, z)
        if (cell.isLava) assert.ok(coarse >= fine)
        else assert.equal(coarse, fine)
      }
    }
  }
})

test('high cover survives overdue worker results, negative chunk crossings and a fast descent', t => {
  const config = structuredClone(worldConfig)
  config.chunks.size = 24
  config.chunks.clouds.enabled = false
  config.chunks.placeholder.midground = null
  const builder = createChunkBuilder(config)
  const geometry = new BoxGeometry(0.2, 0.095, 0.2)
  const materials = new WorldMaterials({ config })
  const biome = builder.terrainGenerator.biomeRegistry.get(config.biomeId)
  const pool = new PrefabPool(config, biome, new Map(), materials.reveal)
  const jobs = []
  const manager = new ChunkManager({
    config, terrainGenerator: builder.terrainGenerator, layeredTerrainBuilder: builder.layeredTerrainBuilder,
    brickColorResolver: builder.colorResolver, brickGeometry: geometry, materials, parentGroup: new Group(),
    prefabPool: pool, buildWorkers: {
      hasIdleWorker: () => jobs.length < 2,
      run: (job, done) => jobs.push({ job, done }),
      terminate: () => {},
    },
  })
  t.after(() => { manager.dispose(); pool.dispose(); materials.dispose(); geometry.dispose() })
  function complete() {
    for (const { job, done } of jobs.splice(0)) done(buildRenderChunk(builder, job))
  }
  manager.bootstrap(0, 0)
  assert.equal(jobs[0].job.prefabDetail, 'full')
  manager.setAltitude(72, 0)
  complete()
  manager.update(-80, 0)
  assert.equal(manager.buildTimings.builds, 0)
  assert.equal(jobs.length, 0)
  const high = manager.terrainPlaceholder
  assert.equal(high.cache.size, 121)
  for (const chunk of high.cache.values()) {
    assert.equal(chunk.mode, 'covered')
    assert.ok(high.mesh.instanceMatrix.array[chunk.start * 16] > 0)
  }
  const centerX = manager.centerCoord.x
  manager.setAltitude(41, -9)
  manager.update(-80, 0)
  assert.equal(jobs.length, 2)
  assert.ok(jobs.every(({ job }) => job.prefabDetail === 'treesOnly'))
  complete()
  manager.update(-80, 0)
  const slot = manager.activeSlots.get(`${centerX}:0`)
  assert.ok(slot)
  assert.equal(slot.group.visible, false)
  const heights = slot.terrainMap.words
  const builds = manager.buildTimings.builds
  manager.setAltitude(5.5, -9)
  manager.update(-80, 0)
  assert.equal(slot.group.visible, true)
  assert.equal(slot.prefabDetail, 'full')
  assert.equal(slot.terrainMap.words, heights)
  assert.equal(slot.terrainMap.placementMap, null)
  assert.ok(manager.buildTimings.builds <= builds + 1)
  assert.equal(high.expanded, false)

  // A worker that fails during re-entry must not leave its coordinates
  // permanently in flight, or fall back to unpacking the old object graph.
  const originalError = console.error
  try {
    console.error = () => {}
    jobs[0].done(null, 'injected worker failure')
  }
  finally {
    console.error = originalError
  }
  assert.equal(manager.buildWorkers, null)
  for (let i = 0; i < 10; i++) manager.update(-80, 0)
  assert.equal(manager.activeSlots.size, 9)
  for (const active of manager.activeSlots.values()) {
    assert.ok(active.terrainMap.words instanceof Int16Array)
    assert.equal(active.prefabDetail, 'full')
  }
})
