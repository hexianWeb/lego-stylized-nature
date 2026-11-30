import { Vector3 } from 'three/webgpu'
import { MISSILE_ROLL_WINDOW } from '../world/player/aircraftIncomingMissile.js'

const cannonRound = '<path fill="currentColor" d="M-4.5 0v-12C-4.5-20 0-27 0-27s4.5 7 4.5 15V0Zm-.5 4h3l-1 19Zm6 0h2.4l-1 14Z"/>'
const cannonIcon = `<svg viewBox="0 0 68 59" aria-hidden="true" focusable="false">
  <g transform="translate(19 22) rotate(42)">${cannonRound}</g>
  <g transform="translate(29 35) rotate(42)">${cannonRound}</g>
  <g transform="translate(43 46) rotate(42)">${cannonRound}</g>
</svg>`

const missileIcon = `<svg viewBox="0 0 32 26" aria-hidden="true" focusable="false">
  <path fill="currentColor" d="M29.9 1.5c.6 4.2-1.8 8.3-5 10.7l-8.1 6.3-3 5.3-2.6.7.1-4.4-3.6.1-2-2.5.9-3.4-4.2-1 1.4-2.3 6-1.8 8.1-6.3c3-2.3 7.3-3.1 11.9-1.4ZM5.1 20.4l1.5 1.8-4.5 2.4 3-4.2Z"/>
</svg>`

const warningIcon = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
  <path d="M12 2.8 22 20.2H2L12 2.8Zm0 6v4.4m0 2.9v.4" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`

const hullIcon = `<svg class="weapon-hull-icon" viewBox="0 0 28 22" aria-hidden="true">
  <path fill="currentColor" d="m14 1 13 5-2 5-11 6-11-6L1 6Zm0 18 10-5-1 3-9 5-9-5-1-3Z"/>
</svg>`

const lockCorner = `
  <path class="weapon-lock-shell" d="M0 29V9L9 0h21v8H14l-6 6v15Z"/>
  <path class="weapon-lock-face" d="M2 27V10l8-8h18v3H12l-7 7v15Z"/>
  <path class="weapon-lock-hardware" d="M10 20h2v6h-2zM20 10h6v2h-6z"/>
`

const lockMarker = `<svg class="weapon-lock-graphic" viewBox="0 0 100 100" aria-hidden="true" focusable="false">
  ${['translate(0 0)', 'translate(100 0) scale(-1 1)', 'translate(0 100) scale(1 -1)', 'translate(100 100) scale(-1 -1)']
    .map(transform => `<g transform="${transform}">${lockCorner}</g>`).join('')}
  <path class="weapon-lock-shell" d="M0 44h5l3 3v6l-3 3H0zM100 44h-5l-3 3v6l3 3h5z"/>
  <path class="weapon-lock-pin" d="M2 47h3v6H2zM98 47h-3v6h3z"/>
</svg>`

export const aircraftWeaponMarkup = `
  <div class="weapon-hud flight-panel hud-part" data-weapon-hud hidden>
    <div class="weapon-hit-flash" data-player-hit-flash aria-hidden="true" hidden></div>
    <div class="weapon-viewport" aria-hidden="true">
      <div class="weapon-enemies" data-enemy-sights>
        <div class="weapon-enemy-edges" data-enemy-edges></div>
      </div>
      <i class="weapon-aim" data-weapon-aim hidden></i>
      <div class="weapon-target" data-weapon-target hidden>
        <div class="weapon-lock-art">${lockMarker}<i class="weapon-lock-meter"></i></div>
      </div>
    </div>
    <div class="weapon-alert">
      <div class="weapon-warning weapon-incoming" data-incoming-missile aria-hidden="true" hidden>
        <strong class="weapon-incoming-title">${warningIcon}导弹逼近</strong>
        <span class="weapon-incoming-details">
          <i class="weapon-incoming-arrow"></i>
          <span data-incoming-bearing></span><span class="weapon-incoming-eta"></span>
          <span class="weapon-incoming-action"></span><kbd>R</kbd>
        </span>
      </div>
      <div class="weapon-warning weapon-counter" data-counter-prompt aria-hidden="true" hidden>
        <kbd>右键</kbd><span class="touch-only">导弹</span><strong>三连反击</strong><span data-counter-bearing></span>
      </div>
      <span class="weapon-action-announcement" role="alert" aria-atomic="true"></span>
      <div class="weapon-warning" data-player-damage role="status" hidden>
        ${warningIcon}<span class="weapon-warning-copy"></span>
      </div>
      <button class="weapon-retry" type="button" data-action="home" hidden>回到出生点</button>
    </div>
    <div class="weapon-status" role="group" aria-label="武器与机体状态">
      <div class="weapon-messages">
        <span class="weapon-feedback" data-weapon-feedback role="status" hidden></span>
        <span class="weapon-lock" data-weapon-lock role="status" hidden></span>
      </div>
      <div class="weapon-hull" data-player-hull role="status" hidden>
        <span class="weapon-hull-value"></span>
        <span class="weapon-hull-label" aria-hidden="true">机体</span>${hullIcon}
        <span class="weapon-hull-cells" aria-hidden="true"></span>
      </div>
      <div class="weapon-readout">
        <span class="weapon-ammo weapon-ammo-cannon">
          ${cannonIcon}<span>机炮</span><b id="cannon-ammo" data-cannon-ammo></b>
          <button class="weapon-touch-hit" type="button" data-touch-cannon aria-label="按住连射机炮" aria-describedby="cannon-ammo" disabled></button>
        </span>
        <span class="weapon-ammo weapon-ammo-missile">
          ${missileIcon}<span>导弹</span><b id="missile-ammo" data-missile-ammo></b><kbd aria-label="快捷键 M">M</kbd>
          <button class="weapon-touch-hit" type="button" data-touch-missile aria-label="发射导弹" aria-describedby="missile-ammo" disabled></button>
        </span>
      </div>
    </div>
  </div>`

const setText = (element, value) => {
  if (element.textContent !== value) element.textContent = value
}

const BEARINGS = ['正前', '右前', '右侧', '右后', '正后', '左后', '左侧', '左前']

function bearingName(angle) {
  const octant = Math.round(angle / (Math.PI / 4))
  return BEARINGS[(octant % 8 + 8) % 8]
}

export function enemyBearing(dx, dy, dz, yaw) {
  if (Math.hypot(dx, dz) < 1e-4) return dy >= 0 ? '正上' : '正下'
  return bearingName(Math.atan2(dz, dx) - yaw)
}

export function projectEnemyMarker(point, camera, cameraPoint, result) {
  cameraPoint.copy(point).applyMatrix4(camera.matrixWorldInverse)
  const projection = camera.projectionMatrix.elements
  const depth = -cameraPoint.z
  const horizontal = cameraPoint.x * projection[0]
  const vertical = -cameraPoint.y * projection[5]
  const x = horizontal / depth
  const y = vertical / depth
  if (depth > camera.near && depth <= camera.far && Math.abs(x) <= 0.96 && y >= -0.90 && y <= 0.96) {
    result.x = x
    result.y = y
    result.edge = false
    return
  }

  // Keep the camera-space side for rear contacts. Dividing by their negative
  // depth would send a left contact to the right edge.
  let edgeY = vertical + Math.max(0, -depth) * projection[5] * 0.54
  let span = Math.max(Math.abs(horizontal), Math.abs(edgeY))
  if (span < 1e-6) span = edgeY = 1
  result.x = horizontal / span
  result.y = edgeY / span
  result.angle = Math.atan2(edgeY, horizontal * camera.aspect)
  result.edge = true
}

export default class AircraftWeaponHUD {
  constructor(root, sizes) {
    this.root = root.querySelector('[data-weapon-hud]')
    this.sizes = sizes
    this.viewport = this.root.querySelector('.weapon-viewport')
    this.cannon = this.root.querySelector('[data-cannon-ammo]')
    this.missile = this.root.querySelector('[data-missile-ammo]')
    this.hull = this.root.querySelector('[data-player-hull]')
    this.hullCells = this.hull.querySelector('.weapon-hull-cells')
    this.hullValue = this.hull.querySelector('.weapon-hull-value')
    this.warning = this.root.querySelector('[data-player-damage]')
    this.damage = this.warning.querySelector('.weapon-warning-copy')
    this.incoming = this.root.querySelector('[data-incoming-missile]')
    this.incomingBearing = this.incoming.querySelector('[data-incoming-bearing]')
    this.incomingETA = this.incoming.querySelector('.weapon-incoming-eta')
    this.incomingAction = this.incoming.querySelector('.weapon-incoming-action')
    this.counter = this.root.querySelector('[data-counter-prompt]')
    this.counterBearing = this.counter.querySelector('[data-counter-bearing]')
    this.actionAnnouncement = this.root.querySelector('.weapon-action-announcement')
    this.retry = this.root.querySelector('.weapon-retry')
    this.hitFlash = this.root.querySelector('[data-player-hit-flash]')
    this.status = this.root.querySelector('[data-weapon-lock]')
    this.feedback = this.root.querySelector('[data-weapon-feedback]')
    this.aim = this.root.querySelector('[data-weapon-aim]')
    this.target = this.root.querySelector('[data-weapon-target]')
    this.enemySights = this.root.querySelector('[data-enemy-sights]')
    this.enemyEdges = this.root.querySelector('[data-enemy-edges]')
    this.enemyMarkers = []
    this.pendingEdges = []
    this.visibleEdges = []
    this.cameraPoint = new Vector3()
    this.aimPoint = new Vector3()
    this.projected = new Vector3()
  }

  hide() {
    this.root.hidden = true
  }

  setSuspended(suspended) {
    this.root.toggleAttribute('data-suspended', suspended)
  }

  placeMarker(element, point, camera) {
    const projected = this.projected.copy(point).applyMatrix4(camera.matrixWorldInverse)
    const depth = -projected.z
    if (depth <= camera.near || depth > camera.far) {
      element.hidden = true
      return 0
    }
    projected.applyMatrix4(camera.projectionMatrix)
    element.hidden = Math.abs(projected.x) > 1 || Math.abs(projected.y) > 1
    if (element.hidden) return 0
    element.style.left = `${(1 + projected.x) * 50}%`
    element.style.top = `${(1 - projected.y) * 50}%`
    return depth
  }

  createEnemyMarker() {
    const element = this.root.ownerDocument.createElement('span')
    element.className = 'weapon-enemy'
    element.setAttribute('data-enemy-indicator', '')
    element.innerHTML = '<i class="weapon-enemy-icon"></i><span class="weapon-enemy-label"></span>'
    return { element, label: element.lastElementChild, x: 0, y: 0, angle: 0, edge: false }
  }

  showEnemyMarker(marker) {
    const { element, edge, bearing, distance, alerted, tracked, counter } = marker
    const layer = edge ? this.enemyEdges : this.enemySights
    if (element.parentElement !== layer) layer.append(element)
    element.hidden = false
    element.dataset.placement = edge ? 'edge' : 'seen'
    element.dataset.bearing = bearing
    element.toggleAttribute('data-alerted', alerted)
    element.toggleAttribute('data-tracked', tracked)
    element.toggleAttribute('data-counter', counter)
    element.style.left = `${(1 + marker.x) * 50}%`
    element.style.top = `${(1 + marker.y) * 50}%`
    if (edge) {
      element.style.setProperty('--enemy-angle', `${marker.angle}rad`)
      const count = marker.count > 1 ? ` ×${marker.count}` : ''
      setText(marker.label, `${counter ? '反击 ' : ''}${distance} 格${count}`)
    }
    else if (counter) setText(marker.label, '反击')
  }

  updateEnemyMarkers(targets, player, lockedTarget, camera, cellSize, counterTarget) {
    const { position, yaw } = player.state
    const edges = this.pendingEdges
    const visibleEdges = this.visibleEdges
    edges.length = visibleEdges.length = 0
    let contactCount = 0
    for (const target of targets) {
      if (target.health <= 0) continue
      const i = contactCount++
      const marker = this.enemyMarkers[i] ?? (this.enemyMarkers[i] = this.createEnemyMarker())
      projectEnemyMarker(target.position, camera, this.cameraPoint, marker)
      const dx = target.position.x - position.x
      const dy = target.position.y - position.y
      const dz = target.position.z - position.z
      marker.bearing = enemyBearing(dx, dy, dz, yaw)
      marker.distance = Math.round(Math.hypot(dx, dy, dz) / cellSize)
      marker.alerted = target.attacking && target.alerted && !target.extending
      marker.tracked = target === lockedTarget
      marker.counter = target === counterTarget
      marker.priority = marker.counter ? 4 : marker.tracked ? 3 : target.firing ? 2 : marker.alerted ? 1 : 0
      marker.count = 1
      if (marker.edge) edges.push(marker)
      else if (marker.tracked && !this.target.hidden) marker.element.hidden = true
      else this.showEnemyMarker(marker)
    }
    for (let i = contactCount; i < this.enemyMarkers.length; i++)
      this.enemyMarkers[i].element.hidden = true

    // Closely packed contacts share a card so the nearest active threat stays legible.
    edges.sort((a, b) => b.priority - a.priority || a.distance - b.distance)
    const gapX = 202 / Math.max(160, this.sizes.width - 160)
    const gapY = 68 / Math.max(72, this.sizes.height * 0.53)
    for (const marker of edges) {
      const overlap = visibleEdges.find(other => Math.abs(marker.x - other.x) < gapX && Math.abs(marker.y - other.y) < gapY)
      if (overlap) {
        overlap.count++
        marker.element.hidden = true
      }
      else visibleEdges.push(marker)
    }
    for (const marker of visibleEdges) this.showEnemyMarker(marker)
  }

  updateHull(combat) {
    this.hull.hidden = !combat
    if (!combat) return
    const { hull, hullMax } = combat
    const health = `${hull}/${hullMax}`
    if (this.hull.dataset.health === health) return
    this.hull.dataset.health = health
    setText(this.hullValue, `机体 ${health}`)
    if (this.hullCells.childElementCount !== hullMax) {
      const cells = Array.from({ length: hullMax }, () => this.root.ownerDocument.createElement('i'))
      this.hullCells.replaceChildren(...cells)
    }
    for (let index = 0; index < hullMax; index++) {
      this.hullCells.children[index].toggleAttribute('data-filled', index < hull)
    }
  }

  updateActionPrompt(threat, counterTarget, playerState, touch = false) {
    this.incoming.hidden = !threat
    this.counter.hidden = !counterTarget || Boolean(threat)
    if (!threat) {
      if (counterTarget) {
        const { position, yaw } = playerState
        const point = counterTarget.position
        const direction = enemyBearing(point.x - position.x, point.y - position.y, point.z - position.z, yaw)
        setText(this.counterBearing, `目标${direction}`)
        const instruction = touch ? '点击导弹' : '按右键'
        setText(this.actionAnnouncement, `成功甩脱来弹，${instruction}三连反击，目标在${direction}`)
      }
      else setText(this.actionAnnouncement, '')
      return
    }
    const direction = bearingName(threat.bearing)
    const seconds = threat.timeToImpact
    const urgent = seconds <= MISSILE_ROLL_WINDOW
    const action = touch ? (urgent ? '立即闪避' : '准备闪避') : (urgent ? '现在翻滚' : '准备翻滚')
    this.incoming.toggleAttribute('data-urgent', urgent)
    this.incoming.style.setProperty('--incoming-bearing', `${threat.bearing}rad`)
    setText(this.incomingBearing, `${direction}来弹`)
    setText(this.incomingETA, Number.isFinite(seconds) ? `${(Math.ceil(Math.max(0, seconds) * 10) / 10).toFixed(1)} 秒` : '')
    setText(this.incomingAction, action)
    // Announce bearing or timing changes without reading the ticking countdown.
    const instruction = touch ? action : (urgent ? '现在按 R 翻滚' : '准备按 R 翻滚')
    setText(this.actionAnnouncement, `导弹来自${direction}，${instruction}`)
  }

  update(player, world, camera, touch = false) {
    const weapons = world.aircraftWeapons
    const combat = world.aircraftCombatStatus
    const feedback = world.aircraftWeaponFeedback
    const defeated = Boolean(combat?.defeated)
    if (!player?.enabled || !weapons || !camera) {
      this.hide()
      return
    }
    const suspended = player.paused && !defeated
    this.root.hidden = false
    this.setSuspended(suspended)
    setText(this.cannon, weapons.gunReload > 0 ? '装填中' : `${weapons.rounds}/${weapons.roundsMax}`)
    setText(this.missile, weapons.missileReload > 0 ? '装填中' : `${weapons.missilesLeft}/${weapons.missilesMax}`)
    this.cannon.parentElement.toggleAttribute('data-reloading', weapons.gunReload > 0)
    this.missile.parentElement.toggleAttribute('data-reloading', weapons.missileReload > 0)
    this.updateHull(combat)
    if (suspended) return
    const hitFlash = combat?.hitFlash ?? 0
    this.hitFlash.hidden = hitFlash <= 0
    if (hitFlash > 0) this.hitFlash.style.opacity = String(hitFlash)
    const incoming = defeated ? null : combat?.incomingMissile
    const targets = world.aircraftWeaponTargets ?? []
    const counterTarget = !defeated && !incoming && combat?.counterReady &&
      combat.counterTarget?.health > 0 && targets.includes(combat.counterTarget) ? combat.counterTarget : null
    this.updateActionPrompt(incoming, counterTarget, player.state, touch)
    this.missile.parentElement.toggleAttribute('data-counter-ready', Boolean(counterTarget))
    const damage = defeated ? '机体受损' : hitFlash > 0 ? '被击中' : combat?.pursuers > 0 ? '敌机正在追击' : ''
    this.warning.hidden = !damage || Boolean(incoming || counterTarget)
    if (damage) setText(this.damage, damage)
    this.retry.hidden = !defeated

    const target = counterTarget ? null : weapons.lockTarget
    const tracking = !defeated && Boolean(target)
    const locked = tracking && weapons.locked
    this.status.hidden = !tracking
    if (tracking) setText(this.status, locked ? (touch ? '已锁定 · 点击导弹' : '已锁定 · 右键 / M') : '锁定中')
    this.root.classList.toggle('is-locked', locked)
    this.feedback.hidden = !(feedback?.time > 0 && feedback.text)
    if (!this.feedback.hidden) setText(this.feedback, feedback.text)

    this.enemySights.hidden = defeated
    this.target.toggleAttribute('data-locked', locked)
    this.target.style.setProperty('--lock-progress', String(tracking ? weapons.lockProgress : 0))
    if (defeated) {
      this.aim.hidden = this.target.hidden = true
      return
    }
    const viewportHeight = `${this.sizes.height}px`
    if (this.viewport.style.height !== viewportHeight) this.viewport.style.height = viewportHeight
    camera.updateWorldMatrix(true, false)
    // Scale the overhead sight with the camera's framing so it stays near the aircraft.
    const aimDistance = player.view === 'top' ? (camera.userData.focusDistance ?? 12) * 0.105 : 24
    this.aimPoint.set(aimDistance, 0, 0).applyQuaternion(player.group.quaternion).add(player.state.position)
    this.placeMarker(this.aim, this.aimPoint, camera)
    if (target) {
      const depth = this.placeMarker(this.target, target.position, camera)
      if (depth) {
        const span = (target.radius ?? 0) * camera.projectionMatrix.elements[5] * this.sizes.height / depth
        this.target.style.setProperty('--lock-target-size', `${Math.round(span * 1.05)}px`)
      }
    }
    else this.target.hidden = true
    this.updateEnemyMarkers(targets, player, target, camera, world.config.terrain.cellSize, counterTarget)
  }
}
