function createChunkBuildWorker() {
  return new Worker(new URL('./chunkBuild.worker.js', import.meta.url), { type: 'module' })
}

export default class ChunkBuildWorkerPool {
  /**
   * @param {{ count: number, createWorker?: () => Worker }} options
   */
  constructor({ count, createWorker = createChunkBuildWorker }) {
    this.workers = []
    this.idleWorkers = []
    this.callbacks = new Map()
    this.nextJobId = 1

    for (let i = 0; i < count; i++) {
      let worker
      try {
        worker = createWorker()
      }
      catch (error) {
        this.terminate()
        throw error
      }
      worker.onmessage = ({ data }) => this.handleMessage(worker, data)
      worker.onerror = (event) => {
        event.preventDefault?.()
        this.failAll(event.message ?? 'Chunk build worker failed')
      }
      this.workers.push(worker)
      this.idleWorkers.push(worker)
    }
  }

  static create(chunkConfig = {}) {
    const count = chunkConfig.buildWorkers ?? 0
    if (count <= 0 || typeof Worker === 'undefined') {
      return null
    }
    try {
      return new ChunkBuildWorkerPool({ count })
    }
    catch (error) {
      console.warn('[ChunkBuildWorkerPool] Workers unavailable; using the synchronous builder.', error)
      return null
    }
  }

  hasIdleWorker() {
    return Boolean(this.failure) || this.idleWorkers.length > 0
  }

  /**
   * @param {object} job structured-cloneable build request
   * @param {(packed: object | null, error?: string) => void} onDone
   */
  run(job, onDone) {
    if (this.failure) {
      onDone(null, this.failure)
      return
    }
    const worker = this.idleWorkers.pop()
    if (!worker) {
      throw new Error('[ChunkBuildWorkerPool] No idle worker')
    }
    const id = this.nextJobId++
    this.callbacks.set(id, onDone)
    try {
      worker.postMessage({ ...job, id })
    }
    catch (error) {
      this.failAll(error)
    }
  }

  handleMessage(worker, { id, packed, error }) {
    const received = performance.now()
    this.idleWorkers.push(worker)
    const onDone = this.callbacks.get(id)
    this.callbacks.delete(id)
    onDone?.(error ? null : packed, error, received)
  }

  failAll(error) {
    this.failure = error
    const callbacks = [...this.callbacks.values()]
    this.callbacks.clear()
    for (const onDone of callbacks) {
      onDone(null, error)
    }
  }

  terminate() {
    for (const worker of this.workers) {
      worker.terminate()
    }
    this.workers.length = 0
    this.idleWorkers.length = 0
    this.callbacks.clear()
  }
}
