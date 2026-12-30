// Fehlersuche beim FPS-Einbruch: ?aus=sechseck,info,ziel schaltet einzelne Maus-Reaktionen ab.
const liste = (new URLSearchParams(globalThis.location?.search ?? '').get('aus') ?? '').split(',');

export const TEST_AUS = Object.freeze({
  sechseck: liste.includes('sechseck'),
  info: liste.includes('info'),
  ziel: liste.includes('ziel'),
});
