import { Color } from 'three/webgpu'

// Full maps and worker-built chunks must use the same world coordinates, preview
// modes, AO and histogram. The caller chooses the final instance representation.
export function writeBrickColors(config, placements, origin, resolver, ao, histogram, write) {
  const aoPreview = config.terrain.ao?.previewGrayscale === true
  const mode = config.terrain.color?.preview ?? 'final'
  const applyAO = mode === 'final' && ao?.isActive() && config.terrain.ao?.enabled
  const sample = {}, color = new Color()
  histogram.fill(0)
  for (let i = 0; i < placements.length; i++) {
    const p = placements[i]
    sample.biomeCell = p.biomeCell
    sample.surfaceCell = p.surfaceCell
    sample.layer = p.layer
    sample.x = origin.x + p.x
    sample.y = p.y
    sample.z = origin.z + p.z
    let tone
    if (aoPreview && ao) color.setScalar(ao.get(i))
    else if (mode === 'noise' && resolver.sampleTone) {
      tone = resolver.sampleTone(sample)
      color.setScalar(tone)
    }
    else {
      if (resolver.resolveColor) {
        resolver.resolveColor(sample, color)
        tone = resolver.lastTone
      }
      else color.set(resolver.resolve(sample))
      if (applyAO) color.multiplyScalar(ao.get(i))
    }
    if (Number.isFinite(tone)) histogram[Math.min(9, Math.max(0, Math.floor(tone * 10)))]++
    write(i, color)
  }
}
