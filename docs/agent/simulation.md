# Zeit, Determinismus, geschützte Systeme
### 3.2 Zeitsystem & Pause-Stack
- Dateien: `src/core/engine.js`, `src/time/timeSystem.js`, `src/time/timeConfig.js`, `src/time/pauseStack.js`.
- **Strikte Trennung der Zeitebenen:**
  - `realDeltaTime`: Kamera, Viewport, UI, Auswahl, Befehle, Hover/Tooltips und DEV-Toggles — läuft **immer** weiter, auch bei pausierter Simulation.
  - `gameDeltaTime`: Gesamte Simulation — ist bei Pause strikt `0`, sonst `realDeltaTime * speedMultiplier * BASE_TIME_SCALE`.
- **Verbindliche Konstanten (`src/time/timeConfig.js`):**
  - `BASE_TIME_SCALE = 0.7` (Speed-Stufen `1×`, `2×`, `4×` per Hotkeys `1`/`2`/`3`)
  - Fixed-Tick-Accumulator:
    - **Basis-Tick:** `0.1s` Spielzeit (`BASE_TICK_INTERVAL = 0.1`)
    - **Tages-Tick:** alle `10` Basis-Ticks (`BASE_TICKS_PER_DAY = 10`)
    - **Politischer Tick:** alle `7` Tage (`DAYS_PER_POLITICAL_TICK = 7`)
- **Pause-Stack (`src/time/pauseStack.js`):**
  - Effektive Pause ergibt sich aus `isManualPaused || modalPauseCount > 0`.
  - Modals/Dilemmata dürfen `isManualPaused` niemals überschreiben oder beim Schließen eine manuelle Pause aufheben.

### 3.3 Determinismus & Multiplayer-Readiness
- **Kein `Math.random()` in der Simulation:** Ausschließlich den deterministischen Mulberry32-PRNG aus `src/core/prng.js` (`SeededPRNG`, Zustand in `gameState.prngState`) verwenden.
- **Integer-Ziel-Ticks statt Float-Timer:** Alle Cooldowns, Respawns, Kampf- und Repath-Intervalle strikt als ganzzahlige Ziel-Ticks (`baseTickCount + intervalTicks`) speichern.
- **Command-Pattern:** Alle Spieleraktionen (Bewegung, Abbruch, Patrouille, Angriff, Dilemma-Entscheidung, Klientel-Bindung, Senatsaktionen) müssen als schlichte, JSON-fähige Befehlsobjekte über `src/core/commandDispatcher.js` (`dispatchCommand` / `CommandDispatcher.dispatch`) abgewickelt werden.

### 3.4 Schutz bestehender Systeme
Folgende bestehende Systeme dürfen **nicht unaufgefordert überschrieben, vereinfacht oder entfernt** werden:
- **Zweistufiger Kriegsnebel:** `src/fog/fogOfWar.js` (`FOG_UNEXPLORED = 0`, `FOG_EXPLORED = 1`, `FOG_VISIBLE = 2`, Dirty-Flag-Recompute) inkl. 3D-Pergament-Shader (`src/fog/fogRenderer.js`) und nicht-destruktivem DEV-Toggle (Taste `F`, auch in Pause).
- **Curia Iulia & Politiksystem:** `src/gameplay/politicsModule.js`, `src/data/dilemmas.js`, `src/ui/curiaModal.js`, `src/ui/dilemmaModal.js` (30 Senatoren, Fraktionen Optimaten / Populares / Militaristen, Senatsmandat vs. persönliche Klientel-Armee, Kriegskasse/Treasury, Dilemma-Auto-Pause).
- **Kampagnen-Kreislauf & Fraktionen:** `src/gameplay/campaignModule.js` und `src/units/patrolZone.js` (Getreide-Karawane Syrakus–Ostia, Piraten, Barbaren, Abfang/Kampf sowie geplante/integrierte Karthago-Mechaniken).
- **Flüsse & Geodaten-Relief:** `src/map/italyGeography.js`, `src/map/mapGrid.js`, `src/map/riverRenderer.js` (Italien, Sizilien, Sardinien, Korsika, Alpenwall inkl. Pässe, Apennin, Flüsse wie Tiber/Po/Arno ohne Störung von `isPassable`/A*).



### Speichern/Laden
- `src/core/saveGame.js` sichert alle Datenfelder der Module (gzip im Browser: `src/ui/saveSlot.js`). Zustand daher nur als schlichte Daten halten (Objekte, Arrays, Map, Set, TypedArrays); ein neues Modul mit Zustand in `partsOf` eintragen.
- Prüfung: `tests/saveGame.test.mjs` (geladen läuft identisch weiter).
