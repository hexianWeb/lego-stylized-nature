import { bootstrap } from '../app/bootstrap.js'
import Experience from '../app/Experience.js'
import sources from '../assets/sources.js'
import { worldConfig } from '../world/WorldConfig.js'

// Opt-in real WebGPU checks. This page is absent from the production entry.
if (!import.meta.env.DEV)
  throw new Error('Rendering validation requires the development server')

const output = document.querySelector('#results')
const canvas = document.querySelector('canvas')
const records = []
function record(result) {
  records.push(result)
  output.textContent = JSON.stringify(records, null, 2)
  console.info('[RenderingValidation]', JSON.stringify(result))
}
function assert(condition, message) {
  if (!condition)
    throw new Error(message)
}
async function frames(e, count = 24) {
  await new Promise((resolve, reject) => {
    e.renderer.instance.setAnimationLoop((timestamp) => {
      try {
        e.update(timestamp)
        if (--count === 0) { e.renderer.instance.setAnimationLoop(null); resolve() }
      }
      catch (error) { e.renderer.instance.setAnimationLoop(null); reject(error) }
    })
  })
}
async function disposeAndRecord(e, name) {
  await e.renderer.instance.resolveTimestampsAsync()
  const before = { ...e.renderer.instance.info.memory }
  let afterUsers
  const dispose = e.renderer.dispose.bind(e.renderer)
  e.renderer.dispose = () => {
    e.renderer.disposePipeline()
    afterUsers = { ...e.renderer.instance.info.memory }
    dispose()
  }
  e.dispose()
  e.dispose()
  assert(Object.keys(e.resources.items).length === 0, 'Loaded resources retained after dispose')
  record({ name, before, afterUsers, afterBackend: { ...e.renderer.instance.info.memory } })
}

document.querySelector('#run').addEventListener('click', async () => {
  const ppEnabled = worldConfig.postProcessing.enabled
  const brick = sources.find(s => s.name === 'brick2x2Model')
  const noise = sources.find(s => s.name === 'waterNoiseTexture')
  const brickPath = brick.path
  const noisePath = noise.path
  document.querySelector('#run').disabled = true
  records.length = 0
  output.textContent = 'Running'
  try {
    worldConfig.postProcessing.enabled = false
    const e = new Experience(canvas)
    try {
      await e.init()
      const memories = []
      for (const id of ['forest', 'desert', 'forest', 'desert', 'forest']) {
        await e.switchBiome(id)
        e.world.playerAircraft.setPaused(true)
        await frames(e, 120)
        await e.renderer.instance.backend.device.queue.onSubmittedWorkDone()
        memories.push({ id, ...e.renderer.instance.info.memory })
      }
      record({ name: 'five-world-cycles', memories })
      for (const key of ['geometries', 'textures', 'renderTargets', 'programs', 'uniformBuffers', 'total'])
        assert(memories[2][key] === memories[4][key], `Repeated forest visit changed ${key}`)
      await disposeAndRecord(e, 'default-experience-disposal')
    }
    finally { e.dispose() }

    worldConfig.postProcessing.enabled = true
    const post = new Experience(canvas)
    try {
      await post.init()
      post.world.playerAircraft.setPaused(true)
      await frames(post)
      assert(post.renderer.renderPipeline.needsUpdate === false, 'Pipeline did not render')
      const targets = new Set()
      for (const node of post.renderer.pipelineNodes) {
        if (node.renderTarget)
          targets.add(node.renderTarget)
        if (node._renderTargetEdges) {
          targets.add(node._renderTargetEdges); targets.add(node._renderTargetWeights); targets.add(node._renderTargetBlend)
        }
      }
      let freed = 0
      targets.forEach(target => target.addEventListener('dispose', () => freed++))
      post.renderer.attachPipeline(post.scene, post.worldCamera.instance)
      assert(freed === targets.size, 'Reattach leaked render targets')
      await frames(post)
      record({ name: 'postprocessing-reattach', ownedTargets: targets.size, disposedTargets: freed })
      await disposeAndRecord(post, 'postprocessing-experience-disposal')
    }
    finally { post.dispose() }

    worldConfig.postProcessing.enabled = false
    noise.path = 'texture/validation-missing-optional.png'
    const optional = new Experience(canvas)
    try {
      await optional.init()
      optional.world.playerAircraft.setPaused(true)
      await frames(optional)
      assert(optional.resources.errors.waterNoiseTexture, 'Optional failure not recorded')
      assert(optional.world.terrainChunkManager.activeSlots.size === 9, 'Optional failure blocked world')
      record({ name: 'optional-failure', worldLoaded: true, noiseFallback: !optional.world.materials.waterMaterial.userData.noiseTexture })
      await disposeAndRecord(optional, 'optional-experience-disposal')
    }
    finally { optional.dispose(); noise.path = noisePath }

    brick.path = 'model/terrain/validation-missing-required.glb'
    const originalDispose = Experience.prototype.dispose
    let failedExperience
    Experience.prototype.dispose = function () { failedExperience = this; return originalDispose.call(this) }
    try { await bootstrap(canvas) }
    finally { Experience.prototype.dispose = originalDispose }
    assert(failedExperience?.disposed && failedExperience.resources.disposed, 'Bootstrap did not clean failed startup')
    assert(!failedExperience.world.brickGeometry && failedExperience.world.children.length === 0, 'Failed startup built a World')
    record({ name: 'required-failure-bootstrap', disposed: true, itemsRetained: Object.keys(failedExperience.resources.items).length })
    output.textContent += '\nALL CHECKS PASSED'
  }
  catch (error) {
    record({ name: 'failure', error: error.stack })
  }
  finally {
    brick.path = brickPath
    noise.path = noisePath
    worldConfig.postProcessing.enabled = ppEnabled
    document.querySelector('#run').disabled = false
  }
})
