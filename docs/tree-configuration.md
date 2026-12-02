# Tree configuration

Tree models are shared prefab assets, but each biome can configure their colors and selection weights independently in `src/world/biomes/definitions/`:

```js
trees: {
  leafColor: '#2e8b3c',
  trunkColor: '#6e4a28',
  variantWeights: { treeModel: 3, fruitTreeModel: 1, cTreeModel: 1 },
},
prefabs: [
  { id: 'tree', density: 0.015, minHeight: 4, maxSlope: 2 },
  // Other prefab rules follow in priority order.
],
```

- `leafColor` and `trunkColor` set the base colors independently of the terrain palette. Missing colors use the default forest green and brown. The prefab shader varies those colors by world grid position.
- `variantWeights` keys match the `source` names of variants in `src/assets/manifests/biomePrefabs.js`, not GLB paths. Omitted sources and nonpositive or invalid weights are excluded. An empty object disables all tree variants, allowing later prefab rules to use those cells. Omitting `variantWeights` uses the manifest weights.
- Keep density, height and slope limits in the tree's prefab rule, such as `tree` or `snowPine`. Trees and other large props use spaced candidates on a coarse grid. Each terrain cell can host at most one prefab placement.
- A new tree model still needs a resource in `src/assets/sources.js` and a variant in the prefab manifest. Biome weights select among those registered variants.
- Reload the level after editing weights or colors. The level selects tree assets using the configured weights and builds the prefab material with the configured colors.
