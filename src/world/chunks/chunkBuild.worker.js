import { buildPackedChunk, createChunkBuilder, getChunkBuildTransfer } from './chunkBuildData.js'
import { buildRenderChunk, renderChunkTransfer } from './buildRenderChunk.js'

let builder = null
let builderEpoch = null

self.onmessage = ({ data }) => {
  const { id, epoch, config } = data
  try {
    if (builderEpoch !== epoch) {
      builder = createChunkBuilder(config)
      builderEpoch = epoch
    }
    const packed = data.brickBounds ? buildRenderChunk(builder, data) : buildPackedChunk(builder, data)
    self.postMessage({ id, packed }, data.brickBounds ? renderChunkTransfer(packed) : getChunkBuildTransfer(packed))
  }
  catch (error) {
    self.postMessage({ id, error: error?.stack ?? String(error) })
  }
}
