// 13 layer bits leave room for minimap flags in the collision grid's two bytes.
const LAYER = 0x1fff, WATER = 0x2000, SHORE = 0x4000, LAVA = 0x8000

export function surfaceWord(cell, layer) {
  return layer | (cell.isWater ? WATER : 0) | (cell.isShore ? SHORE : 0) | (cell.isLava ? LAVA : 0)
}

export default class ChunkSurfaceGrid {
  constructor({ surface, origin, size, biomeId, placementCells, halo }) {
    this.origin = origin
    this.visibleSize = size
    this.halo = 0
    this.heightField = { width: size, depth: size }
    this.words = surface
    this.biomeCell = { biomeId, weights: { [biomeId]: 1 } }
    // Only a treesOnly request needs raw slopes, water depth and seed halo
    // later. Keep them flat, and only decode cells actually visited by pass 2.
    if (placementCells) {
      this.placementMap = new ChunkSurfaceGrid({ surface: placementCells, origin, size: size + 2 * halo, biomeId })
      this.placementMap.halo = halo
      this.placementMap.visibleSize = size
    }
  }

  getHeight(x, z) { return this.words[z * this.heightField.width + x] & LAYER }
  getBiomeCell() { return this.biomeCell }
  getSurfaceCell(x, z) {
    const size = this.heightField.width
    if (x < 0 || z < 0 || x >= size || z >= size) return null
    const bits = this.words[z * size + x]
    return { height: bits & LAYER, isWater: Boolean(bits & WATER), isShore: Boolean(bits & SHORE),
      isLava: Boolean(bits & LAVA), slope: this.words.BYTES_PER_ELEMENT === 4 ? bits >>> 16 : 0 }
  }
}
