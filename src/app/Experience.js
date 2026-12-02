import * as THREE from 'three/webgpu'
import ExplorerAudio from '../audio/ExplorerAudio.js'
import Debug from '../debug/Debug.js'
import { createPerformancePanel } from '../debug/panels/PerformancePanel.js'
import Renderer from '../renderer/Renderer.js'
import { selectRenderQuality } from '../renderer/renderQuality.js'
import Sizes from '../systems/Sizes.js'
import Time from '../systems/Time.js'
import ExplorerUI from '../ui/ExplorerUI.js'
import Resources from '../utils/Resources.js'
import WorldCamera from '../world/camera.js'
import Environment from '../world/environment.js'
import World from '../world/world.js'
import { worldConfig } from '../world/WorldConfig.js'
import sources from '../assets/sources.js'
import BiomeRegistry from '../world/biomes/BiomeRegistry.js'
import { levelVariants } from '../world/prefabs/levelPrototypes.js'

const prefabSource = s => /^model\/(?:prefab|tree)\//.test(s.path)
function loadLevelAssets(id) {
  const names = new Set(levelVariants(new BiomeRegistry().get(id)).map(v => v.variant.source))
  return new Resources(sources.filter(s => names.has(s.name)).map(s => ({ ...s, required: true })))
}

export default class Experience {
  /**
   * @param {HTMLCanvasElement} canvas
   */
  constructor(canvas, forestTrial = null) {
    this.canvas = canvas

    this.debug = new Debug()
    this.sizes = new Sizes(canvas)
    this.time = new Time()
    const quality = selectRenderQuality()
    this.renderer = new Renderer({
      canvas,
      postProcessing: worldConfig.postProcessing,
      trackTimestamp: this.debug.active,
      antialias: quality.antialias,
    })

    this.scene = new THREE.Scene()
    const aircraft = worldConfig.player.aircraft
    this.environment = new Environment(this.scene, aircraft.enabled ? aircraft.atmosphere : null, {
      shadowMapSize: quality.shadowMapSize,
    })

    this.worldCamera = new WorldCamera(this.sizes)
    this.scene.add(this.worldCamera.instance)

    this.resources = new Resources(sources.filter(s => !prefabSource(s)))
    const requested = new URLSearchParams(window.location.search).get('biome')
    const level = worldConfig.biomes.table.some(entry => entry.id === requested) ? requested : 'autumnForest'
    this.world = new World(this, forestTrial, level)
    this.world.levelResources = loadLevelAssets(this.world.config.biomeId)
    this.audio = new ExplorerAudio(this)
    const uiRoot = document.getElementById('explorer-ui')
    this.ui = uiRoot ? new ExplorerUI(uiRoot, this) : null

    /** @type {(() => void) | null} */
    this._unsubscribeResize = null
    this.performance = {
      frameMs: 0,
      cpuMs: 0,
      gpuMs: 0,
      gpuTiming: 'unavailable',
      drawCalls: 0,
      triangles: 0,
      geometries: 0,
      textures: 0,
      waterInstances: 0,
      chunkBuildMs: 0,
      prefabBuildMs: 0,
      prefabMainDraws: 0,
      prefabShadowDraws: 0,
    }
    this.initTimings = {}
    this._gpuTimingPending = false
    this.platformPaused = false
    /** @type {(() => void) | null} */
    this._unregisterPlatform = null
    this.disposed = false
  }

  /**
   * Host pause freezes simulation and presentation. The in-game pause button
   * still only stops the aircraft, and both states stay visible to the platform.
   */
  setPlatformPaused(paused) {
    this.platformPaused = Boolean(paused)
    if (this.platformPaused) this.world.forestTrial?.benchmark?.pause()
    if (this.ui) {
      this.ui.syncPause()
    }
    else {
      this.world.playerAircraft?.setPaused(this.platformPaused)
    }
    if (this.platformPaused) {
      this.audio?.update(performance.now())
    }
  }

  isSimulationPaused() {
    return this.platformPaused || this.world.playerAircraft?.paused === true
  }

  async init({ deferReady = false } = {}) {
    if (this.disposed) {
      throw new Error('[Experience] Already disposed')
    }
    const started = performance.now()
    this.renderer.attachPipeline(this.scene, this.worldCamera.instance)
    await this.renderer.init()
    this.ui?.setStage(0.24, '正在收集积木与树木…')
    const rendererReady = performance.now()
    this.initTimings.rendererMs = rendererReady - started
    await Promise.all([this.resources.ready, this.world.levelResources?.ready])
    this.world.levelResources?.assertRequired()
    const resourcesReady = performance.now()
    this.initTimings.resourcesWaitMs = resourcesReady - rendererReady
    this.resources.assertRequired()
    this.ui?.setStage(0.46, '正在搭建水岸与地形…')
    this.environment.applyEnvironmentMap(
      this.renderer.instance,
      this.resources.items.studioEnvMap,
    )
    this.resources.release('studioEnvMap')
    const environmentReady = performance.now()
    this.initTimings.environmentMs = environmentReady - resourcesReady
    this.world.build()
    this.ui?.setStage(0.70, '正在种植树木与花草…')
    const worldReady = performance.now()
    this.initTimings.worldMs = worldReady - environmentReady

    this.time.connectDocument(document)

    this._unsubscribeResize = this.sizes.onResize(() => {
      this.resize()
    })

    this.renderer.instance.setClearColor(this.environment.clearColor)
    this.resize()
    await this.world.warmupPrefabPipelines(
      this.renderer.instance,
      this.worldCamera.instance,
      () => this.renderer.render(),
    )
    this.initTimings.warmupMs = performance.now() - worldReady
    this.initTimings.totalMs = performance.now() - started
    if (this.disposed) {
      throw new Error('[Experience] Disposed during initialization')
    }

    if (this.debug.active) {
      createPerformancePanel(this.debug, this)
      this.environment.debuggerInit(this.debug)
      this.worldCamera.debuggerInit(this.debug)
      this.bindWorldDebug()
    }
    if (!deferReady) {
      this.audio?.setReady()
      this.ui?.setReady()
    }
  }

  bindWorldDebug() {
    this.levelFolder?.dispose()
    this.levelFolder = this.debug.addFolder({ title: 'World', expanded: true })
    this.world.debuggerInit({ active: true, ui: this.debug.ui, addFolder: options => this.levelFolder.addFolder(options) })
  }

  async switchBiome(id) {
    if (this.disposed || this.switchingLevel || this.world.forestTrialOptions || id === this.world.config.biomeId) return
    if (!worldConfig.biomes.table.some(b => b.id === id)) throw new RangeError(`Unknown biome: ${id}`)
    const previous = this.world
    const next = new World(this, null, id)
    next.levelResources = loadLevelAssets(id)
    this.switchingLevel = next
    try {
      await next.levelResources.ready
      if (this.disposed) return
      next.levelResources.assertRequired()
      previous.group.visible = false
      next.build()
      await next.warmupPrefabPipelines(this.renderer.instance, this.worldCamera.instance, () => this.renderer.render())
      if (this.disposed) return
      this.world = next
      previous.dispose()
      if (this.debug.active) this.bindWorldDebug()
      const url = new URL(window.location.href)
      url.searchParams.set('biome', id)
      history.replaceState(null, '', url)
      this.ui?.syncPause()
    }
    finally {
      if (this.world !== next) {
        next.dispose()
        previous.group.visible = true
      }
      this.switchingLevel = null
    }
  }

  /**
   * Call after start(). The first live frames stay behind the clouds,
   * then the veil breaks open and flight controls are released.
   */
  async present() {
    if (this.disposed) {
      return
    }
    this.audio?.setReady()
    if (!this.ui) {
      return
    }

    const player = this.world.playerAircraft
    if (player?.enabled) {
      player.setPaused(true)
    }

    this.ui.setStage(0.88, '正在准备飞行…')
    const manager = this.world.terrainChunkManager
    if (player?.enabled) {
      const { x, z } = player.state.velocity
      manager?.primeAhead?.(x, z)
    }
    const preparing = performance.now()
    await this.waitForInitialFlightWindow(manager)
    if (this.disposed) {
      return
    }

    this.initTimings.flightWindowMs = performance.now() - preparing
    await this.ui.playCloudReveal()
    if (this.disposed) {
      return
    }

    this.ui.setReady()
  }

  waitForInitialFlightWindow(manager) {
    const started = performance.now()
    return new Promise((resolve) => {
      let timer
      const finish = () => {
        clearTimeout(timer)
        this._cancelPresent = null
        resolve()
      }
      const poll = () => {
        const elapsed = performance.now() - started
        if (elapsed >= 6000 || (elapsed >= 1500 && manager?.isInitialWindowReady?.() !== false)) {
          finish()
        }
        else {
          timer = setTimeout(poll, 50)
        }
      }
      this._cancelPresent = finish
      poll()
    })
  }

  resize() {
    this.worldCamera.resize()
    this.renderer.setSizeFromSizes(this.sizes)
  }

  start() {
    this.renderer.instance.setAnimationLoop((timestamp) => {
      this.update(timestamp)
    })
  }

  /**
   * @param {number} timestamp
   */
  update(timestamp) {
    const started = this.debug.active ? performance.now() : 0
    this.time.update(timestamp)
    if (this.platformPaused || this.switchingLevel) {
      return
    }
    // CSS transitions can change the canvas before ResizeObserver reports it.
    this.sizes.measure()
    this.world.update(timestamp)
    this.audio?.update(timestamp)
    this.ui?.update(timestamp)
    this.renderer.render()
    if (this.debug.active) {
      this.performance.frameMs = this.time.getDelta() * 1000
      this.performance.cpuMs = performance.now() - started
      this.updatePerformanceMetrics()
    }
  }

  updatePerformanceMetrics() {
    const renderer = this.renderer.instance
    const manager = this.world.terrainChunkManager
    const prefabs = this.world.prefabPool
    const drawn = prefabs?.group.visible ? prefabs.group.children.filter(m => m.visible && m.geometry.instanceCount > 0) : []
    Object.assign(this.performance, {
      drawCalls: renderer.info.render.drawCalls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      waterInstances: manager
        ? manager.slots.reduce((count, slot) => count + (slot.waterRenderer?.instanceCount ?? 0), 0)
        : this.world.waterBrickRenderer?.instanceCount ?? 0,
      chunkBuildMs: manager?.buildTimings?.totalMs ?? 0,
      prefabBuildMs: manager
        ? Math.max(0, ...manager.slots.map(slot => slot.prefabBuildMs ?? 0))
        : 0,
      prefabMainDraws: drawn.length,
      prefabShadowDraws: drawn.filter(m => m.castShadow).length,
    })

    if (!renderer.backend.trackTimestamp || this._gpuTimingPending) {
      return
    }
    this._gpuTimingPending = true
    renderer.resolveTimestampsAsync().then((duration) => {
      if (this.disposed) {
        return
      }
      this.performance.gpuMs = duration
      this.performance.gpuTiming = 'available'
    }).catch(() => {
      this.performance.gpuTiming = 'unavailable'
    }).finally(() => {
      this._gpuTimingPending = false
    })
  }

  getPerformanceSnapshot() {
    const manager = this.world.terrainChunkManager
    return {
      ...this.performance,
      viewport: [this.sizes.width, this.sizes.height],
      dpr: window.devicePixelRatio,
      init: { ...this.initTimings },
      chunk: { ...manager?.buildTimings },
      memory: { ...this.renderer.instance.info.memory },
      loadedChunks: manager?.activeSlots.size ?? 0,
      waterMeshes: manager
        ? manager.slots.reduce((count, slot) => count + (slot.waterRenderer?.pages?.length ?? Number(Boolean(slot.waterRenderer?.mesh))), 0)
        : this.world.waterBrickRenderer?.pages.length ?? 0,
      terrainMaterials: manager
        ? new Set(manager.slots.map(slot => slot.terrainRenderer.material)).size
        : this.world.terrainBrickRenderer ? 1 : 0,
      rawHDRRetained: Boolean(this.resources.items.studioEnvMap),
      playerPosition: this.world.playerAircraft?.state.position.toArray() ?? null,
      chunkCenter: manager?.centerCoord ?? null,
      waterMaterials: manager
        ? new Set(manager.slots.map(slot => slot.waterRenderer?.material)).size
        : this.world.waterBrickRenderer ? 1 : 0,
    }
  }

  dispose() {
    if (this.disposed) {
      return
    }
    this.disposed = true
    this._unregisterPlatform?.()
    this._unregisterPlatform = null
    this._cancelPresent?.()
    if (this.renderer.initialized) {
      this.renderer.instance.setAnimationLoop(null)
    }
    this._unsubscribeResize?.()
    this._unsubscribeResize = null

    this.ui?.dispose()
    this.audio?.dispose()
    this.world.dispose()
    this.switchingLevel?.dispose()
    this.environment.dispose()
    this.worldCamera.dispose()
    this.debug.dispose()
    this.sizes.dispose()
    this.time.dispose()
    this.resources.dispose()
    this.renderer.dispose()
  }
}
