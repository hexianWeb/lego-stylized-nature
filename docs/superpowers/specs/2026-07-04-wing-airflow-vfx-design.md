# Wing Airflow VFX Design

## Goal

The player aircraft uses world-space ribbon trails to show airflow over both wings. At cruising speed the trails are visible, and aircraft boost makes them brighter.

## Scope

This design covers:

- left and right wing airflow ribbons attached to the player aircraft
- world-space sample emission from configurable wing anchors
- fixed-capacity ring buffers for low-GC runtime updates
- ribbon mesh rebuilding from typed arrays each frame
- speed-driven visibility with boost-driven opacity
- config-driven tuning in `worldConfig.player.aircraft.wingAirflow`
- debug controls under the existing Player Aircraft panel
- focused tests for config normalization and sample/ribbon behavior

This design does not cover:

- physical aerodynamic simulation
- terrain or chunk generation changes
- collision, lift, stall, or wind gameplay
- sound
- GPU compute particles
- minimap or HUD changes

## World-Space Trails

1. Add one left and one right anchor to the aircraft.
2. Each side records recent anchor positions in a fixed-capacity ring buffer.
3. Each sample stores position, tangent, age, and speed ratio.
4. Expired samples are removed by lifetime.
5. Neighboring samples are connected into camera-facing ribbon quads.
6. Sharp direction changes can break a ribbon segment.
7. A soft alpha texture shapes the ribbon so each segment fades along length and width.

The effect root cancels the aircraft model's world transform so previously emitted samples stay in world space as the aircraft moves and turns.

## Visual Behavior

Airflow appears when aircraft speed is above a small threshold.

The target behavior:

- cruising or gliding with speed: airflow remains visible
- boost: airflow opacity increases with the aircraft's smoothed boost value
- low speed or stopped: new samples stop and old samples fade out by lifetime
- sharp turns: ribbon segments can break instead of forming long stretched triangles
- fast straight movement: ribbon appears smoother and longer

This preserves motion history around turns while making acceleration feel more forceful.

## Architecture

`wingAirflowVFX.js` exports `DEFAULT_WING_AIRFLOW_CONFIG`, `normalizeWingAirflowConfig(config)`, and `createWingAirflowVFX(parent, config)`.

`PlayerAircraft` owns the effect:

- normalize `playerConfig.wingAirflow` in the constructor
- create the effect after the aircraft model and visual root are available
- update it from `PlayerAircraft.update()` after motion and transforms are applied
- pass `delta`, `elapsed`, the active world camera, aircraft state, motion max speed, and `state.boost` as `input.thrustInput`
- dispose it from `PlayerAircraft.dispose()`

The VFX object should own its scene objects, generated textures, geometry attributes, and materials. It should not reach into world terrain, chunk manager, prefab placement, or renderer internals.

## Anchor Placement

Each airframe supplies its own `wingAnchors`. The model and sprite airframes define them in `modelAircraft.js` and `spriteAircraft.js`. A `wingAirflow.anchors` entry in the aircraft configuration can override individual values.

The effective local anchor positions are:

```text
left:  [-(wingHalfWidth + outwardOffset), upOffset, backOffset]
right: [ wingHalfWidth + outwardOffset, upOffset, backOffset]
```

The effect converts both local anchor positions to world space before recording samples.

## Sampling Model

Each side keeps fixed arrays:

- `position`: `Float32Array(capacity * 3)`
- `tangent`: `Float32Array(capacity * 3)`
- `age`: `Float32Array(capacity)`
- `speed`: `Float32Array(capacity)`

### Sampling Defaults in `WorldConfig`

```js
sampleLife: 0.56,
emitInterval: 0.034,
minEmitDistance: 0.050,
maxSamples: 15,
capacity: 32,
minSpeedRatio: 0.04,
breakAngleDeg: 62
```

On update:

1. Increment ages.
2. Drop expired tail samples.
3. Compute speed ratio from `state.velocity.length() / maxSpeed`.
4. Emit only when speed ratio is above `minSpeedRatio`.
5. Require both `emitInterval` and `minEmitDistance` before adding a new sample.
6. Clamp visible sample count to `maxSamples`.

Tangent should follow the aircraft velocity when velocity is non-zero. If speed is almost zero, fallback to the aircraft forward direction.

## Ribbon Geometry

Each side owns one dynamic `THREE.BufferGeometry` with preallocated arrays:

- positions: `(capacity - 1) * 4 * 3`
- uvs: `(capacity - 1) * 4 * 2`
- indices: `(capacity - 1) * 6`

Each connected pair of samples writes one quad. The quad faces the active camera by crossing the sample tangent with the direction from the sample to the camera.

Segment width depends on the sample's age and speed ratio.

```text
life = age / sampleLife
bell = sin(PI * life) ^ bellPower
width = baseWidth * mix(tipWidthRatio, 1, bell) * (0.72 + 0.28 * speedRatio)
```

### Ribbon Defaults in `WorldConfig`

```js
width: 0.040,
tipWidthRatio: 0,
bellPower: 1.35,
verticalOffset: 0.045
```

## Material

The ribbon's `THREE.MeshBasicMaterial` uses a generated `THREE.CanvasTexture` with a soft center that fades toward the edges.

### Material Defaults in `WorldConfig`

```js
color: '#f7fbff',
opacity: 0.54,
speedOpacity: 0.48,
accelerationBoost: 0.37,
pulseStrength: 0.01,
additive: true
```

Runtime opacity combines the base opacity, contributions from speed and boost, and a small optional pulse. The boost contribution scales with the speed ratio.

The `additive` setting switches between additive and normal blending.

## Debug Controls

The debug pane places the controls in `Player Aircraft` → `Wing Airflow`.

- `enabled`
- `outwardOffset`
- `backOffset`
- `upOffset`
- `sampleLife`
- `emitInterval`
- `minEmitDistance`
- `maxSamples`
- `breakAngleDeg`
- `width`
- `opacity`
- `speedOpacity`
- `accelerationBoost`
- `color`
- `additive`
- `showAnchors`

Changing `enabled` should toggle the effect root visibility. Parameters should affect the next update without requiring world regeneration.

## Resource Management

The VFX module owns:

- two ribbon meshes
- two dynamic geometries
- generated canvas texture
- materials
- two anchor debug markers

`dispose()` must remove the root from its parent and dispose owned geometries, materials, and generated textures.

No GLB resource or aircraft model material should be mutated by the airflow system.

## Error Handling

- Invalid numeric config values fall back to defaults.
- `maxSamples` cannot exceed `capacity`.
- `capacity` must be at least 2.
- Disabling the effect clears its sample history and hides both trails.
- Without a camera, the effect hides the ribbons for that frame.

## Integration Points

- `src/world/player/wingAirflowVFX.js`
  - ribbon implementation and sampling helpers
- `src/world/player/PlayerAircraft.js`
  - normalize config, create/update/dispose VFX, add debug bindings
- `src/world/WorldConfig.js`
  - `player.aircraft.wingAirflow` defaults
- `test/wingAirflowVFX.test.js`
  - focused utility and behavior tests
- `test/playerAircraftConfig.test.js`
  - check the default airflow configuration
- `test/playerAircraftSystem.test.js`
  - cover trail behavior during pause, reset, and map-boundary crossings

## Testing

Automated tests should cover:

- config normalization falls back for invalid values
- `maxSamples` clamps to `capacity`
- low speed does not emit samples
- meaningful speed emits samples after interval and distance gates
- boost increases ribbon opacity
- expired samples are removed by lifetime
- sharp tangent changes can prevent segment connection
- disposing the VFX removes scene objects and disposes owned resources
- `PlayerAircraft` creates airflow only when aircraft and config are enabled

Manual verification should check:

- airflow appears around both wings once the aircraft gains speed
- airflow remains visible while gliding with speed
- applying boost makes the airflow brighter
- old trails fade out cleanly when stopping
- sharp turns do not create broken giant triangles
- debug controls tune anchors and width live
- `pnpm build` succeeds

## Acceptance Criteria

- The aircraft has visible left and right wing airflow in normal gameplay.
- Airflow remains visible at cruise speed.
- Boost makes the airflow brighter.
- Sampling and ribbon geometry reuse fixed-capacity buffers.
- The VFX is owned and disposed by `PlayerAircraft`.
- Tuning lives in `worldConfig.player.aircraft.wingAirflow`.
- Debug controls expose the major visual parameters.
