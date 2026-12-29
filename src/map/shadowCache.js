// @ts-check

import * as THREE from '../../vendor/three/three.module.min.js';

/**
 * Zweistufige Schattenkarte. Sie umfasst immer die ganze Landkarte, hängt also nicht von der
 * Kamera ab. Deshalb gibt es sie doppelt:
 *
 * - `still`: alles Unbewegte (Gelände, Wälder, Städte). Wird einmal gezeichnet; ändert sich etwas
 *   (Nebel gibt Land frei, Stadt baut aus), wird nur das betroffene Rechteck erneuert.
 * - `live`: die Karte, die die Shader lesen. Je Bild werden nur die Felder unter bewegten Dingen
 *   aus `still` zurückkopiert (blitFramebuffer) und die Bewegten darübergezeichnet.
 *
 * Schwenken und Zoomen zeichnen damit keine Landschaft mehr in die Schattenkarte. Das Ergebnis ist
 * dasselbe wie beim vollständigen Zeichnen, weil je Punkt ohnehin nur die kleinste Tiefe zählt.
 */

/** Weiter entfernte bewegte Dinge (mit eigener Position) können nicht ins Bild schatten. */
const CASTER_RADIUS = 8;
/** Kantenlänge der Kopierfelder in Schattenpunkten. */
const FIELD = 32;
/** So viele Rechtecke der unbewegten Karte werden je Bild höchstens erneuert (Rest im nächsten Bild). */
const PATCHES_PER_FRAME = 6;

/** @typedef {{ x0: number, y0: number, x1: number, y1: number }} Rect Schattenpunkte, x1/y1 ausschließlich */

const overlaps = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
const area = (r) => (r.x1 - r.x0) * (r.y1 - r.y0);

export class ShadowCache {
  /**
   * @param {object} params
   * @param {THREE.WebGLRenderer} params.renderer
   * @param {THREE.Scene} params.scene
   * @param {THREE.DirectionalLight} params.sun einzige Lichtquelle mit Schatten, unbewegt
   * @param {import('./viewCulling.js').ViewCuller} params.culler
   */
  constructor({ renderer, scene, sun, culler }) {
    this._renderer = renderer;
    this._scene = scene;
    this._sun = sun;
    this._culler = culler;
    this._size = sun.shadow.mapSize.width;
    const target = (name) => {
      const map = new THREE.WebGLRenderTarget(this._size, this._size, {
        minFilter: THREE.NearestFilter,
        magFilter: THREE.NearestFilter,
      });
      map.texture.name = name;
      return map;
    };
    this._still = target('Schatten_unbewegt');
    this._still.scissorTest = true;
    this._live = target('Schatten');
    sun.shadow.map = this._live;

    /** Zeichnet während `warmUp` alles auf dem üblichen Weg. */
    this.bypass = false;
    this._stale = true;
    this._pending = false;
    this._hash = 0;
    this._liveKey = NaN;
    this._tick = 0;
    /** @type {Map<number, { mesh: THREE.Mesh, hash: number, rect: Rect, tick: number }>} Unbewegtes in der Karte */
    this._records = new Map();
    /** @type {Map<object, THREE.InstancedMesh>} je Culler-Eintrag ein Netz nur für den Schatten */
    this._twins = new Map();
    /** @type {Rect[]} */
    this._patches = [];
    /** @type {THREE.Mesh[]} bewegte Schattenwerfer im Bild */
    this._movers = [];
    this._fields = Math.ceil(this._size / FIELD);
    this._covered = new Uint8Array(this._fields * this._fields);
    this._dirty = new Uint8Array(this._fields * this._fields);

    this._frustum = new THREE.Frustum();
    this._matrix = new THREE.Matrix4();
    this._sphere = new THREE.Sphere();
    this._corner = new THREE.Vector3();
    this._bits = new Float32Array(1);
    this._ints = new Int32Array(this._bits.buffer);
    /** Liste statt Szenengraph: der Schatten-Durchgang zeichnet genau diese Netze. */
    this._list = { visible: true, layers: { test: () => false }, children: /** @type {any[]} */ ([]) };

    /** Zeichnet alle Ebenen, auch Netze nur für den Schatten (three.js prüft hier nur `layers`). */
    this._eye = { layers: new THREE.Layers() };
    this._eye.layers.enableAll();

    this._map = renderer.shadowMap;
    this._draw = this._map.render;
    this._map.render = (lights, root, camera) => this._render(lights, root, camera);
    this._onRestored = () => this.invalidate();
    renderer.domElement.addEventListener('webglcontextrestored', this._onRestored);
  }

  /** Beim nächsten Bild alles neu zeichnen. */
  invalidate() {
    this._stale = true;
  }

  // ------------------------------------------------------------------ Änderungen erkennen

  _mix(value) {
    this._bits[0] = value;
    this._hash = (Math.imul(this._hash, 16777619) ^ this._ints[0]) | 0;
  }

  _mixMesh(mesh) {
    const e = mesh.matrixWorld.elements;
    this._mix(mesh.id);
    this._mix(mesh.geometry.id);
    this._mix(e[0]);
    this._mix(e[1]);
    this._mix(e[2]);
    this._mix(e[5]);
    this._mix(e[6]);
    this._mix(e[9]);
    this._mix(e[10]);
    this._mix(e[12]);
    this._mix(e[13]);
    this._mix(e[14]);
    this._mix(mesh.geometry.attributes.position.version ?? 0);
    if (mesh.isInstancedMesh) {
      this._mix(mesh.count);
      this._mix(mesh.instanceMatrix.version);
    }
  }

  _visit(object, moving) {
    if (!object.visible) return;
    const live = moving || object.userData.shadowMoves === true;
    if (object.isMesh && object.castShadow) {
      const entry = object.userData.cullEntry;
      if (live || entry?.moving) this._visitMover(object);
      // Pflanzen und Bauteile aus dem Culler zeichnet ihr eigenes Schatten-Netz
      else if (!entry) this._visitStill(object);
    }
    const children = object.children;
    for (let i = 0; i < children.length; i++) this._visit(children[i], live);
  }

  _visitMover(mesh) {
    if (mesh.isInstancedMesh && mesh.count === 0) return;
    const e = mesh.matrixWorld.elements;
    if (e[12] !== 0 || e[14] !== 0) {
      this._sphere.center.set(e[12], e[13], e[14]);
      this._sphere.radius = CASTER_RADIUS;
      if (!this._frustum.intersectsSphere(this._sphere)) return;
    }
    this._movers.push(mesh);
    this._mixMesh(mesh);
  }

  _visitStill(mesh) {
    const before = this._hash;
    this._hash = 0;
    this._mixMesh(mesh);
    const hash = this._hash;
    this._hash = before;
    const record = this._records.get(mesh.id);
    if (record) {
      record.tick = this._tick;
      if (record.hash === hash) return;
      this._patch(record.rect);
      record.hash = hash;
      record.rect = this._rectOfMesh(mesh);
      this._patch(record.rect);
      return;
    }
    const rect = this._rectOfMesh(mesh);
    this._records.set(mesh.id, { mesh, hash, rect, tick: this._tick });
    this._patch(rect);
  }

  // ------------------------------------------------------------------ Rechtecke

  /** Weltkugel → Rechteck in Schattenpunkten (paralleles Licht: die Größe bleibt überall gleich). */
  _rectOfSphere(sphere) {
    const { shadow } = this._sun;
    const c = this._corner.copy(sphere.center).applyMatrix4(shadow.matrix);
    const rx = (sphere.radius / (shadow.camera.right - shadow.camera.left)) * this._size;
    const ry = (sphere.radius / (shadow.camera.top - shadow.camera.bottom)) * this._size;
    return this._clip(c.x * this._size - rx, c.y * this._size - ry, c.x * this._size + rx, c.y * this._size + ry);
  }

  _rectOfBox(box) {
    let x0 = Infinity;
    let y0 = Infinity;
    let x1 = -Infinity;
    let y1 = -Infinity;
    for (let i = 0; i < 8; i++) {
      const c = this._corner
        .set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z)
        .applyMatrix4(this._sun.shadow.matrix);
      x0 = Math.min(x0, c.x);
      y0 = Math.min(y0, c.y);
      x1 = Math.max(x1, c.x);
      y1 = Math.max(y1, c.y);
    }
    return this._clip(x0 * this._size, y0 * this._size, x1 * this._size, y1 * this._size);
  }

  /** @returns {Rect} */
  _clip(x0, y0, x1, y1) {
    const fit = (v) => Math.max(0, Math.min(this._size, v));
    return { x0: fit(Math.floor(x0) - 1), y0: fit(Math.floor(y0) - 1), x1: fit(Math.ceil(x1) + 1), y1: fit(Math.ceil(y1) + 1) };
  }

  _rectOfMesh(mesh) {
    // Netze, deren Instanzen erst der Shader formt, geben ihre Ausdehnung selbst an
    const given = mesh.userData.shadowBounds;
    if (given) return this._rectOfSphere(given);
    let source;
    if (mesh.isInstancedMesh) {
      if (!mesh.boundingSphere || mesh.userData.boundsVersion !== mesh.instanceMatrix.version || mesh.userData.boundsCount !== mesh.count) {
        mesh.computeBoundingSphere();
        mesh.userData.boundsVersion = mesh.instanceMatrix.version;
        mesh.userData.boundsCount = mesh.count;
      }
      source = mesh.boundingSphere;
    } else {
      if (!mesh.geometry.boundingSphere) mesh.geometry.computeBoundingSphere();
      source = mesh.geometry.boundingSphere;
    }
    return this._rectOfSphere(this._sphere.copy(source).applyMatrix4(mesh.matrixWorld));
  }

  /** Diesen Ausschnitt der unbewegten Karte erneuern; Nachbarn werden zusammengefasst. */
  _patch(rect) {
    if (rect.x1 <= rect.x0 || rect.y1 <= rect.y0) return;
    let r = { ...rect };
    for (let i = 0; i < this._patches.length; i++) {
      const p = this._patches[i];
      const union = { x0: Math.min(r.x0, p.x0), y0: Math.min(r.y0, p.y0), x1: Math.max(r.x1, p.x1), y1: Math.max(r.y1, p.y1) };
      if (area(union) > (area(r) + area(p)) * 1.1) continue;
      r = union;
      this._patches.splice(i, 1);
      i = -1;
    }
    this._patches.push(r);
  }

  /** Kopierfelder unter einem Rechteck vormerken. */
  _mark(fields, rect) {
    if (rect.x1 <= rect.x0 || rect.y1 <= rect.y0) return;
    const c1 = Math.floor((rect.x1 - 1) / FIELD);
    const r1 = Math.floor((rect.y1 - 1) / FIELD);
    for (let r = Math.floor(rect.y0 / FIELD); r <= r1; r++) {
      const row = r * this._fields;
      for (let c = Math.floor(rect.x0 / FIELD); c <= c1; c++) fields[row + c] = 1;
    }
  }

  // ------------------------------------------------------------------ Je Bild

  /**
   * Vor dem Rendern aufrufen, nach dem Culler.
   * @param {THREE.Camera} camera
   * @param {number} key Schattenrelevantes, das nur im Shader steckt (wachsende Nah-Felsen)
   */
  update(camera, key) {
    this._scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    if (this._stale) this._sun.shadow.updateMatrices(this._sun);
    this._frustum.setFromProjectionMatrix(this._matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this._tick++;
    this._hash = 0;
    this._movers.length = 0;
    this._visit(this._scene, false);
    this._mix(key);

    // Ausgeblendet oder entfernt
    for (const [id, record] of this._records) {
      if (record.tick === this._tick) continue;
      this._patch(record.rect);
      this._records.delete(id);
    }
    const boxes = this._culler.castChanges;
    for (let i = 0; i < boxes.length; i++) this._patch(this._rectOfBox(boxes[i]));
    boxes.length = 0;

    if (this._stale) {
      this._patches.length = 0;
      this._patches.push({ x0: 0, y0: 0, x1: this._size, y1: this._size });
    }
    if (this._patches.length > 0 || this._hash !== this._liveKey) this._pending = true;
    this._liveKey = this._hash;
  }

  /** Ersetzt `renderer.shadowMap.render`: läuft innerhalb von `renderer.render`. */
  _render(lights, root, camera) {
    if (this.bypass) {
      this._draw.call(this._map, lights, root, camera);
      return;
    }
    if (!this._pending || lights.length === 0) return;
    this._pending = false;
    const { shadow } = this._sun;

    const dirty = this._dirty;
    dirty.set(this._covered);
    this._covered.fill(0);

    // 1. Unbewegtes: nur geänderte Ausschnitte
    if (this._patches.length > 0) {
      this._syncTwins();
      shadow.map = this._still;
      const count = Math.min(PATCHES_PER_FRAME, this._patches.length);
      for (let i = 0; i < count; i++) {
        const rect = this._patches[i];
        this._collectStill(rect);
        this._still.scissor.set(rect.x0, rect.y0, rect.x1 - rect.x0, rect.y1 - rect.y0);
        // Instanzpuffer lädt three.js nur einmal je Bildnummer hoch, hier braucht jeder Ausschnitt eigene
        this._renderer.info.render.frame++;
        this._draw.call(this._map, [this._sun], this._list, this._eye);
        this._mark(dirty, rect);
      }
      this._patches.splice(0, count);
      shadow.map = this._live;
      // Der Rest folgt im nächsten Bild; `update` sieht die Liste
    }

    // 2. Alte Spuren der Bewegten löschen, Neues darüberzeichnen
    this._restore(dirty);
    this._stale = false;
    this._list.children = this._movers;
    for (let i = 0; i < this._movers.length; i++) this._coverMover(this._movers[i]);
    if (this._movers.length > 0) {
      const clear = this._renderer.clear;
      this._renderer.clear = () => {};
      this._draw.call(this._map, [this._sun], this._list, camera);
      this._renderer.clear = clear;
    }
    this._list.children = [];
  }

  _coverMover(mesh) {
    const entry = mesh.userData.cullEntry;
    if (!entry) {
      this._mark(this._covered, this._rectOfMesh(mesh));
      return;
    }
    // Hafenboote: je Stadt im Bild ein Feld
    for (let i = 0; i < entry.ranges.length; i++) {
      const range = entry.ranges[i];
      if (range.slot >= 0 && !range.cell.box.isEmpty()) this._mark(this._covered, this._rectOfBox(range.cell.view));
    }
  }

  /** Je unbewegtem Culler-Eintrag ein Netz mit eigenem Instanzpuffer, unabhängig vom Bildausschnitt. */
  _syncTwins() {
    const entries = this._culler.entries;
    for (const [entry, twin] of this._twins) {
      if (entries.includes(/** @type {any} */ (entry))) continue;
      twin.dispose();
      this._twins.delete(entry);
    }
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (entry.moving || !entry.mesh.castShadow || this._twins.has(entry)) continue;
      const twin = new THREE.InstancedMesh(entry.mesh.geometry, entry.mesh.material, entry.matrix.length / 16);
      twin.frustumCulled = false;
      twin.castShadow = true;
      twin.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this._twins.set(entry, twin);
    }
  }

  /** Alles Unbewegte, das in diesen Ausschnitt schattet. */
  _collectStill(rect) {
    const list = (this._list.children = /** @type {any[]} */ ([]));
    for (const record of this._records.values()) if (overlaps(record.rect, rect)) list.push(record.mesh);
    for (const [entry, twin] of this._twins) {
      const { mesh, matrix, ranges } = /** @type {any} */ (entry);
      twin.geometry = mesh.geometry;
      twin.material = mesh.material;
      twin.customDepthMaterial = mesh.customDepthMaterial;
      twin.matrixWorld.copy(mesh.matrixWorld);
      const target = twin.instanceMatrix.array;
      let count = 0;
      for (let i = 0; i < ranges.length; i++) {
        const { cell, start, length } = ranges[i];
        if (!cell.casts || cell.box.isEmpty()) continue;
        cell.rect ??= this._rectOfBox(cell.box);
        if (!overlaps(cell.rect, rect)) continue;
        target.set(matrix.subarray(start * 16, (start + length) * 16), count * 16);
        count += length;
      }
      if (count === 0) continue;
      twin.count = count;
      twin.instanceMatrix.clearUpdateRanges();
      twin.instanceMatrix.addUpdateRange(0, count * 16);
      twin.instanceMatrix.needsUpdate = true;
      list.push(twin);
    }
  }

  /** Kopiert vorgemerkte Felder (Farbe und Tiefe) aus der unbewegten in die gelesene Karte. */
  _restore(dirty) {
    const renderer = this._renderer;
    const gl = /** @type {WebGL2RenderingContext} */ (renderer.getContext());
    renderer.initRenderTarget(this._still);
    renderer.initRenderTarget(this._live);
    const { state, properties } = renderer;
    state.setScissorTest(false);
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, properties.get(this._still).__webglFramebuffer);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, properties.get(this._live).__webglFramebuffer);
    const n = this._fields;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!dirty[r * n + c]) continue;
        // Größtes Rechteck ab hier: erst nach rechts, dann nach oben
        let c1 = c + 1;
        while (c1 < n && dirty[r * n + c1]) c1++;
        let r1 = r + 1;
        for (; r1 < n; r1++) {
          let full = true;
          for (let k = c; k < c1 && full; k++) full = dirty[r1 * n + k] === 1;
          if (!full) break;
        }
        for (let q = r; q < r1; q++) dirty.fill(0, q * n + c, q * n + c1);
        const x0 = c * FIELD;
        const y0 = r * FIELD;
        const x1 = Math.min(this._size, c1 * FIELD);
        const y1 = Math.min(this._size, r1 * FIELD);
        gl.blitFramebuffer(x0, y0, x1, y1, x0, y0, x1, y1, gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT, gl.NEAREST);
        c = c1 - 1;
      }
    }
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    renderer.setRenderTarget(renderer.getRenderTarget());
  }

  dispose() {
    this._renderer.domElement.removeEventListener('webglcontextrestored', this._onRestored);
    this._map.render = this._draw;
    for (const twin of this._twins.values()) twin.dispose();
    this._still.dispose();
  }
}
