const TOUCH_LAYOUT = '(pointer: coarse), (max-width: 760px), (max-width: 1100px) and (max-height: 540px)'

export const flightTouchMarkup = `
  <div class="flight-stick hud-part" data-flight-stick role="group" aria-label="飞行摇杆：左右转向，上推下压，后拉爬升" aria-disabled="true">
    <svg viewBox="0 0 100 100" aria-hidden="true">
      <path fill="currentColor" d="m50 6 4.5 5.6h-9Zm44 44-5.6 4.5v-9ZM50 94l-4.5-5.6h9ZM6 50l5.6-4.5v9Z"/>
    </svg>
    <i class="flight-stick-thumb" aria-hidden="true"></i>
  </div>
  <button class="flight-dodge hud-part" type="button" data-flight-dodge disabled>
    <svg class="flight-roll-icon" viewBox="0 0 38 24" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="M28 10a9.5 9.5 0 1 0-2.6 9.2M28.5 3v7.5H21"/>
    </svg>
    <svg class="flight-dodge-icon" viewBox="0 0 38 24" fill="none" stroke="currentColor" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d="m4 3 12 9L4 21M21 3l12 9-12 9"/>
    </svg>
    <span data-maneuver-label>翻滚</span>
  </button>`

function bindHeldPointer(element, options, { start, move, end }) {
  let pointerId = null
  const release = (event) => {
    if (pointerId === null || (event && event.pointerId !== pointerId)) return
    const releasedId = pointerId
    pointerId = null
    if (element.hasPointerCapture(releasedId)) element.releasePointerCapture(releasedId)
    end(event?.type === 'pointerup')
  }
  element.addEventListener('pointerdown', (event) => {
    if (event.button !== 0 || pointerId !== null || !start(event)) return
    pointerId = event.pointerId
    element.setPointerCapture(pointerId)
    event.preventDefault()
  }, options)
  if (move) {
    element.addEventListener('pointermove', (event) => {
      if (event.pointerId === pointerId) move(event)
    }, options)
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture'])
    element.addEventListener(type, release, options)
  return release
}

export default class FlightTouchControls {
  constructor(root, options) {
    const document = root.ownerDocument
    const view = document.defaultView
    this.layout = view.matchMedia(TOUCH_LAYOUT)
    this.input = null
    this.stick = root.querySelector('[data-flight-stick]')
    this.dodge = root.querySelector('[data-flight-dodge]')
    this.maneuverLabel = this.dodge.querySelector('[data-maneuver-label]')
    this.cannon = root.querySelector('[data-touch-cannon]')
    this.missile = root.querySelector('[data-touch-missile]')

    this.releaseStick = bindHeldPointer(this.stick, options, {
      start: (event) => {
        if (!this.input) return false
        this.moveStick(event)
        return true
      },
      move: event => this.moveStick(event),
      end: () => {
        this.stick.style.removeProperty('--stick-x')
        this.stick.style.removeProperty('--stick-y')
        this.input?.setTouchAxes(0, 0)
      },
    })
    this.releaseCannon = bindHeldPointer(this.cannon, options, {
      start: () => {
        if (!this.input?.weaponsEnabled) return false
        this.input.setTouchCannon(true)
        this.cannon.setAttribute('data-held', '')
        return true
      },
      end: (released) => {
        this.input?.setTouchCannon(false, { cancelled: !released })
        this.cannon.removeAttribute('data-held')
      },
    })
    for (const [control, action] of [[this.cannon, 'cannon'], [this.missile, 'missile'], [this.dodge, 'roll']]) {
      // Pointer presses already fire on pointerdown. A click with no pointer count supports keyboard and AT.
      control.addEventListener('click', (event) => {
        if (event.detail === 0) this.input?.request(action)
      }, options)
      if (control === this.cannon) continue
      control.addEventListener('pointerdown', (event) => {
        if (!this.input || control.disabled || event.button !== 0) return
        this.input.request(action)
        event.preventDefault()
      }, options)
    }
    this.stick.addEventListener('contextmenu', event => event.preventDefault(), options)
    this.cannon.addEventListener('contextmenu', event => event.preventDefault(), options)

    const syncLayout = () => {
      this.setInput(null)
      root.classList.toggle('is-touch', this.layout.matches)
    }
    this.layout.addEventListener('change', syncLayout, options)
    view.addEventListener('resize', () => this.reset(), options)
    view.addEventListener('blur', () => this.reset(), options)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.reset()
    }, options)
    syncLayout()
  }

  setInput(input) {
    if (input === this.input) return
    this.reset()
    this.input = input
    this.stick.setAttribute('aria-disabled', String(!input))
    this.dodge.disabled = !input
    this.cannon.disabled = this.missile.disabled = !input?.weaponsEnabled
  }

  setMissileThreat(incoming) {
    if (this.dodge.hasAttribute('data-incoming') === incoming) return
    this.dodge.toggleAttribute('data-incoming', incoming)
    this.maneuverLabel.textContent = incoming ? '闪避' : '翻滚'
  }

  moveStick(event) {
    const { left, top, width, height } = this.stick.getBoundingClientRect()
    const travel = width * 0.29
    const x = event.clientX - left - width / 2
    const y = event.clientY - top - height / 2
    const distance = Math.hypot(x, y)
    const visualScale = travel / Math.max(travel, distance)
    this.stick.style.setProperty('--stick-x', `${x * visualScale}px`)
    this.stick.style.setProperty('--stick-y', `${y * visualScale}px`)
    const strength = Math.max(0, (Math.min(1, distance / travel) - 0.1) / 0.9)
    const axisScale = strength / (distance || 1)
    this.input.setTouchAxes(x * axisScale, -y * axisScale)
  }

  reset() {
    this.releaseStick()
    this.releaseCannon()
    this.input?.clearTouch()
  }
}
