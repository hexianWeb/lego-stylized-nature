import { STUD_SHADING_DEFAULTS } from '../materials/tsl/legoStudsConfig.js'
import { selectRenderQuality } from '../renderer/renderQuality.js'
import { BRICK_LOD_DEFAULTS } from './bricks/BrickLOD.js'
import { createTerrainColorSettings } from './bricks/terrainColorScheme.js'
import { CHUNK_TRANSITION_DEFAULTS } from './chunks/ChunkColumnTransition.js'
import { DEFAULT_AIRCRAFT_CONFIG } from './player/aircraftMotion.js'

const renderQuality = selectRenderQuality()

export const worldConfig = {
  biomeId: 'autumnForest',
  seed: 20260608,
  postProcessing: {
    enabled: true,
  },
  terrain: {
    width: 128,
    depth: 128,
    maxHeight: 64,
    layerHeight: 0.095,
    cellSize: 0.2,
    castShadow: renderQuality.name !== 'mobile',
    brickLOD: { ...BRICK_LOD_DEFAULTS },
    studShading: { ...STUD_SHADING_DEFAULTS },
    material: {
      roughness: 0.44,
      clearcoat: 0.16,
      clearcoatRoughness: 0.33,
    },
    waterLevel: 3,
    noiseScale: 72,
    noiseOctaves: 4,
    noiseGain: 0.5,
    noiseLacunarity: 2,
    color: createTerrainColorSettings(),
    ao: {
      enabled: true,
      previewGrayscale: false,
      strength: 2.2,
      min: 0.18,
      /** Grid steps sampled along each of 8 directions. Max value must be ≤ chunks.halo. */
      sampleDistances: [1, 2, 4, 8],
      /** Softens far samples: atten = 1 / (1 + (dist - 1) * falloff). */
      distanceFalloff: 0.25,
      creviceScale: 3.0,
      horizonWeight: 0.58,
      creviceWeight: 0.52,
    },
  },
  biomes: {
    cellSize: 384,
    jitter: 0.6,
    blendWidth: 48,
    warp: { amplitude: 80, scale: 320 },
    originBiome: 'autumnForest',
    previewBiome: '',
    table: [
      { id: 'forest', weight: 4 },
      { id: 'autumnForest', weight: 3 },
      { id: 'desert', weight: 2 },
      { id: 'volcano', weight: 1 },
      { id: 'snowForest', weight: 2 },
      // Compact flower hills rather than another forest-sized region.
      { id: 'meadow', weight: 2, regionScale: 0.6 },
      { id: 'wetland', weight: 2 },
    ],
  },
  placement: {
    prefabDetail: 'full',
    enablePrefabs: true,
    enableTrees: true,
    rotationStep: Math.PI / 2,
    prefabCapacity: {
      default: 128,
      tree: 128,
      flora: 512,
      rock: 512,
      plant: 256,
      waterAccent: 64,
      waterPlant: 256,
      prop: 128,
    },
  },
  chunks: {
    enabled: true,
    size: renderQuality.name === 'mobile' ? 84 : 96,
    /** Must cover terrain AO sampleDistances (max 8) and placement neighbor lookups. */
    halo: 8,
    windowRadius: 1,
    altitudeLOD: { middle: 18, high: 42, hysteresis: 0.18, fadeBand: 2.5, wakeSeconds: 1.5, radius: 5 },
    /** Coarse biome-colored boxes cover pending chunks; cellSpan is in terrain cells. */
    placeholder: {
      enabled: true, radius: 3, cellSpan: 12,
      // First ring outside the detailed window. 'boxes' is the equal-density
      // instanced control; 'coarse' restores the original distant boxes.
      midground: { mode: 'surface', cellSpan: 6, heightLayers: 2, brickSeams: true },
    },
    /** World-anchored voxel cloud layer over the placeholder window. */
    clouds: { enabled: true, cellSpan: 4, baseHeight: 3.35, thickness: 0.76 },
    maxPendingBuildsPerFrame: 1,
    maxPrefabBuildsPerFrame: 1,
    /** Shared main-thread budget; individual chunk/prefab populations are atomic and may exceed it. */
    mainThreadBudgetMs: 4,
    /** Web Workers that generate terrain, placements and AO off the main thread; 0 builds on the main thread. */
    buildWorkers: 2,
    /** Seconds per column / across the chunk; riseDistance is in world units. */
    transition: { ...CHUNK_TRANSITION_DEFAULTS },
    visibilityPadding: 1,
    /** World-unit gap between adjacent chunks. */
    debugSpacing: 0,
  },
  player: {
    aircraft: {
      enabled: true,
      ...DEFAULT_AIRCRAFT_CONFIG,
      appearance: 'model',
      assetName: 'playerAircraftModel',
      view: 'top',
      atmosphere: {
        enabled: true,
        sky: '#add7e0',
        turbidity: 3,
        groundAlbedo: 0.25,
        skyIntensity: 1,
        sunDiskIntensity: 5,
        hazeDensity: 0.024,
        hazeHeightFalloff: 0.11,
        hazeBaseHeight: 1.5,
        hazeStartDistance: 7,
        hazeFadeStart: 28,
        hazeFadeEnd: 52,
      },
      invertY: true,
      cameraFollow: { enabled: true },
      visualAttitude: {
        turbulence: {
          enabled: true,
          pitchAmplitude: 0.011,
          rollAmplitude: 0.017,
          yawAmplitude: 0.007,
          verticalAmplitude: 0.013,
          frequency: 1.1,
          pitchFrequencyScale: 1,
          rollFrequencyScale: 1.35,
          yawFrequencyScale: 0.75,
          verticalFrequencyScale: 1.6,
          minSpeedRatio: 0.05,
          fullSpeedRatio: 0.45,
        },
      },
      wingAirflow: {
        enabled: true,
        sampleLife: 0.56,
        emitInterval: 0.034,
        minEmitDistance: 0.050,
        capacity: 32,
        maxSamples: 15,
        minSpeedRatio: 0.04,
        breakAngleDeg: 62,
        width: 0.040,
        tipWidthRatio: 0,
        bellPower: 1.35,
        verticalOffset: 0.045,
        opacity: 0.54,
        speedOpacity: 0.48,
        accelerationBoost: 0.37,
        pulseStrength: 0.01,
        color: '#f7fbff',
        additive: true,
        showAnchors: false,
      },
    },
  },
  water: {
    enableWater: true,
    castShadow: true,
    darkColor: '#0757A6',
    midColor: '#168FD2',
    lightColor: '#42DDEB',
    textureScale: 0.1,
    flowSpeed: 0.6,
    flowStrength: 0.72,
    flowVariance: 0.55,
    roughness: 0.39,
    clearcoat: 0.16,
    clearcoatRoughness: 0.33,
  },
  lava: {
    roughness: 0.3,
    clearcoat: 0.45,
    clearcoatRoughness: 0.2,
  },
}
