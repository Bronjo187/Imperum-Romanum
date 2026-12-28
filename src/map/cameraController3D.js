// @ts-check

import { CAMERA_PRESETS, MAP_BOUNDS } from './italyGeography.js';

export const CAMERA_LIMITS = Object.freeze({
  MIN_X: -190,
  MAX_X: 198,
  MIN_Z: -174,
  MAX_Z: 108,
  MIN_DISTANCE: 2.3,
  /** Unterhalb dieses Abstands folgt der Blickpunkt weich der Geländehöhe. */
  CLOSE_DISTANCE: 9,
  MAX_DISTANCE: 345,
  MIN_PITCH: 0.42, // ~24° flacher Diorama-Winkel (niemals unter Wasser)
  MAX_PITCH: 1.32, // ~76° taktische Übersicht
  MIN_CAMERA_Y: MAP_BOUNDS.WATER_SURFACE_Y + 1.8,
  /** Ganz nah darf das Auge tiefer über das Wasser. */
  NEAR_CAMERA_Y: MAP_BOUNDS.WATER_SURFACE_Y + 0.8,
  /** Neigung, zu der die Kamera im Nahbereich sanft hinkippt (flacher = mehr Silhouette). */
  NEAR_PITCH: 0.56,
  DAMPING: 10.5,
  /** Schwenktempo (Tasten & Bildschirmrand): Sockel + Anteil je Zoom-Abstand, in Welt-Einheiten/s. */
  PAN_SPEED_BASE: 1.5,
  PAN_SPEED_PER_DISTANCE: 0.75,
  /** Standard des Reglers "Schwenktempo" (1 = volles Tempo der beiden Werte oben). */
  PAN_SPEED_DEFAULT: 0.7,
  EDGE_SCROLL_MARGIN_PX: 168,
  EDGE_SCROLL_SPEED_MULT: 1.05,
  EDGE_SCROLL_CURVE_POWER: 1.15,
});

/** Fehlersuche: `?tempo=0.5` schwenkt mit Tasten und Bildschirmrand halb so schnell. */
const PAN_FACTOR = Number(new URLSearchParams(globalThis.location?.search ?? '').get('tempo')) || 1;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Flüssige 3D-Strategie-Kamera im Hearts-of-Iron-IV-Stil (Edge-Scrolling, Schwenken, Zoomen, Drehen).
 *
 * Arbeitet ausschließlich über realDeltaTime mit framerate-unabhängiger
 * exponentieller Dämpfung — bleibt also auch während einer Pause zu 100% reaktiv.
 *
 * Steuerung (HOI4-inspiriert):
 * - Mauszeiger am Bildschirmrand (Edge-Scroll) / Mittelklick ziehen / WASD / Pfeiltasten: Schwenken (Pan)
 * - Rechte Maustaste ziehen / Q & E: Drehen (Yaw & Pitch)
 * - Mausrad: Zoomen
 * - Linke Maustaste bleibt vollständig frei für Einzel- & Rechteck-Auswahl (Marquee)
 */
export class CameraController3D {
  /**
   * @param {object} params
   * @param {HTMLCanvasElement} params.canvas
   * @param {import('../../vendor/three/three.module.min.js').PerspectiveCamera} params.camera
   * @param {import('../state/gameState.js').GameState} params.gameState
   * @param {(clientX: number, clientY: number) => void} [params.onHoverMove]
   * @param {() => void} [params.onHoverLeave]
   * @param {(x: number, z: number) => number} [params.getGroundHeight]
   */
  constructor({ canvas, camera, gameState, onHoverMove = null, onHoverLeave = null, getGroundHeight = null }) {
    this._getGroundHeight = getGroundHeight;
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

    // HOI4 Edge-Scrolling Zustand (nur aktiv wenn Mauszeiger >= 200 ms über dem Karten-Canvas am Rand steht)
    this._edgeScrollEnabled = true;
    this._panSpeed = CAMERA_LIMITS.PAN_SPEED_DEFAULT;
    this._edgeScrollDwellSec = 0.2;
    this._edgeScrollDwellTime = 0;
    this._pointerOverCanvas = false;
    this._pointerClientX = 0;
    this._pointerClientY = 0;

    this._bindEvents();
    this._applyCameraTransform();
    this._syncState();
  }

  /**
   * Aktiviert oder deaktiviert Bildschirmrand-Scrolling (HOI4-Stil).
   * @param {boolean} enabled
   */
  setEdgeScrollEnabled(enabled) {
    this._edgeScrollEnabled = Boolean(enabled);
    if (!this._edgeScrollEnabled) {
      this._edgeScrollDwellTime = 0;
    }
  }

  /**
   * Tempo für Tasten & Bildschirmrand (Maus-Ziehen bleibt 1:1).
   * @param {number} factor
   */
  setPanSpeed(factor) {
    this._panSpeed = factor;
  }

  get isEdgeScrollEnabled() {
    return this._edgeScrollEnabled;
  }

  _bindEvents() {
    // Kontextmenü auf Canvas unterdrücken, damit Rechtsklick-Drehen & Rechtsklick-Befehle sauber funktionieren
    this._canvas.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // Globale Mausposition für HOI4-Randscrolling (pausiert automatisch über UI-Panels/Modals)
    window.addEventListener('pointermove', (e) => {
      this._pointerClientX = e.clientX;
      this._pointerClientY = e.clientY;
      this._pointerOverCanvas = e.target === this._canvas;
      if (!this._pointerOverCanvas) {
        this._edgeScrollDwellTime = 0;
      }
    });

    document.documentElement.addEventListener('mouseleave', () => {
      this._pointerOverCanvas = false;
      this._edgeScrollDwellTime = 0;
    });

    this._canvas.addEventListener('pointerdown', (e) => {
      // Linksklick (button 0) gehört vollständig der Einzel- & Rechteck-Auswahl!
      // Mittelklick (button 1) -> Kamera schwenken (HOI4-Standard)
      // Rechtsklick (button 2) -> Kamera drehen (ab 5px Deadzone, kurzer Klick = Einheitenbefehl)
      if (e.button === 1) {
        e.preventDefault();
        this._dragMode = 'pan';
      } else if (e.button === 2) {
        this._dragMode = 'rotate';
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
      this._pointerOverCanvas = false;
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
      this._pointerOverCanvas = false;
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
   * Berechnet den sanften HOI4-Randscroll-Vektor (forward/right im Bereich -1..1),
   * wenn der Mauszeiger am Rand des sichtbaren Karten-Canvas liegt.
   * @returns {{ forward: number, right: number }}
   */
  _computeEdgeScrollVector() {
    if (
      !this._edgeScrollEnabled ||
      !this._pointerOverCanvas ||
      this._dragMode !== 'none' ||
      this._canvas.classList.contains('is-box-selecting')
    ) {
      return { forward: 0, right: 0 };
    }
    // Kein Edge-Scroll solange ein Modal (Curia / Werft / Dilemma / Game Over) geöffnet ist
    if (document.querySelector('#modal-stack-host .modal-layer, #game-over-modal:not([hidden])')) {
      return { forward: 0, right: 0 };
    }

    // Strikt kein Edge-Scroll solange der Cursor über irgendeinem UI-Element liegt
    if (typeof document.elementFromPoint === 'function') {
      const topEl = document.elementFromPoint(this._pointerClientX, this._pointerClientY);
      if (topEl && topEl !== this._canvas) {
        return { forward: 0, right: 0 };
      }
    }

    const rect = this._canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { forward: 0, right: 0 };
    }

    const marginX = Math.min(CAMERA_LIMITS.EDGE_SCROLL_MARGIN_PX, rect.width * 0.24);
    const marginY = Math.min(CAMERA_LIMITS.EDGE_SCROLL_MARGIN_PX, rect.height * 0.26);
    const curve = CAMERA_LIMITS.EDGE_SCROLL_CURVE_POWER;
    const relX = this._pointerClientX - rect.left;
    const relY = this._pointerClientY - rect.top;

    if (relX < 0 || relX > rect.width || relY < 0 || relY > rect.height) {
      return { forward: 0, right: 0 };
    }

    let right = 0;
    let forward = 0;

    if (relX < marginX) {
      const t = (marginX - relX) / marginX;
      right -= Math.pow(t, curve);
    } else if (relX > rect.width - marginX) {
      const t = (relX - (rect.width - marginX)) / marginX;
      right += Math.pow(t, curve);
    }

    if (relY < marginY) {
      const t = (marginY - relY) / marginY;
      forward += Math.pow(t, curve);
    } else if (relY > rect.height - marginY) {
      const t = (relY - (rect.height - marginY)) / marginY;
      forward -= Math.pow(t, curve);
    }

    return {
      forward: forward * CAMERA_LIMITS.EDGE_SCROLL_SPEED_MULT,
      right: right * CAMERA_LIMITS.EDGE_SCROLL_SPEED_MULT,
    };
  }

  /** Gedämpfter Blickpunkt & Abstand (nur lesen; für die Detail-Stufen). */
  get view() {
    return this._current;
  }

  /**
   * Echtzeit-Update der 3D-Kamera (läuft JEDEN Frame über realDeltaTime, auch bei Pause!).
   * @param {number} realDeltaTime
   */
  update(realDeltaTime) {
    if (realDeltaTime <= 0) return;

    // 1) Tastatur-Schwenken (WASD / Pfeile) + HOI4 Bildschirmrand-Schwenken (Edge-Scroll mit 200 ms Verweildauer)
    let forward = 0;
    let right = 0;
    if (this._keysPressed.has('KeyW') || this._keysPressed.has('ArrowUp')) forward += 1;
    if (this._keysPressed.has('KeyS') || this._keysPressed.has('ArrowDown')) forward -= 1;
    if (this._keysPressed.has('KeyD') || this._keysPressed.has('ArrowRight')) right += 1;
    if (this._keysPressed.has('KeyA') || this._keysPressed.has('ArrowLeft')) right -= 1;

    if (forward === 0 && right === 0) {
      const edge = this._computeEdgeScrollVector();
      if (edge.forward !== 0 || edge.right !== 0) {
        this._edgeScrollDwellTime += realDeltaTime;
        if (this._edgeScrollDwellTime >= this._edgeScrollDwellSec) {
          forward = edge.forward;
          right = edge.right;
        }
      } else {
        this._edgeScrollDwellTime = 0;
      }
    } else {
      this._edgeScrollDwellTime = 0;
    }

    if (forward !== 0 || right !== 0) {
      const len = Math.hypot(forward, right);
      const scale = len > 1 ? 1 / len : 1;
      const nf = forward * scale;
      const nr = right * scale;
      // Skaliert mit dem sichtbaren Zoom: nah langsam und genau, weit weg zügig
      const speed =
        (CAMERA_LIMITS.PAN_SPEED_BASE + this._current.distance * CAMERA_LIMITS.PAN_SPEED_PER_DISTANCE) *
        realDeltaTime *
        this._panSpeed *
        PAN_FACTOR;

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
    let pitch = clamp(this._current.pitch, CAMERA_LIMITS.MIN_PITCH, CAMERA_LIMITS.MAX_PITCH);
    // Nahbereich: weich in die flachere Tabletop-Perspektive kippen
    const near = clamp((7 - distance) / 5, 0, 1);
    if (pitch > CAMERA_LIMITS.NEAR_PITCH) pitch += (CAMERA_LIMITS.NEAR_PITCH - pitch) * near * 0.45;
    const yaw = this._current.yaw;

    const horizDist = Math.cos(pitch) * distance;
    // Sicherheits-Clamp: Kamera-Auge bleibt garantiert über der Wasseroberfläche
    const camX = x + Math.sin(yaw) * horizDist;
    const camZ = z + Math.cos(yaw) * horizDist;

    let lookY = 0.5;
    let floorY = CAMERA_LIMITS.MIN_CAMERA_Y + (CAMERA_LIMITS.NEAR_CAMERA_Y - CAMERA_LIMITS.MIN_CAMERA_Y) * near;
    const close = clamp((CAMERA_LIMITS.CLOSE_DISTANCE - distance) / 4, 0, 1);
    if (close > 0 && this._getGroundHeight) {
      lookY += (this._getGroundHeight(x, z) - lookY) * close;
      // Nicht in Berge eintauchen; aufgesetzte Alpenkämme brauchen mehr Abstand
      const ground = this._getGroundHeight(camX, camZ);
      floorY = Math.max(floorY, ground + (ground > 3 ? 3 - near * 1.6 : 1 - near * 0.45));
    }
    const camY = Math.max(floorY, lookY - 0.5 * (1 - near) + Math.sin(pitch) * distance);

    this._camera.position.set(camX, camY, camZ);
    this._camera.lookAt(x, lookY, z);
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
