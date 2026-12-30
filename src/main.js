// @ts-check

import { EventBus } from './core/eventBus.js';
import { Engine } from './core/engine.js';
import { SeededPRNG } from './core/prng.js';
import { CommandDispatcher } from './core/commandDispatcher.js';
import { TimeSystem } from './time/timeSystem.js';
import { GameState } from './state/gameState.js';
import { MapModule } from './map/mapModule.js';
import { UnitsModule } from './units/unitsModule.js';
import { CampaignModule } from './gameplay/campaignModule.js';
import { PoliticsModule } from './gameplay/politicsModule.js';
import { RecruitmentModule } from './gameplay/recruitmentModule.js';
import { ResearchModule } from './gameplay/researchModule.js';
import { FogOfWarModule } from './fog/fogOfWar.js';
import { FogRenderer } from './fog/fogRenderer.js';
import { UnitRenderer } from './units/unitRenderer.js';
import { HarborZoneRenderer } from './map/harborZoneRenderer.js';
import { PatrolRenderer } from './units/patrolRenderer.js';
import { UnitInput } from './units/unitInput.js';
import { HotkeyController } from './ui/hotkeyController.js';
import { UIManager } from './ui/uiManager.js';
import { ChronicleModal } from './ui/chronicleModal.js';
import { UiAudio } from './ui/uiAudio.js';
import { mountSaveButtons, takePendingSave } from './ui/saveSlot.js';
import { applySave } from './core/saveGame.js';
import { PerfOverlay } from './ui/perfOverlay.js';
import { GfxSettings } from './ui/gfxSettings.js';
import { createLoadingScreen } from './ui/loadingScreen.js';

/**
 * Bootstrap für Schritt 1:
 * Verdrahtet die getrennten Module (Core, Time, State, Map, Units, UI)
 * mit strikter Trennung von realDeltaTime und gameDeltaTime.
 */
async function bootstrap(loading) {
  await loading.waitForImage();
  await loading.step(1, 'Weltkarte wird gezeichnet …');

  const eventBus = new EventBus();
  const timeSystem = new TimeSystem({ eventBus });
  const engine = new Engine({ timeSystem, eventBus });
  const gameState = new GameState({ timeSystem, eventBus });

  // Deterministischer Mulberry32-PRNG (Zustand in gameState.prngState; ?seed= für exakte Replays)
  const urlSeedRaw =
    typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('seed') : null;
  const parsedSeed = urlSeedRaw !== null && urlSeedRaw !== '' ? Number(urlSeedRaw) : NaN;
  // Vorgemerkter Spielstand: Karte mit demselben Startwert aufbauen, Zustand unten übernehmen
  const pendingSave = await takePendingSave();
  const sessionSeed = pendingSave
    ? pendingSave.seed
    : Number.isFinite(parsedSeed)
    ? parsedSeed >>> 0
    : ((Date.now() ^ Math.floor((typeof performance !== 'undefined' ? performance.now() : 0) * 1000)) >>> 0) ||
      gameState.prngState;
  const prng = new SeededPRNG(sessionSeed, gameState);

  const canvas = /** @type {HTMLCanvasElement} */ (document.getElementById('viewport-canvas'));

  const mapModule = new MapModule({
    canvas,
    gameState,
    eventBus,
    prng,
    dynamicSpawns: true,
  });
  await mapModule.build(loading.step);
  await loading.step(80, 'Völker und Armeen werden aufgestellt …');

  const unitsModule = new UnitsModule({
    gameState,
    eventBus,
    mapGrid: mapModule.grid,
  });

  // Spielkreislauf (Karawane, Piraten, Barbaren, Abfang & Kampf) NACH UnitsModule, VOR FogOfWar
  const campaignModule = new CampaignModule({
    gameState,
    mapGrid: mapModule.grid,
    unitsModule,
    eventBus,
    prng,
  });

  // Wichtig: FogOfWarModule NACH UnitsModule & CampaignModule instanziieren
  const fogOfWar = new FogOfWarModule({
    gameState,
    mapGrid: mapModule.grid,
    unitsModule,
    eventBus,
  });
  campaignModule.setFogOfWar(fogOfWar);

  // 3D-Kriegsnebel-Renderer (Antike-Pergament-Shader & 1:1 DataTexture)
  const fogRenderer = new FogRenderer({
    mapGrid: mapModule.grid,
    gameState,
    eventBus,
    viewerFactionId: 'rome',
  });
  mapModule.attachFogRenderer(fogRenderer);

  // Politisches Dilemma-System (Senat vs. Volk im politischen Tick alle 7 Tage)
  const politicsModule = new PoliticsModule({
    gameState,
    timeSystem,
    eventBus,
    prng,
    unitsModule,
    mapGrid: mapModule.grid,
  });

  // Aushebung & Werft (Fähren-Pool, 3 Kriegsschiff-Klassen & römische Legionen)
  const recruitmentModule = new RecruitmentModule({
    gameState,
    mapGrid: mapModule.grid,
    unitsModule,
    eventBus,
  });

  // Forschungssystem (3 Zweige × 4 Stufen, deterministische Integer-Ticks)
  const researchModule = new ResearchModule({
    gameState,
    eventBus,
    mapGrid: mapModule.grid,
  });

  const commandDispatcher = new CommandDispatcher({
    unitsModule,
    politicsModule,
    recruitmentModule,
    campaignModule,
    researchModule,
    eventBus,
  });

  const game = {
    seed: sessionSeed,
    gameState,
    timeSystem,
    prng,
    mapGrid: mapModule.grid,
    unitsModule,
    campaignModule,
    politicsModule,
    recruitmentModule,
    researchModule,
  };
  // Vor den Renderern und der UI, damit diese direkt den geladenen Stand aufbauen
  if (pendingSave) {
    applySave(game, pendingSave);
    mapModule.renderer3D.syncBarbarianCampPosition();
  }

  const unitRenderer = new UnitRenderer({
    scene: mapModule.renderer3D.scene,
    camera: mapModule.renderer3D.camera,
    canvas,
    mapGrid: mapModule.grid,
    surfaceHeight: (x, z) => mapModule.renderer3D.getSurfaceHeight(x, z),
    passRoads: mapModule.renderer3D.passRoads,
    unitsModule,
    timeSystem,
    eventBus,
    fogOfWar,
    fogRenderer,
    collectMapLabels: (out) => mapModule.renderer3D.collectLabelSprites(out),
  });

  const harborZoneRenderer = new HarborZoneRenderer({
    scene: mapModule.renderer3D.scene,
    mapGrid: mapModule.grid,
    gameState,
    fogOfWar,
    fogRenderer,
  });

  const patrolRenderer = new PatrolRenderer({
    scene: mapModule.renderer3D.scene,
    mapGrid: mapModule.grid,
    unitsModule,
    eventBus,
    surfaceHeight: (x, z) => mapModule.renderer3D.getSurfaceHeight(x, z),
  });

  const unitInput = new UnitInput({
    canvas,
    commandDispatcher,
    unitsModule,
    unitRenderer,
    patrolRenderer,
    mapModule,
    fogOfWar,
    fogRenderer,
    gameState,
    eventBus,
  });
  unitInput.attach();

  const uiManager = new UIManager({
    timeSystem,
    gameState,
    eventBus,
    engine,
    mapModule,
    unitsModule,
    unitRenderer,
    campaignModule,
    politicsModule,
    recruitmentModule,
    commandDispatcher,
    fogOfWar,
    fogRenderer,
    unitInput,
    onResetCamera: () => mapModule.resetCamera(),
    onFocusPreset: (preset) => mapModule.focusPreset(preset),
    onToggleLogicOverlay: (visible) => mapModule.setLogicOverlayVisible(visible),
  });

  // Chronik-Modals & UI-Audio (reine Präsentation, hören nur auf den EventBus)
  new ChronicleModal({
    timeSystem,
    eventBus,
    host: document.getElementById('modal-stack-host') || document.body,
  });
  new UiAudio({ eventBus, host: document.getElementById('settings-menu') ?? document.body });

  // Vor warmUp: Ausgeschaltetes wird gar nicht erst übersetzt
  new GfxSettings({
    host: document.getElementById('settings-menu'),
    apply: {
      bounce: (enabled) => {
        mapModule.renderer3D.setBounceLight(enabled);
      },
      rays: (enabled) => mapModule.renderer3D.setGodRays(enabled),
      haze: (enabled) => mapModule.renderer3D.setValleyHaze(enabled),
      glow: (enabled) => mapModule.renderer3D.setLeafGlow(enabled),
    },
    applyPanSpeed: (factor) => mapModule.cameraController.setPanSpeed(factor),
    applyShadows: (level) => {
      mapModule.renderer3D.setShadowLevel(level);
      unitRenderer.setSunShadows(level === 2);
    },
  });

  mountSaveButtons({ host: document.getElementById('settings-menu'), game });

  const perfOverlay = new PerfOverlay({
    button: document.getElementById('btn-toggle-perf-overlay'),
    stats: () => mapModule.renderer3D.renderStats,
    display: () => mapModule.renderer3D.displayInfo(),
  });

  const hotkeys = new HotkeyController({
    timeSystem,
    onToggleDevFog: () => fogRenderer.toggleDevFogDisabled(),
  });
  hotkeys.attach();

  // 1) Simulations-Updates: erhalten strikt NUR gameDeltaTime (laufen nie in Pause)
  engine.registerSimulationUpdater((gameDeltaTime) => {
    unitsModule.updateSimulation(gameDeltaTime);
    mapModule.updateSimulation(gameDeltaTime);
  });

  // 2) Echtzeit-Updates: erhalten IMMER realDeltaTime (Kamera, Fog-Sync, POIs, 3D-Einheiten, Patrouillen & UI)
  engine.registerRealTimeUpdater((realDeltaTime) => {
    const gameDeltaTime = timeSystem.getSnapshot().lastFrame.gameDeltaTime;
    const waterOffset = mapModule.getWaterOffset();
    mapModule.updateCamera(realDeltaTime);
    fogRenderer.update();
    mapModule.updatePoiLandmarks(fogOfWar, fogRenderer.isDevFogDisabled);
    harborZoneRenderer.update(waterOffset);
    patrolRenderer.update(realDeltaTime, gameDeltaTime, waterOffset);
    unitRenderer.update(realDeltaTime, waterOffset);
    uiManager.update(realDeltaTime);
  });

  // 3) Render-Pass
  engine.registerRenderer((realDeltaTime) => {
    mapModule.render(realDeltaTime);
    perfOverlay.frame(realDeltaTime, mapModule.renderer3D.camera.position);
  });

  // Initialer System-Eintrag
  gameState.pushLog(
    'system',
    pendingSave ? 'Spielstand geladen' : 'Engine gestartet',
    'Pausiert — Leertaste zum Fortsetzen'
  );

  // Debug-Handle für die Browser-Konsole (nützlich beim Vibecoding)
  // @ts-ignore
  window.__GAME__ = {
    engine,
    timeSystem,
    gameState,
    prng,
    mapModule,
    unitsModule,
    campaignModule,
    politicsModule,
    recruitmentModule,
    researchModule,
    fogOfWar,
    fogRenderer,
    commandDispatcher,
    unitRenderer,
    patrolRenderer,
    unitInput,
    uiManager,
    eventBus,
  };

  await loading.step(85, 'Modelle und Texturen werden geladen …');
  await loading.waitForAssets();
  await loading.step(90, 'Grafik wird vorbereitet …');
  mapModule.warmUp();
  engine.start();
  await loading.step(100, 'Fertig');
  loading.done();
}

function start() {
  const loading = createLoadingScreen();
  bootstrap(loading).catch((error) => {
    console.error(error);
    loading.fail('Fehler beim Laden. Bitte Seite neu laden.');
  });
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', start, { once: true });
} else {
  start();
}
