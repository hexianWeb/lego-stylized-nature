import test from 'node:test'
import assert from 'node:assert/strict'
import * as THREE from 'three/webgpu'
import ChunkColumnTransition from '../src/world/chunks/ChunkColumnTransition.js'

test('GPU reveal preserves instance data, bounds and culling through completion and recycling', () => {
  const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial(), 2)
  const before = mesh.instanceMatrix.array.slice()
  const version = mesh.instanceMatrix.version
  const state = new THREE.Vector4(0, 0, 0, 0)
  const reveal = new ChunkColumnTransition({ chunkSize: 2, state })
  for (const direction of [{ x: 1, z: 1 }, { x: 0, z: -1 }]) {
    reveal.start(1, direction, { columnDuration: 1, waveDuration: 1 })
    reveal.capture(mesh)
    assert.equal(mesh.userData.columnReveal, state)
    assert.equal(mesh.frustumCulled, false)
    reveal.update(0.5)
    const first = direction.x ? 0 : 2
    assert.equal(reveal.progressAt(first), 0.5)
    assert.equal(reveal.progressAt(3 - first), 0)
    reveal.update(2)
    assert.equal(mesh.userData.columnReveal, undefined)
    assert.equal(state.w, 0)
    assert.equal(mesh.frustumCulled, true)
    reveal.discard()
    assert.equal(mesh.instanceMatrix.version, version)
    assert.deepEqual(mesh.instanceMatrix.array, before)
  }
  mesh.geometry.dispose()
  mesh.material.dispose()
  mesh.dispose()
})
