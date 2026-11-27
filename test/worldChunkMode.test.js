import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three/webgpu'
import World from '../src/world/world.js'

function createExperience() {
  return {
    scene: new THREE.Group(),
    resources: {
      items: {
        brick2x2Model: new THREE.Group(),
        waterNoiseTexture: null
      }
    },
    worldCamera: {
      instance: {
        isOrthographicCamera: true,
        left: -10,
        right: 10,
        top: 10,
        bottom: -10,
        zoom: 1,
        position: { x: 12.8, z: 12.8 }
      },
      lookAtTarget: null,
      lookAt(target) {
        this.lookAtTarget = target.clone()
      }
    },
    environment: {
      shadowConfig: null,
      configureShadows(config) {
        this.shadowConfig = config
      }
    }
  }
}

test('flight clearance samples brick tops, liquids and negative chunks without mistaking a streaming gap for ground', () => {
  const world = new World(createExperience())
  world.config = { terrain: { layerHeight: 0.1, cellSize: 0.2, waterLevel: 3 }, chunks: { size: 4 } }
  world.brickGeometry = { boundingBox: { max: { y: 0.12 } } }
  const map = {
    origin: { x: -4, z: 0 }, halo: 1, heightField: { width: 6, depth: 6 },
    getSurfaceCell(col, row) {
      assert.equal(row, 2)
      return [null, { height: 7 }, { height: 0, isWater: true }, { height: 3, isLava: true, lavaHeight: 5 }][col]
    },
  }
  world.terrainChunkManager = { activeSlots: new Map([['-1:0', { terrainMap: map }]]) }
  assert.ok(Math.abs(world.sampleSurface(-0.79, 0.21) - 0.82) < 1e-9)
  assert.ok(Math.abs(world.sampleSurface(-0.59, 0.21) - 0.42) < 1e-9)
  assert.ok(Math.abs(world.sampleSurface(-0.39, 0.21) - 0.62) < 1e-9)
  assert.equal(world.sampleSurface(0.01, 0.21), null)
  world.terrainChunkManager = null
  world.terrainMap = map
  assert.ok(Math.abs(world.sampleSurface(-0.79, 0.21) - 0.82) < 1e-9)
  assert.equal(world.sampleSurface(0, 0.21), null)
})

test('chunk mode regenerate skips full terrain generation', () => {
  const world = new World(createExperience())
  let generatedFullMap = false

  world.brickGeometry = new THREE.BoxGeometry(0.2, 0.095, 0.2)
  world.biomeRegistry = { get: () => ({ lava: {} }) }
  world.terrainGenerator = {
    generate() {
      generatedFullMap = true
      return {}
    },
    generateChunk({ origin, size, halo }) {
      return { origin, visibleSize: size, halo }
    }
  }
  world.layeredTerrainBuilder = {
    buildPlacements() {
      return []
    }
  }
  world.brickColorResolver = {}
  world.playerAircraft = {
    enabled: true,
    state: { position: { x: 12.8, z: 12.8 } },
    group: new THREE.Group()
  }
  world.terrainChunkManager = {
    bootstrapped: false,
    refreshed: false,
    bootstrap(x, z, camera) {
      this.bootstrapped = { x, z, camera }
    },
    refreshAOPreview() {
      this.refreshed = true
    },
    getDebugMaterials() {
      return { legoMaterial: null, waterMaterial: null }
    }
  }

  world.regenerate()

  assert.equal(generatedFullMap, false)
  assert.equal(world.terrainBrickRenderer, null)
  assert.deepEqual(
    { x: world.terrainChunkManager.bootstrapped.x, z: world.terrainChunkManager.bootstrapped.z },
    { x: 12.8, z: 12.8 }
  )
  assert.ok(world.experience.environment.shadowConfig)
})

for (const chunkMode of [true, false]) {
  test(`World.build uses one material owner in ${chunkMode ? 'chunk' : 'full map'} mode`, () => {
    const experience = createExperience()
    const sourceGeometry = new THREE.BoxGeometry(0.2, 0.095, 0.2)
    const scene = new THREE.Group()
    scene.add(new THREE.Mesh(sourceGeometry, new THREE.MeshBasicMaterial()))
    experience.resources.items.brick2x2Model = { scene }
    const world = new World(experience)
    world.config = structuredClone(world.config)
    Object.assign(world.config.terrain, { width: 8, depth: 8 })
    Object.assign(world.config.chunks, { enabled: chunkMode, size: 4 })
    world.config.player.aircraft.enabled = false
    world.build()
    if (chunkMode) {
      assert.equal(world.terrainBrickRenderer, null)
      const slots = world.terrainChunkManager.slots
      assert.equal(new Set(slots.map((slot) => slot.terrainRenderer.material)).size, 1)
      assert.ok(slots.every((slot) => slot.waterRenderer.material === world.materials.waterMaterial))
      assert.ok(slots.every(slot => slot.lavaRenderer === null))
      assert.equal(world.materials.lavaMaterial, null)
    } else {
      assert.equal(world.terrainChunkManager, null)
      assert.equal(world.terrainBrickRenderer.material, world.materials.legoMaterial)
      assert.equal(world.waterBrickRenderer.material, world.materials.waterMaterial)
    }
    const childCount = world.children.length
    world.build()
    assert.equal(world.children.length, childCount)
    let clonedDisposed = 0
    let sourceDisposed = 0
    world.brickGeometry.addEventListener('dispose', () => clonedDisposed++)
    sourceGeometry.addEventListener('dispose', () => sourceDisposed++)
    world.dispose()
    world.dispose()
    assert.equal(clonedDisposed, 1)
    assert.equal(sourceDisposed, 0)
    sourceGeometry.dispose()
  })
}

test('World forwards frame delta to chunk animation and advances it even when the player is disabled', () => {
  const experience = createExperience()
  experience.time = { getDelta: () => 0.025 }
  const world = new World(experience)
  const updates = []
  const transitionUpdates = []
  world.playerAircraft = { enabled: true, state: { position: { x: 1, z: 2 } } }
  world.terrainChunkManager = {
    update(...args) { updates.push(args) },
    updateTransitions(delta) { transitionUpdates.push(delta) },
  }
  world.update()
  assert.deepEqual(updates, [[1, 2, experience.worldCamera.instance, 0.025]])

  world.playerAircraft.enabled = false
  world.update()
  assert.deepEqual(transitionUpdates, [0.025])
  assert.equal(updates.length, 1)
})
