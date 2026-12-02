# Terrain color workflow

Open the development page with `#debug`, then expand **World → Terrain Colors**.
Select the biome whose level you are viewing to see palette edits in the scene.

## Color scheme

Each biome has independent `surface`, `subsurface`, `deep`, and `shore` palettes.
The seven current biomes use authored palettes from `src/world/biomes/definitions/`,
with tone counts that vary by biome and layer.
Biomes without an authored palette fall back to three colors generated around their base color.
Each brick selects one exact palette color; there is no color interpolation.
The renderer converts the authored sRGB hex colors to linear sRGB for shading.

| Biome | Surface | Soil / rock | Shore |
| --- | --- | --- | --- |
| Forest | Cool green to yellow-green | Brown earth, moss-tinted gray rock | Sand with an olive accent |
| Autumn Forest | Leaf litter, coarse dirt, rust grass, sunlit orange, yellow poplar | Chestnut earth, warm gray to ochre rock | Light red clay, paler than the rust grass |
| Desert | Ochre to pale golden sand | Terracotta earth, muted sandstone | Light cream sand |
| Volcano | Rare magma, blackstone, blue-gray basalt | Cool basalt columns, mauve charcoal | Light mauve gravel, paler than the basalt |
| Snow Forest | Icy blue to snow white | Blue-gray soil and slate | Pale ice blue |
| Meadow | Grass green to yellow-green | Warm earth, gray stone | Pale sand |
| Wetland | Deep green to soft yellow-green | Olive earth, cool gray-green rock | Muted olive to tan |

Higher tones generally move toward warmer/lighter colors, so the existing height influence
reinforces each style. Rock and grass prefab biome tints are configured separately in
`src/assets/manifests/biomePrefabs.js`. Tree leaf and trunk colors come from [the biome's tree settings](tree-configuration.md).

- Choose a biome and layer to edit its palette.
- Edit colors and their **Tone center** positions; endpoints stay at 0 and 1.
- Selection boundaries lie halfway between neighboring tone centers. With
  centers at 0, 0.5, and 1, the main color covers tones 0.25–0.75. At a boundary,
  the higher center wins. Move centers to adjust each color's region.
- Add/remove colors (2–8 colors per palette). A new entry copies an existing
  color until you choose its color; it does not generate an intermediate shade.
- **Save scheme** downloads a versioned JSON file; **Load scheme** applies one.
  Export includes every biome's palettes and noise/height settings, but excludes preview
  state, terrain generation settings, lighting, and AO.
- Version 2 uses discrete selection. Version 1 schemes can also be loaded: their
  authored anchor colors become palette entries, with the default height settings.

Schemes live in `world.config.terrain.color`. Debug edits belong to the current level instance.
Save JSON to keep a scheme across level changes or page reloads.

## Noise

The color field uses global logical grid coordinates, independent of chunk size,
instance order, and chunk debug spacing. A brick is sampled once; its entire
instance receives one base color.

- Surface/shore: 2D low-frequency simplex noise.
- Subsurface/deep: 3D low-frequency simplex noise, with a weak horizontally
  warped layer signal. The default layer weight is 0.12, so regions dominate.
- Region size is measured in horizontal cells; rock/band size and bend are
  measured in vertical brick layers.
- Color seed is independent of the terrain-generation seed.
- Brick variation is a small deterministic offset in the tone coordinate. It
  can change palette selection near boundaries, but never creates a new shade.

## Height influence

**Terrain height influence** adds a limited bias to the noise-derived tone. It
uses the generated surface height of the column, including the terrain height
curve. Rock noise still varies vertically between bricks in that column.

- **Influence** defaults to 0.25; 0 disables height influence, with a maximum of 0.5.
- **From / To (layers)** define a global normalization range (default 0–36).
  Set the range to match the elevations whose colors you want to influence.
- Higher terrain favors later palette entries; lower terrain favors earlier ones.
  You control what colors those entries represent.
- The global range is shared by all chunks, so chunk boundaries do not reset
  height normalization. The noise amplitude is preserved when influence changes.

The combined tone mapping is:

```text
height01 = clamp((surfaceHeight - heightMin) / (heightMax - heightMin), 0, 1)
heightBias = (height01 - 0.5) * heightInfluence
t = clamp(0.5 + 0.5 * contrast * noise + bias + heightBias + brickVariation, 0, 1)
color = palette entry closest to t
```

## Tuning order

1. Select **Noise / tone** to judge region size, rock proportions, layer bending,
   and height bias. Start with large regions and a low layer weight.
2. Select **Base colors** to tune the discrete palette without lighting or AO
   modulation. Contrast controls spread around the main color; bias shifts the
   whole field. Adjust height influence until elevations guide the colors while
   individual noise regions remain recognizable.
3. Inspect **Loaded bricks · all biomes/layers** for the tone histogram. Its
   percentages describe all loaded terrain instances, not just the selected palette.
   Refresh distribution after moving the camera/player to another region.
4. Select **Final material** to inspect the colors under the scene's lighting.
5. Save the scheme before comparing another seed or palette.

Color edits and JSON imports rebuild the active terrain chunk window so the compact
brick data includes the new colors. In full-map mode, edits refresh the instance-color
buffers in place. Preview modes isolate terrain by hiding water, lava, prefabs, and the aircraft.
