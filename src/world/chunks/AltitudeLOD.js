// Clamp the previous fade between the climbing and descending curves. Reversing
// inside a band holds the current pose instead of jumping to the other curve.
function fade(agl, threshold, settings, previous) {
  const scaleAt = end => Math.max(0, Math.min(1, (end - agl) / settings.fadeBand))
  return Math.max(scaleAt(threshold * (1 - settings.hysteresis)), Math.min(previous, scaleAt(threshold)))
}

export default class AltitudeLOD {
  constructor(settings) {
    this.settings = settings
    this.level = 0
    this.agl = 0
    this.groundScale = 1
    this.treeScale = 1
    this.suspended = false
  }

  update(agl, vy) {
    const { middle, high, hysteresis, wakeSeconds } = this.settings
    this.agl = agl
    if (agl >= high) this.level = 2
    else if (agl <= middle * (1 - hysteresis)) this.level = 0
    else if ((agl >= middle && this.level === 0) || (agl <= high * (1 - hysteresis) && this.level === 2)) this.level = 1

    this.groundScale = fade(agl, middle, this.settings, this.groundScale)
    this.treeScale = fade(agl, high, this.settings, this.treeScale)
    const waking = vy < 0 && agl + vy * wakeSeconds <= high * (1 - hysteresis) + this.settings.fadeBand
    this.suspended = this.level === 2 && !waking
  }
}
