// Testberg: Flusserosion formt den Block, Regentropfen geben die feinen Rinnen.
// Reine Rechnung ohne Three.js, Höhen 0..~0.3 auf einem quadratischen Raster.

export function rng(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash(x, y) {
  let h = Math.imul(x, 374761393) + Math.imul(y, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function noise(x, y) {
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const a = hash(xi, yi), b = hash(xi + 1, yi), c = hash(xi, yi + 1), d = hash(xi + 1, yi + 1);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

export function fbm(x, y, octaves) {
  let sum = 0, amp = 0.5;
  for (let i = 0; i < octaves; i++) {
    sum += noise(x, y) * amp;
    x *= 2.03; y *= 2.03; amp *= 0.5;
  }
  return sum;
}

/** Wassererosion: viele Regentropfen laufen bergab, nehmen Material mit und legen es ab. */
export function erodeWater(map, size, drops, seed = 3) {
  const random = rng(seed);
  const radius = 3;
  const brush = [];
  let total = 0;
  for (let y = -radius; y <= radius; y++) {
    for (let x = -radius; x <= radius; x++) {
      const w = radius - Math.hypot(x, y);
      if (w > 0) { brush.push([x, y, w]); total += w; }
    }
  }
  for (const b of brush) b[2] /= total;

  const sample = (x, y) => {
    const xi = x | 0, yi = y | 0, fx = x - xi, fy = y - yi, k = yi * size + xi;
    const a = map[k], b = map[k + 1], c = map[k + size], d = map[k + size + 1];
    return {
      k, fx, fy,
      gx: (b - a) * (1 - fy) + (d - c) * fy,
      gy: (c - a) * (1 - fx) + (d - b) * fx,
      h: a * (1 - fx) * (1 - fy) + b * fx * (1 - fy) + c * (1 - fx) * fy + d * fx * fy,
    };
  };

  for (let n = 0; n < drops; n++) {
    let x = radius + random() * (size - 2 * radius - 2);
    let y = radius + random() * (size - 2 * radius - 2);
    let dirX = 0, dirY = 0, speed = 1, water = 1, sediment = 0;
    for (let life = 0; life < 60; life++) {
      const here = sample(x, y);
      dirX = dirX * 0.05 - here.gx * 0.95;
      dirY = dirY * 0.05 - here.gy * 0.95;
      const len = Math.hypot(dirX, dirY);
      if (len < 1e-9) break;
      dirX /= len; dirY /= len;
      x += dirX; y += dirY;
      if (x < radius || y < radius || x >= size - radius - 1 || y >= size - radius - 1) break;
      const delta = sample(x, y).h - here.h;
      const capacity = Math.max(-delta * speed * water * 4, 0.0004);
      if (sediment > capacity || delta > 0) {
        const amount = delta > 0 ? Math.min(delta, sediment) : (sediment - capacity) * 0.3;
        sediment -= amount;
        const { k, fx, fy } = here;
        map[k] += amount * (1 - fx) * (1 - fy);
        map[k + 1] += amount * fx * (1 - fy);
        map[k + size] += amount * (1 - fx) * fy;
        map[k + size + 1] += amount * fx * fy;
      } else {
        const amount = Math.min((capacity - sediment) * 0.3, -delta);
        for (const [bx, by, w] of brush) map[here.k + by * size + bx] -= amount * w;
        sediment += amount;
      }
      speed = Math.sqrt(Math.max(0, speed * speed - delta * 4));
      water *= 0.99;
    }
  }
}

/** Hebungsfeld: wo und wie stark der Berg aus der Ebene wächst (0..1). */
function upliftField(size, seed) {
  const map = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    for (let i = 0; i < size; i++) {
      const u = i / (size - 1), v = j / (size - 1);
      const x = u - 0.5 + (fbm(u * 4 + seed, v * 4, 4) - 0.47) * 0.28;
      const y = v - 0.5 + (fbm(u * 4 + 31, v * 4 + seed, 4) - 0.47) * 0.28;
      // länglicher Stock, leicht schräg
      const a = x * 0.94 + y * 0.34, b = y * 0.94 - x * 0.34;
      const d = Math.hypot(a / 0.44, b / 0.3);
      if (d < 1) map[j * size + i] = (1 - d * d) ** 1.2 * (0.55 + fbm(u * 6, v * 6 + 9, 3) * 0.9);
    }
  }
  return map;
}

/**
 * Flusserosion (Stream-Power-Gesetz): Der Block hebt sich, Wasser sammelt sich und
 * schneidet Täler, je mehr Wasser, desto tiefer. Daraus entstehen verzweigte Täler
 * und die Grate dazwischen. Höhen hier in Rasterzellen.
 */
export function riverMountain(size, seed = 4, steps = 220, setup = null) {
  const count = size * size;
  const uplift = setup ? setup.uplift : upliftField(size, seed);
  const cap = setup ? setup.limit : null;
  const random = rng(seed + 11);
  const h = new Float64Array(count);
  for (let k = 0; k < count; k++) h[k] = uplift[k] > 0 ? random() * 0.5 : (setup?.base?.[k] ?? 0);

  const offsets = [-size - 1, -size, -size + 1, -1, 1, size - 1, size, size + 1];
  const lengths = [Math.SQRT2, 1, Math.SQRT2, 1, 1, Math.SQRT2, 1, Math.SQRT2];
  const receiver = new Int32Array(count), dist = new Float32Array(count);
  const order = new Int32Array(count), area = new Float32Array(count);
  const head = new Int32Array(count), next = new Int32Array(count), todo = new Int32Array(count);
  // Zufällige Gewichte verhindern, dass die Täler dem Raster folgen
  const jitter = new Float32Array(count);

  for (let step = 0; step < steps; step++) {
    if (step % 4 === 0) for (let k = 0; k < count; k++) jitter[k] = 0.55 + random() * 0.9;
    head.fill(-1);
    let top = 0;
    for (let k = 0; k < count; k++) {
      receiver[k] = k;
      if (uplift[k] > 0) {
        let best = 0;
        for (let n = 0; n < 8; n++) {
          const m = k + offsets[n];
          const slope = ((h[k] - h[m]) / lengths[n]) * jitter[m];
          if (slope > best) { best = slope; receiver[k] = m; dist[k] = lengths[n]; }
        }
      }
      if (receiver[k] === k) todo[top++] = k;
      else { next[k] = head[receiver[k]]; head[receiver[k]] = k; }
    }
    // Reihenfolge von den Abflüssen bergauf
    let filled = 0;
    while (top) {
      const k = todo[--top];
      order[filled++] = k;
      for (let c = head[k]; c >= 0; c = next[c]) todo[top++] = c;
    }
    area.fill(1);
    for (let n = filled - 1; n >= 0; n--) {
      const k = order[n];
      if (receiver[k] !== k) area[receiver[k]] += area[k];
    }
    for (let n = 0; n < filled; n++) {
      const k = order[n];
      if (uplift[k] === 0) continue;
      h[k] += uplift[k] * 1.6;
      const r = receiver[k];
      if (r === k) continue;
      const f = (0.11 * Math.sqrt(area[k])) / dist[k];
      h[k] = (h[k] + f * h[r]) / (1 + f);
      // Hänge können nicht beliebig steil sein
      const limit = h[r] + 1.05 * dist[k];
      if (h[k] > limit) h[k] = limit;
    }
    // vorgegebene Täler und Passstraßen freihalten
    if (cap) for (let k = 0; k < count; k++) if (h[k] > cap[k]) h[k] = cap[k];
  }

  let peak = 0;
  for (let k = 0; k < count; k++) peak = Math.max(peak, h[k]);
  const map = new Float32Array(count);
  // echtes Gelände behält seine Höhen, erfundenes wird auf eine feste Höhe gebracht
  for (let k = 0; k < count; k++) map[k] = setup?.natural ? h[k] / (size - 1) : (h[k] / peak) * 0.21;
  // Zacken und Raster glätten, am Fuß stärker (dort liegt Schutt)
  const copy = new Float32Array(count);
  for (let pass = 0; pass < 6; pass++) {
    copy.set(map);
    for (let k = size + 1; k < count - size - 1; k++) {
      const mean = (copy[k - 1] + copy[k + 1] + copy[k - size] + copy[k + size]) / 4;
      const foot = Math.max(0, 1 - copy[k] / 0.07);
      const amount = pass < 2 ? 0.45 : foot * 0.9;
      map[k] = copy[k] + (mean - copy[k]) * amount;
    }
  }
  map.area = area; // Wassermenge je Punkt, für Bäche
  return map;
}
