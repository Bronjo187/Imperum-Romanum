// @ts-check

import { CAMERA_PRESETS, MAP_BOUNDS } from './italyGeography.js';

export const CAMERA_LIMITS = Object.freeze({
  MIN_X: -54,
  MAX_X: 50,
  MIN_Z: -54,
  MAX_Z: 60,
  MIN_DISTANCE: 22,
  MAX_DISTANCE: 145,
  MIN_PITCH: 0.42, // ~24° flacher Diorama-Winkel (niemals unter Wasser)
  MAX_PITCH: 1.32, // ~76° taktische Übersicht
  MIN_CAMERA_Y: MAP_BOUNDS.WATER_SURFACE_Y + 4.5,
  DAMPING: 10.5,
});

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Flüssige 3D-Strategie-Kamera (Schwenken, Zoomen, Drehen).
 *
 * Arbeitet ausschließlich über realDeltaTime mit framerate-unabhängiger
 * exponentieller Dämpfung — bleibt also auch während einer Pause zu 100% reaktiv.
 *
 * Steuerung:
 * - Linke Maustaste ziehen / WASD / Pfeiltasten: Schwenken (Pan)
 * - Rechte Maustaste ziehen / Q & E: Drehen (Yaw & Pitch)
 * - Mausrad: Zoomen
 */
export class CameraController3D {
  /**
   * @param {object} params
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../../vendor/three/three.module.min.js').PerspectiveCamera} params.camera
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {(clientX: number, clientY: number) => void} [params.onHoverMove]
   * @param {() => void} [params.onHoverLeave]
   */
  constructor({ canvas, camera, gameState, onHoverMove = null, onHoverLeave = null }) {
    this._canvas = canvas;
    this._camera = camera;
    this._gameState = gameState;
    this._onHoverMove = onHoverMove;
    this._onHoverLeave = onHoverLeave;

    const initial = CAMERA_PRESETS.overview;

    // Zielwerte (werden sofort durch Input verändert)
    this._target = {
      x: initial.x,
      z: initial.z,
      distance: initial.distance,
      yaw: initial.yaw,
      pitch: initial.pitch,
    };

    // Aktuelle gedämpfte Werte (interpolieren über realDeltaTime)
    this._current = { ...this._target };

    /** @type {Set<string>} */
    this._keysPressed = new Set();

    /** @type {'none' | 'pan' | 'rotate'} */
    this._dragMode = 'none';
    this._dragThresholdMet = false;
    this._downPointerX = 0;
    this._downPointerY = 0;
    this._lastPointerX = 0;
    this._lastPointerY = 0;

    this._bindEvents();
    this._applyCameraTransform();
    this._syncState();
  }

  _bindEvents() {
    // Kontextmenü auf Canvas unterdrücken, damit Rechtsklick-Drehen sauber funktioniert
    this._canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    this._canvas.addEventListener('pointerdown', (e) => {
      // Rechtsklick, Mittelklick oder Shift+Linksklick -> Drehen (Orbit)
      if (e.button === 2 || e.button === 1 || (e.button === 0 && e.shiftKey)) {
        this._dragMode = 'rotate';
      } else if (e.button === 0) {
        this._dragMode = 'pan';
      } else {
        return;
      }

      this._dragThresholdMet = false;
      this._downPointerX = e.clientX;
      this._downPointerY = e.clientY;
      this._lastPointerX = e.clientX;
      this._lastPointerY = e.clientY;
      this._canvas.setPointerCapture(e.pointerId);
    });

    this._canvas.addEventListener('pointermove', (e) => {
      if (this._dragMode === 'none') {
        if (this._onHoverMove) {
          this._onHoverMove(e.clientX, e.clientY);
        }
        return;
      }

      // 5px Deadzone: Kurze Klicks (< 5 px) gehören der Einheiten-Steuerung und ruckeln die Kamera nicht
      if (!this._dragThresholdMet) {
        const travel = Math.hypot(e.clientX - this._downPointerX, e.clientY - this._downPointerY);
        if (travel < 5) {
          return;
        }
        this._dragThresholdMet = true;
        this._lastPointerX = e.clientX;
        this._lastPointerY = e.clientY;
        this._canvas.classList.add(this._dragMode === 'rotate' ? 'is-rotating' : 'is-dragging');
        return;
      }

      const dx = e.clientX - this._lastPointerX;
      const dy = e.clientY - this._lastPointerY;
      this._lastPointerX = e.clientX;
      this._lastPointerY = e.clientY;

      if (this._dragMode === 'pan') {
        // Kamerarelatives Schwenken proportional zur aktuellen Zoom-Distanz
        const panScale = this._target.distance * 0.00145;
        const cosY = Math.cos(this._current.yaw);
        const sinY = Math.sin(this._current.yaw);

        const moveX = (-dx * cosY - dy * sinY) * panScale;
        const moveZ = (dx * sinY - dy * cosY) * panScale;

        this._target.x = clamp(this._target.x + moveX, CAMERA_LIMITS.MIN_X, CAMERA_LIMITS.MAX_X);
        this._target.z = clamp(this._target.z + moveZ, CAMERA_LIMITS.MIN_Z, CAMERA_LIMITS.MAX_Z);
      } else if (this._dragMode === 'rotate') {
        this._target.yaw -= dx * 0.0065;
        this._target.pitch = clamp(
          this._target.pitch + dy * 0.0055,
          CAMERA_LIMITS.MIN_PITCH,
          CAMERA_LIMITS.MAX_PITCH
        );
      }
    });

    const endDrag = () => {
      this._dragMode = 'none';
      this._dragThresholdMet = false;
      this._canvas.classList.remove('is-dragging', 'is-rotating');
    };
    this._canvas.addEventListener('pointerup', endDrag);
    this._canvas.addEventListener('pointercancel', endDrag);

    this._canvas.addEventListener('pointerleave', () => {
      if (this._dragMode === 'none' && this._onHoverLeave) {
        this._onHoverLeave();
      }
    });

    // Mausrad-Zoom (funktioniert auch in Pause)
    this._canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const zoomFactor = e.deltaY > 0 ? 1.12 : 0.89;
        this._target.distance = clamp(
          this._target.distance * zoomFactor,
          CAMERA_LIMITS.MIN_DISTANCE,
          CAMERA_LIMITS.MAX_DISTANCE
        );
      },
      { passive: false }
    );

    // Tastatur: WASD / Pfeile (Schwenken) + Q / E (Drehen)
    window.addEventListener('keydown', (e) => {
      if (this._isEditableTarget(e.target)) return;
      if (
        [
          'KeyW',
          'KeyA',
          'KeyS',
          'KeyD',
          'KeyQ',
          'KeyE',
          'ArrowUp',
          'ArrowDown',
          'ArrowLeft',
          'ArrowRight',
        ].includes(e.code)
      ) {
        this._keysPressed.add(e.code);
      }
    });

    window.addEventListener('keyup', (e) => {
      this._keysPressed.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this._keysPressed.clear();
      endDrag();
    });
  }

  /** @param {EventTarget | null} target */
  _isEditableTarget(target) {
    if (!(target instanceof HTMLElement)) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  /**
   * Fliegt die Kamera sanft zu einem Preset (overview, alps, apennines, sicily).
   * @param {keyof typeof CAMERA_PRESETS} presetKey
   */
  focusPreset(presetKey) {
    const preset = CAMERA_PRESETS[presetKey] || CAMERA_PRESETS.overview;
    this._target.x = preset.x;
    this._target.z = preset.z;
    this._target.distance = preset.distance;
    this._target.yaw = preset.yaw;
    this._target.pitch = preset.pitch;
  }

  /**
   * Schwenkt die 3D-Kamera sanft auf eine beliebige 3D-Weltposition (z. B. Zentrieren auf Einheit).
   * @param {number} wx
   * @param {number} wz
   * @param {number} [targetDistance]
   */
  focusWorldPoint(wx, wz, targetDistance) {
    this._target.x = clamp(wx, CAMERA_LIMITS.MIN_X, CAMERA_LIMITS.MAX_X);
    this._target.z = clamp(wz, CAMERA_LIMITS.MIN_Z, CAMERA_LIMITS.MAX_Z);
    if (typeof targetDistance === 'number' && Number.isFinite(targetDistance)) {
      this._target.distance = clamp(
        targetDistance,
        CAMERA_LIMITS.MIN_DISTANCE,
        CAMERA_LIMITS.MAX_DISTANCE
      );
    }
  }

  reset() {
    this.focusPreset('overview');
  }

  /**
   * Echtzeit-Update der 3D-Kamera (läuft JEDEN Frame über realDeltaTime, auch bei Pause!).
   * @param {number} realDeltaTime
   */
  update(realDeltaTime) {
    if (realDeltaTime <= 0) return;

    // 1) Tastatur-Schwenken (WASD / Pfeile) relativ zum aktuellen Yaw
    let forward = 0;
    let right = 0;
    if (this._keysPressed.has('KeyW') || this._keysPressed.has('ArrowUp')) forward += 1;
    if (this._keysPressed.has('KeyS') || this._keysPressed.has('ArrowDown')) forward -= 1;
    if (this._keysPressed.has('KeyD') || this._keysPressed.has('ArrowRight')) right += 1;
    if (this._keysPressed.has('KeyA') || this._keysPressed.has('ArrowLeft')) right -= 1;

    if (forward !== 0 || right !== 0) {
      const len = Math.hypot(forward, right);
      const nf = forward / len;
      const nr = right / len;
      const speed = (24 + this._target.distance * 0.52) * realDeltaTime;

      const sinY = Math.sin(this._current.yaw);
      const cosY = Math.cos(this._current.yaw);

      // Vorwärtsrichtung auf der XZ-Ebene ist (-sin(yaw), -cos(yaw))
      // Rechtsrichtung auf der XZ-Ebene ist (cos(yaw), -sin(yaw))
      const dx = (-sinY * nf + cosY * nr) * speed;
      const dz = (-cosY * nf - sinY * nr) * speed;

      this._target.x = clamp(this._target.x + dx, CAMERA_LIMITS.MIN_X, CAMERA_LIMITS.MAX_X);
      this._target.z = clamp(this._target.z + dz, CAMERA_LIMITS.MIN_Z, CAMERA_LIMITS.MAX_Z);
    }

    // 2) Tastatur-Drehen (Q / E)
    const rotSpeed = 1.45 * realDeltaTime;
    if (this._keysPressed.has('KeyQ')) this._target.yaw += rotSpeed;
    if (this._keysPressed.has('KeyE')) this._target.yaw -= rotSpeed;

    // 3) Exponentielle Dämpfung (100% framerate-unabhängig)
    const alpha = 1 - Math.exp(-CAMERA_LIMITS.DAMPING * realDeltaTime);
    this._current.x += (this._target.x - this._current.x) * alpha;
    this._current.z += (this._target.z - this._current.z) * alpha;
    this._current.distance += (this._target.distance - this._current.distance) * alpha;
    this._current.yaw += (this._target.yaw - this._current.yaw) * alpha;
    this._current.pitch += (this._target.pitch - this._current.pitch) * alpha;

    this._applyCameraTransform();
    this._syncState();
  }

  _applyCameraTransform() {
    const x = clamp(this._current.x, CAMERA_LIMITS.MIN_X, CAMERA_LIMITS.MAX_X);
    const z = clamp(this._current.z, CAMERA_LIMITS.MIN_Z, CAMERA_LIMITS.MAX_Z);
    const distance = clamp(this._current.distance, CAMERA_LIMITS.MIN_DISTANCE, CAMERA_LIMITS.MAX_DISTANCE);
    const pitch = clamp(this._current.pitch, CAMERA_LIMITS.MIN_PITCH, CAMERA_LIMITS.MAX_PITCH);
    const yaw = this._current.yaw;

    const horizDist = Math.cos(pitch) * distance;
    // Sicherheits-Clamp: Kamera-Auge bleibt garantiert über der Wasseroberfläche
    const camY = Math.max(CAMERA_LIMITS.MIN_CAMERA_Y, Math.sin(pitch) * distance);
    const camX = x + Math.sin(yaw) * horizDist;
    const camZ = z + Math.cos(yaw) * horizDist;

    this._camera.position.set(camX, camY, camZ);
    this._camera.lookAt(x, 0.5, z);
  }

  _syncState() {
    const yawDeg = (((this._current.yaw * 180) / Math.PI) % 360 + 360) % 360;
    const pitchDeg = (this._current.pitch * 180) / Math.PI;

    this._gameState.camera.x = this._current.x;
    this._gameState.camera.y = this._current.z;
    this._gameState.camera.z = this._current.z;
    this._gameState.camera.distance = this._current.distance;
    this._gameState.camera.yawDeg = yawDeg;
    this._gameState.camera.pitchDeg = pitchDeg;
    // Kompatibilitätswert für Zoom-Anzeige
    this._gameState.camera.zoom = Number((102 / this._current.distance).toFixed(2));
  }
}
