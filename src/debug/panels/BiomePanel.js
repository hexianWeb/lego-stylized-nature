export function createBiomePanel(debug, config, switchBiome) {
  const folder = debug.addFolder({ title: 'Biomes', expanded: false })
  const selection = { biomeId: config.biomeId }
  folder?.addBinding(selection, 'biomeId', {
    label: 'Level', options: Object.fromEntries(config.biomes.table.map(({ id }) => [id, id])),
  }).on('change', ({ value }) => switchBiome(value))
}
