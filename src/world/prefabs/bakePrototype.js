import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { getTreePart } from './treeMaterial.js'

function sampleMap(texture) {
  if (!texture?.image) return null
  const { width, height } = texture.image
  const canvas = new OffscreenCanvas(width, height)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  ctx.drawImage(texture.image, 0, 0)
  const { data } = ctx.getImageData(0, 0, width, height)
  const uv = new THREE.Vector2(), sample = new THREE.Color()
  return (color, coords, i) => {
    texture.transformUv(uv.fromBufferAttribute(coords, i))
    const x = Math.min(width - 1, Math.max(0, Math.floor(uv.x * width)))
    const y = Math.min(height - 1, Math.max(0, Math.floor(uv.y * height)))
    const at = 4 * (y * width + x)
    sample.setRGB(data[at] / 255, data[at + 1] / 255, data[at + 2] / 255, THREE.SRGBColorSpace)
    color.multiply(sample)
  }
}

export function bakePrototype(scene, entry, biome, transparent = false, keepMap = false) {
  const parts = []
  const tint = entry.biomeTints?.[biome.id]
  const tintColor = tint && new THREE.Color(tint.color)
  scene.updateMatrixWorld(true)
  scene.traverse(child => {
    if (!child.isMesh || child.material.transparent !== transparent) return
    const geometry = child.geometry.clone().applyMatrix4(child.matrixWorld)
    const attrs = geometry.attributes
    if (!attrs.normal) geometry.computeVertexNormals()
    const count = attrs.position.count
    const colors = new Float32Array(count * 3), modes = new Float32Array(count)
    const source = child.material
    const sample = !keepMap && attrs.uv ? sampleMap(source.map) : null
    const color = new THREE.Color(), vertex = new THREE.Color()
    const treePart = entry.category === 'tree' && getTreePart(child)
    const palette = entry.instanceColors && child.name.endsWith(entry.instanceColors.meshNameSuffix)
    modes.fill(treePart === 'root' ? 3 : treePart === 'leaf' ? 2 : palette ? 1 : 0)
    for (let i = 0; i < count; i++) {
      color.copy(source.color)
      if (tintColor) color.lerp(tintColor, tint.strength)
      if (attrs.color) color.multiply(vertex.fromBufferAttribute(attrs.color, i))
      sample?.(color, attrs.uv, i)
      color.toArray(colors, i * 3)
    }
    // Normalize interleaved GLTF attributes and indexed/non-indexed builders.
    const part = new THREE.BufferGeometry()
    for (const name of ['position', 'normal']) {
      const array = new Float32Array(count * 3), v = new THREE.Vector3()
      for (let i = 0; i < count; i++) v.fromBufferAttribute(attrs[name], i).toArray(array, i * 3)
      part.setAttribute(name, new THREE.BufferAttribute(array, 3))
    }
    part.setIndex(geometry.index ?? Array.from({ length: count }, (_, i) => i))
    part.setAttribute('aBaseColor', new THREE.BufferAttribute(colors, 3))
    part.setAttribute('aColorMode', new THREE.BufferAttribute(modes, 1))
    if (biome.id === 'desert') {
      // The skull's printed face lies inside triangles; sampling only the UV
      // corners erases it. Other desert meshes use the same shader with mask 0.
      const printUV = new Float32Array(count * 3)
      if (keepMap && source.map && attrs.uv) {
        for (let i = 0; i < count; i++) {
          printUV[3 * i] = attrs.uv.getX(i)
          printUV[3 * i + 1] = attrs.uv.getY(i)
          printUV[3 * i + 2] = 1
        }
      }
      part.setAttribute('printUV', new THREE.BufferAttribute(printUV, 3))
    }
    parts.push(part)
    geometry.dispose()
  })
  if (!parts.length) return null
  const merged = mergeGeometries(parts)
  for (const part of parts) part.dispose()
  merged.computeBoundingBox()
  return merged
}
