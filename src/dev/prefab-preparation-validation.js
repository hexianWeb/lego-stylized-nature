import Experience from '../app/Experience.js'
import { worldConfig } from '../world/WorldConfig.js'

if (!import.meta.env.DEV) throw new Error('Prefab validation requires the development server')

// Opt-in browser benchmark. Observe public WebGPU calls only for the lifetime
// of this run; do not include GPU execution, terrain unpacking or rendering
// time in the prefab upload samples.
const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
const run = document.querySelector('#run-world')
const output = document.querySelector('#results')
const summary = document.querySelector('#summary')
const save = document.querySelector('#save-results')

async function validate() {
  run.disabled = true
  const errors = [], records = [], undo = []
  let experience, measuring = false, compiles = 0, warmupCompiles = 0, writesMs = 0
  let brickUploadMs = 0
  const mapped = new WeakMap()
  const brickBuffer = label => label === 'brickRecord' || label === 'liquidOffset'
  function observe(object, name, wrap) {
    const previous = object[name]
    object[name] = wrap(previous)
    undo.push(() => { object[name] = previous })
  }
  try {
    for (const name of ['createRenderPipeline', 'createRenderPipelineAsync']) {
      observe(GPUDevice.prototype, name, orig => function (descriptor) {
        // Prefabs also carry the per-vertex float aColorMode; compact terrain
        // now shares the same uint32x4 instance layout.
        if (descriptor.vertex.buffers?.some(b => b?.stepMode !== 'instance' && b?.attributes.some(a => a.format === 'float32'))
          && descriptor.vertex.buffers.some(b => b?.stepMode === 'instance'
          && b.attributes.some(a => a.format === 'uint32x4') && b.arrayStride === 16)) {
          if (measuring) compiles++
          else warmupCompiles++
        }
        return orig.call(this, descriptor)
      })
    }
    observe(GPUQueue.prototype, 'writeBuffer', orig => function (buffer, ...args) {
      if (!measuring || (!buffer.label.startsWith('PrefabRecord:') && !brickBuffer(buffer.label))) return orig.call(this, buffer, ...args)
      const start = performance.now()
      orig.call(this, buffer, ...args)
      if (brickBuffer(buffer.label)) brickUploadMs += performance.now() - start
      else writesMs += performance.now() - start
    })
    observe(GPUDevice.prototype, 'createBuffer', orig => function (descriptor) {
      if (!measuring || !descriptor.mappedAtCreation || !brickBuffer(descriptor.label)) return orig.call(this, descriptor)
      const start = performance.now()
      const buffer = orig.call(this, descriptor)
      mapped.set(buffer, start)
      return buffer
    })
    observe(GPUBuffer.prototype, 'unmap', orig => function () {
      orig.call(this)
      if (mapped.has(this)) {
        brickUploadMs += performance.now() - mapped.get(this)
        mapped.delete(this)
      }
    })
    observe(GPUAdapter.prototype, 'requestDevice', orig => async function (...args) {
      const device = await orig.apply(this, args)
      device.addEventListener('uncapturederror', event => errors.push(event.error.message))
      return device
    })
    experience = new Experience(document.querySelector('canvas'))
    await experience.init()
    for (const id of [...worldConfig.biomes.table.map(b => b.id), 'forest']) {
      summary.textContent = `Validating ${id}…`
      await experience.switchBiome(id)
      const world = experience.world, manager = world.terrainChunkManager
      const span = manager.chunkSize * manager.cellSize
      const samples = [], brickSamples = []
      let main = 0, shadow = 0, maxMain = 0, maxShadow = 0
      for (const mesh of world.prefabPool.group.children) {
        mesh.onAfterShadow = () => { if (mesh.geometry.instanceCount) shadow++ }
        mesh.onAfterRender = (r, scene) => { if (!scene.overrideMaterial && mesh.geometry.instanceCount) main++ }
      }
      compiles = 0
      measuring = true
      // Fixed path crosses both axes at negative and positive world coordinates.
      for (let edge = -2; edge < 6; edge++) {
        const x = (edge + 0.5) * span, z = (0.5 + Math.floor(edge / 2)) * span
        world.playerAircraft.state.position.set(x, 6, z)
        world.playerAircraft.syncCamera(0)
        const deadline = performance.now() + 20000
        do {
          await frame()
          main = shadow = writesMs = brickUploadMs = 0
          const before = manager.buildTimings.builds
          manager.update(x, z, experience.worldCamera.instance, 1 / 60)
          experience.renderer.render()
          if (manager.buildTimings.builds === before + 1) {
            samples.push(manager.buildTimings.prefabUploadMs + writesMs)
            brickSamples.push(manager.buildTimings.brickApplyMs + brickUploadMs)
          }
          maxMain = Math.max(main, maxMain)
          maxShadow = Math.max(shadow, maxShadow)
          if (performance.now() > deadline) throw new Error('Chunk window did not settle')
        } while (!manager.isInitialWindowReady())
      }
      // Finish the same midground ring and all reveal transitions before
      // comparing renderer.info.memory on repeated visits.
      const center = manager.centerCoord
      for (let frameIndex = 0; frameIndex < 32; frameIndex++) {
        await frame()
        manager.update((center.x + 0.5) * span, (center.z + 0.5) * span, experience.worldCamera.instance, 0.1)
        experience.renderer.render()
      }
      await experience.renderer.instance.backend.device.queue.onSubmittedWorkDone()
      measuring = false
      samples.sort((a, b) => a - b)
      brickSamples.sort((a, b) => a - b)
      records.push({ id, samples: samples.length, p95: samples[Math.ceil(samples.length * 0.95) - 1],
        peak: samples.at(-1), main: maxMain, shadow: maxShadow, runtimeCompiles: compiles,
        brickP95: brickSamples[Math.ceil(brickSamples.length * 0.95) - 1], brickPeak: brickSamples.at(-1),
        memory: { ...experience.renderer.instance.info.memory } })
      output.textContent = JSON.stringify({ records, errors }, null, 2)
    }
    const pass = warmupCompiles > 0 && !errors.length && records.every(r => r.samples > 0 && r.p95 <= 0.30001
      && r.peak <= 1 && r.brickP95 <= 1.50001 && !r.runtimeCompiles && r.main >= 2 && r.main <= 14 && r.shadow <= 3)
    summary.textContent = pass ? 'Passed' : 'Outside acceptance limits — see measurements'
  }
  catch (error) {
    errors.push(error.stack ?? String(error))
    summary.textContent = 'Failed'
  }
  finally {
    for (const restore of undo.reverse()) restore()
    experience?.dispose()
    const json = JSON.stringify({ warmupCompiles, records, errors }, null, 2)
    output.textContent = json
    if (save.href.startsWith('blob:')) URL.revokeObjectURL(save.href)
    save.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }))
    save.setAttribute('aria-disabled', 'false')
    run.disabled = false
  }
}
run.addEventListener('click', validate)
