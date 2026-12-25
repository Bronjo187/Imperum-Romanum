// @ts-check

/**
 * Felsige Küstenabschnitte: eine einfache Formel, die Boden-Shader, Meer-Shader und die
 * Nah-Felsen gemeinsam nutzen – so liegen Gestein, Brocken und steiniger Grund an denselben Stellen.
 */

/** 0 = Sandstrand, 1 = Felsküste */
export function coastRockiness(x, z) {
  const r = Math.sin(x * 0.9 + Math.sin(z * 0.7) * 1.7) * Math.sin(z * 0.8 + Math.sin(x * 0.6) * 1.9);
  const t = Math.max(0, Math.min(1, (r - 0.12) / 0.38));
  return t * t * (3 - 2 * t);
}

export const COAST_ROCK_GLSL = `
  float coastRockiness(vec2 p) {
    float r = sin(p.x * 0.9 + sin(p.y * 0.7) * 1.7) * sin(p.y * 0.8 + sin(p.x * 0.6) * 1.9);
    return smoothstep(0.12, 0.5, r);
  }`;
