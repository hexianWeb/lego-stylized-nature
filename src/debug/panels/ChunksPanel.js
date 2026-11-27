export function createChunksPanel(debug, config, chunkManager) {
  const folder = debug.addFolder({ title: 'Chunks', expanded: false })
  if (!folder || !config.chunks) {
    return
  }

  folder.addBinding(config.chunks, 'debugSpacing', {
    label: 'Debug Spacing',
    min: 0,
    max: 32,
    step: 0.5,
  }).on('change', () => {
    chunkManager?.setDebugSpacing(config.chunks.debugSpacing)
  })

  const midground = config.chunks.placeholder?.midground
  const lod = chunkManager?.altitudeLOD
  if (lod) {
    const altitude = folder.addFolder({ title: 'Altitude LOD', expanded: false })
    altitude.addBinding(lod, 'level', { readonly: true, label: 'Flight LOD' })
    altitude.addBinding(lod, 'agl', { readonly: true, label: 'Above ground' })
    altitude.addBinding(lod.settings, 'middle', { min: 10, max: 24, step: 0.5, label: 'Trees only' })
    altitude.addBinding(lod.settings, 'high', { min: 32, max: 60, step: 0.5, label: 'Coarse only' })
    altitude.addBinding(lod.settings, 'radius', { readonly: true, label: 'High radius' })
  }
  if (midground) {
    const mid = folder.addFolder({ title: 'Midground', expanded: true })
    mid.addBinding(midground, 'mode', {
      label: 'Geometry',
      options: { 'Stepped surface': 'surface', 'Same-density boxes': 'boxes', 'Original coarse boxes': 'coarse' },
    })
    mid.addBinding(midground, 'brickSeams', { label: 'Brick seams' })
  }

  const transition = config.chunks.transition
  if (transition) {
    const animationFolder = folder.addFolder({ title: 'Column Transition', expanded: true })
    animationFolder.addBinding(transition, 'enabled', { label: 'Enabled' })
    animationFolder.addBinding(transition, 'columnDuration', {
      label: 'Column Time',
      min: 0.05,
      max: 2,
      step: 0.05,
    })
    animationFolder.addBinding(transition, 'waveDuration', {
      label: 'Wave Time',
      min: 0,
      max: 3,
      step: 0.05,
    })
    animationFolder.addBinding(transition, 'riseDistance', {
      label: 'Rise Distance',
      min: 0,
      max: 12,
      step: 0.1,
    })
  }
}
