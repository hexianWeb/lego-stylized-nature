import * as THREE from 'three/webgpu'
import { createAOPanel } from '../debug/panels/AOPanel.js'
import { createBiomePanel } from '../debug/panels/BiomePanel.js'
import { createChunksPanel } from '../debug/panels/ChunksPanel.js'
import { createMaterialPanel } from '../debug/panels/MaterialPanel.js'
import { createPlacementPanel } from '../debug/panels/PlacementPanel.js'
import { createTerrainColorPanel } from '../debug/panels/TerrainColorPanel.js'
import { createTerrainPanel } from '../debug/panels/TerrainPanel.js'
import BiomeBlender from './biomes/BiomeBlender.js'
import BiomeMaskGenerator from './biomes/BiomeMaskGenerator.js'
import BiomeRegistry from './biomes/BiomeRegistry.js'
import BrickColorResolver from './bricks/BrickColorResolver.js'
import { extractBrickGeometry } from './bricks/BrickGeometry.js'
import BrickLOD from './bricks/BrickLOD.js'
import HeightfieldAO from './bricks/HeightfieldAO.js'
import LavaBrickRenderer from './bricks/LavaBrickRenderer.js'
import TerrainBrickRenderer from './bricks/TerrainBrickRenderer.js'
import { isTerrainPreview } from './bricks/terrainColorScheme.js'
import WaterBrickRenderer from './bricks/WaterBrickRenderer.js'
import ChunkBuildWorkerPool from './chunks/ChunkBuildWorkerPool.js'
import ChunkManager from './chunks/ChunkManager.js'
import ForestTrial, { forestTrialSpawn, getForestTrialConfig } from './levels/ForestTrial.js'
import PlayerAircraft from './player/PlayerAircraft.js'
import { createAircraftTrainingRange } from './player/aircraftTrainingRange.js'
import PrefabPool from './prefabs/PrefabPool.js'
import { placePrefabs, compilePlacement } from './prefabs/sparsePlacement.js'
import PrefabRegistry from './prefabs/PrefabRegistry.js'
import LayeredTerrainBuilder from './terrain/LayeredTerrainBuilder.js'
import TerrainGenerator from './terrain/TerrainGenerator.js'
import { worldConfig } from './WorldConfig.js'
import WorldMaterials from './WorldMaterials.js'

export default class World {
  /**
   * @param {import('../app/Experience.js').default} experience
   */
  constructor(experience, forestTrial = null, biomeId = 'autumnForest') {
    this.experience = experience
    this.scene = experience.scene
    this.group = new THREE.Group()
    this.group.name = 'World'
    this.scene.add(this.group)

    this.children = []
    this.forestTrialOptions = forestTrial
    this.config = structuredClone(forestTrial ? getForestTrialConfig(worldConfig) : worldConfig)
    this.config.biomeId = forestTrial ? 'autumnForest' : biomeId
    this.config.biomes.previewBiome = this.config.biomeId
    this.terrainMap = null
    this.terrainPlacements = []

    this.brickGeometry = null
    this.brickLOD = null
    this.materials = null
    this.biomeRegistry = null
    this.biomeBlender = null
    this.biomeMaskGenerator = null
    this.terrainGenerator = null
    this.layeredTerrainBuilder = null
    this.brickColorResolver = null
    this.heightfieldAO = null
    this.terrainBrickRenderer = null
    this.waterBrickRenderer = null
    this.lavaBrickRenderer = null
    this.prefabPool = null
    this.prefabRegistry = null
    this.prefabShadowBounds = null
    this.playerAircraft = null
    this.aircraftTrainingRange = null
    this.terrainChunkManager = null
    this.disposed = false
  }

  addSystem(system) {
    this.children.push(system)
    if (system.group) {
      this.group.add(system.group)
    }
  }

  get aircraftWeapons() { return this.aircraftTrainingRange?.weapons }
  get aircraftWeaponTargets() { return this.aircraftTrainingRange?.targets }
  get aircraftWeaponFeedback() { return this.aircraftTrainingRange?.feedback }
  get aircraftCombatStatus() { return this.aircraftTrainingRange?.combatStatus }

  build() {
    const resources = this.experience.resources

    if (!this.brickGeometry) {
      this.brickGeometry = extractBrickGeometry(resources.items.brick2x2Model, this.config.terrain.cellSize)
    }

    if (!this.brickGeometry) {
      console.warn('[World] Missing brick geometry; terrain render skipped.')
      return
    }

    this.brickLOD ??= new BrickLOD(this.brickGeometry, this.config.terrain.brickLOD)

    if (!this.terrainGenerator) {
      this.biomeRegistry = new BiomeRegistry()
      this.biomeBlender = new BiomeBlender(this.biomeRegistry)
      this.biomeMaskGenerator = new BiomeMaskGenerator(this.config)
      this.terrainGenerator = new TerrainGenerator({
        config: this.config,
        biomeMaskGenerator: this.biomeMaskGenerator,
        biomeRegistry: this.biomeRegistry,
      })
      this.layeredTerrainBuilder = new LayeredTerrainBuilder({ config: this.config })
      this.brickColorResolver = new BrickColorResolver({
        biomeRegistry: this.biomeRegistry,
        biomeBlender: this.biomeBlender,
        config: this.config,
      })
      this.heightfieldAO = new HeightfieldAO({ config: this.config })

      const useChunkTerrain = this.config.chunks?.enabled === true

      this.materials = new WorldMaterials({
        config: this.config,
        waterNoiseTexture: resources.items.waterNoiseTexture,
        lavaConfig: this.biomeRegistry.get('volcano').lava,
        studLayout: this.brickLOD.studLayout,
      })

      const prefabRegistry = new PrefabRegistry(this.levelResources ?? resources)
      this.prefabRegistry = prefabRegistry
      const biome = this.biomeRegistry.get(this.config.biomeId)
      const prototypes = prefabRegistry.bakeLevel(biome)
      this.prefabPool = new PrefabPool(this.config, biome, prototypes, this.materials.reveal)
      this.group.add(this.prefabPool.group)
      this.measurePrefabShadowBounds(prototypes)

      if (useChunkTerrain) {
        this.terrainChunkManager = new ChunkManager({
          config: this.config,
          terrainGenerator: this.terrainGenerator,
          layeredTerrainBuilder: this.layeredTerrainBuilder,
          brickColorResolver: this.brickColorResolver,
          brickGeometry: this.brickGeometry,
          parentGroup: this.group,
          biomeRegistry: this.biomeRegistry,
          prefabPool: this.prefabPool,
          materials: this.materials,
          buildWorkers: ChunkBuildWorkerPool.create(this.config.chunks),
        })
      }
      else {
        this.terrainBrickRenderer = new TerrainBrickRenderer({
          config: this.config,
          brickGeometry: this.brickGeometry,
          materials: this.materials,
        })
        this.addSystem(this.terrainBrickRenderer)
      }

      if (!useChunkTerrain) {
        const waterEnabled = this.config.water?.enableWater !== false
        if (waterEnabled && this.materials.waterMaterial) {
          this.waterBrickRenderer = new WaterBrickRenderer({
            config: this.config,
            brickGeometry: this.brickGeometry,
            materials: this.materials,
          })
          this.addSystem(this.waterBrickRenderer)
        }
        if (this.materials.lavaMaterial) {
          this.lavaBrickRenderer = new LavaBrickRenderer({
            config: this.config,
            brickGeometry: this.brickGeometry,
            materials: this.materials,
          })
          this.addSystem(this.lavaBrickRenderer)
        }
      }

      this.playerAircraft = new PlayerAircraft(this.experience, {
        config: this.config,
        sampleSurface: (x, z) => this.sampleSurface(x, z),
        spawn: this.forestTrialOptions ? forestTrialSpawn : null,
        weaponsEnabled: !this.forestTrialOptions,
        view: this.forestTrialOptions ? undefined : this.experience.ui?.preferredFlightView,
      })
      this.addSystem(this.playerAircraft)
      if (this.forestTrialOptions && this.playerAircraft.enabled) {
        this.forestTrial = new ForestTrial(this, this.forestTrialOptions)
      }
      if (!this.forestTrialOptions && this.playerAircraft.enabled) {
        this.aircraftTrainingRange = createAircraftTrainingRange({
          sampleSurface: (x, z) => this.sampleSurface(x, z),
          playAudio: cue => this.experience.audio?.play(cue),
          missileScene: resources.items.playerMissileModel?.scene,
          enemyMissileScene: resources.items.enemyMissileModel?.scene,
          enemyScene: resources.items.enemyFleetModel?.scene,
          mountParent: this.playerAircraft.visualRoot,
        })
        this.group.add(this.aircraftTrainingRange.group)
      }
    }

    this.regenerate()
  }

  regenerate() {
    if (!this.terrainGenerator) {
      return
    }

    const useChunkTerrain = Boolean(this.terrainChunkManager)
    if (!useChunkTerrain && !this.terrainBrickRenderer) {
      return
    }
    if (this.prefabPool)
      this.prefabPool.plan = compilePlacement(this.config, this.biomeRegistry.get(this.config.biomeId), this.prefabPool.radii)

    const { width, depth, cellSize, maxHeight, layerHeight } = this.config.terrain
    const playerPosition = this.playerAircraft?.state?.position
    const centerX = playerPosition?.x ?? width * cellSize * 0.5
    const centerZ = playerPosition?.z ?? depth * cellSize * 0.5
    const halfExtent = Math.max(width, depth) * cellSize * 0.55

    if (this.playerAircraft?.enabled && this.playerAircraft.cameraFollow?.enabled) {
      this.playerAircraft.syncCamera(0)
    }
    else {
      this.experience.worldCamera.lookAt(new THREE.Vector3(centerX, 0, centerZ))
    }
    this.experience.environment.configureShadows({
      halfExtent,
      maxHeight: maxHeight * layerHeight + 8,
    })

    if (useChunkTerrain) {
      this.terrainMap = null
      this.terrainPlacements = []
      this.terrainChunkManager.bootstrap(
        centerX,
        centerZ,
        this.experience.worldCamera.instance,
      )
      this.playerAircraft?.snapToSurface?.()
      this.aircraftTrainingRange?.reset(this.playerAircraft.state)
      this.refreshAOPreview()
      return
    }

    this.terrainMap = this.terrainGenerator.generate()
    this.terrainPlacements = this.layeredTerrainBuilder.buildPlacements(this.terrainMap)
    this.heightfieldAO.build(this.terrainMap, this.terrainPlacements)

    this.terrainBrickRenderer.build(
      this.terrainPlacements,
      this.brickColorResolver,
      this.heightfieldAO,
    )
    this.waterBrickRenderer?.build(this.terrainMap)
    this.lavaBrickRenderer?.build(this.terrainMap)
    if (this.prefabPool) this.prefabPool.setSlot(0, placePrefabs(this.prefabPool.plan, this.terrainMap, 0))
    this.playerAircraft?.snapToSurface?.()
    this.aircraftTrainingRange?.reset(this.playerAircraft.state)

    this.refreshAOPreview()
  }

  /** Fine brick top when resident; use the coarse terrain's height source during streaming. */
  sampleSurface(worldX, worldZ) {
    const { cellSize, layerHeight, waterLevel } = this.config.terrain
    let map = this.terrainMap
    let x = worldX
    let z = worldZ
    if (this.terrainChunkManager) {
      const { size, debugSpacing = 0 } = this.config.chunks
      const pitch = size * cellSize + debugSpacing
      const cx = Math.floor(x / pitch)
      const cz = Math.floor(z / pitch)
      map = this.terrainChunkManager.activeSlots.get(`${cx}:${cz}`)?.terrainMap
      x -= cx * debugSpacing
      z -= cz * debugSpacing
      if (!map && this.terrainChunkManager.terrainPlaceholder && !debugSpacing) {
        const height = this.terrainChunkManager.terrainPlaceholder.surfaceLayerAt(Math.floor(x / cellSize), Math.floor(z / cellSize))
        return height * layerHeight + (this.brickGeometry?.boundingBox?.max.y ?? layerHeight)
      }
    }
    if (!map) return null
    const halo = map.halo ?? 0
    const col = Math.floor(x / cellSize + 1e-9) - map.origin.x + halo
    const row = Math.floor(z / cellSize + 1e-9) - map.origin.z + halo
    if (col < halo || row < halo || col >= map.heightField.width - halo || row >= map.heightField.depth - halo) return null
    if (map.words) return map.getHeight(col, row) * layerHeight + (this.brickGeometry?.boundingBox?.max.y ?? layerHeight)
    const cell = map.getSurfaceCell(col, row)
    if (!cell) return null
    const layer = cell.isLava ? cell.lavaHeight ?? cell.height
      : cell.isWater && this.config.water?.enableWater !== false ? waterLevel : cell.height
    return layer * layerHeight + (this.brickGeometry?.boundingBox?.max.y ?? layerHeight)
  }

  refreshAOPreview() {
    if (this.config.terrain.ao?.previewGrayscale && this.terrainMap && this.heightfieldAO) {
      this.heightfieldAO.build(this.terrainMap, this.terrainPlacements)
    }

    this.refreshTerrainColors()
  }

  refreshTerrainColors() {
    const preview = isTerrainPreview(this.config)
    this.brickColorResolver?.invalidatePalettes?.()
    this.terrainBrickRenderer?.updateInstanceColors()
    this.terrainChunkManager?.refreshAOPreview(!preview)

    const useChunkTerrain = this.config.chunks?.enabled === true
    if (this.waterBrickRenderer?.group) {
      this.waterBrickRenderer.group.visible = !preview && !useChunkTerrain
    }
    if (this.lavaBrickRenderer?.group) {
      this.lavaBrickRenderer.group.visible = !preview && !useChunkTerrain
    }
    if (this.prefabPool) this.prefabPool.group.visible = !preview
    if (this.playerAircraft?.group) {
      this.playerAircraft.group.visible = !preview
    }
    if (this.aircraftTrainingRange) this.aircraftTrainingRange.group.visible = !preview
  }

  getTerrainColorHistogram() {
    const histogram = Array.from({ length: 10 }).fill(0)
    const slots = this.terrainChunkManager?.activeSlots?.values()
    const renderers = slots
      ? Array.from(slots, slot => slot.terrainRenderer)
      : [this.terrainBrickRenderer]
    for (const renderer of renderers) {
      renderer?.colorHistogram?.forEach((count, i) => { histogram[i] += count })
    }
    return histogram
  }

  /**
   * @param {import('../debug/Debug.js').default} debug
   */
  debuggerInit(debug) {
    if (!debug.active) {
      return
    }

    const onRegenerate = () => this.regenerate()
    const recolor = () => this.terrainChunkManager?.brickBounds ? this.regenerate() : this.refreshTerrainColors()
    const onAOPreviewChange = () => {
      if (this.config.terrain.ao?.previewGrayscale && this.config.terrain.color) {
        this.config.terrain.color.preview = 'final'
      }
      if (this.terrainChunkManager?.brickBounds) this.regenerate()
      else this.refreshAOPreview()
      debug.ui.refresh()
    }
    const onPlacementVisibilityChange = () => {
      this.prefabPool?.syncVisibility()
      this.terrainChunkManager?.syncPlacementVisibility()
    }

    createTerrainPanel(debug, this.config, onRegenerate)
    createTerrainColorPanel(debug, this.config, this.biomeRegistry, recolor, () => this.getTerrainColorHistogram())
    createAOPanel(debug, this.config, onRegenerate, onAOPreviewChange)
    if (!this.forestTrialOptions) createBiomePanel(debug, this.config, id => this.experience.switchBiome(id))
    createPlacementPanel(debug, this.config, onRegenerate, onPlacementVisibilityChange)
    createMaterialPanel(debug, this.config, this.materials, onRegenerate)

    if (this.terrainChunkManager) {
      createChunksPanel(debug, this.config, this.terrainChunkManager)
    }

    for (const child of this.children) {
      child.debuggerInit?.(debug)
    }
  }

  update(timestamp) {
    const flightPose = this.forestTrial?.getFlightPose(timestamp)
    for (const child of this.children) {
      if (child === this.playerAircraft) {
        if (!child.enabled || child.paused) continue
        const realDelta = this.experience.time.getDelta()
        const range = this.aircraftTrainingRange
        const flightDelta = range ? range.beginFrame(realDelta) : realDelta
        const input = child.update(flightPose, flightDelta)
        if (input && range) range.update(flightDelta, child, input, realDelta)
      }
      else child.update?.()
    }

    if (this.terrainChunkManager && this.playerAircraft?.enabled) {
      const { x, y, z } = this.playerAircraft.state.position
      if (this.terrainChunkManager.altitudeLOD) {
        this.terrainChunkManager.setAltitude(y - (this.sampleSurface(x, z) ?? 0), this.playerAircraft.state.velocity.y)
      }
      const chunkWorldSize = this.config.chunks.size * this.config.terrain.cellSize
      this.experience.environment.followPlayerShadow?.(
        this.playerAircraft.state.position,
        { halfExtent: chunkWorldSize, envelope: this.getPrefabShadowEnvelope() },
      )
      this.terrainChunkManager.update(
        x,
        z,
        this.experience.worldCamera.instance,
        this.experience.time.getDelta(),
      )
    }
    else if (this.terrainChunkManager) {
      this.terrainChunkManager.updateTransitions(this.experience.time.getDelta())
    }
    this.brickLOD?.update(
      this.group,
      this.experience.worldCamera.instance,
      this.experience.renderer?.instance,
    )
    this.forestTrial?.update()
  }

  measurePrefabShadowBounds(prototypes) {
    const bounds = { horizontal: 0, minY: 0, maxY: 0 }
    for (const { geometry } of prototypes.values()) {
      const box = geometry.boundingBox
      bounds.horizontal = Math.max(bounds.horizontal, Math.hypot(
        Math.max(Math.abs(box.min.x), Math.abs(box.max.x)),
        Math.max(Math.abs(box.min.z), Math.abs(box.max.z)),
      ))
      bounds.minY = Math.min(bounds.minY, box.min.y)
      bounds.maxY = Math.max(bounds.maxY, box.max.y)
    }
    this.prefabShadowBounds = bounds
  }

  getPrefabShadowEnvelope() {
    if ((this.config.chunks?.debugSpacing ?? 0) !== 0)
      return undefined
    const bounds = this.prefabShadowBounds ?? { horizontal: 0, minY: 0, maxY: 0 }
    const chunkWorldSize = this.config.chunks.size * this.config.terrain.cellSize
    const windowRadius = this.config.chunks.windowRadius ?? 1
    const { maxHeight, waterLevel, layerHeight } = this.config.terrain
    return {
      radius: (windowRadius + 1) * chunkWorldSize + bounds.horizontal,
      minY: Math.min(0, layerHeight + bounds.minY),
      maxY: (Math.max(maxHeight, waterLevel) + 1) * layerHeight + bounds.maxY,
    }
  }

  async warmupPrefabPipelines(renderer, camera, renderFrame) {
    // Compile with the persistent objects, then exercise the actual scene and
    // shadow render targets (including prototypes absent from the spawn chunk).
    const meshes = this.prefabPool?.group.children ?? []
    const saved = meshes.map(mesh => [mesh.visible, mesh.geometry.instanceCount])
    try {
      for (const mesh of meshes) {
        mesh.visible = true
        mesh.geometry.instanceCount = Math.max(1, mesh.geometry.instanceCount)
      }
      await renderer.compileAsync(this.scene, camera)
      if (!this.disposed) renderFrame?.()
    }
    finally {
      meshes.forEach((mesh, i) => { [mesh.visible, mesh.geometry.instanceCount] = saved[i] })
    }
  }

  dispose() {
    if (this.disposed)
      return
    this.disposed = true
    // Ordinary Mesh clones borrow common GLB resources. Notify r187's public
    // object disposal listener without disposing the geometry/material they borrow.
    this.group.traverse(object => {
      if (object.isMesh && !object.isInstancedMesh) object.dispatchEvent({ type: 'dispose' })
    })
    this.forestTrial?.dispose()
    this.aircraftTrainingRange?.dispose()
    this.aircraftTrainingRange = null
    for (const child of this.children) {
      child.dispose?.()
    }
    this.terrainChunkManager?.dispose()
    this.terrainChunkManager = null
    this.prefabPool?.dispose()
    this.prefabPool = null
    this.prefabRegistry?.dispose?.()
    this.materials?.dispose()
    this.materials = null
    this.levelResources?.dispose()
    this.brickLOD?.dispose()
    this.brickLOD = null
    this.brickGeometry?.dispose()
    this.brickGeometry = null
    this.terrainMap = null
    this.terrainPlacements = []
    this.terrainGenerator = null
    this.heightfieldAO = null
    this.brickColorResolver = null
    this.layeredTerrainBuilder = null
    this.biomeMaskGenerator = null
    this.biomeBlender = null
    this.biomeRegistry = null
    this.terrainBrickRenderer = null
    this.waterBrickRenderer = null
    this.lavaBrickRenderer = null
    this.playerAircraft = null
    this.prefabRegistry = null
    this.children.length = 0
    this.group.clear()
    this.scene.remove(this.group)
  }
}
