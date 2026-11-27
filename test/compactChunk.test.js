import assert from 'node:assert/strict'
import test from 'node:test'
import { Box3, BoxGeometry, Color, MeshBasicMaterial, Vector3 } from 'three/webgpu'
import { worldConfig } from '../src/world/WorldConfig.js'
import { buildRenderChunk, renderChunkTransfer } from '../src/world/chunks/buildRenderChunk.js'
import { createChunkBuilder } from '../src/world/chunks/chunkBuildData.js'
import ChunkSurfaceGrid from '../src/world/chunks/ChunkSurfaceGrid.js'
import CompactBrickRenderer from '../src/world/bricks/CompactBrickRenderer.js'
import { placePrefabs, placeGroundCover } from '../src/world/prefabs/sparsePlacement.js'

const bounds = { min: [-0.1, 0, -0.1], max: [0.1, 0.12, 0.1] }

test('a recycled liquid slot can turn water off and on while retaining its active brick LOD', t => {
  const full = new BoxGeometry(), simplified = new BoxGeometry(), material = new MeshBasicMaterial()
  const renderer = new CompactBrickRenderer('water', worldConfig, full, material)
  t.after(() => { renderer.dispose(); full.dispose(); simplified.dispose(); material.dispose() })
  const data = { ...bounds, center: [0, 0.06, 0], radius: 0.2, data: new Float32Array([0, 0, 0]) }
  renderer.install(data)
  const mesh = renderer.mesh
  mesh.setBrickLOD(simplified)
  const wrapper = mesh.geometry
  renderer.install(null)
  assert.equal(mesh.visible, false)
  assert.equal(wrapper.instanceCount, 0)
  renderer.install(data)
  assert.equal(mesh.visible, true)
  assert.equal(mesh.geometry, wrapper)
  assert.equal(wrapper.instanceCount, 1)
})

for (const [biomeId, preview] of [['autumnForest', 'final'], ['volcano', 'noise'], ['snowForest', 'ao']]) {
  test(`${biomeId}: transferred bricks, preview colors, bounds and top layers agree with the source map`, () => {
    const config = structuredClone(worldConfig)
    config.biomeId = biomeId
    config.terrain.color.preview = preview === 'noise' ? 'noise' : 'final'
    config.terrain.ao.previewGrayscale = preview === 'ao'
    const builder = createChunkBuilder(config)
    const job = { origin: { x: -72, z: 0 }, size: 72, halo: 8, slot: 2, brickBounds: bounds, prefabDetail: 'treesOnly' }
    const packed = buildRenderChunk(builder, job)
    const data = structuredClone(packed, { transfer: renderChunkTransfer(packed) })
    assert.equal(packed.terrain.data.byteLength, 0)
    const grid = new ChunkSurfaceGrid(data)
    const map = builder.terrainGenerator.generateChunk(job)
    const placements = builder.layeredTerrainBuilder.buildPlacements(map)
    const ao = builder.heightfieldAO.build(map, placements)
    assert.equal(data.terrain.data.byteLength, placements.length * 16)
    assert.equal(grid.words.byteLength, job.size ** 2 * 2)
    const xyz = new Float32Array(data.terrain.data.buffer)
    const box = new Box3(new Vector3(...data.terrain.min), new Vector3(...data.terrain.max))
    const color = new Color(), point = new Vector3()
    for (let i = 0; i < placements.length; i++) {
      const p = placements[i]
      point.fromArray(xyz, i * 4)
      assert.ok(box.containsPoint(point))
      assert.ok(Math.abs(point.y - p.y * config.terrain.layerHeight) < 1e-5)
      const sample = { ...p, x: job.origin.x + p.x, z: job.origin.z + p.z }
      if (preview === 'ao') color.setScalar(ao.get(i))
      else if (preview === 'noise') color.setScalar(builder.colorResolver.sampleTone(sample))
      else builder.colorResolver.resolveColor(sample, color).multiplyScalar(ao.get(i))
      assert.equal(data.terrain.data[i * 4 + 3] & 0xffffff, color.getHex())
    }
    let water = 0, lava = 0
    for (let z = 0; z < job.size; z++) {
      for (let x = 0; x < job.size; x++) {
        const cell = map.getSurfaceCell(x + job.halo, z + job.halo)
        if (cell.isWater && biomeId !== 'volcano') water++
        if (cell.isLava) lava++
        const layer = cell.isLava ? cell.lavaHeight : cell.isWater && biomeId !== 'volcano' ? config.terrain.waterLevel : cell.height
        assert.equal(grid.getHeight(x, z), layer)
      }
    }
    assert.equal(data.water?.data.byteLength ?? 0, water * 12)
    assert.equal(data.lava?.data.byteLength ?? 0, lava * 12)
    const full = placePrefabs(builder.plan, map, job.slot, 'full')
    const ground = placeGroundCover(builder.plan, grid.placementMap, job.slot, data.prefabs)
    for (let i = 0; i < full.length; i++) assert.deepEqual(data.prefabs[i].length ? data.prefabs[i] : ground[i], full[i])
  })
}
