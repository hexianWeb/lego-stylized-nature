import assert from 'node:assert/strict'
import test from 'node:test'
import { worldConfig } from '../src/world/WorldConfig.js'
import BiomeRegistry from '../src/world/biomes/BiomeRegistry.js'
import { createReveal } from '../src/world/chunks/chunkReveal.js'
import PrefabRegistry from '../src/world/prefabs/PrefabRegistry.js'
import PrefabPool from '../src/world/prefabs/PrefabPool.js'
import { placePrefabs } from '../src/world/prefabs/sparsePlacement.js'
import { buildPackedChunk, createChunkBuilder, unpackChunkBuild } from '../src/world/chunks/chunkBuildData.js'
import ChunkBuildWorkerPool from '../src/world/chunks/ChunkBuildWorkerPool.js'

test('volcano uses two persistent compact pools and compacts dirty suffixes losslessly', t => {
  const config = structuredClone(worldConfig)
  const biome = new BiomeRegistry().get('volcano')
  const registry = new PrefabRegistry({ items: {} })
  const pool = new PrefabPool(config, biome, registry.bakeLevel(biome), createReveal(config))
  t.after(() => { pool.dispose(); registry.dispose() })
  const [rock, crystals] = pool.pools
  assert.equal(pool.group.children.length, 2)
  assert.equal(rock.mesh.instanceMatrix, undefined)
  assert.equal(crystals.mesh.material.transparent, true)
  const words = (n, value) => new Uint32Array(n * 4).fill(value)
  pool.setSlot(4, [words(3, 4), words(1, 4)])
  pool.setSlot(2, [words(2, 2), words(1, 2)])
  rock.attr.clearUpdateRanges()
  pool.setSlot(3, [words(1, 3), words(0, 0)])
  assert.deepEqual(rock.attr.updateRanges, [{ start: 8, count: 16 }])
  pool.setSlot(2, null)
  assert.equal(rock.mesh.geometry.instanceCount, 4)
  assert.equal(crystals.mesh.geometry.instanceCount, 1)
  assert.deepEqual([...rock.attr.array.subarray(0, 16)], [...words(1, 3), ...words(3, 4)])
})

test('single-slot complete map keeps high cell index bits and world-cell alignment', () => {
  const config = structuredClone(worldConfig)
  config.biomeId = 'meadow'
  const builder = createChunkBuilder(config)
  const map = builder.terrainGenerator.generate()
  let high = false
  for (const stream of placePrefabs(builder.plan, map, 0)) {
    const xyz = new Float32Array(stream.buffer)
    for (let i = 0; i < stream.length; i += 4) {
      const index = stream[i + 3] >>> 13
      assert.equal(index, Math.floor(xyz[i + 2] / config.terrain.cellSize) * 128 + Math.floor(xyz[i] / config.terrain.cellSize))
      high ||= index > 8191
    }
  }
  assert.ok(high)
})

test('rotated snow crowns stay inside their coarse cells across a negative chunk seam', t => {
  const config = structuredClone(worldConfig)
  config.biomeId = 'snowForest'
  const registry = new PrefabRegistry({ items: {} })
  const biome = new BiomeRegistry().get(config.biomeId)
  const pool = new PrefabPool(config, biome, registry.bakeLevel(biome), createReveal(config))
  t.after(() => { pool.dispose(); registry.dispose() })
  const builder = createChunkBuilder({ ...config, prefabRadii: pool.radii })
  const crowns = []
  for (const x of [-72, 0]) {
    const map = builder.terrainGenerator.generateChunk({ origin: { x, z: 0 }, size: 72, halo: 8 })
    const records = placePrefabs(builder.plan, map, 0)[builder.plan.keys.indexOf('snowPine')]
    const xyz = new Float32Array(records.buffer)
    for (let i = 0; i < records.length; i += 4) {
      const radius = pool.radii.snowPine * (records[i + 3] & 16 ? 0.75 : 1)
      crowns.push([xyz[i] + x * config.terrain.cellSize, xyz[i + 2], radius])
    }
  }
  assert.ok(crowns.length > 1)
  for (let i = 0; i < crowns.length; i++) {
    const [x, z, radius] = crowns[i]
    for (const [nx, nz, other] of crowns.slice(i + 1))
      assert.ok(Math.hypot(nx - x, nz - z) >= radius + other)
  }
})

test('worker detail modes and a slot-only ground refill match full placement at chunk size 128', t => {
  const config = structuredClone(worldConfig)
  config.biomeId = 'snowForest'
  config.chunks.size = 128
  const registry = new PrefabRegistry({ items: {} })
  const biome = new BiomeRegistry().get(config.biomeId)
  const pool = new PrefabPool(config, biome, registry.bakeLevel(biome), createReveal(config))
  t.after(() => { pool.dispose(); registry.dispose() })
  const builder = createChunkBuilder({ ...config, prefabRadii: pool.radii })
  const job = { origin: { x: -128, z: 0 }, size: 128, halo: 8, slot: 2 }
  const treesOnly = buildPackedChunk(builder, { ...job, prefabDetail: 'treesOnly' })
  const { terrainMap } = unpackChunkBuild(treesOnly)
  const full = placePrefabs(builder.plan, terrainMap, job.slot)
  const pine = pool.plan.keys.indexOf('snowPine')
  const ice = pool.plan.keys.indexOf('iceCluster')
  assert.ok(full[pine].length && full[ice].length)
  assert.deepEqual(treesOnly.prefabs[pine], full[pine])
  assert.ok(treesOnly.prefabs.every((words, i) => i === pine || words.length === 0))
  assert.ok(placePrefabs(builder.plan, terrainMap, job.slot, 'none').every(words => words.length === 0))
  assert.equal(pool.uTreeLodScale.value, 1)
  assert.equal(pool.uPrefabLodScale.value, 1)

  // Keep a preceding tree slice so the refill cannot assume a zero offset.
  pool.setSlot(0, treesOnly.prefabs)
  pool.setSlot(job.slot, treesOnly.prefabs)
  const treeVersion = pool.pools[pine].attr.version
  pool.fillGroundCover(job.slot, terrainMap)
  assert.equal(pool.pools[pine].attr.version, treeVersion)
  for (const [i, p] of pool.pools.entries()) {
    if (!p) continue
    const offset = p.counts[0] * 4
    const words = p.attr.array.subarray(offset, offset + p.counts[job.slot] * 4)
    assert.deepEqual(words, full[i])
  }
})

test('worker submission and idle-worker failures reach the synchronous fallback', () => {
  const pool = new ChunkBuildWorkerPool({
    count: 1,
    createWorker: () => ({
      postMessage() { throw new Error('Worker unavailable') },
      terminate() {},
    }),
  })
  const errors = []
  const receive = (packed, error) => {
    assert.equal(packed, null)
    errors.push(String(error))
  }
  pool.run({}, receive)
  assert.match(errors[0], /Worker unavailable/)
  pool.workers[0].onerror({ message: 'Worker failed while idle' })
  assert.ok(pool.hasIdleWorker())
  pool.run({}, receive)
  assert.equal(errors[1], 'Worker failed while idle')
  pool.terminate()
})
